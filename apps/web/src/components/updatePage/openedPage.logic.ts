import type { SessionUpdateOpenResult, SessionUpdateRow } from "@t3tools/contracts/sessionUpdates";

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

/** The page as one Markdown document, for the clipboard. */
export const updatePageMarkdown = (
  { title, sections }: Pick<SessionUpdateOpenResult, "title" | "sections">,
  asOf: string,
): string =>
  [
    `# ${title}`,
    asOf,
    ...sections.flatMap(({ heading, text }, index) => [`## ${index + 1}. ${heading}`, text.trim()]),
  ]
    .filter((part) => part !== "")
    .join("\n\n") + "\n";

/** A quote of a page for a message: where it is from, then its words. */
export const updatePageQuote = (link: string, words: string): string =>
  `${link}:\n${words
    .trim()
    .replaceAll(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n")}\n\n`;
