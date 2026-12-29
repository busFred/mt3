import type { SessionUpdateOpenResult, SessionUpdateRow } from "@t3tools/contracts/sessionUpdates";
import { figureStarts } from "@t3tools/shared/figure";
import { algorithmStarts, fenceLatexAlgorithms } from "@t3tools/shared/latexAlgorithms";

/**
 * Whether a page on screen has to be opened: it is not there yet, it changed, or the owner comes
 * back to one that is marked. One they mark as unread while they are on it stays marked.
 */
export function needsOpening({
  page,
  row,
  marksSince,
}: {
  readonly page: Pick<SessionUpdateOpenResult, "revision"> | null;
  readonly row: Pick<SessionUpdateRow, "revision" | "mark"> | null;
  /** Null until the page was opened or found unchanged since the owner came to it. */
  readonly marksSince: number | null;
}): boolean {
  if (row === null) return false;
  if (page === null || row.revision > page.revision) return true;
  return marksSince === null && row.mark !== null;
}

/**
 * What later changes of a page on screen are marked against. On a first opening everything is new,
 * so only what changes after it is worth a mark.
 */
export const marksSinceOf = ({
  mark,
  marksSince,
  revision,
}: Pick<SessionUpdateOpenResult, "mark" | "marksSince" | "revision">): number =>
  mark === "new" ? revision : marksSince;

/** The page as one Markdown document, for the clipboard. */
export const updatePageMarkdown = (
  {
    title,
    sections,
  }: {
    readonly title: string;
    readonly sections: ReadonlyArray<{ readonly heading: string; readonly text: string }>;
  },
  asOf: string,
): string =>
  [
    `# ${title}`,
    asOf,
    ...sections.flatMap(({ heading, text }, index) => [`## ${index + 1}. ${heading}`, text.trim()]),
  ]
    .filter((part) => part !== "")
    .join("\n\n") + "\n";

/** How many algorithms and figures a page has before each of its texts, for their numbers. */
export function numbersBefore(texts: ReadonlyArray<string>, pseudocode: boolean) {
  let algorithms = 0;
  let figures = 0;
  return texts.map((text) => {
    const before = { algorithms, figures };
    if (pseudocode) algorithms += algorithmStarts(fenceLatexAlgorithms(text)).length;
    figures += figureStarts(text).length;
    return before;
  });
}

/** A quote of a page for a message: where it is from, its words, and what was said to them. */
export const updatePageQuote = (link: string, words: string, comment = ""): string =>
  `${link}:\n${words
    .trim()
    .replaceAll(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n")}\n\n${comment === "" ? "" : `${comment}\n\n`}`;
