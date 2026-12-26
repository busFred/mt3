import {
  memo,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEventHandler,
  type MouseEventHandler,
  type PointerEventHandler,
  type ReactNode,
  type Ref,
} from "react";
import { msg, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronLeftIcon,
  Minimize2Icon,
  PlayIcon,
  CornerUpRightIcon,
  ListPlusIcon,
} from "lucide-react";
import { useEnvironmentIdentificationMode } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import type { MessageResolver } from "~/i18n/messages";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { cn, isMacPlatform } from "~/lib/utils";
import {
  alternateComposerDispatchAction,
  resolveComposerDispatchMode,
} from "@t3tools/client-runtime/state/composer-dispatch";
import {
  PLAIN_SEND_CLASS,
  PLAIN_SEND_COLORS,
  PLAIN_STOP_CLASS,
  usePlainMessageActions,
} from "./plainMessageActions";
import { useShortcutModifierState } from "../../shortcutModifierState";
import { StageBackdropButtonArt, useSidebarStageBackdropVariant } from "../SidebarStageBackdrop";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

interface PendingActionState {
  questionIndex: number;
  isLastQuestion: boolean;
  canAdvance: boolean;
  isResponding: boolean;
  isComplete: boolean;
  /** The agent goes on without the answer, so it can go out after the turn. */
  canWait?: boolean;
  /** The running turn takes no text, so the answer waits for its end whatever is set. */
  onlyAfterTurn?: boolean;
}

interface ComposerPrimaryActionsProps {
  /** Footer controls (dictation) that always sit right before the primary button. */
  children?: ReactNode;
  compact: boolean;
  canOperateThread: boolean;
  pendingAction: PendingActionState | null;
  isRunning: boolean;
  canInterrupt: boolean;
  runId?: string | null;
  followUpBehavior?: "queue" | "steer";
  canSteer?: boolean;
  alternateShortcutLabel?: string | null;
  stopShortcutLabel?: string | null;
  /** Dictation is running; Send finishes it and submits once the transcript lands. */
  voiceInputActive?: boolean;
  isSendBusy: boolean;
  /** A send is armed and waiting for its attachments to finish preparing or uploading. */
  isSendHeld?: boolean;
  sendDisabledReason: string | null;
  isEnvironmentUnavailable: boolean;
  isPreparingWorktree: boolean;
  hasSendableContent: boolean;
  canResume?: boolean;
  preserveComposerFocusOnPointerDown?: boolean;
  isEditingQueuedMessage?: boolean;
  onSubmitMessage?: MouseEventHandler<HTMLButtonElement>;
  onResume?: () => void;
  onPreviousPendingQuestion: () => void;
  onInterrupt: () => void;
  stopRef?: Ref<ComposerStopHandle | null>;
  compactBeforeSendTokens?: number | null;
  hideCompactToggle?: boolean;
  keepFullHistory?: boolean;
  onToggleKeepFullHistory?: () => void;
}

const formatPendingPrimaryActionLabel = (
  input: {
    compact: boolean;
    isLastQuestion: boolean;
    isResponding: boolean;
    questionIndex: number;
  },
  resolve: MessageResolver,
) => {
  if (input.isResponding) {
    return resolve(msg("Submitting..."));
  }
  if (input.compact) {
    return input.isLastQuestion
      ? resolve(msg({ context: "verb, submits answers" })`Submit`)
      : resolve(msg({ context: "button that goes to the next question" })`Next`);
  }
  if (!input.isLastQuestion) {
    return resolve(msg("Next question"));
  }
  return input.questionIndex > 0 ? resolve(msg("Submit answers")) : resolve(msg("Submit answer"));
};

const STOP_PENDING_MAX_MS = 10_000;
const ESCAPE_CONFIRM_MS = 2_000;

const messageActionPillClassName =
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-message-action font-medium text-base text-message-action-foreground shadow-xs shadow-message-action/24 outline-none hover:bg-message-action-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-64 disabled:shadow-none sm:text-sm";

const preventPointerFocus: PointerEventHandler<HTMLElement> = (event) => {
  event.preventDefault();
};

const preventRepeatedEnter: KeyboardEventHandler = (event) => {
  if (event.repeat && event.key === "Enter") event.preventDefault();
};

type StopPhase = "pending" | "timedOut" | null;

/** Lets the stop shortcut go through the same pending Stop state as a click. */
export interface ComposerStopHandle {
  requestStop: () => void;
  /** Stops only when it is called again while "Press Escape again to stop" shows. */
  requestEscapeStop: () => void;
}

function useStopPhase(input: {
  runId: string | null;
  canInterrupt: boolean;
  canOperateThread: boolean;
  onInterrupt: () => void;
  stopRef: Ref<ComposerStopHandle | null> | undefined;
}) {
  const { runId, canInterrupt, canOperateThread, onInterrupt, stopRef } = input;
  const [stopPhase, setStopPhase] = useState<StopPhase>(null);
  const [escapePressed, setEscapePressed] = useState(false);
  const [stopRunId, setStopRunId] = useState(runId);
  if (runId !== null && stopRunId !== runId) {
    setStopRunId(runId);
    setStopPhase(null);
    setEscapePressed(false);
  } else if (!canInterrupt) {
    if (escapePressed) setEscapePressed(false);
    // Losing permission also clears canInterrupt; it does not acknowledge the stop.
    if (canOperateThread && stopPhase !== null) setStopPhase(null);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timer that re-enables an unsettled Stop
  useEffect(() => {
    if (stopPhase !== "pending") return;
    const timeout = setTimeout(() => setStopPhase("timedOut"), STOP_PENDING_MAX_MS);
    return () => clearTimeout(timeout);
  }, [stopPhase]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timer that ends the wait for a second Escape
  useEffect(() => {
    if (!escapePressed) return;
    const timeout = setTimeout(() => setEscapePressed(false), ESCAPE_CONFIRM_MS);
    return () => clearTimeout(timeout);
  }, [escapePressed]);
  const requestStop = () => {
    if (!canOperateThread || stopPhase === "pending") return;
    setStopPhase("pending");
    setEscapePressed(false);
    onInterrupt();
  };
  useImperativeHandle(stopRef, () => ({
    requestStop,
    requestEscapeStop: () => {
      if (escapePressed) requestStop();
      else if (canOperateThread && stopPhase !== "pending") setEscapePressed(true);
    },
  }));
  return { stopPhase, escapePressed, requestStop };
}

/**
 * The place of the button that sends. It keeps the width it was clicked at until the pointer
 * leaves the row, so Stop beside it never moves under a pointer that just sent.
 */
function SendPlace({
  heldWidth,
  onHoldWidth,
  children,
}: {
  heldWidth: number | null;
  onHoldWidth: (width: number | null) => void;
  children: ReactNode;
}) {
  const place = useRef<HTMLSpanElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window listeners that notice the pointer leaving, also when the box moved away from under it
  useEffect(() => {
    const view = place.current?.ownerDocument.defaultView;
    if (heldWidth === null || !view) return;
    const release = (event: PointerEvent) => {
      // Stop stands in the same row and must not move while the pointer is on its way there.
      if (!place.current?.parentElement?.contains(event.target as Node)) onHoldWidth(null);
    };
    view.addEventListener("pointermove", release, true);
    view.addEventListener("pointerdown", release, true);
    return () => {
      view.removeEventListener("pointermove", release, true);
      view.removeEventListener("pointerdown", release, true);
    };
  }, [heldWidth, onHoldWidth]);
  return (
    <span
      ref={place}
      className="flex shrink-0 justify-end"
      style={heldWidth === null ? undefined : { minWidth: heldWidth }}
      onKeyDownCapture={preventRepeatedEnter}
      onClickCapture={(event) => {
        // The second click of a double click would answer the next question or send the message.
        if (event.detail > 1) {
          event.preventDefault();
          event.stopPropagation();
        } else if (event.detail === 1) {
          onHoldWidth(event.currentTarget.getBoundingClientRect().width);
        }
      }}
    >
      {children}
    </span>
  );
}

function StopGenerationButton({
  stopPhase,
  escapePressed,
  canOperateThread,
  insidePendingAction,
  stopShortcutLabel,
  onStop,
}: {
  stopPhase: StopPhase;
  escapePressed: boolean;
  canOperateThread: boolean;
  insidePendingAction: boolean;
  stopShortcutLabel: string | null;
  onStop: () => void;
}) {
  const gt = useGT();
  const isStopDisabled = stopPhase === "pending";
  const plain = usePlainMessageActions();
  // A key that went down on another button comes up, or repeats, here after the focus moved.
  const keyBeganHere = useRef(false);
  return (
    <span className="relative inline-flex shrink-0">
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            className={
              plain
                ? PLAIN_STOP_CLASS
                : cn(
                    "flex shrink-0 cursor-pointer items-center justify-center rounded-circle bg-destructive/90 text-white shadow-xs shadow-destructive/24 inset-shadow-control-highlight transition-colors duration-150 hover:bg-destructive active:inset-shadow-control-pressed active:shadow-none disabled:cursor-default disabled:opacity-64 disabled:hover:bg-destructive/90 [&_svg]:pointer-events-none",
                    insidePendingAction ? "size-8 sm:size-7" : "size-8 sm:h-8 sm:w-8",
                  )
            }
            onPointerDown={preventPointerFocus}
            onKeyDown={(event) => {
              if (event.repeat && !keyBeganHere.current) event.preventDefault();
              else keyBeganHere.current = true;
              preventRepeatedEnter(event);
            }}
            onKeyUp={(event) => {
              if (!keyBeganHere.current) event.preventDefault();
              keyBeganHere.current = false;
            }}
            onBlur={() => {
              keyBeganHere.current = false;
            }}
            disabled={!canOperateThread || isStopDisabled}
            onClick={(event) => {
              // The second click of a double click was meant for what stood here before.
              if (event.detail <= 1) onStop();
            }}
            aria-label={stopPhase === "pending" ? gt`Stopping` : gt`Stop generation`}
          />
        }
        label={
          stopPhase === "pending"
            ? gt`Stopping…`
            : stopShortcutLabel
              ? gt`Interrupt (${{ shortcut: stopShortcutLabel }})`
              : gt({ context: "verb, stops the running agent" })`Interrupt`
        }
      >
        <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
          <rect x="2" y="2" width="8" height="8" rx="1.5" />
        </svg>
      </SharedTooltipTrigger>
      {escapePressed ? (
        // Not a tooltip: an open one takes the second Escape for itself.
        <span
          role="status"
          className="pointer-events-none absolute end-0 bottom-full z-10 mb-1 rounded-md border bg-popover px-2 py-1 whitespace-nowrap text-popover-foreground text-xs shadow-md/5"
        >
          {gt`Press Escape again to stop`}
        </span>
      ) : null}
    </span>
  );
}

/** The collapsed mobile composer's Stop, left of the button that sends while a turn can be stopped. */
export function CollapsedComposerStopAction({
  children,
  stopShortcutLabel = null,
  canOperateThread,
  canInterrupt,
  runId,
  onInterrupt,
  stopRef,
}: {
  children: ReactNode;
  stopShortcutLabel?: string | null;
  canOperateThread: boolean;
  canInterrupt: boolean;
  runId: string | null;
  onInterrupt: () => void;
  stopRef?: Ref<ComposerStopHandle | null>;
}) {
  const { stopPhase, escapePressed, requestStop } = useStopPhase({
    runId,
    canInterrupt,
    canOperateThread,
    onInterrupt,
    stopRef,
  });
  const [heldWidth, setHeldWidth] = useState<number | null>(null);
  return (
    <span
      data-chat-composer-transition-actions="true"
      data-chat-composer-collapsed-controls="true"
      className="flex shrink-0 gap-2"
    >
      {canInterrupt || stopPhase !== null ? (
        <StopGenerationButton
          stopPhase={stopPhase}
          escapePressed={escapePressed}
          canOperateThread={canOperateThread}
          insidePendingAction={false}
          stopShortcutLabel={stopShortcutLabel}
          onStop={requestStop}
        />
      ) : null}
      <SendPlace heldWidth={heldWidth} onHoldWidth={setHeldWidth}>
        {children}
      </SendPlace>
    </span>
  );
}

export const ComposerPrimaryActions = memo(function ComposerPrimaryActions({
  children,
  compact,
  canOperateThread,
  pendingAction,
  isRunning,
  canInterrupt,
  runId = null,
  followUpBehavior = "steer",
  canSteer = true,
  alternateShortcutLabel = null,
  stopShortcutLabel = null,
  voiceInputActive = false,
  isSendBusy,
  isSendHeld = false,
  sendDisabledReason,
  isEnvironmentUnavailable,
  isPreparingWorktree,
  hasSendableContent,
  canResume = false,
  preserveComposerFocusOnPointerDown = false,
  isEditingQueuedMessage = false,
  onSubmitMessage,
  onResume,
  onPreviousPendingQuestion,
  onInterrupt,
  stopRef,
  compactBeforeSendTokens = null,
  hideCompactToggle = false,
  keepFullHistory = false,
  onToggleKeepFullHistory,
}: ComposerPrimaryActionsProps) {
  const gt = useGT();
  const m = useMessages();
  const formattingLocale = useFormattingLocale();
  const [heldWidth, setHeldWidth] = useState<number | null>(null);
  const { stopPhase, escapePressed, requestStop } = useStopPhase({
    runId,
    canInterrupt,
    canOperateThread,
    onInterrupt,
    stopRef,
  });
  const pointerFocusProps = preserveComposerFocusOnPointerDown
    ? { onPointerDown: preventPointerFocus }
    : undefined;
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const isMac = isMacPlatform(navigator.platform);
  const key = isMac ? "metaKey" : "ctrlKey";
  const keyboard = useShortcutModifierState()[key];
  const [pointer, setPointer] = useState<boolean | null>(null);

  // Paste clears shortcut hints for dictation. Over Send, preview what a click would do.
  const syncPointer: PointerEventHandler<HTMLButtonElement> = (event) => {
    const override = event[key] === keyboard ? null : event[key];
    if (override !== pointer) setPointer(override);
  };

  // Send can be replaced by Stop without a pointerleave or a change to the keyboard snapshot.
  const watchModifier = useStableCallback((button: HTMLButtonElement | null) => {
    const view = button?.ownerDocument.defaultView;
    if (!view) return;
    const controller = new AbortController();
    const capture = { capture: true, signal: controller.signal };
    const clear = () => setPointer(null);
    const onKey = (event: KeyboardEvent) => {
      setPointer((current) => (event[key] === current ? current : null));
    };
    view.addEventListener("keydown", onKey, capture);
    view.addEventListener("keyup", onKey, capture);
    view.addEventListener("paste", clear, capture);
    view.addEventListener("blur", clear, { signal: controller.signal });
    return () => {
      controller.abort();
      clear();
    };
  });
  const isQueuing =
    !isEditingQueuedMessage &&
    resolveComposerDispatchMode({
      running: isRunning,
      activeTurnDefault: followUpBehavior,
      canSteer,
      alternateModifier: pointer ?? keyboard,
    }) === "queue";
  const alternateAction = alternateComposerDispatchAction(followUpBehavior);
  const isSendDisabled = !canOperateThread || sendDisabledReason !== null;
  const stageBackdrop = useSidebarStageBackdropVariant(environmentIdentificationMode);
  const plain = usePlainMessageActions();
  const stageBackdropVariant = plain ? null : stageBackdrop;
  const isStoppable = canInterrupt || stopPhase !== null;

  const stopButton = isStoppable ? (
    <StopGenerationButton
      stopPhase={stopPhase}
      escapePressed={escapePressed}
      canOperateThread={canOperateThread}
      insidePendingAction={pendingAction !== null}
      stopShortcutLabel={stopShortcutLabel}
      onStop={requestStop}
    />
  ) : null;

  if (pendingAction) {
    const canWait = pendingAction.canWait === true && pendingAction.isLastQuestion && isRunning;
    const otherWay = alternateShortcutLabel ?? `${isMac ? "⌘" : "Ctrl"}-click`;
    const held = isQueuing !== (followUpBehavior === "queue");
    const waitHint = !canWait
      ? null
      : pendingAction.onlyAfterTurn || !canSteer
        ? gt`Send after this turn`
        : held
          ? isQueuing
            ? gt`Send after this turn`
            : gt`Send now`
          : isQueuing
            ? gt`Send after this turn. ${{ key: otherWay }}: send now`
            : gt`Send now. ${{ key: otherWay }}: send after this turn`;
    const answerButton = (
      <button
        type="submit"
        onClick={onSubmitMessage}
        onPointerEnter={syncPointer}
        onPointerMove={syncPointer}
        onPointerLeave={() => setPointer(null)}
        className={cn(
          messageActionPillClassName,
          "h-8 sm:h-7",
          compact ? "px-3" : "px-4",
          plain && `rounded-lg shadow-none disabled:opacity-100 ${PLAIN_SEND_COLORS}`,
        )}
        {...pointerFocusProps}
        disabled={
          !canOperateThread ||
          isEnvironmentUnavailable ||
          isSendDisabled ||
          pendingAction.isResponding ||
          (!voiceInputActive &&
            (pendingAction.isLastQuestion ? !pendingAction.isComplete : !pendingAction.canAdvance))
        }
      >
        {formatPendingPrimaryActionLabel(
          {
            compact,
            isLastQuestion: pendingAction.isLastQuestion,
            isResponding: pendingAction.isResponding,
            questionIndex: pendingAction.questionIndex,
          },
          m,
        )}
      </button>
    );
    return (
      <div
        // In upstream's narrowest box Previous joins the line above, so Submit and Stop keep their size.
        data-previous-question={pendingAction.questionIndex > 0 ? "" : undefined}
        className={cn(
          "flex items-center justify-end",
          !plain && "data-previous-question:@max-[16rem]/composer-surface:contents",
          compact ? "gap-1.5" : "gap-2",
        )}
      >
        {pendingAction.questionIndex > 0 ? (
          compact ? (
            <Button
              size="icon-sm"
              variant="outline"
              {...pointerFocusProps}
              onClick={onPreviousPendingQuestion}
              disabled={pendingAction.isResponding}
              aria-label={gt`Previous question`}
            >
              <ChevronLeftIcon className="size-3.5" />
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              {...pointerFocusProps}
              onClick={onPreviousPendingQuestion}
              disabled={pendingAction.isResponding}
            >
              {gt({ context: "button that goes to the previous question" })`Previous`}
            </Button>
          )
        ) : null}
        {children}
        {stopButton}
        <SendPlace heldWidth={heldWidth} onHoldWidth={setHeldWidth}>
          {waitHint === null ? (
            answerButton
          ) : (
            <SharedTooltipTrigger render={<span className="inline-flex" />} label={waitHint}>
              {answerButton}
            </SharedTooltipTrigger>
          )}
        </SendPlace>
      </div>
    );
  }

  const showResume = canResume && !hasSendableContent && !isEditingQueuedMessage;

  const compactTokens =
    compactBeforeSendTokens !== null && !showResume && !isEditingQueuedMessage
      ? formatContextWindowTokens(compactBeforeSendTokens, formattingLocale)
      : null;
  const compactsBeforeSend = compactTokens !== null && !keepFullHistory;

  const submitLabel = showResume
    ? gt`Resume thread`
    : isEditingQueuedMessage
      ? gt`Update queued message`
      : compactsBeforeSend
        ? gt`Compact and send`
        : isQueuing
          ? gt`Queue message`
          : isRunning
            ? gt`Steer message`
            : gt`Submit message`;
  const submitStatus = isEnvironmentUnavailable
    ? gt`Environment disconnected`
    : isSendHeld
      ? gt`Sending when ready`
      : (sendDisabledReason ??
        (isPreparingWorktree
          ? gt`Preparing worktree`
          : isSendBusy
            ? isEditingQueuedMessage
              ? gt`Updating queued message`
              : gt`Submitting message`
            : null));
  const modifier = isMac ? "⌘" : "Ctrl";
  const dispatchTooltip =
    alternateAction === "queue"
      ? alternateShortcutLabel
        ? gt`Click to steer, ${{ modifier }}-click or ${{ shortcut: alternateShortcutLabel }} to queue`
        : gt`Click to steer, ${{ modifier }}-click to queue`
      : alternateShortcutLabel
        ? gt`Click to queue, ${{ modifier }}-click or ${{ shortcut: alternateShortcutLabel }} to steer`
        : gt`Click to queue, ${{ modifier }}-click to steer`;
  const submitTooltip =
    submitStatus ??
    (compactsBeforeSend
      ? gt`Summarize ${{ tokens: compactTokens }} tokens of history, then send`
      : isRunning && !isEditingQueuedMessage && canSteer
        ? dispatchTooltip
        : submitLabel);

  const isBusyOrHeld = isSendBusy || isSendHeld;
  const sendButton = (
    <button
      type={showResume ? "button" : "submit"}
      className={cn(
        plain
          ? PLAIN_SEND_CLASS
          : "relative isolate flex h-9 w-9 items-center justify-center overflow-hidden rounded-circle shadow-xs transition-all duration-150 enabled:cursor-pointer enabled:inset-shadow-control-highlight hover:scale-105 active:inset-shadow-control-pressed active:shadow-none disabled:pointer-events-none disabled:shadow-none disabled:hover:scale-100 sm:h-8 sm:w-8 [&_svg]:pointer-events-none",
        !plain &&
          (stageBackdropVariant
            ? "bg-transparent text-white enabled:shadow-black/24 enabled:hover:brightness-110 disabled:opacity-64"
            : "bg-message-action text-message-action-foreground enabled:shadow-message-action/24 hover:bg-message-action-hover disabled:bg-foreground/12 disabled:text-muted-foreground"),
      )}
      {...pointerFocusProps}
      ref={pointer === null ? undefined : watchModifier}
      onPointerEnter={syncPointer}
      onPointerMove={syncPointer}
      onPointerDownCapture={syncPointer}
      onPointerLeave={() => setPointer(null)}
      onClick={(event) => {
        if (showResume) onResume?.();
        else onSubmitMessage?.(event);
      }}
      disabled={
        isBusyOrHeld ||
        isSendDisabled ||
        isEnvironmentUnavailable ||
        (!hasSendableContent && !showResume)
      }
      aria-label={submitStatus ?? submitLabel}
      aria-busy={isBusyOrHeld || undefined}
    >
      {stageBackdropVariant ? (
        <span className="pointer-events-none absolute inset-0 -z-10" aria-hidden="true">
          <StageBackdropButtonArt variant={stageBackdropVariant} />
        </span>
      ) : null}
      {isBusyOrHeld ? (
        <Spinner size="sm" aria-hidden="true" />
      ) : showResume ? (
        <PlayIcon className="size-4 fill-current" aria-hidden="true" />
      ) : isEditingQueuedMessage ? (
        <CheckIcon className="size-4" aria-hidden="true" />
      ) : isRunning && isQueuing ? (
        <ListPlusIcon className="size-4" aria-hidden="true" />
      ) : isRunning ? (
        <CornerUpRightIcon className="size-4" aria-hidden="true" />
      ) : (
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
          <path
            d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </button>
  );

  const submit = (
    <>
      {stopButton}
      <SendPlace heldWidth={heldWidth} onHoldWidth={setHeldWidth}>
        <Tooltip>
          <TooltipTrigger render={<span className="inline-flex" />}>{sendButton}</TooltipTrigger>
          <TooltipPopup>{submitTooltip}</TooltipPopup>
        </Tooltip>
      </SendPlace>
    </>
  );
  if (compactTokens === null || hideCompactToggle) {
    return (
      <>
        {children}
        {submit}
      </>
    );
  }

  return (
    <div data-chat-composer-compact-send="true" className="flex items-center gap-2">
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            className="flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-(--control-radius) px-2 font-medium text-base text-foreground/80 tabular-nums outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-64 sm:text-sm aria-pressed:bg-accent/60 aria-pressed:text-foreground [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:text-muted-foreground"
            {...pointerFocusProps}
            aria-pressed={!keepFullHistory}
            aria-label={gt`Compact ${{ tokens: compactTokens }} tokens of history before sending`}
            disabled={!canOperateThread}
            onClick={onToggleKeepFullHistory}
          />
        }
        label={
          <>
            <div>
              {keepFullHistory
                ? gt`Next send keeps all ${{ tokens: compactTokens }} tokens.`
                : gt`Next send compacts ${{ tokens: compactTokens }} tokens first.`}
            </div>
            <div>
              {keepFullHistory ? gt`Click to compact first` : gt`Click to keep full history`}
            </div>
          </>
        }
      >
        <Minimize2Icon aria-hidden="true" />
        <span className="@max-[480px]/composer-surface:hidden">
          {keepFullHistory
            ? gt({ context: "keep full history instead of compacting" })`Keep`
            : gt({ context: "verb, compact history before sending" })`Compact`}
        </span>
        <span className="text-muted-foreground">{compactTokens}</span>
      </SharedTooltipTrigger>
      {children}
      {submit}
    </div>
  );
});
