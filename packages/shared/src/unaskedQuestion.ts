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

/** Words that say nothing about what is asked, also those that only point at a card. */
const EMPTY_WORDS = new Set(
  `a about above after again all already also am an and any are as ask asked at be before below but by can
  card cards choice choose could decide decision did do does don first for from had has have here how i if
  in into is it its just know let like ll look me my need no not now of ok on one ones option options
  or our pick please prefer question questions re s should shall so still t tell than that the their
  them then there these they think this those to too up us ve want was way we were what when where
  which who why will with would yes you your answer answered waiting waits`.split(/\s+/),
);

function subjects(text: string): ReadonlySet<string> {
  const words = text.toLowerCase().match(WORDS) ?? [];
  return new Set(
    words
      .filter((word) => !EMPTY_WORDS.has(word))
      .map((word) => word.replace(/(?<=..)(?:ing|ed|e)?s?$/, "")),
  );
}

/** By words alone: most of what the question names stands on one card, and every number does. */
function isOnCard(asked: ReadonlySet<string>, cards: ReadonlyArray<ReadonlySet<string>>) {
  const words = [...asked];
  return cards.some((card) => {
    const missing = words.filter((word) => !card.has(word));
    return missing.length * 3 <= words.length && !missing.some((word) => /\d/.test(word));
  });
}

/**
 * Whether a reply leaves the reader with a question that no card asks: one in its last paragraph or
 * last list, or right before that list. No model reads it, so it errs towards yes; a wrong yes costs
 * one short turn, a wrong no leaves a question nobody is told about.
 */
export function endsWithQuestion(
  markdown: string,
  /** The words of each question that has a card. */
  cards: ReadonlyArray<string> = [],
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

  // "Which one?" asks about the options listed around it. Without any it means the card.
  let options = start;
  while (options > 0 && isListPart(blocks[options - 1]!)) options -= 1;
  const listed = subjects(
    blocks
      .slice(options)
      .join("\n")
      .split("\n")
      .filter((line) => LIST_ITEM.test(line) && !QUESTION.test(line))
      .join("\n"),
  );
  const onCards = cards.map(subjects);
  return questions
    .flatMap((block) => block.split(SENTENCE_END))
    .filter((sentence) => QUESTION.test(sentence))
    .map(subjects)
    .some((asked) => !isOnCard(asked.size === 0 ? listed : asked, onCards));
}
