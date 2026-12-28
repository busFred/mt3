import { loadOptionalChunk } from "~/lib/chunkReloadGuard";

/** Gives a word's parts, between which a line may end with a hyphen. */
export type DivideWord = (word: string) => readonly string[];

const SOFT_HYPHEN = "\u00ad";
const MIN_DIVIDED_LENGTH = 6;
const MIN_BEFORE = 2;
const MIN_AFTER = 3;
const MAX_KEPT_WORDS = 20_000;

let divideWord: DivideWord | null = null;
let loading: Promise<void> | null = null;

export const readDivideWord = (): DivideWord | null => divideWord;

function makeDivideWord(makeHyphenator: () => (word: string) => string): DivideWord {
  const kept = new Map<string, readonly string[]>();
  let hyphenate = makeHyphenator();
  return (word) => {
    // A name such as `useState` or an abbreviation is no word of the dictionary.
    if (!/^[A-Za-z][a-z]+$/.test(word) || word.length < MIN_DIVIDED_LENGTH) return [word];
    const known = kept.get(word);
    if (known) return known;
    const parts = hyphenate(word).split(SOFT_HYPHEN);
    while (parts.length > 1 && parts[0]!.length < MIN_BEFORE) {
      parts.splice(0, 2, parts[0]! + parts[1]!);
    }
    while (parts.length > 1 && parts.at(-1)!.length < MIN_AFTER) {
      parts.splice(-2, 2, parts.at(-2)! + parts.at(-1)!);
    }
    if (kept.size >= MAX_KEPT_WORDS) {
      // The hyphenator keeps every word it was given too.
      kept.clear();
      hyphenate = makeHyphenator();
    }
    kept.set(word, parts);
    return parts;
  };
}

/** Loads the US English rules, which only justified text needs. Rejects when they cannot load. */
export function loadDivideWord(): Promise<void> {
  loading ??= loadOptionalChunk(() =>
    Promise.all([import("hyphen/hyphen.js"), import("hyphen/patterns/en-us.js")]),
  ).then(([{ default: createHyphenator }, { default: patterns }]) => {
    const [levels, tree, exceptions] = patterns;
    divideWord = makeDivideWord(() =>
      // It adds its words to the exceptions it is given, so it gets a copy.
      createHyphenator([levels, tree, { ...exceptions }], { hyphenChar: SOFT_HYPHEN }),
    );
  });
  return loading;
}
