import { useClientSettings } from "~/hooks/useSettings";
import type { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type { OptionNote } from "@t3tools/shared/questionAnswers";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { markdownFieldsDirection, markdownProseDirection, textDirection } from "~/textDirection";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  memo,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import { cn, isMacPlatform } from "~/lib/utils";
import { isEditableFocused } from "~/lib/editableFocus";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { isInSideChatPane } from "~/lib/sideChatPane";
import { CircleHelpIcon, Maximize2Icon } from "lucide-react";
import { BackgroundThreadContext } from "./backgroundThread";
import type { PendingUserInput } from "../../session-logic";
import { questionDraftKey } from "../../questionAnswers";
import { useQuestionPlaces, useQuestionWindows } from "../../questionAttachments";
import {
  isQuestionPoppedOut,
  popOutQuestion,
  questionPopoutsSupported,
} from "../../questionPopout";
import { threadPopoutWindow } from "../../threadPopoutStore";
import { derivePendingUserInputProgress, takesOptionNotes } from "../../pendingUserInput";
import { CheckboxMark } from "../ui/checkbox";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { useCardRoom } from "./cardRoom";
import { ComposerBanner } from "./ComposerBanner";
import ChatMarkdown from "../ChatMarkdown";
import { JustifiedText } from "./justifiedText/JustifiedText";
import { answerBoxShortcutDigit } from "./answerBoxShortcutDigit";
import { QUESTION_CARD_SELECTOR } from "./composerFocusRedirect";
import { usePlainMessageActions } from "./plainMessageActions";
import { QuestionCardDialog } from "./QuestionCardDialog";
import { QuestionTabs } from "./QuestionTabs";
import {
  hasQuestionContext,
  QuestionAskedAt,
  QuestionContext,
  QuestionContextScroll,
  CitableCardText,
  type CiteText,
} from "./QuestionCardContext";
import { isOptionNote, OptionNoteBox } from "./OptionNoteBox";
import { DismissQuestionButton, FoldQuestionButton } from "./QuestionButtons";

interface PendingUserInputPanelProps {
  pendingUserInputs: PendingUserInput[];
  /** The question the composer answers; the others show as closed rows. */
  activeRequestId: RuntimeRequestId | null;
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  disabled?: boolean;
  respondingRequestIds: RuntimeRequestId[];
  answers: Record<string, PendingUserInputDraftAnswer>;
  questionIndex: number;
  /** False when the option could not be taken; the panel then does not select it. */
  onToggleOption: (questionId: string, optionValue: string) => void;
  onNoteOption: (questionId: string, optionValue: string, text: string) => void;
  onDismiss: (requestId: RuntimeRequestId) => void;
  /** Closes the active question, or opens another in its place. */
  onToggle: (requestId: RuntimeRequestId) => void;
  /** Puts a quote of the card into its answer; false when the answer takes none. */
  onCite: CiteText;
  /** A paste in the large view that no field took. */
  onPasteOutside: (clipboard: DataTransfer, trusted: boolean) => boolean;
  /** For the large view, which names all questions. */
  onShowQuestion: (questionIndex: number) => void;
  /** Where the large view, which covers the composer, wants to have it. */
  onAnswerSlot: (slot: HTMLElement | null) => void;
  onFocusAnswer: () => void;
}

/** More bands than this become one with a count. */
const MAX_BANDS = 3;

export const ComposerPendingUserInputPanel = memo(function ComposerPendingUserInputPanel({
  pendingUserInputs,
  activeRequestId,
  cwd,
  threadRef,
  disabled = false,
  respondingRequestIds,
  answers,
  questionIndex,
  onToggleOption,
  onNoteOption,
  onDismiss,
  onToggle,
  onCite,
  onPasteOutside,
  onShowQuestion,
  onAnswerSlot,
  onFocusAnswer,
}: PendingUserInputPanelProps) {
  const [showsAll, setShowsAll] = useState(false);
  const bands = pendingUserInputs.filter(({ requestId }) => requestId !== activeRequestId);
  const shownBands = showsAll || bands.length <= MAX_BANDS ? bands : bands.slice(0, MAX_BANDS - 1);
  const open = pendingUserInputs.find(({ requestId }) => requestId === activeRequestId);
  return (
    <>
      {bands.length > shownBands.length ? (
        <MoreQuestionsBand
          count={bands.length - shownBands.length}
          onShow={() => setShowsAll(true)}
        />
      ) : null}
      {shownBands.toReversed().map((prompt) => (
        <QuestionBand
          key={prompt.requestId}
          prompt={prompt}
          threadRef={threadRef}
          disabled={disabled}
          onAnswer={onToggle}
        />
      ))}
      {open === undefined ? null : (
        <ComposerBanner.Attachment>
          <ComposerBanner.Root data-chat-composer-top-drawer="true" variant="info">
            <ComposerPendingUserInputCard
              key={open.requestId}
              prompt={open}
              cwd={cwd}
              threadRef={threadRef}
              disabled={disabled}
              isResponding={respondingRequestIds.includes(open.requestId)}
              answers={answers}
              questionIndex={questionIndex}
              onToggleOption={onToggleOption}
              onNoteOption={onNoteOption}
              onDismiss={onDismiss}
              onToggle={onToggle}
              onCite={onCite}
              onPasteOutside={onPasteOutside}
              onShowQuestion={onShowQuestion}
              onAnswerSlot={onAnswerSlot}
              onFocusAnswer={onFocusAnswer}
            />
          </ComposerBanner.Root>
        </ComposerBanner.Attachment>
      )}
    </>
  );
});

/** A question that waits while the message box holds a message. */
function QuestionBand({
  prompt,
  threadRef,
  disabled,
  onAnswer,
}: {
  prompt: PendingUserInput;
  threadRef: ScopedThreadRef;
  disabled: boolean;
  onAnswer: (requestId: RuntimeRequestId) => void;
}) {
  const [question] = prompt.questions;
  const isFolded = useQuestionPlaces(
    (places) =>
      places[questionDraftKey(threadRef.environmentId, threadRef.threadId, prompt.requestId)] ===
      "folded",
  );
  if (question === undefined) return null;
  const text = (
    <span className="min-w-0 flex-1 truncate" dir={markdownProseDirection(question.question)}>
      {question.question}
    </span>
  );
  if (isFolded) {
    return (
      <ComposerBanner.Attachment data-question-band="folded">
        <ComposerBanner.Root variant="attention">
          <ComposerBanner.Row
            render={<button type="button" disabled={disabled} />}
            aria-expanded="false"
            className="text-foreground"
            onClick={() => onAnswer(prompt.requestId)}
          >
            <ComposerBanner.LeadingToggle expanded={false} />
            <ComposerBanner.Content className="gap-2">
              <span className="shrink-0 font-semibold">
                <T context="noun, title of a card that asks the user something">Question</T>
              </span>{" "}
              {text}
            </ComposerBanner.Content>
          </ComposerBanner.Row>
        </ComposerBanner.Root>
      </ComposerBanner.Attachment>
    );
  }
  return (
    <ComposerBanner.Attachment data-question-band="">
      <ComposerBanner.Root variant="attention">
        <ComposerBanner.Row>
          <ComposerBanner.Icon>
            <CircleHelpIcon className="text-attention-foreground" />
          </ComposerBanner.Icon>
          <ComposerBanner.Content className="gap-2 text-foreground">
            <span
              className="max-w-1/2 shrink-0 truncate font-semibold text-foreground"
              dir={textDirection(question.header)}
            >
              {question.header}
            </span>
            {text}
          </ComposerBanner.Content>
          <ComposerBanner.Actions>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={() => onAnswer(prompt.requestId)}
            >
              <T context="verb, open a question to answer it">Answer</T>
            </Button>
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

function MoreQuestionsBand({ count, onShow }: { count: number; onShow: () => void }) {
  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root variant="attention">
        <ComposerBanner.Row>
          <ComposerBanner.Icon>
            <CircleHelpIcon className="text-attention-foreground" />
          </ComposerBanner.Icon>
          <ComposerBanner.Content className="font-semibold text-foreground">
            <T>
              <Var>{count}</Var> more questions
            </T>
          </ComposerBanner.Content>
          <ComposerBanner.Actions>
            <Button type="button" size="xs" variant="outline" onClick={onShow}>
              <T context="verb, show more questions">Show</T>
            </Button>
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

const ComposerPendingUserInputCard = memo(function ComposerPendingUserInputCard({
  prompt,
  cwd,
  threadRef,
  disabled,
  isResponding,
  answers,
  questionIndex,
  onToggleOption,
  onNoteOption,
  onDismiss,
  onToggle,
  onCite,
  onPasteOutside,
  onShowQuestion,
  onAnswerSlot,
  onFocusAnswer,
}: {
  prompt: PendingUserInput;
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  disabled: boolean;
  isResponding: boolean;
  answers: Record<string, PendingUserInputDraftAnswer>;
  questionIndex: number;
  onToggleOption: (questionId: string, optionValue: string) => void;
  onNoteOption: (questionId: string, optionValue: string, text: string) => void;
  onDismiss: (requestId: RuntimeRequestId) => void;
  onToggle: (requestId: RuntimeRequestId) => void;
  onCite: CiteText;
  onPasteOutside: (clipboard: DataTransfer, trusted: boolean) => boolean;
  onShowQuestion: (questionIndex: number) => void;
  onAnswerSlot: (slot: HTMLElement | null) => void;
  onFocusAnswer: () => void;
}) {
  const plain = usePlainMessageActions();
  const gt = useGT();
  // Message-mode requests remain answerable after their provider turn ends.
  const canRespond = prompt.responseCapability !== "not_resumable";
  const responseDisabled = disabled || isResponding || !canRespond;
  const cardRef = useRef<HTMLDivElement>(null);
  const optionsRef = useRef<HTMLDivElement>(null);
  const questionTextId = useId();
  const windowKey = questionDraftKey(threadRef.environmentId, threadRef.threadId, prompt.requestId);
  // The panel's own window: a thread pop-out has its own keys and focus.
  const ownerWindow = useOwnerWindow();
  const ownerDocument = ownerWindow.document;
  const large = useQuestionWindows((windows) => windows[windowKey]) === ownerWindow;
  const m = useMessages();
  const showInOwnWindow = () => popOutQuestion(threadRef, windowKey, m);
  const setLarge = (next: boolean) => {
    if (next && isQuestionPoppedOut(windowKey)) showInOwnWindow();
    else useQuestionWindows.setState({ [windowKey]: next ? ownerWindow : null });
  };
  const [cardPlaces] = useState(() => new Map<string, number>());
  const [largePlaces] = useState(() => new Map<string, number>());
  // Keep question identity stable for its shortcut listener.
  const progress = derivePendingUserInputProgress(prompt.questions, answers, questionIndex);
  const activeQuestion = progress.activeQuestion;
  const boxHasText = progress.customAnswer !== "";
  // Read before later hooks to preserve the question's compiler cache.
  const selected =
    activeQuestion?.options.map((option) =>
      progress.selectedOptionValues.includes(option.value ?? option.label),
    ) ?? [];

  const handleOptionSelection = (questionId: string, optionValue: string) => {
    if (disabled || isResponding) return;
    onToggleOption(questionId, optionValue);
  };

  const selectOptionFromShortcut = useEffectEvent(handleOptionSelection);
  const backgroundThread = use(BackgroundThreadContext);
  const inEditorLayout = useClientSettings((settings) => settings.layoutMode === "vscode");
  const opensAsWindow = useClientSettings((settings) => settings.questionOpensAs) === "window";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- where the keyboard is when a question first shows is known only then; its window must not take it from a terminal or another field
  useEffect(() => {
    if (!opensAsWindow || backgroundThread) return;
    if (useQuestionWindows.getState()[windowKey] !== undefined) return;
    // The chat can be open in several windows; only the one in use opens it.
    if ((threadPopoutWindow(threadRef) ?? window) !== ownerWindow) return;
    const focused = ownerDocument.activeElement;
    const typesElsewhere = isEditableFocused(focused) && !isComposerEditorElement(focused);
    useQuestionWindows.setState({ [windowKey]: typesElsewhere ? null : ownerWindow });
  }, [opensAsWindow, backgroundThread, windowKey, ownerWindow, ownerDocument, threadRef]);
  const shortcutOptionCount =
    activeQuestion && !responseDisabled && !backgroundThread
      ? Math.min(activeQuestion.options.length, 9)
      : 0;
  const answerBoxFocused = useSyncExternalStore(
    (onChange) => subscribeToDocumentFocus(ownerDocument, onChange),
    () => isComposerEditorElement(ownerDocument.activeElement),
  );
  const shortcutBadgePrefix =
    shortcutOptionCount > 0 && (answerBoxFocused || boxHasText)
      ? isMacPlatform(navigator.platform)
        ? "⌥"
        : "Alt+"
      : "";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes a document keydown listener for digit shortcuts while a question is answerable
  useEffect(() => {
    if (!activeQuestion || shortcutOptionCount === 0) return;
    const handler = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      if (isInSideChatPane(target)) return;
      // In the box, and once it has text, a bare digit is text. With Alt it picks everywhere.
      let digit = answerBoxShortcutDigit(event);
      if (!isComposerEditorElement(target)) {
        // A digit in a note is text there too.
        if (isEditableFocused(target) && !isOptionNote(target)) return;
        const layer =
          target instanceof Element
            ? target.closest(
                '[role="dialog"], [aria-modal="true"], [role="menu"], [role="combobox"], [data-slot$="popup"]',
              )
            : null;
        if (layer !== null && !layer.matches(QUESTION_CARD_SELECTOR)) return;
        const isBare = !isOptionNote(target) && !event.metaKey && !event.ctrlKey && !event.altKey;
        if (isBare && !boxHasText) digit = Number.parseInt(event.key, 10);
      }
      if (Number.isNaN(digit) || digit < 1 || digit > 9) return;
      const optionIndex = digit - 1;
      if (optionIndex >= activeQuestion.options.length) return;
      const option = activeQuestion.options[optionIndex];
      if (!option) return;
      event.preventDefault();
      if (event.repeat) return;
      selectOptionFromShortcut(activeQuestion.id, option.value ?? option.label);
    };
    ownerDocument.addEventListener("keydown", handler);
    return () => ownerDocument.removeEventListener("keydown", handler);
  }, [activeQuestion, boxHasText, shortcutOptionCount, ownerDocument]);

  useCardRoom(cardRef, activeQuestion !== null);

  if (!activeQuestion) {
    return null;
  }

  const promptDirection = markdownFieldsDirection(
    prompt.questions.flatMap((question) => [
      question.header,
      question.question,
      ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
    ]),
  );
  const questionTextAlign = promptDirection === "rtl" ? "text-right" : "text-left";
  const takesNotes = takesOptionNotes(activeQuestion);
  const showsContext = hasQuestionContext(prompt, activeQuestion);
  const isAnswered = (index: number) =>
    holdsAnswer(derivePendingUserInputProgress(prompt.questions, answers, index));
  const options = {
    question: activeQuestion,
    selected,
    align: questionTextAlign,
    disabled: disabled || isResponding,
    cwd,
    threadRef,
    notes: takesNotes ? (progress.activeDraft?.optionNotes ?? NO_NOTES) : null,
    onSelect: handleOptionSelection,
    onNote: onNoteOption,
    onPicked: onFocusAnswer,
  };

  return (
    <div
      ref={cardRef}
      className="[--card-room:calc(100dvh-20.5rem)]"
      dir={promptDirection}
      data-question-card=""
      data-question-large={large ? "" : undefined}
      data-pending-user-input-options={
        shortcutOptionCount > 0 && !boxHasText ? shortcutOptionCount : undefined
      }
    >
      <ComposerBanner.Row
        className="py-1.5 pe-4 @max-[24rem]/composer-surface:pe-2"
        data-question-title=""
      >
        {inEditorLayout ? (
          <ComposerBanner.Icon>
            <CircleHelpIcon className="text-attention-foreground" />
          </ComposerBanner.Icon>
        ) : (
          <ComposerBanner.Icon aria-hidden={false}>
            <FoldQuestionButton onFold={() => onToggle(prompt.requestId)} />
          </ComposerBanner.Icon>
        )}
        <ComposerBanner.Content>
          {plain ? (
            <>
              <span className="shrink-0 font-semibold text-foreground">
                <T context="noun, title of a card that asks the user something">Question</T>
              </span>
              <ComposerBanner.Separator />
            </>
          ) : null}
          <span
            className={cn("min-w-0 truncate text-foreground", !plain && "font-semibold")}
            dir={textDirection(activeQuestion.header)}
          >
            {activeQuestion.header}
          </span>
          {showsContext ? (
            <span className="flex min-w-0 shrink-0 items-center gap-1 text-muted-foreground *:data-[slot=composer-banner-separator]:mx-0 @max-[36rem]:hidden">
              {plain ? <ComposerBanner.Separator /> : null}
              <QuestionAskedAt createdAt={prompt.createdAt} />
            </span>
          ) : null}
        </ComposerBanner.Content>
        <ComposerBanner.Actions className="flex-nowrap">
          {inEditorLayout ? (
            <FoldQuestionButton minus onFold={() => onToggle(prompt.requestId)} />
          ) : null}
          <ComposerBanner.Dismiss
            type="button"
            aria-label={gt`Open the question large`}
            title={gt`Open the question large`}
            onClick={() => setLarge(true)}
          >
            <Maximize2Icon className="size-3.5" />
          </ComposerBanner.Dismiss>
          {prompt.dismissible ? (
            <span className={cn("flex", inEditorLayout && "ms-4")}>
              <DismissQuestionButton
                disabled={disabled || isResponding}
                onDismiss={() => onDismiss(prompt.requestId)}
              />
            </span>
          ) : null}
        </ComposerBanner.Actions>
      </ComposerBanner.Row>
      {showsContext ? (
        <div className="mx-2 mb-2 overflow-hidden rounded-lg border border-border bg-background/60 @max-[24rem]/composer-surface:mx-0 @max-[24rem]/composer-surface:rounded-none @max-[24rem]/composer-surface:border-x-0 @max-[24rem]/composer-surface:bg-transparent">
          <QuestionContextScroll
            question={activeQuestion}
            places={cardPlaces}
            data-card-part=""
            className="h-auto max-h-[min(15rem,24dvh,calc(var(--card-room)*0.4))]"
            scrollFade
          >
            <CitableCardText prompt={prompt} threadRef={threadRef} onCite={onCite}>
              <div className="chat-text flex flex-col gap-3 px-3 py-2.5">
                <QuestionContext
                  prompt={prompt}
                  question={activeQuestion}
                  questionIndex={questionIndex}
                  cwd={cwd}
                  threadRef={threadRef}
                />
              </div>
            </CitableCardText>
          </QuestionContextScroll>
        </div>
      ) : null}
      {/* A new question starts at the top, not at the previous question's scroll offset. */}
      <ComposerBanner.Scroll
        key={activeQuestion.id}
        data-card-part=""
        className={
          showsContext
            ? "max-h-[min(20rem,34dvh,calc(var(--card-room)*0.6))]"
            : "max-h-[min(24rem,40dvh,var(--card-room))]"
        }
      >
        <ComposerBanner.Body className="chat-text ps-6 pe-4 pb-1 wrap-break-word sm:ps-5.5 @max-[24rem]/composer-surface:px-3 @max-[16rem]/composer-surface:px-2">
          <div id={questionTextId}>
            <ChatMarkdown
              text={activeQuestion.question}
              cwd={cwd}
              threadRef={threadRef}
              lineBreaks
              className={cn(
                "pt-0.5 text-foreground/85",
                showsContext && "font-medium",
                questionTextAlign,
              )}
            />
          </div>
          {/* Rows span the header row's width so the radios align with the question text and the shortcut column sits under the arrow. */}
          <div
            ref={optionsRef}
            role="group"
            aria-labelledby={questionTextId}
            data-question-options=""
            className="-ms-2 mt-1.5 sm:-ms-1.5"
          >
            <QuestionOptions {...options} shortcutPrefix={shortcutBadgePrefix} />
          </div>
        </ComposerBanner.Body>
      </ComposerBanner.Scroll>
      <QuestionTabs
        prompt={prompt}
        questionIndex={questionIndex}
        isAnswered={isAnswered}
        onShowQuestion={onShowQuestion}
        className="justify-end px-1 pb-1"
      />
      {large ? (
        <QuestionCardDialog
          prompt={prompt}
          question={activeQuestion}
          questionIndex={questionIndex}
          isAnswered={isAnswered}
          onCite={onCite}
          onPasteOutside={onPasteOutside}
          onShowQuestion={onShowQuestion}
          places={largePlaces}
          cwd={cwd}
          threadRef={threadRef}
          disabled={options.disabled}
          align={questionTextAlign}
          dir={promptDirection}
          options={<QuestionOptions {...options} shortcutPrefix={shortcutBadgePrefix} />}
          onAnswerSlot={onAnswerSlot}
          onDismiss={prompt.dismissible ? () => onDismiss(prompt.requestId) : undefined}
          onClose={() => setLarge(false)}
          onFold={() => onToggle(prompt.requestId)}
          onOwnWindow={questionPopoutsSupported ? showInOwnWindow : undefined}
          showsContext={showsContext}
        />
      ) : null}
    </div>
  );
});

/** Nothing picked is an answer too for some questions, but not one the user gave. */
const holdsAnswer = ({
  resolvedAnswer,
  activeDraft,
}: ReturnType<typeof derivePendingUserInputProgress>) =>
  resolvedAnswer !== null && (resolvedAnswer.length > 0 || (activeDraft?.attachmentCount ?? 0) > 0);

/** The answers to pick from, the same on the card and in its large view. */
export function QuestionOptions({
  question,
  selected,
  align,
  disabled,
  readOnly = false,
  shortcutPrefix,
  cwd,
  threadRef,
  notes,
  onSelect,
  onNote,
  onPicked,
}: {
  question: PendingUserInput["questions"][number];
  selected: ReadonlyArray<boolean>;
  align: string;
  disabled: boolean;
  /** To read: options and notes are text, and nothing takes a click. */
  readOnly?: boolean;
  shortcutPrefix: string;
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  /** Null for a question whose options take none. */
  notes: Readonly<Record<string, Pick<OptionNote, "text">>> | null;
  onSelect: (questionId: string, optionValue: string) => void;
  onNote: (questionId: string, optionValue: string, text: string) => void;
  /** Picked with the mouse: what is typed next belongs in the message box. */
  onPicked: () => void;
}) {
  const gt = useGT();
  const [writing, setWriting] = useState<string | null>(null);
  return question.options.map((option, index) => {
    const optionValue = option.value ?? option.label;
    const isSelected = selected[index] === true;
    const key = `${question.id}:${optionValue}`;
    const note = notes?.[optionValue]?.text ?? "";
    const showsNote = notes !== null && (note !== "" || writing === key);
    const Option = readOnly ? "div" : "button";
    // The preview sits outside the button: it can hold links.
    return (
      <div key={key}>
        <div className="flex items-start gap-1">
          <Option
            {...(readOnly
              ? {}
              : {
                  type: "button" as const,
                  "aria-pressed": isSelected,
                  disabled,
                  onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
                    if (event.repeat && event.key === "Enter") event.preventDefault();
                  },
                  onClick: (event: React.MouseEvent<HTMLElement>) => {
                    // The second click of a double click would take the choice back.
                    if (event.detail > 1) return;
                    onSelect(question.id, optionValue);
                    // The keyboard and a finger pick on: the one keeps its place, the other its screen.
                    if (event.detail > 0 && !matchesCoarsePointer(event.currentTarget)) onPicked();
                  },
                })}
            className={cn(
              align,
              "group flex min-w-0 flex-1 items-start gap-2.5 rounded-md bg-transparent py-1.5 ps-2 sm:ps-1.5 outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-primary/25",
              isSelected ? "text-foreground" : "text-foreground/70",
              readOnly
                ? "select-text"
                : [
                    !isSelected && "hover:bg-muted/30",
                    disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer",
                  ],
            )}
          >
            {/* The h-5 slots match the label's line box, so the indicator and shortcut stay on its first line. */}
            <span className="pointer-events-none flex h-5 shrink-0 items-center">
              {question.multiSelect ? (
                <CheckboxMark checked={isSelected} variant="contrast" />
              ) : (
                <OptionRadio checked={isSelected} />
              )}
            </span>
            <div className="min-w-0 flex-1 flex flex-col gap-0.5">
              <span className="text-sm font-medium" dir={textDirection(option.label)}>
                {readOnly && isSelected ? (
                  <span className="sr-only">
                    <T context="before an option that the user picked">Picked:</T>{" "}
                  </span>
                ) : null}
                {option.label}
              </span>
              {option.description && option.description !== option.label ? (
                <JustifiedText
                  className="text-secondary-label text-2xs"
                  dir={textDirection(option.description)}
                  text={option.description}
                />
              ) : null}
            </div>
            {index < 9 && !readOnly ? (
              <span className="flex h-5 min-w-7 shrink-0 items-center justify-end sm:min-w-6 @max-[16rem]/composer-surface:hidden">
                <Kbd>{`${shortcutPrefix}${index + 1}`}</Kbd>
              </span>
            ) : null}
          </Option>
          {notes === null || readOnly ? null : (
            <button
              type="button"
              disabled={disabled}
              aria-label={gt`Add a note to ${{ option: option.label }}`}
              className={cn(
                "my-1.5 flex h-5 shrink-0 cursor-pointer items-center border-b border-dotted border-foreground/45 px-0.5 text-xs text-foreground/75 outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:h-8",
                // Its place stays while the note is open, so the option's lines never break anew.
                showsNote && "invisible",
              )}
              onClick={() => setWriting(key)}
            >
              <T context="button, add a note to an option">+ note</T>
            </button>
          )}
        </div>
        {option.preview ? (
          <ChatMarkdown
            text={option.preview}
            cwd={cwd}
            threadRef={threadRef}
            lineBreaks
            className="ps-9 pe-2 pb-1.5 text-xs text-foreground/70 sm:ps-8"
          />
        ) : null}
        {showsNote && readOnly ? (
          <ChatMarkdown
            text={note}
            cwd={cwd}
            threadRef={threadRef}
            lineBreaks
            className="ms-9 mb-1.5 border border-border bg-background px-2 py-1 text-sm wrap-anywhere select-text sm:ms-8"
          />
        ) : showsNote ? (
          <OptionNoteBox
            option={option.label}
            text={note}
            focus={writing === key}
            disabled={disabled}
            onChange={(text) => {
              setWriting(key);
              onNote(question.id, optionValue, text);
            }}
            onLeave={() => setWriting(null)}
            onDone={onPicked}
          />
        ) : null}
      </div>
    );
  });
}

const NO_NOTES: Readonly<Record<string, OptionNote>> = {};

// Drawn with ui/radio-group's look instead of using its Radio: Radio only checks inside a
// RadioGroup, whose arrow keys would select options while the user moves focus.
function OptionRadio({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex size-4.5 shrink-0 items-center justify-center rounded-full border border-foreground/55 bg-background not-dark:bg-clip-padding sm:size-4 dark:bg-input/32",
        checked ? "shadow-none" : "shadow-xs/5",
      )}
    >
      {checked ? (
        <span className="-inset-px absolute flex items-center justify-center rounded-circle bg-primary before:size-2 before:rounded-circle before:bg-primary-foreground sm:before:size-1.5 forced-colors:bg-[Highlight]" />
      ) : null}
    </span>
  );
}

const matchesCoarsePointer = (element: Element) =>
  element.ownerDocument.defaultView?.matchMedia("(pointer: coarse)").matches === true;

function isComposerEditorElement(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !isInSideChatPane(target) &&
    target.closest('[data-testid="composer-editor"]') !== null
  );
}

function subscribeToDocumentFocus(doc: Document, onChange: () => void) {
  doc.addEventListener("focusin", onChange);
  doc.addEventListener("focusout", onChange);
  return () => {
    doc.removeEventListener("focusin", onChange);
    doc.removeEventListener("focusout", onChange);
  };
}
