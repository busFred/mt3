import { closestCenter, DndContext, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  deriveThreadQueueWorkflowState,
  queuedSendChoices,
} from "@t3tools/client-runtime/state/thread-workflows";
import {
  assistantCitationsToPlainText,
  collectAssistantCitations,
} from "@t3tools/shared/assistantCitations";
import {
  collectComposerModelMentions,
  modelMentionsAsSlugs,
} from "@t3tools/client-runtime/composer-model-mentions";
import { isSlashCommand } from "@t3tools/shared/composerTrigger";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import type { QuestionItem } from "@t3tools/client-runtime/work-log/user-input";
import {
  type AnsweredCard,
  answeredCard,
  answeredCardOfMessage,
  answerTextToShow,
  answeredQuestionText,
  answerMessageId,
  isAnswerMessageId,
} from "@t3tools/shared/agentText";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import {
  type EnvironmentId,
  type MessageId,
  RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment as ContractChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { KeybindingShortcut } from "@t3tools/contracts/keybindings";
import { parseGoalCommand, type QueuedSendChoice } from "@t3tools/contracts/orchestrationV2";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import { Link } from "@tanstack/react-router";
import {
  BotIcon,
  Clock3Icon,
  GripVerticalIcon,
  PencilIcon,
  XIcon,
  ImageIcon,
  MessageCircleQuestionIcon,
  SendHorizontalIcon,
  SquareArrowOutUpRightIcon,
  UserRoundIcon,
} from "lucide-react";
import * as DateTime from "effect/DateTime";
import { msg, T, useGT, useMessages, plural, part } from "gt-react";
import { errorDisplayMessage, thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import { messageSenderReference, threadReferenceRef } from "@t3tools/client-runtime/thread-origin";
import { cn } from "~/lib/utils";
import { WindowPointerSensor } from "~/lib/windowPointerSensor";
import { markdownProseDirection } from "~/textDirection";
import { trimMessageText } from "@t3tools/shared/model";
import * as Schema from "effect/Schema";
import { useStableCallback } from "../../hooks/useStableCallback";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironment } from "../../state/environments";
import { useAssetUrls } from "../../assets/assetUrls";
import { threadEnvironment } from "../../state/threads";
import { useQuietThreadProjection } from "../../state/entities";
import { useThreadTitle } from "../../state/threadTitles";
import { useAtomCommand } from "../../state/use-atom-command";
import { isImageAttachment, type ChatImageAttachment, type ChatMessage } from "../../types";
import { formatShortcutLabel } from "../../keybindings";
import { Button, InlineButton } from "../ui/button";
import { toastManager } from "../ui/toast";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { AssistantCitationChip } from "./AssistantCitationChip";
import { ModelMentionChip } from "./ModelMentionChip";
import { TimelineRowTimestamp } from "./TimelineRowParts";
import { useScheduledTaskTitle } from "./TimelineUserMessageRow";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "./ExpandedImagePreview";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { type DateTimeFormat, formatUpcomingTimestamp } from "../../timestampFormat";
import { ComposerBanner } from "./ComposerBanner";
import { registerQueueSender } from "./queueSender";
import { SendQueueTogether } from "./SendQueueTogether";
import { SecondClickHint, useSecondClick } from "./SecondClick";
import { markdownPlainText } from "./timelineMinimapItems";
import { hoverPreviewProps } from "../media/hoverPreview";

export interface EditQueuedRunRequest {
  readonly runId: RunId;
  readonly messageId: MessageId;
  readonly text: string;
  readonly attachments: ReadonlyArray<ContractChatAttachment>;
}

export interface QueuedRunsControlHandle {
  steerNext: (repeat: boolean) => boolean;
  editLatest: (repeat: boolean) => boolean;
  sendAll: (repeat: boolean) => boolean;
}

export const QUEUED_LIST_OPEN_STORAGE_KEY = "t3code:queued-list-open:v1";

const queueOrder = (queued: ReadonlyArray<{ readonly run: { readonly id: RunId } }>) =>
  queued.map(({ run }) => run.id).join();

type ThreadQueueProjection = Parameters<typeof deriveThreadQueueWorkflowState>[0];

function queuedImageResources(projection: ThreadQueueProjection | undefined) {
  if (!projection) return [];
  return deriveThreadQueueWorkflowState(projection).queuedRuns.flatMap(({ attachments }) =>
    attachments.flatMap((attachment) =>
      isImageAttachment(attachment)
        ? [{ _tag: "attachment" as const, attachmentId: attachment.id }]
        : [],
    ),
  );
}

/** Each question with its answer behind it. */
const queuedAnswerText = ({ questions }: AnsweredCard): string =>
  questions
    .map((question) => {
      const answer = answeredQuestionText(question).replace(/\s+/g, " ").trim();
      const asked = markdownPlainText(question.question);
      return answer === "" ? asked : `${asked}${/[?!.:]$/.test(asked) ? "" : ":"} ${answer}`;
    })
    .join("\n");

function firstLine(text: string): string {
  return (
    assistantCitationsToPlainText(text)
      .split(/\r?\n/)
      .find((line) => line.trim())
      ?.trim()
      // Mentioned macOS paths can be NFD; compose them like the chips in the body.
      .normalize("NFC") ?? ""
  );
}

/**
 * The thread's queued messages, folded into one card above the composer. Without a composer
 * (a provider subagent's thread) the card stands detached at the end of the timeline.
 */
export function QueuedRunsControl({
  ref,
  placement = "composer",
  ...props
}: {
  readonly ref?: Ref<QueuedRunsControlHandle>;
  readonly placement?: "composer" | "timeline";
  readonly canOperateThread: boolean;
  readonly steerShortcut?: KeybindingShortcut | null;
  readonly editShortcutLabel?: string | null;
  readonly sendAllShortcutLabel?: string | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly optimisticMessages: ReadonlyArray<
    Pick<ChatMessage, "id" | "inputIntent" | "text" | "attachments">
  >;
  readonly editingRunId: RunId | null;
  readonly isSavingEdit?: boolean;
  /** The open edit no longer keeps its message back. */
  readonly editHoldEnded?: boolean;
  /** This run's hold began or ended here, and the thread still reports the state before. */
  readonly settlingHoldRunId?: RunId | null;
  /** Set while something else holds the composer, such as an open question. */
  readonly workspaceMissing?: boolean;
  readonly editBlockedReason: string | null;
  readonly onEditQueuedRun: (request: EditQueuedRunRequest) => void;
  readonly onCancelEdit: () => void;
  readonly onOpenAnswer: (card: AnsweredCard) => void;
  /** Opens the answer's question again with what was answered, once `cancel` took it out. */
  readonly onTakeAnswerBack: (
    card: AnsweredCard,
    cancel: () => Promise<{ readonly _tag: string }>,
  ) => Promise<void>;
  readonly timestampFormat: DateTimeFormat;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const steerShortcutLabel = props.steerShortcut ? formatShortcutLabel(props.steerShortcut) : null;
  const projection = useQuietThreadProjection(
    scopeThreadRef(props.environmentId, props.threadId),
  )?.projection;
  const promote = useAtomCommand(threadEnvironment.promoteQueuedRun);
  const resume = useAtomCommand(threadEnvironment.resumeThreadQueue);
  const cancel = useAtomCommand(threadEnvironment.cancelQueuedRun);
  const sendTogether = useAtomCommand(threadEnvironment.sendQueueTogether);
  const reorder = useAtomCommand(threadEnvironment.reorderQueuedRun);
  const hold = useAtomCommand(threadEnvironment.holdQueuedRunForEdit);
  const [open, setOpen] = useLocalStorage(QUEUED_LIST_OPEN_STORAGE_KEY, false, Schema.Boolean);
  const queueListId = useId();
  const [busyRunId, setBusyRunId] = useState<RunId | "together" | null>(null);
  // The order a move asks for, shown until the thread reports another one than before it.
  const [moved, setMoved] = useState<{
    readonly from: string;
    readonly order: ReadonlyArray<RunId>;
  } | null>(null);
  const sensors = useSensors(
    useSensor(WindowPointerSensor, { activationConstraint: { distance: 4 } }),
  );
  const steerInFlightRef = useRef(false);
  // Run-only acknowledgements can resurrect pending rows after cancellation or startup.
  const acknowledgedMessageIds = new Set((projection?.messages ?? []).map((message) => message.id));
  const queuedImageAttachmentResources = queuedImageResources(projection);
  const queuedImageAttachmentUrls = useAssetUrls(
    props.environmentId,
    queuedImageAttachmentResources,
  );
  const workflow = projection ? deriveThreadQueueWorkflowState(projection, messages) : null;
  const serverQueue = workflow?.queuedRuns ?? [];
  // The server's own order has the last word once it changed, also when it changes back later.
  if (moved !== null && moved.from !== queueOrder(serverQueue)) setMoved(null);
  const queued =
    moved !== null && moved.from === queueOrder(serverQueue)
      ? moved.order.flatMap((id) => serverQueue.find(({ run }) => run.id === id) ?? [])
      : serverQueue;
  const activeRun = workflow?.activeRun ?? null;
  const canSendRun = (startsOwnTurn: boolean, stopBlocksPromotion = false) =>
    !props.workspaceMissing &&
    (workflow?.canSendNow === true ||
      (workflow?.canPromoteToSteer === true &&
        !stopBlocksPromotion &&
        (!startsOwnTurn || workflow.promoteSkipsCompaction === true)));
  const canSendTogether = canSendRun(
    false,
    queued.some(({ stopBlocksPromotion }) => stopBlocksPromotion),
  );
  const takesTogether = useAtomValue(
    environmentPresentations.serverConfigsAtom,
    (configs) =>
      configs.get(props.environmentId)?.environment.capabilities.queueSendTogether === true,
  );
  const sendChoices = takesTogether && props.canOperateThread ? queuedSendChoices(queued) : [];
  const queuedImageUrlById = new Map(
    queuedImageAttachmentUrls.flatMap((url, index) => {
      const resource = queuedImageAttachmentResources[index];
      return url && resource ? [[resource.attachmentId, url] as const] : [];
    }),
  );
  const optimisticQueued = props.optimisticMessages.filter(
    (message) => message.inputIntent === "queued_turn" && !acknowledgedMessageIds.has(message.id),
  );
  const items = [
    ...queued.map(({ run, text, attachments, context, message }, serverIndex) => {
      const card = projection?.turnItems.find(
        (item): item is QuestionItem =>
          item.type === "user_input_request" && answerMessageId(item) === run.userMessageId,
      );
      const sent = { id: run.userMessageId, text };
      const says = answeredCardOfMessage(sent, card);
      return {
        key: run.id,
        message,
        runId: run.id,
        messageId: run.userMessageId,
        startsOwnTurn: queued[serverIndex]!.startsOwnTurn,
        stopBlocksPromotion: queued[serverIndex]!.stopBlocksPromotion,
        editHold: run.id === props.settlingHoldRunId ? null : queued[serverIndex]!.editHold,
        serverIndex,
        text,
        shownText: says === null ? answerTextToShow(sent) : queuedAnswerText(says),
        // The question opens and comes back also when an agent has put other words in its answer.
        answered: says ?? (card === undefined ? null : answeredCard(card)),
        // A guest's message keeps the guest's words; the owner can cancel it, not rewrite it.
        editable: context?.guest === undefined,
        attachments,
        fileCount: attachments.filter((attachment) => !isImageAttachment(attachment)).length,
        thumbnails: attachments.filter(isImageAttachment).map<ChatImageAttachment>((attachment) => {
          const previewUrl = queuedImageUrlById.get(attachment.id);
          return {
            ...attachment,
            type: "image",
            ...(previewUrl ? { previewUrl } : {}),
          };
        }),
        pending: false,
      };
    }),
    ...optimisticQueued.map((message) => ({
      key: message.id,
      message: undefined,
      runId: null,
      messageId: null,
      startsOwnTurn: false,
      stopBlocksPromotion: false,
      editHold: null,
      serverIndex: null,
      text: message.text,
      shownText: message.text,
      answered: null,
      editable: true,
      attachments: [] as ReadonlyArray<ContractChatAttachment>,
      fileCount: (message.attachments ?? []).filter((attachment) => !isImageAttachment(attachment))
        .length,
      thumbnails: (message.attachments ?? []).filter(isImageAttachment),
      pending: true,
    })),
  ];

  const reportSendFailure = (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
    const error = squashAtomCommandFailure(result);
    toastManager.add({
      type: "error",
      title: messages(msg("Could not send queued message")),
      description:
        error instanceof Error
          ? (thrownErrorMessage(error, messages) ?? error.message)
          : messages(msg("An error occurred.")),
    });
  };

  const sendQueueTogether = async (choice: QueuedSendChoice) => {
    if (!canSendTogether || !sendChoices.includes(choice) || steerInFlightRef.current) return;
    steerInFlightRef.current = true;
    setBusyRunId("together");
    const result = await sendTogether({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, choice },
    });
    steerInFlightRef.current = false;
    setBusyRunId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) reportSendFailure(result);
  };
  const readSendChoices = useStableCallback(() => (canSendTogether ? sendChoices : []));
  const sendQueueTogetherStable = useStableCallback(
    (choice: QueuedSendChoice) => void sendQueueTogether(choice),
  );
  const threadKey = scopedThreadKey(scopeThreadRef(props.environmentId, props.threadId));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- offers this queue to the command palette, which lives outside it
  useEffect(
    () =>
      registerQueueSender(threadKey, { choices: readSendChoices, send: sendQueueTogetherStable }),
    [threadKey, readSendChoices, sendQueueTogetherStable],
  );

  const sendQueuedMessage = async (queuedRunId: RunId) => {
    const startsOwnTurn = queued.some(
      (entry) => entry.run.id === queuedRunId && entry.startsOwnTurn,
    );
    if (!canSendRun(startsOwnTurn) || steerInFlightRef.current) return;
    steerInFlightRef.current = true;
    setBusyRunId(queuedRunId);
    const result = workflow?.canSendNow
      ? await resume({
          environmentId: props.environmentId,
          input: { threadId: props.threadId, runId: queuedRunId },
        })
      : activeRun !== null
        ? await promote({
            environmentId: props.environmentId,
            input: { threadId: props.threadId, queuedRunId, targetRunId: activeRun.id },
          })
        : null;
    steerInFlightRef.current = false;
    setBusyRunId(null);
    if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) reportSendFailure(result);
  };

  useImperativeHandle(ref, () => ({
    steerNext(repeat) {
      const next = queued[0];
      if (!next) return optimisticQueued.length > 0;
      // Keep the chord whenever a queued head exists, even if blocked or being edited,
      // so it cannot fall through to submit the composer draft or insert a line break.
      if (
        next.run.id === props.editingRunId ||
        next.editHold === "edited" ||
        !canSendRun(next.startsOwnTurn, next.stopBlocksPromotion)
      ) {
        return true;
      }
      if (!repeat && busyRunId === null) void sendQueuedMessage(next.run.id);
      return true;
    },
    sendAll(repeat) {
      if (sendChoices.length === 0) return false;
      if (!repeat) void sendQueueTogether("all");
      return true;
    },
    // Leave the key to caret navigation while editing.
    editLatest(repeat) {
      const latest = queued.at(-1);
      if (
        !latest ||
        latest.context?.guest !== undefined ||
        isAnswerMessageId(latest.run.userMessageId) ||
        latest.editHold === "edited" ||
        props.editingRunId !== null ||
        props.isSavingEdit === true ||
        props.editBlockedReason !== null ||
        busyRunId !== null
      ) {
        return false;
      }
      if (!repeat) {
        setOpen(true);
        props.onEditQueuedRun({
          runId: latest.run.id,
          messageId: latest.run.userMessageId,
          text: latest.text,
          attachments: latest.attachments,
        });
      }
      return true;
    },
  }));

  if (items.length === 0) return null;

  const remove = async (runId: RunId, answered: AnsweredCard | null) => {
    setBusyRunId(runId);
    const takeOut = () =>
      cancel({ environmentId: props.environmentId, input: { threadId: props.threadId, runId } });
    await (answered === null ? takeOut() : props.onTakeAnswerBack(answered, takeOut));
    setBusyRunId(null);
  };

  const stopEditing = async (runId: RunId) => {
    setBusyRunId(runId);
    await hold({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, runId, held: false },
    });
    setBusyRunId(null);
  };

  const moveTo = async (runId: RunId, to: number) => {
    const from = queued.findIndex(({ run }) => run.id === runId);
    if (from === -1 || to < 0 || to >= queued.length || to === from || busyRunId !== null) return;
    const order = arrayMove(
      queued.map(({ run }) => run.id),
      from,
      to,
    );
    const beforeRunId = order[to + 1] ?? null;
    setBusyRunId(runId);
    setMoved({ from: queueOrder(serverQueue), order });
    const result = await reorder({
      environmentId: props.environmentId,
      input: { threadId: props.threadId, runId, beforeRunId },
    });
    setBusyRunId(null);
    if (result._tag !== "Failure") return;
    setMoved(null);
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title:
          errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
          messages(msg("An error occurred.")),
      });
    }
  };

  type QueueItem = (typeof items)[number];

  const previewTextOf = (item: QueueItem) =>
    isAttachmentOnlyBootstrapPrompt(item.text)
      ? ""
      : trimMessageText(
          composerFileLinksToPlainText(
            replaceComposerContextReferences(item.shownText, (reference) => reference.label),
          ),
        );

  const isEditingItem = (item: QueueItem) =>
    item.runId !== null && item.runId === props.editingRunId;

  const sendNowButton = (item: QueueItem) => {
    const canSend = canSendRun(item.startsOwnTurn, item.stopBlocksPromotion);
    // The server decides on the agent's text, and a goal command can stop the turn.
    const sentText = { text: item.message?.text ?? item.text, attachments: item.attachments };
    const movesCommandFirst = isSlashCommand(sentText) && parseGoalCommand(sentText) === null;
    return (
      <SharedTooltipTrigger
        render={<span className="flex shrink-0" />}
        label={
          !canSend
            ? gt`Can't be sent right now`
            : item.serverIndex === 0 && steerShortcutLabel
              ? workflow?.canSendNow
                ? gt`Start a turn with this message (${{ shortcut: steerShortcutLabel }})`
                : workflow?.promoteSkipsCompaction
                  ? gt`Skip compaction and send this message (${{ shortcut: steerShortcutLabel }})`
                  : movesCommandFirst
                    ? gt`Move this command to the front of the queue (${{ shortcut: steerShortcutLabel }})`
                    : gt`Send into the current turn (${{ shortcut: steerShortcutLabel }})`
              : workflow?.canSendNow
                ? gt`Start a turn with this message`
                : workflow?.promoteSkipsCompaction
                  ? gt`Skip compaction and send this message`
                  : movesCommandFirst
                    ? gt`Move this command to the front of the queue`
                    : gt`Send into the current turn`
        }
      >
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Send now`}
          disabled={!canSend || item.runId === null || busyRunId !== null}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            if (item.runId !== null) void sendQueuedMessage(item.runId);
          }}
        >
          <SendHorizontalIcon />
        </Button>
      </SharedTooltipTrigger>
    );
  };

  const openAnswerButton = (card: AnsweredCard) => (
    <SharedTooltipTrigger
      render={
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt`Open the answered question`}
          onClick={() => props.onOpenAnswer(card)}
        />
      }
      label={<T>Open the answered question</T>}
    >
      <SquareArrowOutUpRightIcon />
    </SharedTooltipTrigger>
  );

  const editButton = (item: QueueItem) => (
    // The span keeps the tooltip, and its reason, on a disabled button.
    <SharedTooltipTrigger
      render={<span className="flex shrink-0" />}
      label={
        props.editBlockedReason ??
        (item.serverIndex === queued.length - 1 && props.editShortcutLabel
          ? gt`Edit in the composer (${{ shortcut: props.editShortcutLabel }})`
          : gt`Edit in the composer`)
      }
    >
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Edit queued message`}
        disabled={
          item.runId === null ||
          !item.editable ||
          busyRunId !== null ||
          props.editBlockedReason !== null
        }
        onClick={() => {
          if (item.runId !== null && item.messageId !== null) {
            // The row says that it is being edited.
            setOpen(true);
            props.onEditQueuedRun({
              runId: item.runId,
              messageId: item.messageId,
              text: item.text,
              attachments: item.attachments,
            });
          }
        }}
      >
        <PencilIcon />
      </Button>
    </SharedTooltipTrigger>
  );

  const messageButtons = (item: QueueItem) => (
    <>
      {sendNowButton(item)}
      {item.answered !== null
        ? openAnswerButton(item.answered)
        : item.messageId !== null && isAnswerMessageId(item.messageId)
          ? null
          : editButton(item)}
      {item.answered === null ? (
        <RemoveQueuedButton
          key={item.key}
          itemKey={item.key}
          disabled={item.runId === null || busyRunId !== null}
          onRemove={() => {
            if (item.runId !== null) void remove(item.runId, null);
          }}
        />
      ) : (
        // One click: the answer comes back whole, or the user is asked first.
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Take the answer back`}
              disabled={item.runId === null || busyRunId !== null}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                if (item.runId !== null) void remove(item.runId, item.answered);
              }}
            />
          }
          label={<T>Take the answer back and open the question</T>}
        >
          <XIcon />
        </SharedTooltipTrigger>
      )}
    </>
  );

  const rowActions = (item: QueueItem) => {
    if (isEditingItem(item)) {
      return (
        <>
          <span className="px-1 text-foreground">
            {props.editHoldEnded === true ? (
              <T>Editing, but it can be sent before you save</T>
            ) : (
              <T>Editing in the composer</T>
            )}
          </span>
          <Button
            size="xs"
            variant="ghost"
            aria-label={gt`Cancel editing queued message`}
            onClick={props.onCancelEdit}
          >
            <T>Cancel</T>
          </Button>
        </>
      );
    }
    if (item.editHold === "edited") {
      return (
        <>
          <span className="px-1 text-muted-foreground">
            <T>Being edited</T>
          </span>
          {props.canOperateThread ? (
            <SharedTooltipTrigger
              render={
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busyRunId !== null}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => {
                    if (item.runId !== null) void stopEditing(item.runId);
                  }}
                />
              }
              label={<T>Edited in another window or device. Stop to send it as it reads here</T>}
            >
              <T>Stop editing</T>
            </SharedTooltipTrigger>
          ) : null}
        </>
      );
    }
    return (
      <>
        {item.editHold === "behind" ? (
          <span className="px-1 text-muted-foreground">
            <T>Waits for the edit above</T>
          </span>
        ) : null}
        {item.pending ? (
          <span className="flex items-center gap-1 px-1 text-muted-foreground">
            <Clock3Icon aria-hidden className="size-3" />
            <T>Saving</T>
          </span>
        ) : null}
        {messageButtons(item)}
      </>
    );
  };

  const countLabel = gt`${plural(
    { count: items.length },
    {
      one: part`${{ count: items.length }} queued`,
      other: part`${{ count: items.length }} queued`,
    },
  )}`;
  const nextToSend = items.find(
    (item) => item.editHold !== "edited" && item.editHold !== "behind" && !isEditingItem(item),
  );
  const next = nextToSend ?? items[0]!;
  const nextPreview = firstLine(modelMentionsAsSlugs(previewTextOf(next)));
  const laterAt = workflow?.laterAt ?? null;
  // Pure: a row's sender title needs a thread subscription, which the folded line avoids.
  const nextSender = next.message ? resolveUserMessagePresentation(next.message) : null;

  const sendAllShortcut = props.sendAllShortcutLabel;
  const sendTogetherWords = !canSendTogether
    ? gt`Can't be sent right now`
    : workflow?.canSendNow
      ? gt`Start a turn with these messages`
      : workflow?.promoteSkipsCompaction
        ? gt`Skip compaction and send these messages`
        : gt`Send these messages into the current turn`;
  const sendTogetherHint = sendAllShortcut
    ? `${sendTogetherWords} (${sendAllShortcut})`
    : sendTogetherWords;

  const card = (
    <ComposerBanner.Root
      role="region"
      aria-label={gt`${plural(
        { count: items.length },
        {
          one: part`${{ count: items.length }} queued message`,
          other: part`${{ count: items.length }} queued messages`,
        },
      )}`}
      data-thread-queue="true"
      data-chat-composer-collapsed-controls="true"
      detached={placement === "timeline"}
      className="flex min-h-0 flex-col after:shrink-0"
    >
      <ComposerBanner.Row
        layout="wrap-narrow"
        className="relative rounded-xl hover:bg-foreground/5"
      >
        <ComposerBanner.LeadingToggle expanded={open} />
        <ComposerBanner.Content>
          <ComposerBanner.LeadingIcon>
            <Clock3Icon />
          </ComposerBanner.LeadingIcon>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? queueListId : undefined}
            className="flex-none cursor-pointer font-medium text-muted-foreground tabular-nums outline-none before:absolute before:inset-0 before:rounded-xl focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-ring"
            // Keep the composer focused; keyboard activation still works.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setOpen(!open)}
          >
            {countLabel}
          </button>
          {open && laterAt === null ? null : (
            <>
              <ComposerBanner.Separator />
              <span className="flex-none text-muted-foreground">
                {laterAt === null ? (
                  nextToSend === undefined ? (
                    <T>Being edited:</T>
                  ) : (
                    <T>Next:</T>
                  )
                ) : (
                  gt`Waiting until ${{
                    time: formatUpcomingTimestamp(
                      DateTime.formatIso(laterAt),
                      props.timestampFormat,
                      undefined,
                      undefined,
                      messages,
                    ),
                  }}`
                )}
              </span>
            </>
          )}
          {open ? null : (
            <>
              <QueuedSenderLabels presentation={nextSender} agentTitle={undefined} />
              <span
                className="min-w-0 truncate text-foreground"
                dir={markdownProseDirection(nextPreview)}
              >
                {nextPreview || (
                  <QueuedAttachmentCount
                    imageCount={next.thumbnails.length}
                    fileCount={next.fileCount}
                  />
                )}
              </span>
            </>
          )}
        </ComposerBanner.Content>
        <ComposerBanner.Actions className="flex-nowrap gap-2">
          {sendChoices.length === 0 ? null : (
            // Not above the first row's remove button.
            <span className={cn("relative z-10 flex", open && "me-7")}>
              <SendQueueTogether
                choices={sendChoices}
                hint={sendTogetherHint}
                disabled={!canSendTogether || busyRunId !== null}
                onSend={(choice) => void sendQueueTogether(choice)}
                environmentId={props.environmentId}
              />
            </span>
          )}
          {open || nextToSend === undefined ? null : (
            <span className="relative z-10 flex items-center gap-1">{messageButtons(next)}</span>
          )}
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
      {open ? (
        <ComposerBanner.Scroll className="max-h-[min(18rem,40dvh)]">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis, restrictToParentElement]}
            onDragEnd={({ active, over }) => {
              if (over === null) return;
              const to = queued.findIndex(({ run }) => run.id === over.id);
              void moveTo(RunId.make(String(active.id)), to);
            }}
          >
            <SortableContext
              items={queued.map(({ run }) => run.id)}
              strategy={verticalListSortingStrategy}
            >
              <ComposerBanner.Children render={<ol id={queueListId} />}>
                {items.map((item, position) => (
                  <QueuedRow
                    key={item.key}
                    id={item.key}
                    onMove={
                      props.canOperateThread &&
                      item.runId !== null &&
                      queued.length > 1 &&
                      item.editHold !== "edited" &&
                      !isEditingItem(item)
                        ? (steps) => void moveTo(item.runId, position + steps)
                        : undefined
                    }
                    environmentId={props.environmentId}
                    message={item.message}
                    isAnswer={item.messageId !== null && isAnswerMessageId(item.messageId)}
                    position={position + 1}
                    total={items.length}
                    previewText={previewTextOf(item)}
                    thumbnails={item.thumbnails}
                    fileCount={item.fileCount}
                    isEditing={isEditingItem(item)}
                    timestampFormat={props.timestampFormat}
                    onOpenThread={props.onOpenThread}
                    onImageExpand={props.onImageExpand}
                  >
                    {rowActions(item)}
                  </QueuedRow>
                ))}
              </ComposerBanner.Children>
            </SortableContext>
          </DndContext>
        </ComposerBanner.Scroll>
      ) : null}
      <span className="sr-only" aria-live="polite">
        {countLabel}
      </span>
    </ComposerBanner.Root>
  );

  return placement === "timeline" ? (
    <div className="chat-content-lane pb-4">{card}</div>
  ) : (
    <ComposerBanner.Attachment>{card}</ComposerBanner.Attachment>
  );
}

function RemoveQueuedButton(props: {
  readonly itemKey: string;
  readonly disabled: boolean;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const second = useSecondClick(props.itemKey, props.onRemove);
  return (
    <>
      <SharedTooltipTrigger
        disabled={second.armed || undefined}
        render={
          <Button
            size="icon-xs"
            variant={second.armed ? "harm-armed" : second.asks ? "harm" : "ghost-muted"}
            aria-label={gt`Remove queued message`}
            disabled={props.disabled}
            onPointerDown={(event) => event.preventDefault()}
            {...second.buttonProps}
          />
        }
        label={<T>Remove from queue</T>}
      >
        <XIcon />
      </SharedTooltipTrigger>
      <SecondClickHint second={second}>
        {gt`Not removed. Click again to remove this message.`}
      </SecondClickHint>
    </>
  );
}

function QueuedAttachmentCount({
  imageCount,
  fileCount,
}: {
  readonly imageCount: number;
  readonly fileCount: number;
}) {
  const gt = useGT();
  const count = imageCount + fileCount;
  if (count === 0) return null;
  return (
    <span className="text-muted-foreground">
      {fileCount === 0
        ? gt`${plural({ count }, { one: part`${{ count }} image`, other: part`${{ count }} images` })}`
        : imageCount === 0
          ? gt`${plural({ count }, { one: part`${{ count }} file`, other: part`${{ count }} files` })}`
          : gt`${plural(
              { count },
              { one: part`${{ count }} attachment`, other: part`${{ count }} attachments` },
            )}`}
    </span>
  );
}

type QueuedRunMessage = NonNullable<ThreadQueueProjection["messages"][number]>;

function QueuedMessageText(props: {
  readonly text: string;
  readonly environmentId: EnvironmentId;
}) {
  const { text } = props;
  const chips: Array<{ start: number; end: number; node: ReactNode }> = [];
  for (const { citation, start, end } of collectAssistantCitations(text)) {
    chips.push({ start, end, node: <AssistantCitationChip key={start} citation={citation} /> });
  }
  for (const mention of collectComposerModelMentions(text)) {
    chips.push({
      start: mention.start,
      end: mention.end,
      node: (
        <ModelMentionChip
          key={mention.start}
          environmentId={props.environmentId}
          instanceId={mention.instanceId}
          model={mention.model}
          source={mention.source}
        />
      ),
    });
  }
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const chip of chips.toSorted((left, right) => left.start - right.start)) {
    if (chip.start < cursor) continue;
    parts.push(text.slice(cursor, chip.start), chip.node);
    cursor = chip.end;
  }
  parts.push(text.slice(cursor));
  const prose = parts.filter((part) => typeof part === "string").join(" ");
  return (
    <p className="whitespace-pre-wrap wrap-anywhere" dir={markdownProseDirection(prose)}>
      {parts}
    </p>
  );
}

/** Who sent a queued message, when it was not the user. */
function QueuedSenderLabels({
  presentation,
  agentTitle,
}: {
  readonly presentation: ReturnType<typeof resolveUserMessagePresentation> | null;
  /** The sending thread's title, when the caller has it. */
  readonly agentTitle: string | undefined;
}) {
  const gt = useGT();
  const attribution = presentation?.attribution ?? null;
  const sender =
    attribution === "automation"
      ? { label: gt`Automation`, fit: true }
      : attribution === "agent"
        ? {
            label:
              agentTitle ||
              gt({ context: "fallback name of the agent that sent a message" })`Agent`,
            fit: !agentTitle,
          }
        : attribution === "t3code"
          ? { label: <T>Sent by T3 Code</T>, fit: true }
          : null;
  return (
    <>
      {sender ? (
        <span
          className={cn(
            "flex-none rounded-full border border-border px-1.5 text-2xs/4 text-muted-foreground",
            !sender.fit && "max-w-1/3 truncate",
          )}
        >
          {sender.label}
        </span>
      ) : null}
      {presentation?.guestName === undefined ? null : (
        <span className="max-w-1/3 flex-none truncate rounded-full border border-guest/50 px-1.5 text-2xs/4 text-guest-foreground">
          {presentation.guestName}
          <span className="sr-only">
            {" "}
            {gt({ context: "marks the sender of a message as a guest" })`(guest)`}
          </span>
        </span>
      )}
    </>
  );
}

/**
 * What a queued message is: one a person wrote, their answer to a question, or a machine's. The
 * labels beside it name others.
 */
function QueuedAuthorIcon({
  attribution,
  isAnswer,
}: {
  readonly isAnswer: boolean;
  readonly attribution: ReturnType<typeof resolveUserMessagePresentation>["attribution"];
}) {
  const gt = useGT();
  const [Icon, hint] =
    isAnswer && (attribution === null || attribution === "guest")
      ? ([MessageCircleQuestionIcon, gt`Answer to a question`] as const)
      : attribution === null
        ? ([UserRoundIcon, gt`Written by you`] as const)
        : attribution === "guest"
          ? ([UserRoundIcon, gt`Written by a guest`] as const)
          : attribution === "agent"
            ? ([BotIcon, gt`Written by an agent`] as const)
            : attribution === "automation"
              ? ([BotIcon, gt`Sent by an automation`] as const)
              : ([BotIcon, gt`Sent by T3 Code`] as const);
  return (
    <SharedTooltipTrigger
      render={
        <span
          role="img"
          aria-label={hint}
          className="relative z-10 flex flex-none text-muted-foreground [&>svg]:size-3.5"
        />
      }
      label={hint}
    >
      <Icon aria-hidden />
    </SharedTooltipTrigger>
  );
}

/** One queued message: a line that opens in place to its full text, images and sender. */
function QueuedRow(props: {
  readonly id: string;
  /** Moves the message by so many places; missing on one that cannot move, which has no grip. */
  readonly onMove: ((steps: -1 | 1) => void) | undefined;
  readonly environmentId: EnvironmentId;
  readonly message: QueuedRunMessage | undefined;
  readonly isAnswer: boolean;
  readonly position: number;
  readonly total: number;
  readonly previewText: string;
  readonly thumbnails: ReadonlyArray<ChatImageAttachment>;
  readonly fileCount: number;
  readonly isEditing: boolean;
  readonly timestampFormat: DateTimeFormat;
  readonly onOpenThread: (threadId: ThreadId, environmentId?: EnvironmentId) => void;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const bodyId = useId();
  const [expanded, setExpanded] = useState(false);
  const { onMove } = props;
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({
      id: props.id,
      disabled: { draggable: onMove === undefined, droppable: props.message === undefined },
    });
  const presentation = props.message ? resolveUserMessagePresentation(props.message) : null;
  const attribution = presentation?.attribution ?? null;
  const scheduledTaskId = presentation?.scheduledTaskId;
  const sender =
    attribution === "agent" && props.message ? messageSenderReference(props.message) : null;
  const senderRef = sender === null ? null : threadReferenceRef(sender, props.environmentId);
  const taskTitle = useScheduledTaskTitle(props.environmentId, scheduledTaskId);
  const threadTitle = useThreadTitle(senderRef, props.environmentId);
  const senderTitle = props.message?.programName ?? (threadTitle || sender?.title?.trim());
  const linkedSenderEnvironment = useEnvironment(
    props.message?.linkedSender?.environmentId ?? null,
  );
  const line =
    attribution === "automation"
      ? (taskTitle ?? firstLine(modelMentionsAsSlugs(props.previewText)))
      : firstLine(modelMentionsAsSlugs(props.previewText));
  const canOpenSenderThread =
    attribution === "agent" &&
    senderRef !== null &&
    // Only an environment this client is connected to can open the sender's thread there.
    (props.message?.linkedSender === undefined || linkedSenderEnvironment !== null);

  return (
    <li
      ref={setNodeRef}
      style={{ transform: DndCSS.Translate.toString(transform), transition }}
      className={cn(isDragging && "relative z-20 rounded-lg bg-background shadow-sm")}
      aria-label={gt`Queued message ${{ position: props.position }} of ${{ total: props.total }}, not sent`}
      aria-posinset={props.position}
      aria-setsize={props.total}
      aria-current={props.isEditing ? "true" : undefined}
    >
      <ComposerBanner.Row
        layout="wrap-narrow"
        className={cn(
          "relative rounded-lg hover:bg-foreground/5",
          props.isEditing && "ring-1 ring-primary/60 ring-inset",
        )}
      >
        <ComposerBanner.Icon aria-hidden={undefined} className="relative z-10">
          {onMove ? (
            <SharedTooltipTrigger
              render={
                <Button
                  ref={setActivatorNodeRef}
                  size="icon-micro"
                  variant="ghost-muted"
                  className="touch-none"
                  aria-label={gt`Move queued message ${{ position: props.position }} of ${{ total: props.total }}`}
                  onPointerDown={(event) => {
                    // The sensor ignores a press that something has already claimed.
                    listeners?.onPointerDown?.(event);
                    event.preventDefault();
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    event.preventDefault();
                    onMove(event.key === "ArrowUp" ? -1 : 1);
                  }}
                />
              }
              label={<T>Drag to move, or press the up and down arrow keys</T>}
            >
              <GripVerticalIcon aria-hidden />
            </SharedTooltipTrigger>
          ) : null}
        </ComposerBanner.Icon>
        <ComposerBanner.Content>
          <span aria-hidden className="me-0.5 flex-none text-muted-foreground tabular-nums">
            {props.position}
          </span>
          {presentation ? (
            <QueuedAuthorIcon attribution={presentation.attribution} isAnswer={props.isAnswer} />
          ) : null}
          <QueuedSenderLabels presentation={presentation} agentTitle={senderTitle} />
          {props.thumbnails.length > 0 && line ? (
            <ImageIcon aria-hidden className="size-3 flex-none text-muted-foreground" />
          ) : null}
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={expanded ? bodyId : undefined}
            dir={markdownProseDirection(line)}
            className={cn(
              "min-w-0 flex-1 cursor-pointer truncate text-start outline-none before:absolute before:inset-0 before:rounded-lg focus-visible:before:outline-2 focus-visible:before:-outline-offset-2 focus-visible:before:outline-ring",
              props.isEditing || expanded ? "text-muted-foreground" : "text-foreground",
            )}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setExpanded((value) => !value)}
          >
            {line || (
              <QueuedAttachmentCount
                imageCount={props.thumbnails.length}
                fileCount={props.fileCount}
              />
            )}
          </button>
        </ComposerBanner.Content>
        <ComposerBanner.Actions className="relative z-10 flex-nowrap">
          {props.children}
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
      {expanded ? (
        <ComposerBanner.Body
          id={bodyId}
          className="flex max-h-60 flex-col gap-2 overflow-auto pe-2 pt-1 pb-2 text-foreground"
        >
          {props.thumbnails.length > 0 ? (
            <span className="flex flex-wrap items-center gap-1">
              {props.thumbnails.map((thumbnail) => (
                <button
                  key={thumbnail.id}
                  type="button"
                  aria-label={gt`Preview ${{ name: thumbnail.name }}`}
                  disabled={!thumbnail.previewUrl}
                  className="size-8 overflow-hidden rounded-md border border-border/70 bg-background enabled:cursor-zoom-in"
                  {...hoverPreviewProps(thumbnail.previewUrl)}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => {
                    const preview = buildExpandedImagePreview(props.thumbnails, thumbnail.id);
                    if (preview) props.onImageExpand(preview);
                  }}
                >
                  {thumbnail.previewUrl ? (
                    <img
                      src={thumbnail.previewUrl}
                      alt={thumbnail.name}
                      className="size-full object-cover"
                    />
                  ) : (
                    <span aria-label={thumbnail.name} className="block size-full bg-muted/60" />
                  )}
                </button>
              ))}
            </span>
          ) : null}
          {props.previewText ? (
            <QueuedMessageText text={props.previewText} environmentId={props.environmentId} />
          ) : null}
          {props.message ? (
            <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
              {canOpenSenderThread ? (
                <InlineButton
                  tone="muted"
                  onClick={() => props.onOpenThread(senderRef.threadId, senderRef.environmentId)}
                >
                  <T>Open thread</T>
                </InlineButton>
              ) : null}
              {scheduledTaskId ? (
                <InlineButton
                  tone="muted"
                  render={
                    <Link
                      to="/settings/scheduled-tasks"
                      search={{ environmentId: props.environmentId, taskId: scheduledTaskId }}
                    />
                  }
                >
                  <T>Open automation</T>
                </InlineButton>
              ) : null}
              <TimelineRowTimestamp
                createdAt={DateTime.formatIso(props.message.createdAt)}
                timestampFormat={props.timestampFormat}
                alwaysVisible
              />
            </span>
          ) : null}
        </ComposerBanner.Body>
      ) : null}
    </li>
  );
}
