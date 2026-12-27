import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, Var } from "gt-react";
import { ArrowUpIcon, CircleHelpIcon, Minimize2Icon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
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
  QuestionReplies,
  QuestionContextScroll,
  CitableCardText,
  type CiteText,
} from "./QuestionCardContext";
import { BackToMessageButton, DismissQuestionButton } from "./QuestionButtons";
import { takesOptionNotes } from "~/pendingUserInput";
import { useQuestionWindow } from "./useQuestionWindow";
import { DoneIcon } from "~/components/ui/done-icon";

export interface FrozenCard {
  /** When and by whom it was answered. */
  readonly answered: ReactNode;
  /** The user's own words and files for the shown question. */
  readonly words: ReactNode;
  /** Whether there is, or may still come, something to show beside this question. */
  readonly showsContext: boolean;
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
  onBack,
  onClose,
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
  /** Gives the message box back to the message, which closes this window too. */
  readonly onBack: () => void;
  readonly onClose: () => void;
  /** An answered card, to read. The callbacks for an answer are not called then. */
  readonly frozen?: FrozenCard | undefined;
}) {
  const gt = useGT();
  const popup = useRef<HTMLDivElement>(null);
  const askedBy = useQuietThreadShellSelector(threadRef, (shell) => shell?.title ?? null);

  const frame = useQuestionWindow();
  const takesNotes = takesOptionNotes(question);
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
    <Dialog open onOpenChange={(open) => !open && onClose()}>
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
          className={cn(
            "flex shrink-0 items-center gap-2 border-b border-border py-1.5 ps-4 pe-2",
            frame.popupStyle && "cursor-move touch-none select-none",
          )}
        >
          <CircleHelpIcon aria-hidden className="size-4 shrink-0 text-primary" />
          {prompt.questions.length > 1 ? (
            <div className="-my-1.5 flex min-w-0 shrink self-stretch overflow-x-auto">
              {prompt.questions.map((entry, index) => (
                <button
                  key={entry.id}
                  type="button"
                  aria-current={index === questionIndex ? "step" : undefined}
                  className={cn(
                    "flex shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    index === questionIndex
                      ? "border-primary font-semibold text-foreground"
                      : "border-transparent forced-colors:border-b-0 forced-colors:pb-0.5 text-muted-foreground hover:text-foreground",
                  )}
                  onClick={() => onShowQuestion(index)}
                >
                  {isAnswered(index) ? (
                    <DoneIcon role="img" aria-label={gt`Answered`} className="size-4" />
                  ) : null}
                  <span dir={textDirection(entry.header)}>{entry.header}</span>
                </button>
              ))}
            </div>
          ) : null}
          <div
            className={cn(
              "flex min-w-0 flex-1 items-baseline gap-2",
              prompt.questions.length > 1 && "justify-end",
            )}
          >
            <DialogTitle className={cn("min-w-0", prompt.questions.length > 1 && "sr-only")}>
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
              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`Back to the card`}
                    onClick={onClose}
                  />
                }
                label={gt`Back to the card`}
                side="bottom"
              >
                <Minimize2Icon />
              </SharedTooltipTrigger>
              <BackToMessageButton onBack={onBack} />
              {onDismiss === undefined ? null : (
                <DismissQuestionButton disabled={disabled} onDismiss={onDismiss} />
              )}
            </>
          )}
        </div>
        <div className={cn("flex min-h-0 flex-1", frame.sideBySide ? "flex-row" : "flex-col")}>
          {frozen?.showsContext === false ? null : (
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
          )}
          {/* Its submit goes on to the composer's form, which this is a portal of. */}
          <form
            style={frozen?.showsContext === false ? undefined : frame.answersStyle}
            className={cn(
              "relative flex min-h-0 flex-col border-border bg-muted/40",
              frozen?.showsContext === false
                ? "min-w-0 flex-1"
                : ["shrink-0", frame.sideBySide ? "w-104 border-s" : "max-h-3/5 border-t"],
            )}
          >
            {frozen?.showsContext === false ? null : frame.line}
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
                {prompt.replies?.length ? (
                  <div className="flex flex-col gap-3 border-t border-border pt-3">
                    {citable(<QuestionReplies prompt={prompt} cwd={cwd} threadRef={threadRef} />)}
                  </div>
                ) : null}
              </div>
            </ScrollArea>
            {takesNotes && !frozen ? (
              <p className="shrink-0 px-4 pt-2 text-xs text-muted-foreground">
                <T>Words for the whole question</T>
              </p>
            ) : null}
            {/* The message box itself, so an answer can hold whatever a message can. */}
            {frozen ? null : (
              <div
                ref={onAnswerSlot}
                data-slot="composer-answer-slot"
                className={cn(
                  composerColorsClassName,
                  !takesNotes && "border-t border-border",
                  "@container/composer-surface shrink-0 p-3 *:rounded-2xl *:border *:border-(--chat-composer-contrast-outline) *:bg-(--chat-composer-glass-surface)",
                )}
              />
            )}
          </form>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
