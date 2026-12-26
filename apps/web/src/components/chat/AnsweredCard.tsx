import type { QuestionItem } from "@t3tools/client-runtime/work-log/user-input";
import {
  type AnsweredCard,
  answeredCard,
  answeredCardWithQuestions,
  answerMessageId,
  type AnsweredQuestion,
  answeredQuestionText,
} from "@t3tools/shared/agentText";
import * as DateTime from "effect/DateTime";
import { T, useGT, useMessages, Var } from "gt-react";
import { ArrowDownIcon, ChevronRightIcon } from "lucide-react";
import { type ReactNode, use, useState } from "react";

import { useAssetUrls } from "../../assets/assetUrls";
import { hoverPreviewProps } from "../media/hoverPreview";
import { useTurnItemDetail } from "../../state/queries";
import { useThreadStructureValue } from "../../state/entities";
import { useThreadTitle } from "../../state/threadTitles";
import type { PendingUserInput } from "~/session-logic";
import { cn } from "~/lib/utils";
import { markdownFieldsDirection, textDirection } from "~/textDirection";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import type { ChatMessage } from "../../types";
import { Button } from "../ui/button";
import { DoneIcon } from "../ui/done-icon";
import { QuestionOptions } from "./ComposerPendingUserInputPanel";
import { MessageCopyButton } from "./MessageCopyButton";
import { QuestionCardDialog } from "./QuestionCardDialog";
import { markdownPlainText } from "./timelineMinimapItems";
import { type QuestionCardTarget, TimelineRowCtx } from "./timelineRowContext";

const NO_QUEUED: ReadonlyArray<string> = [];
const queuedIdsByRuns = new WeakMap<object, ReadonlyArray<string>>();
function selectQueuedMessageIds(
  thread: Parameters<Parameters<typeof useThreadStructureValue>[1]>[0],
): ReadonlyArray<string> {
  if (thread === null) return NO_QUEUED;
  let ids = queuedIdsByRuns.get(thread.runs);
  if (ids === undefined) {
    ids = thread.runs.flatMap((run) => (run.status === "queued" ? [run.userMessageId] : []));
    queuedIdsByRuns.set(thread.runs, ids);
  }
  return ids;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** Each answer in one line, as the button shows it. */
function useAnswerLine() {
  const gt = useGT();
  return (question: AnsweredQuestion, files: ReadonlyArray<{ readonly name: string }>) => {
    const picked = question.options
      .filter((option) => option.picked)
      .map(({ label }) => label)
      .join(", ");
    const words = oneLine(question.words);
    const answer = question.noneSelected
      ? gt`None selected`
      : picked && words
        ? gt`${{ picked }}, and “${{ words }}”`
        : picked || words;
    const notes = question.options.flatMap(({ note }) => (note === undefined ? [] : oneLine(note)));
    // A file's chip in the words names it already.
    const others = files.map(({ name }) => name).filter((name) => !words.includes(name));
    return [answer, ...notes, ...others].filter(Boolean).join(" · ");
  };
}

/** An answered question card, in the place of the chat where it was answered. */
export function AnsweredCardButton(props: {
  readonly card: AnsweredCard;
  readonly item: QuestionItem | undefined;
  /** The message that carried the answer, when the answer stands there and not on the card. */
  readonly message?: ChatMessage | undefined;
  readonly actions?: ReactNode;
}) {
  const { card, item, message } = props;
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const answerLine = useAnswerLine();
  const [first] = card.questions;
  if (first === undefined) return null;
  const single = card.questions.length === 1;
  const filesOf = (question: AnsweredQuestion) =>
    question.attachments.length > 0 || !single
      ? question.attachments
      : (message?.attachments ?? []);
  const title = single
    ? markdownPlainText(first.question)
    : gt`${{ count: card.questions.length }} questions answered`;
  const answer = single
    ? answerLine(first, filesOf(first))
    : card.questions
        .map((question) => {
          const text = answerLine(question, filesOf(question));
          return question.header ? `${question.header}: ${text}` : text;
        })
        .join(" · ");
  return (
    <CardRow
      className="border-solid"
      label={gt`Open the answered question`}
      onOpen={() =>
        ctx.onOpenQuestionCard({
          item,
          answered: card,
          message,
          answeredElsewhere: message !== undefined,
        })
      }
      trailing={
        <>
          <div // Over the end of the lines, which keep their room until the pointer is here.
            className="absolute inset-y-px end-full z-1 flex items-center bg-accent ps-1 opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 pointer-coarse:static pointer-coarse:bg-transparent pointer-coarse:opacity-100"
          >
            {props.actions}
            <MessageCopyButton
              text={answeredCardWithQuestions(card)}
              label={gt`Copy question and answer`}
              variant="ghost"
            />
          </div>
          <span aria-hidden className="flex shrink-0 items-center gap-0.5 text-sm">
            <T context="verb, open a card to read it">Open</T>
            <ChevronRightIcon className="size-3.5" />
          </span>
        </>
      }
    >
      {ctx.findActive ? (
        <QuestionsForFind questions={card.questions} withAnswers />
      ) : (
        <>
          <span className="block truncate font-semibold" dir={textDirection(title)}>
            {title}
          </span>
          <span className="block truncate" dir={textDirection(answer)}>
            {answer}
          </span>
        </>
      )}
      <AnsweredByLine item={item} message={message} />
    </CardRow>
  );
}

/** An answer in the turn that asked stands on the card, unless it waits for that turn to end. */
export function AnsweredCardHere(props: {
  readonly card: AnsweredCard;
  readonly item: QuestionItem;
}) {
  const { threadRef } = use(TimelineRowCtx);
  const messageId = answerMessageId(props.item);
  const waits = useThreadStructureValue(threadRef, selectQueuedMessageIds).some(
    (id) => id === messageId,
  );
  return waits ? (
    <AskedCardButton item={props.item} answerMessageId={null} />
  ) : (
    <AnsweredCardButton card={props.card} item={props.item} />
  );
}

/** Where a card was asked that was answered later, further down. */
export function AskedCardButton(props: {
  readonly item: QuestionItem;
  /** Null while the answer waits in the queue. */
  readonly answerMessageId: string | null;
}) {
  const { item, answerMessageId: answerId } = props;
  const gt = useGT();
  const ctx = use(TimelineRowCtx);
  const card = answeredCard(item);
  const [first] = card?.questions ?? [];
  if (!card || first === undefined) return null;
  const title =
    card.questions.length === 1
      ? markdownPlainText(first.question)
      : gt`${{ count: card.questions.length }} questions`;
  return (
    <CardRow
      // Without room for both, the button stands below the text and not in its place.
      className="flex-wrap border-dashed [&>:nth-child(3)]:basis-52 [&>:nth-child(4)]:ms-auto"
      label={gt`Open the answered question`}
      onOpen={() => ctx.onOpenQuestionCard({ item, answered: card, answeredElsewhere: false })}
      trailing={
        answerId === null ? null : (
          <Button
            size="sm"
            variant="outline"
            className="relative z-1"
            onClick={() => ctx.onGoToEntry(answerId)}
          >
            <T>Go to the answer</T>
            <ArrowDownIcon />
          </Button>
        )
      }
    >
      {ctx.findActive ? (
        <QuestionsForFind questions={card.questions} />
      ) : (
        <span className="block truncate font-semibold" dir={textDirection(title)}>
          {title}
        </span>
      )}
      <span className="block text-muted-foreground">
        {answerId === null ? (
          <T>Answered, waits for the turn to end</T>
        ) : (
          <T>Asked here, answered later</T>
        )}
      </span>
    </CardRow>
  );
}

/** Find reads the DOM, so everything it counts stands here in full while it is open. */
function QuestionsForFind(props: {
  readonly questions: ReadonlyArray<AnsweredQuestion>;
  readonly withAnswers?: boolean;
}) {
  const gt = useGT();
  return props.questions.map((question) => (
    <div key={question.id} className="whitespace-pre-wrap wrap-anywhere">
      <p className="font-semibold" data-thread-find-text="true">
        {question.question}
      </p>
      {props.withAnswers ? (
        <p data-thread-find-text="true">
          {question.noneSelected ? gt`None selected` : answeredQuestionText(question)}
        </p>
      ) : null}
    </div>
  ));
}

function CardRow(props: {
  readonly className: string;
  readonly label: string;
  readonly onOpen: () => void;
  readonly children: ReactNode;
  readonly trailing: ReactNode;
}) {
  return (
    <div className="flex justify-center py-1" data-answered-card="">
      <div
        className={cn(
          "group/card relative flex w-[70%] min-w-[min(100%,22.5rem)] items-center gap-3 border border-foreground/40 bg-card px-4 py-2.5 text-sm text-foreground hover:bg-accent has-[>button:focus-visible]:ring-2 has-[>button:focus-visible]:ring-inset has-[>button:focus-visible]:ring-ring",
          props.className,
        )}
      >
        <DoneIcon className="size-5" />
        {/* Over the row, so the whole of it is the button, and its own buttons lie above. */}
        <button
          type="button"
          aria-label={props.label}
          data-scroll-anchor-ignore
          onClick={props.onOpen}
          className="absolute inset-0 cursor-pointer outline-none"
        />
        <div className="min-w-0 flex-1">{props.children}</div>
        <div className="relative flex shrink-0 items-center self-stretch">{props.trailing}</div>
      </div>
    </div>
  );
}

/** The thread whose agent answered, for an answer that no person gave. */
function useAnsweredBy(item: QuestionItem | undefined, message: ChatMessage | undefined) {
  const gt = useGT();
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  const by =
    item?.answeredBy ??
    (message?.createdBy === "agent"
      ? (message.linkedSender ?? { threadId: message.senderThreadId })
      : undefined);
  const threadId = by?.threadId;
  const title = useThreadTitle(
    threadId === undefined
      ? null
      : {
          environmentId:
            (by && "environmentId" in by ? by.environmentId : undefined) ??
            activeThreadEnvironmentId,
          threadId,
        },
    activeThreadEnvironmentId,
  );
  return by === undefined
    ? null
    : (title ?? gt({ context: "sender of a message from another agent" })`Agent`);
}

function AnsweredByLine(props: {
  readonly item: QuestionItem | undefined;
  readonly message: ChatMessage | undefined;
}) {
  const name = useAnsweredBy(props.item, props.message);
  return name === null ? null : (
    <span className="block truncate text-muted-foreground">
      <T>
        Answered by <Var>{name}</Var>
      </T>
    </span>
  );
}

/** A card from its answer alone, for one that the thread no longer has. */
const promptFromAnswer = (card: AnsweredCard, askedAt: string): PendingUserInput => ({
  requestId: card.requestId as PendingUserInput["requestId"],
  createdAt: askedAt,
  questions: card.questions.map((question, index) => ({
    id: question.id,
    header: question.header ?? String(index + 1),
    question: question.question,
    options: question.options.map(({ label, description }) => ({
      label,
      description: description ?? label,
    })),
    multiSelect: question.options.filter(({ picked }) => picked).length > 1,
  })),
  responseCapability: "not_resumable",
  dismissible: false,
});

const promptFromItem = (item: QuestionItem): PendingUserInput => ({
  requestId: item.requestId,
  createdAt: DateTime.formatIso(item.startedAt ?? item.updatedAt),
  questions: item.questions.map((question) => ({
    ...question,
    multiSelect: question.multiSelect ?? false,
  })),
  responseCapability: "not_resumable",
  dismissible: false,
  ...(item.context === undefined ? {} : { context: item.context }),
  ...(item.replies === undefined ? {} : { replies: item.replies }),
});

/** The files of an answer: pictures as such, larger under the pointer, and the rest by name. */
function AnswerFiles({
  files,
}: {
  readonly files: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly type: string;
  }>;
}) {
  const { activeThreadEnvironmentId } = use(TimelineRowCtx);
  const urls = useAssetUrls(
    activeThreadEnvironmentId,
    files.map(({ id }) => ({ _tag: "attachment" as const, attachmentId: id })),
  );
  if (files.length === 0) return null;
  return (
    <div className="flex flex-wrap items-end gap-2">
      {files.map(({ id, name, type }, index) => {
        const url = urls[index];
        return type === "image" && url ? (
          <img
            key={id}
            {...hoverPreviewProps(url)}
            src={url}
            alt={name}
            className="h-20 max-w-full border border-border object-contain"
          />
        ) : (
          <span key={id} className="text-muted-foreground wrap-anywhere">
            {name}
          </span>
        );
      })}
    </div>
  );
}

const nothing = () => {};

/** A question card as it was answered. It is the same window as an open one, and only to read. */
export function FrozenQuestionCard(props: {
  readonly target: QuestionCardTarget;
  readonly onClose: () => void;
}) {
  const { target, onClose } = props;
  const gt = useGT();
  const m = useMessages();
  const ctx = use(TimelineRowCtx);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [places] = useState(() => new Map<string, number>());
  const { threadRef } = ctx;
  const itemId = target.item?.id ?? target.answered?.itemId;
  // A closed card comes to the chat without its texts and pictures, and an old one not at all.
  const detail = useTurnItemDetail(
    itemId === undefined || threadRef === null
      ? null
      : {
          environmentId: ctx.activeThreadEnvironmentId,
          threadId: threadRef.threadId,
          itemId: itemId as QuestionItem["id"],
          revision: "closed",
        },
    ctx.turnItemSource?.detail,
  );
  const loaded = detail.data?.item;
  const item = loaded?.type === "user_input_request" ? loaded : target.item;
  const card = (item === undefined ? null : answeredCard(item)) ?? target.answered;
  const answeredBy = useAnsweredBy(item, target.message);
  const prompt =
    item !== undefined
      ? promptFromItem(item)
      : card !== null
        ? promptFromAnswer(card, target.message?.createdAt ?? "")
        : null;
  const question = prompt?.questions[questionIndex];
  if (prompt === null || question === undefined || threadRef === null) return null;
  const answer = card?.questions.find(({ id }) => id === question.id);
  const files =
    answer === undefined
      ? []
      : answer.attachments.length > 0 || prompt.questions.length > 1
        ? answer.attachments
        : (target.message?.attachments ?? []);
  const answeredAt = card?.answeredAt
    ? DateTime.formatIso(card.answeredAt)
    : target.message?.createdAt;
  const time =
    answeredAt === undefined
      ? ""
      : formatDayAwareTimestamp(answeredAt, ctx.timestampFormat, undefined, undefined, m);
  const direction = markdownFieldsDirection(
    prompt.questions.flatMap((entry) => [entry.header, entry.question]),
  );
  return (
    <QuestionCardDialog
      prompt={prompt}
      question={question}
      questionIndex={questionIndex}
      isAnswered={(index) =>
        card?.questions.some(
          (entry) =>
            entry.id === prompt.questions[index]?.id &&
            (entry.noneSelected ||
              answeredQuestionText(entry) !== "" ||
              entry.attachments.length > 0),
        ) === true
      }
      onCite={() => false}
      onPasteOutside={() => false}
      onShowQuestion={setQuestionIndex}
      places={places}
      cwd={ctx.markdownCwd}
      threadRef={threadRef}
      disabled
      align={direction === "rtl" ? "text-right" : "text-left"}
      dir={direction}
      options={
        <QuestionOptions
          question={question}
          selected={question.options.map((_, index) => answer?.options[index]?.picked === true)}
          align={direction === "rtl" ? "text-right" : "text-left"}
          disabled
          readOnly
          notes={Object.fromEntries(
            question.options.flatMap((option, index) => {
              const text = answer?.options[index]?.note;
              return text === undefined ? [] : [[option.value ?? option.label, { text }]];
            }),
          )}
          onNote={nothing}
          shortcutPrefix=""
          cwd={ctx.markdownCwd}
          threadRef={threadRef}
          onSelect={nothing}
          onPicked={nothing}
        />
      }
      onAnswerSlot={nothing}
      onDismiss={undefined}
      onBack={nothing}
      onClose={onClose}
      frozen={{
        answered:
          card === null
            ? gt`not answered`
            : answeredBy === null
              ? gt`answered ${{ time }}`
              : gt`answered ${{ time }} by ${{ name: answeredBy }}`,
        words:
          answer === undefined || (answer.words === "" && files.length === 0) ? null : (
            <div className="flex flex-col gap-1">
              <p className="text-xs text-muted-foreground">
                {answer.words === "" ? <T>Files</T> : <T>Your words</T>}
              </p>
              <div className="flex flex-col gap-1.5 border border-border bg-background px-3 py-2 text-sm select-text">
                {answer.words === "" ? null : (
                  <p
                    className="whitespace-pre-wrap wrap-anywhere"
                    dir={textDirection(answer.words)}
                  >
                    {answer.words}
                  </p>
                )}
                <AnswerFiles files={files} />
              </div>
            </div>
          ),
        showsContext:
          detail.isPending || Boolean(prompt.context?.length || question.context?.length),
        onGoToQuestion:
          target.answeredElsewhere && card !== null
            ? () => {
                onClose();
                ctx.onGoToEntry(card.itemId, item?.runId);
              }
            : undefined,
      }}
    />
  );
}
