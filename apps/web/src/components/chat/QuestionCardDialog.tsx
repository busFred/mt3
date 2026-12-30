import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, Var } from "gt-react";
import {
  AppWindowIcon,
  ArrowUpIcon,
  CircleHelpIcon,
  CopyIcon,
  Minimize2Icon,
  MinusIcon,
  SquareIcon,
} from "lucide-react";
import { type ReactNode, use, useEffect, useRef } from "react";
import { cn } from "~/lib/utils";
import type { PendingUserInput } from "~/session-logic";
import { useQuietThreadShellSelector } from "~/state/entities";
import { textDirection } from "~/textDirection";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { composerColorsClassName } from "./ComposerSurface";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  QuestionAskedAt,
  QuestionContext,
  QuestionContextScroll,
  CitableCardText,
  type CiteText,
} from "./QuestionCardContext";
import { DismissQuestionButton } from "./QuestionButtons";
import { QuestionWindowContext } from "./backgroundThread";
import { QuestionTabs } from "./QuestionTabs";
import { useQuestionWindow } from "./useQuestionWindow";

export interface FrozenCard {
  /** When and by whom it was answered. */
  readonly answered: ReactNode;
  /** The user's own words and files for the shown question. */
  readonly words: ReactNode;
  /** Set when the card was asked elsewhere in the chat. */
  readonly onGoToQuestion: (() => void) | undefined;
}

/** A question card with room for big tables and drawings. It has no state of its own to answer with. */
export function QuestionCardDialog({
  prompt,
  question,
  questionIndex,
  isAnswered,
  onCite,
  onPasteOutside,
  onShowQuestion,
  places,
  cwd,
  threadRef,
  disabled,
  align,
  dir,
  options,
  onAnswerSlot,
  onDismiss,
  onClose,
  onFold,
  onOwnWindow,
  showsContext = true,
  frozen,
}: {
  readonly prompt: PendingUserInput;
  readonly question: PendingUserInput["questions"][number];
  readonly questionIndex: number;
  readonly isAnswered: (questionIndex: number) => boolean;
  readonly onCite: CiteText;
  readonly onPasteOutside: (clipboard: DataTransfer, trusted: boolean) => boolean;
  readonly onShowQuestion: (questionIndex: number) => void;
  readonly places: Map<string, number>;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
  readonly disabled: boolean;
  readonly align: string;
  readonly dir: "ltr" | "rtl" | "auto" | undefined;
  readonly options: ReactNode;
  /** Gets the element the composer's message box moves into while this is open. */
  readonly onAnswerSlot: (slot: HTMLElement | null) => void;
  readonly onDismiss: (() => void) | undefined;
  readonly onClose: () => void;
  /** Leaves the question as one row above the message. */
  readonly onFold?: (() => void) | undefined;
  /** Moves the question to a native window of its own, where there are such windows. */
  readonly onOwnWindow?: (() => void) | undefined;
  /** Whether there is, or may still come, something to show beside this question. */
  readonly showsContext?: boolean;
  /** An answered card, to read. The callbacks for an answer are not called then. */
  readonly frozen?: FrozenCard | undefined;
}) {
  const gt = useGT();
  const popup = useRef<HTMLDivElement>(null);
  const askedBy = useQuietThreadShellSelector(threadRef, (shell) => shell?.title ?? null);

  const ownWindow = use(QuestionWindowContext);
  const frame = useQuestionWindow(ownWindow);
  const takesWords = frozen === undefined && question.allowCustomAnswer !== false;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the keyboard to the window for a question without a box; the composer moves it to its box for the others
  useEffect(() => {
    if (!takesWords) popup.current?.focus();
  }, [takesWords]);
  // An answered card has no answer to cite into; its text is there to mark and copy.
  const citable = (text: ReactNode) =>
    frozen ? (
      <div className="select-text">{text}</div>
    ) : (
      <CitableCardText prompt={prompt} threadRef={threadRef} onCite={onCite}>
        {text}
      </CitableCardText>
    );
  return (
    <Dialog open onOpenChange={(open) => !open && !ownWindow && onClose()}>
      <DialogPopup
        ref={popup}
        showCloseButton={false}
        // The message box, which moves in a moment later, takes the focus itself.
        initialFocus={takesWords ? false : popup}
        data-question-card={frozen ? undefined : ""}
        // As a sheet it leaves the window's own buttons free.
        className="h-[min(48rem,100%)] max-w-none"
        style={frame.popupStyle}
        dir={dir}
        // The message box takes its own pastes, which do not come by here: React sees it in the
        // composer. A picture or text pasted anywhere else in this window goes there too.
        onPaste={(event) => {
          if (
            frozen !== undefined ||
            event.defaultPrevented ||
            !onPasteOutside(event.clipboardData, event.isTrusted)
          )
            return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {frame.edges}
        <div
          {...frame.topRowProps}
          data-question-window-title={frozen ? undefined : ""}
          className={cn(
            "flex shrink-0 items-center gap-2 border-b border-border py-1.5 ps-4 pe-2",
            ownWindow
              ? "drag-region min-h-(--native-titlebar-height,0px) wco:pe-(--workspace-native-controls-inset) [[data-popout-window-buttons]_&]:ps-(--desktop-window-controls-inset)"
              : frame.popupStyle && !frame.maximized && "cursor-move touch-none select-none",
          )}
        >
          <CircleHelpIcon aria-hidden className="size-4 shrink-0 text-primary" />
          <div className="flex min-w-0 flex-1 items-baseline gap-2">
            <DialogTitle className="min-w-0">
              <span className="block truncate text-sm" dir={textDirection(question.header)}>
                {question.header}
              </span>
            </DialogTitle>
            <span
              className={cn(
                "min-w-0 truncate text-xs text-muted-foreground",
                frame.popupStyle && !frame.sideBySide && "hidden",
              )}
            >
              {frozen ? frozen.answered : <QuestionAskedAt createdAt={prompt.createdAt} />}
              {askedBy === null || frozen ? null : (
                <>
                  {" "}
                  <T>
                    by “<Var>{askedBy}</Var>”
                  </T>
                </>
              )}
            </span>
          </div>
          {frozen ? (
            <>
              {frozen.onGoToQuestion ? (
                <Button size="xs" variant="outline" onClick={frozen.onGoToQuestion}>
                  <T>Go to the question</T>
                  <ArrowUpIcon />
                </Button>
              ) : null}
              <Button size="xs" variant="outline" onClick={onClose}>
                <T>Close</T>
              </Button>
            </>
          ) : (
            <>
              {ownWindow || onOwnWindow === undefined ? null : (
                <TitleButton label={gt`Move to a window of its own`} onClick={onOwnWindow}>
                  <AppWindowIcon />
                </TitleButton>
              )}
              <TitleButton label={gt`Back to the card`} onClick={onClose}>
                <Minimize2Icon />
              </TitleButton>
              {ownWindow || onFold === undefined ? null : (
                <TitleButton label={gt`Fold to one line`} onClick={onFold}>
                  <MinusIcon />
                </TitleButton>
              )}
            </>
          )}
          {frame.onToggleMaximized === undefined ? null : (
            <TitleButton
              label={frame.maximized ? gt`Restore` : gt`Maximize`}
              onClick={frame.onToggleMaximized}
            >
              {frame.maximized ? <CopyIcon className="-scale-x-100" /> : <SquareIcon />}
            </TitleButton>
          )}
        </div>
        <div className={cn("flex min-h-0 flex-1", frame.sideBySide ? "flex-row" : "flex-col")}>
          {showsContext ? (
            <QuestionContextScroll
              question={question}
              places={places}
              radius="none"
              className="min-h-0 min-w-0 flex-1"
            >
              <div className="chat-text px-5 py-4">
                {citable(
                  <QuestionContext
                    prompt={prompt}
                    question={question}
                    questionIndex={questionIndex}
                    cwd={cwd}
                    threadRef={threadRef}
                  />,
                )}
              </div>
            </QuestionContextScroll>
          ) : null}
          {/* Its submit goes on to the composer's form, which this is a portal of. */}
          <form
            style={showsContext ? frame.answersStyle : undefined}
            className={cn(
              "relative flex min-h-0 flex-col border-border bg-muted/40",
              showsContext
                ? ["shrink-0", frame.sideBySide ? "w-112 border-s" : "max-h-3/5 border-t"]
                : "min-w-0 flex-1",
            )}
          >
            {showsContext ? frame.line : null}
            <ScrollArea key={question.id} radius="none" className="min-h-0 flex-1" observeContent>
              <div className="chat-text flex flex-col gap-2 px-4 py-4">
                <ChatMarkdown
                  text={question.question}
                  cwd={cwd}
                  threadRef={threadRef}
                  lineBreaks
                  className={cn("font-medium", align)}
                />
                <div
                  role="group"
                  aria-label={question.question}
                  data-question-options=""
                  className="-ms-1.5"
                >
                  {options}
                </div>
                {frozen?.words}
              </div>
            </ScrollArea>
            {prompt.questions.length > 1 || (!frozen && onDismiss) ? (
              // Without room for both in one row, Dismiss goes above and the tabs stay together.
              <div className="flex shrink-0 flex-wrap-reverse items-center gap-x-4 gap-y-1 py-2 ps-1 pe-3">
                <QuestionTabs
                  prompt={prompt}
                  questionIndex={questionIndex}
                  isAnswered={isAnswered}
                  onShowQuestion={onShowQuestion}
                />
                {frozen || onDismiss === undefined ? null : (
                  <div className="ms-auto shrink-0">
                    <DismissQuestionButton disabled={disabled} onDismiss={onDismiss} />
                  </div>
                )}
              </div>
            ) : null}
            {/* The message box itself, so an answer can hold whatever a message can. */}
            {frozen ? null : (
              <div
                ref={onAnswerSlot}
                data-slot="composer-answer-slot"
                style={frame.answerBoxStyle(showsContext)}
                className={cn(
                  composerColorsClassName,
                  "@container/composer-surface shrink-0 border-t border-border p-3 *:rounded-2xl *:border *:border-(--chat-composer-contrast-outline) *:bg-(--chat-composer-glass-surface)",
                )}
              />
            )}
          </form>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

function TitleButton({
  label,
  onClick,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={<Button size="icon-xs" variant="ghost" aria-label={label} onClick={onClick} />}
      label={label}
      side="bottom"
    >
      {children}
    </SharedTooltipTrigger>
  );
}
