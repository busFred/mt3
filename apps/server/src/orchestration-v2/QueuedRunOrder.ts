import type { MessageId, NodeId } from "@t3tools/contracts/baseSchemas";
import {
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  startsWithProviderCommand,
  type OrchestrationV2Notification,
} from "@t3tools/contracts/orchestrationV2";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { JoinQueuedMessages } from "@t3tools/contracts/settings";
import { canonicalizeJson } from "@t3tools/contracts/canonicalDigest";
import * as DateTime from "effect/DateTime";
import {
  type ChatAttachment,
  getProviderAttachmentLimitError,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
} from "@t3tools/contracts/chatAttachment";
import { isDelegatedTaskMessage } from "@t3tools/provider-core/server/IdAllocator";
import { makeExpandedCitationLengthMeter } from "@t3tools/shared/assistantCitations";
import {
  attachmentsInPictureOrder,
  reidentifyComposerContext,
  restoreAttachmentOnlyBootstrapPrompt,
  stripAttachmentOnlyBootstrapPrompt,
  toComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { queuedSendAuthor } from "@t3tools/shared/queuedSendTogether";

/**
 * The thread's newest run. A run merged into a batch keeps its higher ordinal but never ran; the
 * run it names carries its work, so it never counts as newest.
 */
export function latestRun(
  projection: Pick<OrchestrationV2ThreadProjection, "runs">,
): OrchestrationV2Run | undefined {
  let latest: OrchestrationV2Run | undefined;
  for (const run of projection.runs) {
    if (run.batchedIntoRunId !== undefined) continue;
    if (latest === undefined || run.ordinal > latest.ordinal) latest = run;
  }
  return latest;
}

// Stored queue positions only order runs within one of these lanes; nothing keeps them comparable
// across lanes, so each lane is ordered by itself.
const LANES = ["completion", "notification", "message"] as const;

function queueLane(
  message: Pick<OrchestrationV2ConversationMessage, "delegatedCompletion" | "notification">,
): (typeof LANES)[number] {
  if (message.delegatedCompletion !== undefined) return "completion";
  return message.notification === undefined ? "message" : "notification";
}

/** A delegated completion or wake notification: delivered in request order, never moved by hand. */
export function isAutomaticCompletionRun(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
  run: OrchestrationV2Run,
): boolean {
  return projection.messages.some(
    (message) => message.id === run.userMessageId && queueLane(message) !== "message",
  );
}

export function queuedRunsInDeliveryOrder(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "messages">,
): ReadonlyArray<OrchestrationV2Run> {
  const queued = projection.runs.filter((run) => run.status === "queued");
  if (queued.length < 2) return queued;

  const queuedIds = new Set(queued.map((run) => run.userMessageId));
  const laneByMessageId = new Map<MessageId, (typeof LANES)[number]>();
  for (const message of projection.messages) {
    if (queuedIds.has(message.id)) laneByMessageId.set(message.id, queueLane(message));
  }
  queued.sort(
    (left, right) =>
      (left.queuePosition ?? left.ordinal) - (right.queuePosition ?? right.ordinal) ||
      left.ordinal - right.ordinal,
  );
  const laneOf = (run: OrchestrationV2Run) => laneByMessageId.get(run.userMessageId) ?? "message";
  if (queued.every((run) => laneOf(run) === "message")) return queued;
  const lanes = LANES.map((lane) => ({
    runs: queued.filter((run) => laneOf(run) === lane),
    index: 0,
  }));
  // Each lane keeps its queue order and the lanes interleave by request time, so no kind can
  // hold another back while more of it keeps arriving.
  const ordered: Array<OrchestrationV2Run> = [];
  for (;;) {
    let next:
      | { readonly lane: (typeof lanes)[number]; readonly run: OrchestrationV2Run }
      | undefined;
    for (const lane of lanes) {
      const run = lane.runs[lane.index];
      if (
        run !== undefined &&
        (next === undefined ||
          DateTime.toEpochMillis(run.requestedAt) < DateTime.toEpochMillis(next.run.requestedAt))
      ) {
        next = { lane, run };
      }
    }
    if (next === undefined) return ordered;
    ordered.push(next.run);
    next.lane.index += 1;
  }
}

export interface QueuedAgentMessage {
  readonly run: OrchestrationV2Run;
  readonly message: OrchestrationV2ConversationMessage;
}

function runJoinsBatch(run: OrchestrationV2Run): boolean {
  return (
    run.status === "queued" &&
    run.queueHeld !== true &&
    run.editingSince === undefined &&
    run.queueStandalone !== true &&
    run.steerWhenReadyRunId === undefined &&
    run.freshContext !== true &&
    run.restartContinuationOfRunId === undefined &&
    run.manualContinuationOfRunId === undefined &&
    run.usageLimitContinuationOfRunId === undefined &&
    run.delegatedTaskId === undefined &&
    run.sourcePlanRef === undefined &&
    run.delegatedCompletion === undefined &&
    // A result is asked of one whole turn, so a run that asks for one runs alone.
    run.outputSchema === undefined
  );
}

/** Its text alone is what the sender asked, so it can share a prompt. */
function isPlainPrompt(message: OrchestrationV2ConversationMessage): boolean {
  return (
    message.role === "user" &&
    message.batchedMessageCount === undefined &&
    message.context === undefined &&
    message.notification === undefined &&
    message.delegatedCompletion === undefined &&
    message.idleCompaction === undefined &&
    message.workflowScript === undefined &&
    !isDelegatedTaskMessage(message.id) &&
    !startsWithProviderCommand(message.text)
  );
}

/** Whether a held message can go into a running turn: its text alone is what the sender asked. */
export function steersWhenReleased(
  run: OrchestrationV2Run,
  message: OrchestrationV2ConversationMessage | undefined,
): boolean {
  return (
    message !== undefined &&
    isPlainPrompt(message) &&
    runJoinsBatch({ ...run, queueHeld: false }) &&
    run.explicitQueue !== true
  );
}

/** A finished delegated task or another notice T3 Code wrote itself, whose text is the prompt. */
export function isServerWake(message: OrchestrationV2ConversationMessage): boolean {
  const source = message.notification?.source;
  return (
    message.role === "user" &&
    message.createdBy === "agent" &&
    // A provider's own wake replays output it already produced.
    message.creationSource === "server" &&
    (message.delegatedCompletion !== undefined || source !== undefined) &&
    // A pull request wake is checked and rewritten when it starts.
    !(source?.kind === "monitor" && source.pullRequest !== undefined) &&
    message.batchedMessageCount === undefined &&
    message.context === undefined &&
    message.idleCompaction === undefined &&
    message.scheduledTaskId === undefined &&
    message.text !== "" &&
    !startsWithProviderCommand(message.text)
  );
}

function fromAnotherThread(
  message: OrchestrationV2ConversationMessage,
  threadId: OrchestrationV2Run["threadId"],
): boolean {
  return (
    message.linkedSender !== undefined ||
    (message.senderThreadId !== undefined && message.senderThreadId !== threadId)
  );
}

function messageJoinsBatch(
  message: OrchestrationV2ConversationMessage,
  threadId: OrchestrationV2Run["threadId"],
  followsThreadSelection: boolean,
  heldForLater: boolean,
): boolean {
  return (
    isPlainPrompt(message) &&
    message.createdBy === "agent" &&
    // An agent outside T3 Code's threads can send for later too, and shares that turn.
    (fromAnotherThread(message, threadId) || (heldForLater && message.creationSource === "mcp")) &&
    message.scheduledTaskId === undefined &&
    // One that names no model runs on the thread's pick at start; it never joins a pinned one.
    (message.followsThreadSelection === true) === followsThreadSelection
  );
}

export const DELEGATED_RESULT_INLINE_BYTES = 16_000;
/** Room for the line that names a result left out of the prompt. */
const RESULT_REFERENCE_CHARS = 1_000;

/** Whether another message still fits the provider's limits for one prompt. */
function makeBatchBudget() {
  // The provider-start check's length of the batch text, kept as each message joins.
  const meter = makeExpandedCitationLengthMeter("agent");
  const attachments: Array<ChatAttachment> = [];
  let entryPrefixesLength = 0;
  let count = 0;
  let resultsLength = 0;
  let sources: BatchSources = "threads";
  return {
    add(message: OrchestrationV2ConversationMessage): boolean {
      const next = count + 1;
      const named = batchSources(sources, message);
      const prefixLength = batchEntryPrefix(next, "", message).length;
      // A batch's results share the space one wake has, and the rest are only named.
      const text =
        message.delegatedCompletion === undefined
          ? message.text
          : message.text.slice(
              0,
              Math.max(
                DELEGATED_RESULT_INLINE_BYTES - resultsLength,
                RESULT_REFERENCE_CHARS * message.delegatedCompletion.taskIds.length,
              ),
            );
      const measured = meter.measure(
        `${BATCH_SEPARATOR}${batchEntryRest({ ...message, text }, attachments.length)}`,
      );
      // Every header names the count, so each grows with its digits.
      const length =
        batchHeadline("", named).length +
        entryPrefixesLength +
        prefixLength +
        (next + 1) * String(next).length +
        measured.length;
      if (
        count > 0 &&
        (length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS ||
          getProviderAttachmentLimitError([...attachments, ...message.attachments]) !== undefined)
      )
        return false;
      attachments.push(...message.attachments);
      measured.keep();
      entryPrefixesLength += prefixLength;
      if (message.delegatedCompletion !== undefined) resultsLength += text.length;
      count = next;
      sources = named;
      return true;
    },
  };
}

/**
 * What starts with `head` as one run, or empty when nothing joins it. T3 Code's own wakes join from
 * anywhere in the queue; another thread's message only until the first run that cannot, such as a
 * person's, so it overtakes none. `ordered` is the queue in delivery order.
 */
export function queuedAgentMessageBatch(
  projection: Pick<OrchestrationV2ThreadProjection, "thread" | "runs" | "messages" | "turnItems">,
  head: OrchestrationV2Run,
  ordered: ReadonlyArray<OrchestrationV2Run> = queuedRunsInDeliveryOrder(projection),
  heldForLater: ReadonlySet<OrchestrationV2Run["id"]> = new Set(),
  conversationOf: (
    run: OrchestrationV2Run,
    message: OrchestrationV2ConversationMessage,
  ) => string | null | undefined = () => undefined,
): ReadonlyArray<QueuedAgentMessage> {
  if (!runJoinsBatch(head)) return [];
  const start = ordered.findIndex((run) => run.id === head.id);
  if (start === -1 || start === ordered.length - 1) return [];
  const messages = new Map(projection.messages.map((message) => [message.id, message]));
  let runsWithUserItem: ReadonlySet<OrchestrationV2Run["id"]> | undefined;
  let headFollows: boolean | undefined;
  let headConversation: string | null | undefined;
  let messagesJoin = true;
  const budget = makeBatchBudget();
  const batch: Array<QueuedAgentMessage> = [];
  const joins = (run: OrchestrationV2Run, message: OrchestrationV2ConversationMessage) => {
    const wake = isServerWake(message);
    const follows = wake
      ? message.delegatedCompletion !== undefined ||
        message.notification?.source.kind === "monitor" ||
        modelSelectionsEqual(run.modelSelection, projection.thread.modelSelection)
      : message.followsThreadSelection === true;
    const conversation = conversationOf(run, message);
    if (batch.length === 0) {
      headFollows = follows;
      headConversation = conversation;
    }
    if (
      !runJoinsBatch(run) ||
      follows !== headFollows ||
      conversation !== headConversation ||
      // The model recorded when a message that names none was queued says nothing about its turn.
      (!follows && !modelSelectionsEqual(run.modelSelection, head.modelSelection))
    )
      return false;
    if (wake) return true;
    if (
      !messagesJoin ||
      !messageJoinsBatch(message, projection.thread.id, follows, heldForLater.has(run.id))
    )
      return false;
    // A steer that fell back to the queue keeps its own user item.
    runsWithUserItem ??= new Set(
      projection.turnItems.flatMap((item) =>
        item.type === "user_message" && item.runId !== null ? [item.runId] : [],
      ),
    );
    return !runsWithUserItem.has(run.id);
  };
  for (const run of ordered.slice(start)) {
    const message = messages.get(run.userMessageId);
    if (message !== undefined && joins(run, message)) {
      if (!budget.add(message)) break;
      batch.push({ run, message });
      continue;
    }
    if (batch.length === 0) return [];
    messagesJoin = false;
  }
  return batch.length > 1 ? batch : [];
}

/** A waiting message of the person that can share one message with others. */
const isOwnQueued = (run: OrchestrationV2Run, message: OrchestrationV2ConversationMessage) =>
  queuedSendAuthor(run, message) === "mine" && !isDelegatedTaskMessage(message.id);

/**
 * The queue as the person's choice reads it: a message they only moved still joins, in its new
 * place. Without the choice a moved one runs alone.
 */
export function withMovedRunsJoining(
  runs: ReadonlyArray<OrchestrationV2Run>,
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
  join: JoinQueuedMessages,
): ReadonlyArray<OrchestrationV2Run> {
  if (join === "one-by-one" || !runs.some((run) => run.queueMoved)) return runs;
  const byId = new Map(messages.map((message) => [message.id, message]));
  return runs.map((run) => {
    const message = byId.get(run.userMessageId);
    if (run.queueMoved !== true || message === undefined) return run;
    if (join === "mine" && !isOwnQueued(run, message)) return run;
    const { queueStandalone: _queueStandalone, ...joining } = run;
    return joining;
  });
}

/**
 * What goes out with `head` in one message of the person, in queue order; empty unless one of
 * theirs and another join. A message that needs its own turn ends it, so nothing passes that one.
 * What is paused or waits for its own time is only left out, and so is what `mine` does not cover.
 */
export function queuedMessagesJoined(
  projection: Pick<OrchestrationV2ThreadProjection, "thread" | "messages" | "turnItems">,
  head: OrchestrationV2Run["id"],
  ordered: ReadonlyArray<OrchestrationV2Run>,
  join: Exclude<JoinQueuedMessages, "one-by-one">,
  read: {
    readonly modelSelection: (run: OrchestrationV2Run) => ModelSelection;
    readonly conversation: (
      run: OrchestrationV2Run,
      message: OrchestrationV2ConversationMessage,
    ) => string | null | undefined;
    readonly isHeldForLater: (run: OrchestrationV2Run) => boolean;
    /** Its sender chose a later time, which has not come. */
    readonly waitsItsTime: (run: OrchestrationV2Run) => boolean;
  },
): ReadonlyArray<QueuedAgentMessage> {
  const messages = new Map(projection.messages.map((message) => [message.id, message]));
  const headIndex = ordered.findIndex((run) => run.id === head);
  const headRun = ordered[headIndex];
  const headMessage = headRun && messages.get(headRun.userMessageId);
  if (headRun === undefined || headMessage === undefined) return [];
  const headSelection = read.modelSelection(headRun);
  const headConversation = read.conversation(headRun, headMessage);
  // A steer that fell back to the queue keeps its own user item.
  const runsWithUserItem = new Set(
    projection.turnItems.flatMap((item) => (item.type === "user_message" ? [item.runId] : [])),
  );
  const joins = (run: OrchestrationV2Run, message: OrchestrationV2ConversationMessage) =>
    runJoinsBatch(run) &&
    !runsWithUserItem.has(run.id) &&
    (isOwnQueued(run, message) ||
      (join === "all" &&
        (isServerWake(message) ||
          messageJoinsBatch(
            message,
            projection.thread.id,
            message.followsThreadSelection === true,
            read.isHeldForLater(run),
          )))) &&
    modelSelectionsEqual(read.modelSelection(run), headSelection) &&
    read.conversation(run, message) === headConversation;
  if (!joins(headRun, headMessage)) return [];

  const joined: Array<QueuedAgentMessage> = [];
  let ended = false;
  for (const [index, run] of ordered.entries()) {
    const message = messages.get(run.userMessageId);
    if (message === undefined || run.queueHeld === true) continue;
    const isWake = queueLane(message) !== "message";
    if (run.id !== head && !isWake && read.waitsItsTime(run)) continue;
    if ((!ended || isWake) && joins(run, message)) joined.push({ run, message });
    else if (index > headIndex && !isWake && (join === "all" || message.createdBy !== "agent"))
      ended = true;
  }
  return joined.length > 1 && joined.some(({ run, message }) => isOwnQueued(run, message))
    ? joined
    : [];
}

/** As many of `entries` as fit one message, in order and always with `head`. */
export function longestThatFits(
  entries: ReadonlyArray<QueuedAgentMessage>,
  head: OrchestrationV2Run["id"],
  fits: (entries: ReadonlyArray<QueuedAgentMessage>) => boolean,
): ReadonlyArray<QueuedAgentMessage> {
  if (fits(entries)) return entries;
  let shortest = 1;
  let longest = entries.length - 1;
  while (shortest < longest) {
    const middle = Math.ceil((shortest + longest) / 2);
    if (fits(entries.slice(0, middle))) shortest = middle;
    else longest = middle - 1;
  }
  const headIndex = entries.findIndex(({ run }) => run.id === head);
  return headIndex < shortest
    ? entries.slice(0, shortest)
    : longestThatFits(entries.slice(headIndex), head, fits);
}

/**
 * The messages held for later that go into the prompt of the turn `wake` starts, for a provider
 * that takes none mid-turn. A person's prompt, a command, and a turn that owes a result of its own
 * take none.
 */
export function heldMessagesForPrompt(
  projection: Pick<OrchestrationV2ThreadProjection, "thread" | "messages">,
  wake: ReadonlyArray<QueuedAgentMessage>,
  held: ReadonlyArray<OrchestrationV2Run>,
): ReadonlyArray<QueuedAgentMessage> {
  const budget = makeBatchBudget();
  for (const { message } of wake) {
    if (
      !isPlainPrompt(message) ||
      (message.scheduledTaskId === undefined &&
        (message.createdBy !== "agent" || message.creationSource !== "mcp"))
    )
      return [];
    budget.add(message);
  }
  const joined: Array<QueuedAgentMessage> = [];
  for (const run of held) {
    const message = projection.messages.find((candidate) => candidate.id === run.userMessageId);
    if (
      message === undefined ||
      !runJoinsBatch(run) ||
      !messageJoinsBatch(message, projection.thread.id, true, true)
    )
      continue;
    if (!budget.add(message)) break;
    joined.push({ run, message });
  }
  return joined;
}

type BatchSources = "threads" | "agents" | "server";

const isFromThread = (message: OrchestrationV2ConversationMessage) =>
  message.linkedSender !== undefined || message.senderThreadId !== undefined;

const batchSources = (
  before: BatchSources,
  message: OrchestrationV2ConversationMessage,
): BatchSources =>
  before === "server" || isServerWake(message)
    ? "server"
    : before === "agents" || !isFromThread(message)
      ? "agents"
      : "threads";

function agentSender(message: OrchestrationV2ConversationMessage): string {
  if (message.delegatedCompletion !== undefined) return "T3 Code about finished delegated tasks";
  if (isServerWake(message)) return "T3 Code";
  if (message.scheduledTaskId !== undefined)
    return `T3 Code's scheduled task ${JSON.stringify(message.scheduledTaskId)}`;
  if (message.programName !== undefined)
    return `the program ${JSON.stringify(message.programName)}`;
  if (!isFromThread(message)) return "an agent outside T3 Code's threads, through its tools";
  return message.linkedSender === undefined
    ? `the agent in T3 thread ${JSON.stringify(message.senderThreadId)}`
    : `the agent in T3 thread ${JSON.stringify(message.linkedSender.threadId)} on linked environment ${JSON.stringify(message.linkedSender.environmentId)}`;
}

// Spaces, including invisible ones, that a line can hide a header behind.
const BLANK = String.raw`[\p{Zs}\t\u180E\u200B-\u200D\u2060\uFEFF]`;
const HEADER_LOOKALIKE = new RegExp(
  String.raw`^((?:${BLANK}|>)*)(\[${BLANK}*T3${BLANK}*Code${BLANK}*:)`,
  "gimu",
);

/** A body line cannot pass for one of the batch's own headers. */
function framedBody(text: string): string {
  return text.replace(HEADER_LOOKALIKE, "$1\\$2");
}

const BATCH_SEPARATOR = "\n\n";

const BATCH_SOURCE_NAMES: Record<BatchSources, string> = {
  threads: "other threads' agents",
  agents: "other agents and schedules",
  server: "T3 Code and other agents",
};

const batchHeadline = (count: number | string, sources: BatchSources) =>
  `[T3 Code: ${count} queued messages from ${BATCH_SOURCE_NAMES[sources]}, not the user, sent together by T3 Code, oldest first.]`;

// No citation can reach into a header's count, which spaces surround.
const batchEntryPrefix = (
  index: number,
  count: number | string,
  message: OrchestrationV2ConversationMessage,
) => `[T3 Code: message ${index} of ${count}, sent ${DateTime.formatIso(message.createdAt)} by `;

// Providers list a prompt's files after its text, in order, so each file is named by its place there.
const batchEntryFileLine = (
  files: ReadonlyArray<{ readonly place: number; readonly name: string }>,
) =>
  files.length === 0
    ? ""
    : `[T3 Code: files sent with this message, numbered as attached to this prompt: ${files
        .map(({ place, name }) => `${place} ${JSON.stringify(name)}`)
        .join(", ")}.]\n`;

const batchEntryFiles = (
  attachments: ReadonlyArray<Pick<ChatAttachment, "name">>,
  filesBefore: number,
) =>
  batchEntryFileLine(
    attachments.map(({ name }, index) => ({ place: filesBefore + index + 1, name })),
  );

const batchEntryRest = (message: OrchestrationV2ConversationMessage, filesBefore: number) =>
  `${agentSender(message)}.]\n${batchEntryFiles(message.attachments, filesBefore)}${framedBody(message.text)}`;

function batchedAgentMessagesText(
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
): string {
  let files = 0;
  return [
    batchHeadline(messages.length, messages.reduce<BatchSources>(batchSources, "threads")),
    ...messages.map((message, index) => {
      const filesBefore = files;
      files += message.attachments.length;
      return `${batchEntryPrefix(index + 1, messages.length, message)}${batchEntryRest(message, filesBefore)}`;
    }),
  ].join(BATCH_SEPARATOR);
}

const isOwnMessage = (message: OrchestrationV2ConversationMessage) =>
  message.createdBy === "user" && message.scheduledTaskId === undefined;

/** The message whose run carries the others: the model picked last by a person counts for all. */
export const queuedSendLead = (entries: ReadonlyArray<QueuedAgentMessage>): QueuedAgentMessage =>
  entries.findLast(({ message }) => isOwnMessage(message)) ?? entries.at(-1)!;

/**
 * One message copied into another keeps the ids of its chips, though their comments differ. Each
 * text then names its own record; equal records stay one.
 */
function withDistinctContext(
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
): ReadonlyArray<OrchestrationV2ConversationMessage> {
  const contents = new Map<string, string>();
  const claim = (id: string, content: string) => {
    const known = contents.get(id);
    if (known === undefined) contents.set(id, content);
    return known === undefined || known === content;
  };
  return messages.map((message) => {
    const records = message.context?.records ?? [];
    if (message.context === undefined || records.length === 0) return message;
    const ids = records.map((record) => {
      const content = canonicalizeJson({ ...record, contextId: "" });
      let id: string = record.contextId;
      for (let copy = 2; !claim(id, content); copy += 1)
        id = toComposerContextId(`${record.contextId}_${copy}`);
      return id;
    });
    if (ids.every((id, index) => id === records[index]!.contextId)) return message;
    let next = 0;
    const { text, context } = reidentifyComposerContext(message.text, records, () => ids[next++]!);
    return { ...message, text, context: { ...message.context, records: context.records } };
  });
}

const sentTogetherHeadline = (count: number) =>
  `[T3 Code: ${count} queued messages that the user sent together, in the order of the queue. Each one says who wrote it.]`;

/**
 * Several queued messages as the one message a person sends them as, in the order given. A person's
 * own words alone stay as they are; once an agent's are among them, each part says who wrote it.
 * `resultsText` has all the delegated results among them, which make one part.
 */
export function messageSentTogether(
  entries: ReadonlyArray<QueuedAgentMessage>,
  updatedAt: DateTime.Utc,
  resultsText?: string,
): OrchestrationV2ConversationMessage {
  const lead = queuedSendLead(entries).message;
  const results = entries.find(({ message }) => message.delegatedCompletion !== undefined)?.message;
  const messages = withDistinctContext(
    entries.flatMap(({ message }) =>
      message.delegatedCompletion === undefined
        ? [{ ...message, text: stripAttachmentOnlyBootstrapPrompt(message.text) }]
        : message === results
          ? [{ ...message, text: resultsText ?? message.text }]
          : [],
    ),
  );
  const first = messages[0]!;
  const own = messages.filter(isOwnMessage);
  const records = [
    ...new Map(
      messages
        .flatMap((message) => message.context?.records ?? [])
        .map((record) => [record.contextId, record] as const),
    ).values(),
  ];
  const plainText = messages
    .map(({ text }) => text)
    .filter((text) => text !== "")
    .join(BATCH_SEPARATOR);
  // The pictures stand as the agent numbers them, so a part can name its files by their places.
  const attachments = attachmentsInPictureOrder(
    messages.flatMap((message) => message.attachments),
    plainText,
    records,
  );
  const placeOf = new Map(attachments.map(({ id }, index) => [id, index + 1]));
  const files = (message: OrchestrationV2ConversationMessage) =>
    batchEntryFileLine(
      message.attachments.map(({ id, name }) => ({ place: placeOf.get(id)!, name })),
    );
  const onlyOwn = own.length === messages.length;
  const sameSender = messages.every((message) => sameAgentSender(message, first));
  return {
    id: lead.id,
    threadId: lead.threadId,
    runId: lead.runId,
    nodeId: lead.nodeId,
    role: "user",
    streaming: false,
    createdBy: own.length > 0 ? "user" : "agent",
    creationSource: lead.creationSource,
    ...(lead.followsThreadSelection === true ? { followsThreadSelection: true as const } : {}),
    ...(sameSender && first.senderThreadId !== undefined
      ? { senderThreadId: first.senderThreadId }
      : {}),
    ...(sameSender && first.linkedSender !== undefined ? { linkedSender: first.linkedSender } : {}),
    ...(sameSender && first.programName !== undefined ? { programName: first.programName } : {}),
    ...(records.length === 0 ? {} : { context: { version: 1 as const, records } }),
    text: onlyOwn
      ? restoreAttachmentOnlyBootstrapPrompt(plainText, attachments.length > 0)
      : [
          sentTogetherHeadline(messages.length),
          ...messages.map(
            (message, index) =>
              `${batchEntryPrefix(index + 1, messages.length, message)}${isOwnMessage(message) ? "the user" : agentSender(message)}.]\n${files(message)}${framedBody(message.text)}`,
          ),
        ].join(BATCH_SEPARATOR),
    attachments,
    ...(onlyOwn ? {} : { batchedMessageCount: messages.length }),
    createdAt: lead.createdAt,
    updatedAt,
  };
}

/** Whether both came from the same agent, here or in a linked environment. */
export function sameAgentSender(
  left: Pick<
    OrchestrationV2ConversationMessage,
    "createdBy" | "senderThreadId" | "linkedSender" | "programName"
  >,
  right: Pick<
    OrchestrationV2ConversationMessage,
    "createdBy" | "senderThreadId" | "linkedSender" | "programName"
  >,
): boolean {
  return (
    left.createdBy === "agent" &&
    right.createdBy === "agent" &&
    left.senderThreadId === right.senderThreadId &&
    left.programName === right.programName &&
    left.linkedSender?.environmentId === right.linkedSender?.environmentId &&
    left.linkedSender?.threadId === right.linkedSender?.threadId
  );
}

/** A `later` message that its sender's newer ones passed, with the time that puts it in order. */
export function overtakenAgentMessage(
  message: OrchestrationV2ConversationMessage,
  updatedAt: DateTime.Utc,
): OrchestrationV2ConversationMessage {
  return {
    ...message,
    text: `[T3 Code: sent ${DateTime.formatIso(message.createdAt)}, before newer messages you already have, by ${agentSender(message)}.]\n${framedBody(message.text)}`,
    batchedMessageCount: 1,
    updatedAt,
  };
}

/** The delegated tasks whose results a batch carries. */
export function batchedTaskIds(batch: ReadonlyArray<QueuedAgentMessage>): ReadonlyArray<NodeId> {
  return batch.flatMap(({ message }) => message.delegatedCompletion?.taskIds ?? []);
}

/**
 * The first message carrying the whole batch; a sender stays only when every message has it.
 * `wakes` has the text for all its delegated results, which make one entry, and the notification
 * the timeline shows for a batch of nothing but T3 Code's own wakes.
 */
export function batchedAgentMessage(
  batch: ReadonlyArray<QueuedAgentMessage>,
  updatedAt: DateTime.Utc,
  wakes?: { readonly resultsText: string; readonly notification: OrchestrationV2Notification },
): OrchestrationV2ConversationMessage {
  const { notification, ...head } = batch[0]!.message;
  const everyMessage = batch.map((entry) => entry.message);
  const results = everyMessage.find((message) => message.delegatedCompletion !== undefined);
  const messages = everyMessage
    .flatMap((message) =>
      message.delegatedCompletion === undefined
        ? [message]
        : message === results
          ? [{ ...message, text: wakes?.resultsText ?? message.text }]
          : [],
    )
    .toSorted((left, right) => DateTime.Order(left.createdAt, right.createdAt));
  const sameSender = messages.every(
    (message) =>
      message.senderThreadId === head.senderThreadId &&
      message.programName === head.programName &&
      message.linkedSender?.threadId === head.linkedSender?.threadId &&
      message.linkedSender?.environmentId === head.linkedSender?.environmentId,
  );
  const { senderThreadId, linkedSender, programName, ...rest } = head;
  return {
    ...rest,
    ...(sameSender && senderThreadId !== undefined ? { senderThreadId } : {}),
    ...(sameSender && linkedSender !== undefined ? { linkedSender } : {}),
    ...(sameSender && programName !== undefined ? { programName } : {}),
    ...(wakes !== undefined && everyMessage.every(isServerWake)
      ? { notification: wakes.notification }
      : {}),
    text: messages.length === 1 ? messages[0]!.text : batchedAgentMessagesText(messages),
    attachments: messages.flatMap((message) => message.attachments),
    batchedMessageCount: messages.length,
    ...(notification?.sourceRunId === undefined
      ? {}
      : { batchedSourceRunId: notification.sourceRunId }),
    updatedAt,
  };
}
