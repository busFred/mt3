import { type MarkdownTextBlock, markdownTextBlocks } from "@t3tools/shared/markdownTextBlocks";
import { THREAD_FIND_BLOCK_TAGS } from "@t3tools/shared/threadFindBlockTags";

import { isUnselectable } from "~/lib/assistantTextSelection";
import type { FileLineSelectionRange } from "./FileSelectionToolbar";
import type { MarkdownPiece, RenderedTextBlock } from "./markdownPieces";

const lineBreaks = (text: string) => text.split("\n").length - 1;
/** Both parsers agree on letters and digits; quotes, spaces and markup can differ. */
const keyOf = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, "");
const HTML_MARKUP = /<\/?[a-z][^>]*>|&#?\w+;/gi;
/** Words and whole numbers: `1.00` is not `100`. */
const WORDS = /\p{N}+(?:[.,]\p{N}+)*|\p{L}+/gu;
/** Shown text that is not written in the file as it is shown. */
const DRAWN = "svg, .katex, [data-footnote-ref], [data-footnote-backref], [data-markdown-copy]";

/** All of a block's text but the kind of its spaces. */
const exactText = (text: string) => text.replace(/\s+/g, " ").trim();

function groupBy<T>(items: readonly T[], keyOfItem: (item: T) => string) {
  const groups = new Map<string, number[]>();
  for (const [index, item] of items.entries()) {
    const key = keyOfItem(item);
    const group = groups.get(key);
    if (group) group.push(index);
    else groups.set(key, [index]);
  }
  return groups;
}

/** Which source block each rendered one is, or null where that is not certain. */
function matchTextBlocks(
  rendered: readonly RenderedTextBlock[],
  { blocks: source, html }: ReturnType<typeof markdownTextBlocks>,
): (MarkdownTextBlock | null)[] {
  const matches: number[] = rendered.map(() => -1);
  const looseKey = ({ text, isNote }: Pick<RenderedTextBlock, "text" | "isNote">) =>
    `${isNote ? "note" : "text"}:${keyOf(text)}`;
  const inSource = groupBy(source, looseKey);
  // Text in HTML is shown, but is no block of the file.
  const htmlText = html.map((text) => keyOf(text.replace(HTML_MARKUP, ""))).join(" ");
  for (const [key, indices] of groupBy(rendered, looseKey)) {
    const same = inSource.get(key);
    if (!same || key.endsWith(":") || htmlText.includes(key.slice("text:".length))) continue;
    if (same.length === 1 && indices.length === 1) {
      matches[indices[0]!] = same[0]!;
      continue;
    }
    if (key.startsWith("note:")) {
      // Notes stand in the order of their numbers, not of the file: only their own text tells.
      const exactInSource = groupBy(same, (index) => exactText(source[index]!.text));
      for (const [text, at] of groupBy(indices, (index) => exactText(rendered[index]!.text))) {
        const exact = exactInSource.get(text);
        if (at.length === 1 && exact?.length === 1) matches[indices[at[0]!]!] = same[exact[0]!]!;
      }
      continue;
    }
    // As often in both and each pair alike, so the first is the first.
    const isSameSequence =
      same.length === indices.length &&
      indices.every(
        (index, at) => exactText(rendered[index]!.text) === exactText(source[same[at]!]!.text),
      );
    if (isSameSequence) for (const [at, index] of indices.entries()) matches[index] = same[at]!;
  }
  // A pair that crosses another proves nothing. Notes stand in another order than in the file.
  const ordered = [...rendered.keys()].filter(
    (index) => matches[index]! >= 0 && !rendered[index]!.isNote,
  );
  const crossed = new Set<number>();
  let highest = -1;
  for (const index of ordered) {
    if (matches[index]! < highest) crossed.add(index);
    highest = Math.max(highest, matches[index]!);
  }
  let lowest = source.length;
  for (const index of ordered.toReversed()) {
    if (matches[index]! > lowest) crossed.add(index);
    lowest = Math.min(lowest, matches[index]!);
  }
  return matches.map((match, index) => (crossed.has(index) ? null : (source[match] ?? null)));
}

/** Finds the lines of a Markdown file that its rendered text comes from. */
export function markdownSourceLines(
  markdown: string,
  pieces: readonly MarkdownPiece[],
  math: boolean,
) {
  const lines = markdown.split(/\r\n|\r|\n/);
  const source = markdownTextBlocks(markdown, math);
  const rendered = pieces.flatMap((piece) => piece.textBlocks);
  const matches = matchTextBlocks(rendered, source);
  const firstOf: number[] = [];
  let count = 0;
  for (const piece of pieces) {
    firstOf.push(count);
    count += piece.textBlocks.length;
  }
  firstOf.push(count);
  const notes = source.blocks.filter(({ isNote }) => isNote);

  const certainBefore = (index: number) =>
    matches.findLast((match, at) => at < index && match !== null && !match.isNote);
  const certainAfter = (index: number) =>
    matches.find((match, at) => at > index && match !== null && !match.isNote);

  return {
    /** Whether words stand in these lines, as a check on everything above. */
    hold({ startLine, endLine }: FileLineSelectionRange, words: readonly string[]): boolean {
      const held = lines
        .slice(startLine - 1, endLine)
        .join("\n")
        .replace(/[\\*_~`]/g, "");
      return words.every((word) => held.includes(word));
    },
    /** The counts of a piece's blocks: from its own first to the next piece's. */
    blocksOf: (piece: number) => [firstOf[piece]!, firstOf[piece + 1]!] as const,
    rendered,
    /**
     * The lines of the blocks from `first` to `last`, or of what is between two when `last` is the
     * one before `first`. Where a block is not certain, all lines between its certain neighbors.
     */
    linesOf(first: number, last: number): FileLineSelectionRange {
      const one = (index: number) => (first <= last ? (matches[index] ?? null) : null);
      const [from, to] = [one(first), one(last)];
      const isNote = rendered[first]?.isNote === true || rendered[last]?.isNote === true;
      let startLine = 1;
      let endLine = lines.length;
      if (isNote && notes.length > 0) {
        const shown = from !== null && from === to ? [from] : notes;
        return {
          startLine: Math.min(...shown.map((note) => note.startLine)),
          endLine: Math.max(...shown.map((note) => note.endLine)),
        };
      }
      const [before, after] = [
        certainBefore(first),
        certainAfter(last + (rendered[last]?.inside ?? 0)),
      ];
      // Another cell can share its line.
      if (before) startLine = before.endLine + (before.isCell ? 0 : 1);
      if (after) endLine = after.startLine - (after.isCell ? 0 : 1);
      if (from) startLine = from.startLine;
      if (to) endLine = to.endLine;
      if (startLine > endLine) [startLine, endLine] = [endLine, startLine];
      const isBlank = (line: number) => (lines[line - 1] ?? "").trim() === "";
      while (startLine < endLine && isBlank(startLine)) startLine++;
      while (endLine > startLine && isBlank(endLine)) endLine--;
      return { startLine, endLine };
    },
    /** The line `before` line breaks into a block's text, when its breaks are those of the file. */
    lineIn(index: number, before: number, all: number): number | null {
      const match = matches[index];
      if (!match) return null;
      const breaks = match.isCode ? lineBreaks(match.text) : match.endLine - match.startLine;
      return breaks === all ? match.textLine + before : null;
    },
  };
}
type SourceLines = ReturnType<typeof markdownSourceLines>;

interface TextPoint {
  readonly node: Text;
  readonly offset: number;
}

/** The first and the last letter of a selection that can be read, not the space around them. */
function selectedWords(
  range: Range,
): { start: TextPoint; end: TextPoint; words: readonly string[] } | null {
  const { commonAncestorContainer: common } = range;
  const root = common.nodeType === 3 ? common.parentNode! : common;
  const walker = root.ownerDocument!.createTreeWalker(root, 4);
  let start: TextPoint | null = null;
  let end: TextPoint | null = null;
  const words: string[] = [];
  for (let next = walker.nextNode(); next; next = walker.nextNode()) {
    const node = next as Text;
    if (!range.intersectsNode(node)) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    const text = node.data.slice(from, to);
    if (text.trim() === "" || isUnselectable(node)) continue;
    start ??= { node, offset: from + text.search(/\S/) };
    end = { node, offset: from + text.trimEnd().length };
    if (!node.parentElement?.closest(DRAWN)) words.push(...(text.match(WORDS) ?? []));
  }
  return start && end && { start, end, words };
}

const textBefore = (block: Element, { node, offset }: TextPoint) => {
  const range = block.ownerDocument.createRange();
  range.selectNodeContents(block);
  const all = range.toString().trimEnd();
  range.setEnd(node, offset);
  return { before: lineBreaks(range.toString()), all: lineBreaks(all) };
};

/** The lines around one end of a selection: its own where that is certain, or its block's. */
function linesAt(lines: SourceLines, point: TextPoint): FileLineSelectionRange | null {
  const parent = point.node.parentElement;
  const row = parent?.closest<HTMLElement>("[data-markdown-find-row]");
  if (!parent || !row) return null;
  const [firstOfRow, firstOfNext] = lines.blocksOf(Number(row.dataset.markdownFindRow));
  const blocks = [...row.querySelectorAll<HTMLElement>("[data-markdown-block]")];
  const indexOf = (block: HTMLElement) => firstOfRow + Number(block.dataset.markdownBlock);

  const exact = (index: number, block: Element) => {
    const { before, all } = textBefore(block, point);
    const line = lines.lineIn(index, before, all);
    return line === null ? lines.linesOf(index, index) : { startLine: line, endLine: line };
  };
  let block: Element | null = parent;
  while (block !== row && !THREAD_FIND_BLOCK_TAGS.has(block!.localName))
    block = block!.parentElement;
  const own = blocks.find((candidate) => candidate === block);
  if (own) return exact(indexOf(own), own);

  // Code and what is drawn from it carry no number: they stand between two blocks that do.
  const isAfter = (candidate: Element) =>
    (candidate.compareDocumentPosition(point.node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  const previous = blocks.findLast(isAfter);
  const next = blocks.find((candidate) => !isAfter(candidate));
  const holds = previous?.contains(point.node) === true;
  const first = previous ? indexOf(previous) + (holds ? 0 : 1) : firstOfRow;
  const last = (next ? indexOf(next) : firstOfNext) - 1;
  const code = parent.closest("pre");
  if (code && row.contains(code)) {
    const key = keyOf(code.textContent);
    const same = lines.rendered.flatMap(({ text }, index) =>
      index >= first && index <= last && keyOf(text) === key ? [index] : [],
    );
    if (same.length === 1) return exact(same[0]!, code);
  }
  return lines.linesOf(first, last);
}

/** The lines that a rendered Markdown file's selected words come from; "unknown" when in doubt. */
export function selectedSourceLines(
  range: Range,
  readLines: () => SourceLines,
): FileLineSelectionRange | "unknown" | null {
  const selected = selectedWords(range);
  if (selected === null) return null;
  const lines = readLines();
  const [start, end] = [linesAt(lines, selected.start), linesAt(lines, selected.end)];
  if (start === null || end === null) return null;
  // Notes stand below the text, wherever the file has them.
  const found = {
    startLine: Math.min(start.startLine, end.startLine),
    endLine: Math.max(start.endLine, end.endLine),
  };
  return lines.hold(found, selected.words) ? found : "unknown";
}
