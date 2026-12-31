const MARK = "[?？؟]";
/** Asks: the mark ends a word. `a?.b`, `name?: string` and `(?)` do not. */
const QUESTION = new RegExp(String.raw`(?<![\s(])(?:[?](?=[\s?!.…)\]*_~"']|$)|[？؟])`, "u");
const ENDS_WITH_QUESTION = new RegExp(String.raw`${MARK}[\s)\]*_~]*[:：]?[\s*_~]*$`, "u");
/** "Why? Because …" and "The catch? It …" answer themselves. */
const ANSWERED_AT_ONCE =
  /(?:^|(?<=[.!?:…)*_]\s))[*_]*(?:(?:(?:but |and |so )?(?:why|how)(?: so| not| that)?|the \p{L}+)\?[*_]*\s+(?=\S)|[^.!?\n]*\?[*_]*\s+(?=because\b))/giu;

const LIST_ITEM = /^\s*(?:[-*+•]|\d{1,3}[.)])\s/;

const WORDS = /[\p{L}\p{N}]+/gu;
/** Names keep their words, so two questions about different ones differ; their marks ask nothing. */
const named = (text: string) => text.match(WORDS)?.join(" ") ?? "name";

/** What the agent itself says to the reader, without what it only shows or cites. */
function ownWords(markdown: string): string {
  return (
    markdown
      .replace(
        /^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[`~]*[ \t]*$|$(?![\s\S]))/gm,
        "\n\n",
      )
      .replace(/<!--[\s\S]*?-->/g, "")
      // Quotes, tables and headings.
      .replace(/^[ \t]*(?:>|\||#{1,6}[ \t]).*$/gm, "")
      .replace(/(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/g, named)
      .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, (_link, text: string) => named(text))
      .replace(/<?\bhttps?:\/\/[^\s<>]*[^\s<>?!.,;:)\]*_]>?/g, "link")
      .replace(/"[^"\n]*"|“[^”\n]*”|„[^“”\n]*[“”]|«[^»\n]*»|「[^」\n]*」/g, named)
  );
}

const SENTENCE_END = /(?<=[.!?？؟:…][)*_\]]*)\s+|\n(?=\s*(?:[-*+•]|\d{1,3}[.)])\s)/u;

/** A question that a card asks, or for a card that asks in no words, those a reply uses for it. */
export type QuestionOnCard =
  | { readonly question: string; readonly options: ReadonlyArray<string> }
  | { readonly names: string };

/** Words that change nothing about what is asked. "Before", "not" or "into" do. */
const SMALL_WORDS = new Set(
  `a also am an and are be can could d did do does had has have i is it its just know let like ll may
  me might my need now ok or our please re s shall should so still t that the then these this those
  to too us ve want was we were will with would you your`.split(/\s+/),
);
const subjects = (text: string): ReadonlyArray<string> =>
  (text.toLowerCase().match(WORDS) ?? [])
    .filter((word) => !SMALL_WORDS.has(word))
    .map((word) => word.replace(/(?<=..)(?:ing|ed|e)?s?$/, ""));

/** Words of a question that only points at something asked elsewhere. */
const POINTING = new Set(
  subjects(`above answer asked at below card choice choose decide decision for from here in of on one ones
  option options pick prefer question questions take tell think waiting waits what which`),
);
const NAMES_CARD = /\bcards?\b|\bquestions? above\b/i;

const sentencesThatAsk = (block: string) =>
  block.split(SENTENCE_END).filter((sentence) => QUESTION.test(sentence));

const allWords = (text: string) => (text.toLowerCase().match(WORDS) ?? []).join(" ");
const isRepeated = (sentence: string, card: QuestionOnCard) =>
  "question" in card &&
  sentencesThatAsk(ownWords(card.question)).some((asks) => allWords(asks) === allWords(sentence));

/** Whether `asked` is nothing but options of one card, and more than one of them. */
function namesOptions(asked: ReadonlyArray<string>, options: ReadonlyArray<string>) {
  let rest = ` ${asked.join(" ")} `;
  let found = 0;
  for (const option of options
    .map((label) => ` ${subjects(label).join(" ")} `)
    .sort((left, right) => right.length - left.length)) {
    if (option.trim() === "" || !rest.includes(option)) continue;
    rest = rest.replace(option, " ");
    found += 1;
  }
  return found > 1 && rest.trim() === "";
}

/**
 * Only the same words in the same order, or the card's options, count as the same question: "close
 * PR 12" shares most words with "merge PR 12". A question in other words gets a needless reminder.
 */
function isOnCard(asked: ReadonlyArray<string>, card: QuestionOnCard) {
  if ("names" in card) {
    const names = new Set(subjects(card.names));
    return asked.every((word) => names.has(word));
  }
  const text = ownWords(card.question);
  const asks = sentencesThatAsk(text);
  return (
    (asks.length > 0 ? asks : [text]).some(
      (sentence) => subjects(sentence).join(" ") === asked.join(" "),
    ) || namesOptions(asked, card.options)
  );
}

/**
 * Whether a reply leaves the reader with a question that no card asks: one in its last paragraph or
 * last list, or right before that list. No model reads it, so it errs towards yes; a wrong yes costs
 * one short turn, a wrong no leaves a question nobody is told about.
 */
export function endsWithQuestion(
  markdown: string,
  cards: ReadonlyArray<QuestionOnCard> = [],
): boolean {
  const blocks = ownWords(markdown)
    .split(/\n[ \t]*\n/)
    .filter((block) => block.trim() !== "");
  const isListPart = (block: string) => LIST_ITEM.test(block) || /^(?: {2,}|\t)/.test(block);
  let start = blocks.length - 1;
  while (start > 0 && isListPart(blocks[start]!)) start -= 1;
  const last = blocks.slice(start);
  const [first = "", ...list] = last;
  if (list.length > 0 && !ENDS_WITH_QUESTION.test(first.trim())) last.shift();
  const questions = last
    .map((block) => block.replace(ANSWERED_AT_ONCE, ""))
    .filter((block) => QUESTION.test(block));
  if (cards.length === 0 || questions.length === 0) return questions.length > 0;

  // "Which one?" asks about the options listed around it, or about a card that is named beside it.
  let options = start;
  while (options > 0 && isListPart(blocks[options - 1]!)) options -= 1;
  const listed = subjects(
    blocks
      .slice(options)
      .join("\n")
      .split("\n")
      .filter((line) => LIST_ITEM.test(line) && !QUESTION.test(line))
      .map((line) => line.replace(LIST_ITEM, ""))
      .join("\n"),
  );
  const cardIsNamed = NAMES_CARD.test(last.join("\n"));
  return questions.flatMap(sentencesThatAsk).some((sentence) => {
    const asked = subjects(sentence);
    const named = asked.some((word) => !POINTING.has(word)) ? asked : listed;
    if (named.length > 0) return !cards.some((card) => isOnCard(named, card));
    if (cards.some((card) => isRepeated(sentence, card))) return false;
    return !(NAMES_CARD.test(sentence) || (cardIsNamed && /\bwhich\b/i.test(sentence)));
  });
}
