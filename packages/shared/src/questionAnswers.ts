import type { OrchestrationV2UserInputQuestion } from "@t3tools/contracts/orchestrationV2";
import type { UserInputAttachmentAnswerPayload } from "@t3tools/contracts/providerPolicy";
import { composerContextProviderTextForDisplay } from "./composerContextReferences.ts";

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

type AnswerOption = Pick<OrchestrationV2UserInputQuestion["options"][number], "label" | "value">;

const WORDS_SEPARATOR = "\n\n";

/** The one answer to a single choice that is an option and the user's own words. */
export const answerWithWords = (optionValue: string, words: string): string =>
  `${optionValue}${WORDS_SEPARATOR}${words}`;

/** Takes `answerWithWords` apart; undefined when the answer does not start with an offered option. */
export function splitAnswerWithWords(
  options: ReadonlyArray<AnswerOption>,
  answer: string,
): { readonly optionValue: string; readonly words: string } | undefined {
  const optionValue = options
    .map((option) => option.value ?? option.label)
    .filter((value) => answer.startsWith(`${value}${WORDS_SEPARATOR}`))
    .sort((left, right) => right.length - left.length)[0];
  const words = answer.slice((optionValue?.length ?? 0) + WORDS_SEPARATOR.length);
  return optionValue === undefined || words.trim() === "" ? undefined : { optionValue, words };
}

/** An answer as a person reads it: the labels of the picked options, then the words below them. */
export function readableAnswer(
  options: ReadonlyArray<AnswerOption>,
  answer: string | ReadonlyArray<string>,
): string {
  // Options with an explicit value were submitted as that value, not their label.
  const labelOf = (value: string) =>
    options.find((option) => (option.value ?? option.label) === value)?.label;
  if (typeof answer === "string") {
    const both = splitAnswerWithWords(options, answer);
    return both === undefined
      ? (labelOf(answer) ?? answer)
      : answerWithWords(labelOf(both.optionValue) ?? both.optionValue, both.words);
  }
  const picked = answer.flatMap((entry) => labelOf(entry) ?? []);
  const words = answer.filter((entry) => entry !== "" && labelOf(entry) === undefined);
  return picked.length === 0
    ? words.join(", ")
    : [picked.join(", "), ...words].join(WORDS_SEPARATOR);
}

export function getQuestionAnswerText(
  value: unknown,
  question?: { readonly options: ReadonlyArray<AnswerOption> },
): string {
  const options = question?.options ?? [];
  // Answers holding context chips are stored in provider form.
  if (typeof value === "string") {
    return composerContextProviderTextForDisplay(readableAnswer(options, value));
  }
  if (Array.isArray(value)) {
    return readableAnswer(
      options,
      value.map((entry) => getQuestionAnswerText(entry)),
    );
  }
  const nested = record(value);
  return nested ? getQuestionAnswerText(nested.answers, question) : "";
}

const ATTACHMENT_PATH_SUFFIX =
  /^("(?:[^"\\]|\\.)*")(?: \(text extracted to: "(?:[^"\\]|\\.)*"\))?$/;

// Stored files are named by the server-made attachment id, so typed text that only names the file is kept.
function isStoredAttachmentPath(quoted: string, attachmentId: string): boolean {
  let fileName: string | undefined;
  try {
    fileName = String(JSON.parse(quoted)).split(/[\\/]/).at(-1);
  } catch {
    return false;
  }
  return fileName === attachmentId || fileName?.startsWith(`${attachmentId}.`) === true;
}

type AnswerAttachment = UserInputAttachmentAnswerPayload["attachmentsByQuestionId"][string][number];

function isAttachmentPathBlock(text: string, attachments: readonly AnswerAttachment[]): boolean {
  const lines = text.split("\n");
  return (
    lines.length === attachments.length &&
    lines.every((line, index) => {
      const attachment = attachments[index];
      if (!attachment) return false;
      const prefix = `Attached ${attachment.type} ${JSON.stringify(attachment.name)}: `;
      if (!line.startsWith(prefix)) return false;
      const path = ATTACHMENT_PATH_SUFFIX.exec(line.slice(prefix.length))?.[1];
      return path !== undefined && isStoredAttachmentPath(path, attachment.id);
    })
  );
}

// Mirrors appendUserInputAttachmentPaths in apps/server/src/provider/userInputAttachments.ts.
function stripAttachmentPathLines(
  value: unknown,
  attachments: readonly AnswerAttachment[] | undefined,
): unknown {
  if (!attachments || attachments.length === 0) return value;
  if (typeof value === "string") {
    if (isAttachmentPathBlock(value, attachments)) return "";
    const lines = value.split("\n");
    const start = lines.length - attachments.length;
    return start >= 2 &&
      lines[start - 1] === "" &&
      isAttachmentPathBlock(lines.slice(start).join("\n"), attachments)
      ? lines.slice(0, start - 1).join("\n")
      : value;
  }
  if (!Array.isArray(value)) return value;
  const last = value.at(-1);
  if (typeof last !== "string" || !isAttachmentPathBlock(last, attachments)) return value;
  return value.length === 1 ? "" : value.slice(0, -1);
}

/** Each answered question as an answered question card shows it. */
export function questionAnswerEntries(
  answer: UserInputAttachmentAnswerPayload,
  questions: readonly OrchestrationV2UserInputQuestion[] | undefined,
) {
  const ids = new Set([
    ...Object.keys(answer.questionTextById ?? {}),
    ...Object.keys(answer.answers),
    ...Object.keys(answer.attachmentsByQuestionId),
  ]);
  return Array.from(ids, (id) => {
    const question = questions?.find((candidate) => candidate.id === id);
    const value = stripAttachmentPathLines(answer.answers[id], answer.attachmentsByQuestionId[id]);
    return {
      id,
      question: answer.questionTextById?.[id] || question?.question,
      text: getQuestionAnswerText(value, question),
      // Shown as translated copy, not as the answer's own text.
      noneSelected: Boolean(
        question?.multiSelect && !question.required && Array.isArray(value) && value.length === 0,
      ),
      attachments: answer.attachmentsByQuestionId[id] ?? [],
    };
  });
}
