import { EventId, type MessageId, type RunId } from "@t3tools/contracts/baseSchemas";
import {
  isDeliveredProviderTurn,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ExecutionNode,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";

import { withdrawnItem } from "./refusedLimitTry.ts";

type RunUpdate = Extract<OrchestrationV2DomainEvent, { readonly type: "run.updated" }>;

const LEAVES_THE_TURN: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "queued",
  "failed",
  "interrupted",
  "cancelled",
]);

/**
 * Whether the agent has the prompt that `run` carries now. Only the active attempt says so: a refused
 * try leaves its provider turn on an earlier one, and a steer that restarts the turn gives the run
 * another message with its new attempt, so what was joined into the old one stays delivered.
 */
export const agentHasTurn = (
  run: Pick<OrchestrationV2Run, "activeAttemptId">,
  providerTurns: ReadonlyArray<Pick<OrchestrationV2ProviderTurn, "runAttemptId" | "promptDropped">>,
): boolean =>
  providerTurns.some(
    (turn) => turn.runAttemptId === run.activeAttemptId && isDeliveredProviderTurn(turn),
  );

/** The writes that can end a start, each of a run that carried its message itself. */
export const endedStarts = (
  events: ReadonlyArray<OrchestrationV2DomainEvent>,
): ReadonlyArray<RunUpdate> => {
  const left = new Set(
    events.flatMap((event) =>
      // What ends with its thread has no queue to go back to.
      event.type === "thread.archived" ||
      event.type === "thread.deleted" ||
      event.type === "thread.settled"
        ? [event.threadId]
        : [],
    ),
  );
  const last = new Map<RunId, RunUpdate>();
  for (const event of events) {
    if (event.type === "run.updated") last.set(event.payload.id, event);
  }
  return [...last.values()].filter(
    ({ threadId, payload }) =>
      !left.has(threadId) &&
      payload.batchedIntoRunId === undefined &&
      LEAVES_THE_TURN.has(payload.status),
  );
};

/** Rows that a batch is about to write, over those already stored. */
export function withWritten<Row extends { readonly id: string }>(
  stored: ReadonlyArray<Row>,
  written: ReadonlyArray<Row>,
): ReadonlyArray<Row> {
  const byId = new Map(stored.map((row) => [row.id, row]));
  for (const row of written) byId.set(row.id, row);
  return [...byId.values()];
}

const queueOrder = (left: OrchestrationV2Run, right: OrchestrationV2Run) =>
  (left.queuePosition ?? left.ordinal) - (right.queuePosition ?? right.ordinal) ||
  left.ordinal - right.ordinal;

/** Every queued run of a thread, as `joinedFrom` keeps them. */
export const queuedRunIds = (runs: ReadonlyArray<OrchestrationV2Run>): ReadonlyArray<RunId> =>
  runs
    .filter((run) => run.status === "queued")
    .toSorted(queueOrder)
    .map((run) => run.id);

/** `returning` at their old places among what waits now; what came since stays behind them. */
function inOldPlaces(
  before: ReadonlyArray<RunId>,
  waiting: ReadonlyArray<OrchestrationV2Run>,
  returning: ReadonlyArray<OrchestrationV2Run>,
): ReadonlyArray<OrchestrationV2Run> {
  const queue = waiting.toSorted(queueOrder);
  const byId = new Map(returning.map((run) => [run.id, run]));
  for (const [index, id] of [...before.entries()].reverse()) {
    const run = byId.get(id);
    if (run === undefined) continue;
    const indexOf = (other: RunId) => queue.findIndex((candidate) => candidate.id === other);
    const next = before
      .slice(index + 1)
      .map(indexOf)
      .find((place) => place !== -1);
    const previous = before
      .slice(0, index)
      .map(indexOf)
      .findLast((place) => place !== -1);
    queue.splice(next ?? (previous === undefined ? 0 : previous + 1), 0, run);
  }
  return queue;
}

/**
 * Takes back what a start joined when it ended before the agent had the turn: each message is a row
 * of its own again, at its old place, with its own words, author and delivery. Nothing else has to
 * know that a start joined them. A run that failed or was stopped keeps its own message, as it
 * would have without the others. `rows` are what the thread holds once `ended` is written.
 */
export function joinUndoEvents(input: {
  readonly ended: RunUpdate;
  readonly message: OrchestrationV2ConversationMessage;
  readonly promptItem: OrchestrationV2TurnItem | undefined;
  readonly rows: {
    readonly runs: ReadonlyArray<OrchestrationV2Run>;
    readonly attempts: ReadonlyArray<OrchestrationV2RunAttempt>;
    readonly nodes: ReadonlyArray<OrchestrationV2ExecutionNode>;
    readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
    readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  };
}): ReadonlyArray<OrchestrationV2DomainEvent> {
  const { ended, message, promptItem, rows } = input;
  const { joinedFrom, batchedMessageCount: _count, context: _context, ...kept } = message;
  if (joinedFrom === undefined) return [];
  const carrier = ended.payload;
  const now = ended.occurredAt;
  const messages = new Map<MessageId, OrchestrationV2ConversationMessage>(
    rows.messages.map((row) => [row.id, row]),
  );
  const returning = rows.runs.flatMap((run): ReadonlyArray<OrchestrationV2Run> => {
    if (run.id === carrier.id) return carrier.status === "queued" ? [carrier] : [];
    if (run.batchedIntoRunId !== carrier.id) return [];
    const taskIds = messages.get(run.userMessageId)?.delegatedCompletion?.taskIds;
    // Stop, or the agent itself, settled these results in the meantime.
    if (
      taskIds !== undefined &&
      !rows.subagents.some(
        (task) => taskIds.includes(task.id) && task.completionDelivery?.state === "claimed",
      )
    )
      return [];
    const { batchedIntoRunId: _batchedIntoRunId, ...row } = run;
    return [{ ...row, status: "queued", completedAt: null }];
  });
  const returned = new Set(returning.map((run) => run.id));
  const stored = new Map(rows.runs.map((run) => [run.id, run]));
  const queue = inOldPlaces(
    joinedFrom.queue,
    rows.runs.filter((run) => run.status === "queued" && !returned.has(run.id)),
    returning,
  );

  const own = {
    text: joinedFrom.text,
    attachments: joinedFrom.attachments,
    ...(joinedFrom.context === undefined ? {} : { context: joinedFrom.context }),
  };
  type Body = {
    [Type in OrchestrationV2DomainEvent["type"]]: Pick<
      Extract<OrchestrationV2DomainEvent, { readonly type: Type }>,
      "type" | "payload"
    >;
  }[OrchestrationV2DomainEvent["type"]];
  const bodies: Array<Body & { readonly run: OrchestrationV2Run }> = [
    {
      run: carrier,
      type: "message.updated",
      payload: { ...kept, ...own, updatedAt: now },
    },
  ];
  if (promptItem?.type === "user_message") {
    const { batchedMessageCount: _itemCount, context: _itemContext, ...item } = promptItem;
    bodies.push({
      run: carrier,
      type: "turn-item.updated",
      payload:
        carrier.status === "queued"
          ? withdrawnItem(promptItem, now)
          : { ...item, ...own, updatedAt: now },
    });
  }
  for (const [index, run] of queue.entries()) {
    const queuePosition = index + 1;
    if (!returned.has(run.id) && run.queuePosition === queuePosition) continue;
    bodies.push({ run, type: "run.updated", payload: { ...run, queuePosition } });
    if (!returned.has(run.id) || run.id === carrier.id) continue;
    const attempt = rows.attempts.find((row) => row.id === stored.get(run.id)?.activeAttemptId);
    if (attempt !== undefined)
      bodies.push({
        run,
        type: "run-attempt.updated",
        payload: { ...attempt, status: "pending", completedAt: null },
      });
    const node = rows.nodes.find((row) => row.id === run.rootNodeId);
    if (node !== undefined)
      bodies.push({
        run,
        type: "node.updated",
        payload: { ...node, status: "pending", completedAt: null },
      });
  }
  return bodies.map(
    ({ run, ...body }, index) =>
      ({
        ...body,
        id: EventId.make(`${ended.id}:unjoined:${index}`),
        threadId: run.threadId,
        runId: run.id,
        ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
        providerInstanceId: run.providerInstanceId,
        occurredAt: now,
      }) as OrchestrationV2DomainEvent,
  );
}
