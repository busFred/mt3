import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  PreviewAnnotationContextRecord,
  ReviewCommentContextRecord,
  TerminalContextRecord,
  ThreadContextRecord,
} from "@t3tools/contracts/composerContext";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import type { UserInputQuestion } from "@t3tools/contracts/providerRuntime";
import {
  projectComposerContextForProvider,
  replaceComposerContextReferences,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import {
  answerWithWords,
  noteOnOption,
  wordsWithOptionNotes,
} from "@t3tools/shared/questionAnswers";
import { formatThreadLink } from "@t3tools/shared/threadLinks";
import {
  normalizeSelectedOptionValues,
  resolvePendingUserInputAnswer,
  type PendingUserInputAnswer,
  type PendingUserInputDraftAnswer,
  type PendingUserInputQuestion,
} from "@t3tools/client-runtime/state/pending-user-input";

import {
  draftContextIds,
  previewAnnotationContextRecord,
  reviewCommentContextRecord,
  terminalContextRecord,
} from "./lib/composerContextRecords";
import type { TerminalContextDraft } from "./lib/terminalContext";
import type { ReviewCommentContext } from "./reviewCommentContext";

type AnswerContextRecord =
  | ThreadContextRecord
  | ReviewCommentContextRecord
  | PreviewAnnotationContextRecord
  | TerminalContextRecord;

// Diff comments, preview annotations and terminal excerpts land in the thread draft even when
// their chip is in an answer.
export function answerContextRecords(
  questionDraft:
    | {
        threadContexts: ReadonlyArray<ThreadContextRecord>;
        images: ReadonlyArray<{ readonly id: string; readonly name: string }>;
      }
    | null
    | undefined,
  threadDraft:
    | {
        reviewComments: ReadonlyArray<ReviewCommentContext>;
        previewAnnotations: ReadonlyArray<PreviewAnnotationPayload>;
        terminalContexts: ReadonlyArray<TerminalContextDraft>;
      }
    | null
    | undefined,
): AnswerContextRecord[] {
  const threads = questionDraft?.threadContexts ?? [];
  // A comment names the pictures and sessions of its answer as the answer itself does.
  const named = (comment: string) =>
    replaceComposerContextReferences(
      picturesNamed(comment, questionDraft?.images ?? []),
      ({ contextId, label, source }) => {
        const thread = threads.find((record) => record.contextId === contextId);
        return thread ? formatThreadLink(thread, label) : source;
      },
    );
  return [
    ...threads,
    ...(threadDraft?.reviewComments ?? []).map((comment) =>
      reviewCommentContextRecord({ ...comment, text: named(comment.text) }),
    ),
    ...(threadDraft?.previewAnnotations ?? []).map((annotation) =>
      previewAnnotationContextRecord(annotation),
    ),
    ...(threadDraft?.terminalContexts ?? []).map(terminalContextRecord),
  ];
}

/**
 * The words a picture was put on, with the attachment they stand for. The server lists the paths
 * below the answer in the order of `images`.
 */
export function namePicturesInAnswer(
  answer: unknown,
  images: ReadonlyArray<{ readonly id: string; readonly name: string }>,
): unknown {
  if (Array.isArray(answer)) return answer.map((entry) => namePicturesInAnswer(entry, images));
  return typeof answer === "string" ? picturesNamed(answer, images) : answer;
}

function picturesNamed(
  text: string,
  images: ReadonlyArray<{ readonly id: string; readonly name: string }>,
): string {
  return replaceComposerContextReferences(text, ({ kind, contextId, label, source }) => {
    if (kind !== "image") return source;
    const index = images.findIndex(
      ({ id }) => toKindScopedComposerContextId("image", id) === contextId,
    );
    const image = images[index];
    if (image === undefined) return label;
    const number = images.length > 1 ? ` ${index + 1}` : "";
    return `${label} (attached image${number}: ${JSON.stringify(image.name)})`;
  });
}

export function projectPendingUserInputAnswer(
  answer: unknown,
  records: ReadonlyArray<AnswerContextRecord>,
  environmentId: EnvironmentId,
): unknown {
  if (records.length === 0) return answer;
  if (Array.isArray(answer)) {
    const entries: unknown[] = answer.map((entry) =>
      projectPendingUserInputAnswer(entry, records, environmentId),
    );
    return entries.some((entry, index) => entry !== answer[index]) ? entries : answer;
  }
  if (typeof answer !== "string") return answer;
  const recordsById = new Map(records.map((record) => [record.contextId, record]));
  return replaceComposerContextReferences(answer, (reference) => {
    const record = recordsById.get(reference.contextId);
    if (record?.kind !== reference.kind) return reference.source;
    return record.kind === "thread"
      ? formatThreadLink(record, reference.label)
      : projectComposerContextForProvider({
          text: reference.source,
          records: [record],
          isAgentsEnvironment: (id) => id === environmentId,
        });
  });
}

// Question drafts retain deleted chip records for undo; only transfer referenced records.
export function threadContextsReferencedByAnswer(
  answer: string,
  threadContexts: ReadonlyArray<ThreadContextRecord>,
  reviewComments: ReadonlyArray<ReviewCommentContext> = [],
) {
  const referencedIds = new Set(draftContextIds(answer, reviewComments));
  return threadContexts.filter((record) => referencedIds.has(record.contextId));
}

export interface PendingUserInputProgress<Q extends UserInputQuestion = UserInputQuestion> {
  questionIndex: number;
  activeQuestion: Q | null;
  activeDraft: PendingUserInputDraftAnswer | undefined;
  selectedOptionValues: ReadonlyArray<string>;
  customAnswer: string;
  resolvedAnswer: PendingUserInputAnswer | null;
  usingCustomAnswer: boolean;
  answeredQuestionCount: number;
  isLastQuestion: boolean;
  isComplete: boolean;
  canAdvance: boolean;
}

export function appendAnswerToPrompt(prompt: string, customAnswer: string): string {
  const answer = customAnswer.trim();
  if (answer.length === 0) {
    return prompt;
  }
  if (prompt.trim().length === 0) {
    return answer;
  }
  return `${prompt.trimEnd()}\n\n${answer}`;
}

/** Puts `text` in the box of a question. The picked options stay: both are sent. */
export function typeQuestionAnswer(
  question: PendingUserInputQuestion,
  draft: PendingUserInputDraftAnswer | undefined,
  text: string,
): PendingUserInputDraftAnswer {
  return question.allowCustomAnswer === false ? (draft ?? {}) : { ...draft, customAnswer: text };
}

/** Picks an option, or takes it back when it is picked. What was typed stays: both are sent. */
export function pickQuestionOption(
  question: PendingUserInputQuestion,
  draft: PendingUserInputDraftAnswer | undefined,
  optionValue: string,
): PendingUserInputDraftAnswer {
  const [picked] = normalizeSelectedOptionValues(question, [optionValue]);
  if (picked === undefined) return draft ?? {};
  const before = normalizeSelectedOptionValues(question, draft?.selectedOptionValues);
  const text = draft?.customAnswer ?? question.initialAnswer;
  return {
    ...(draft?.optionNotes === undefined ? {} : { optionNotes: draft.optionNotes }),
    ...(text === undefined ? {} : { customAnswer: text }),
    selectedOptionValues: before.includes(picked)
      ? before.filter((value) => value !== picked)
      : question.multiSelect
        ? [...before, picked]
        : [picked],
  };
}

/** Whether its options can have notes. An answer that must be an exact value takes none. */
export const takesOptionNotes = (question: PendingUserInputQuestion): boolean =>
  question.options.length > 0 &&
  question.allowCustomAnswer !== false &&
  question.initialAnswer === undefined;

/** Sets the note on an option; picks and words stay. An empty one is gone. */
export function noteQuestionOption(
  question: PendingUserInputQuestion,
  draft: PendingUserInputDraftAnswer | undefined,
  optionValue: string,
  text: string,
): PendingUserInputDraftAnswer {
  if (!takesOptionNotes(question)) return draft ?? {};
  const { [optionValue]: _before, ...others } = draft?.optionNotes ?? {};
  const note = noteOnOption(question.options, optionValue, text);
  const optionNotes = note === null ? others : { ...others, [optionValue]: note };
  const { optionNotes: _notes, ...rest } = draft ?? {};
  return Object.keys(optionNotes).length === 0 ? rest : { ...rest, optionNotes };
}

/** All a person wrote for a question, as it is sent: the notes on its options, then the words. */
export function typedAnswerText(draft: PendingUserInputDraftAnswer | undefined): string {
  const picked = draft?.selectedOptionValues ?? [];
  return wordsWithOptionNotes(
    Object.entries(draft?.optionNotes ?? {}).map(([value, note]) => ({
      ...note,
      chosen: picked.includes(value),
    })),
    draft?.customAnswer?.trim() ?? "",
  );
}

/** The answer to submit for one question: the picked options, then the words. Null while open. */
function resolveQuestionAnswer(
  question: PendingUserInputQuestion,
  draft: PendingUserInputDraftAnswer | undefined,
): PendingUserInputAnswer | null {
  const picks = resolvePendingUserInputAnswer(question, { ...draft, customAnswer: "" });
  const picked = normalizeSelectedOptionValues(question, draft?.selectedOptionValues);
  const typed =
    question.allowCustomAnswer === false
      ? ""
      : takesOptionNotes(question)
        ? typedAnswerText(draft)
        : (draft?.customAnswer ?? "");
  if (picked.length === 0 || typed.trim() === "") {
    return resolvePendingUserInputAnswer(
      question,
      typed.trim() === "" ? draft : { ...draft, customAnswer: typed },
    );
  }
  if (picks === null) return null;
  const words = question.initialAnswer === undefined ? typed.trim() : typed;
  return typeof picks === "string" ? answerWithWords(picks, words) : [...picks, words];
}

/**
 * The answers to submit keyed by question id, or null while a question still needs one.
 * An optional single choice left unselected is skipped: it gets no entry.
 */
export function buildQuestionAnswers(
  questions: ReadonlyArray<PendingUserInputQuestion>,
  drafts: Record<string, PendingUserInputDraftAnswer>,
): Record<string, PendingUserInputAnswer> | null {
  const entries: Array<[string, PendingUserInputAnswer]> = [];
  for (const question of questions) {
    const draft = drafts[question.id];
    const answer = resolveQuestionAnswer(question, draft);
    if (answer !== null) entries.push([question.id, answer]);
    else if (question.required !== false || draft?.attachmentsBlocked) return null;
  }
  return Object.fromEntries(entries);
}

function countAnsweredPendingUserInputQuestions(
  questions: ReadonlyArray<UserInputQuestion>,
  draftAnswers: Record<string, PendingUserInputDraftAnswer>,
): number {
  return questions.reduce((count, question) => {
    return resolveQuestionAnswer(question, draftAnswers[question.id]) !== null ? count + 1 : count;
  }, 0);
}

export function derivePendingUserInputProgress<Q extends UserInputQuestion>(
  questions: ReadonlyArray<Q>,
  draftAnswers: Record<string, PendingUserInputDraftAnswer>,
  questionIndex: number,
): PendingUserInputProgress<Q> {
  const normalizedQuestionIndex =
    questions.length === 0 ? 0 : Math.max(0, Math.min(questionIndex, questions.length - 1));
  const activeQuestion = questions[normalizedQuestionIndex] ?? null;
  const activeDraft = activeQuestion ? draftAnswers[activeQuestion.id] : undefined;
  const resolvedAnswer = activeQuestion ? resolveQuestionAnswer(activeQuestion, activeDraft) : null;
  const customAnswer =
    activeQuestion?.allowCustomAnswer === false ? "" : (activeDraft?.customAnswer ?? "");
  const answeredQuestionCount = countAnsweredPendingUserInputQuestions(questions, draftAnswers);
  const isLastQuestion =
    questions.length === 0 ? true : normalizedQuestionIndex >= questions.length - 1;

  return {
    questionIndex: normalizedQuestionIndex,
    activeQuestion,
    activeDraft,
    selectedOptionValues: activeQuestion
      ? normalizeSelectedOptionValues(activeQuestion, activeDraft?.selectedOptionValues)
      : [],
    customAnswer,
    resolvedAnswer,
    usingCustomAnswer:
      (activeQuestion?.initialAnswer !== undefined ? customAnswer : customAnswer.trim()).length > 0,
    answeredQuestionCount,
    isLastQuestion,
    isComplete: buildQuestionAnswers(questions, draftAnswers) !== null,
    canAdvance:
      activeQuestion !== null && buildQuestionAnswers([activeQuestion], draftAnswers) !== null,
  };
}
