import {
  contentColumn,
  indentWidth,
} from "@t3tools/client-runtime/composer-editor/list-continuation";
import {
  isClosingFence,
  parseOpeningFence,
  readTableLines,
} from "@t3tools/client-runtime/composer-editor/rich-text-doc";

export type ComposerListFormat = "bulletList" | "orderedList" | "taskList";
export type ComposerBlockFormat = ComposerListFormat | "blockquote" | "codeBlock";

export type ComposerTextEdit = { value: string; start: number; end: number };

type Line = {
  text: string;
  start: number;
  end: number;
  fence: number | null;
  /** A row of a table is part of the table, not a line that can take a style. */
  inTable: boolean;
};
type Replaced = { text: string; before: number; after: number };

const QUOTE = /^>[ \t]?/;
const LIST_ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])(?:([ \t]+)(\[[ xX]\](?=[ \t]|$)[ \t]*)?|$)/;
const HEADING = /^#{1,6}[ \t]+/;
const RULE = /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/;

function readLines(value: string): Line[] {
  let start = 0;
  let open: { fence: string; index: number } | null = null;
  let tableEnd = 0;
  return value.split("\n").map((text, index, texts) => {
    if (!open && index >= tableEnd) {
      const table = readTableLines(texts, index);
      if (table) tableEnd = index + table.rows.length + 1;
    }
    const line: Line = {
      text,
      start,
      end: start + text.length,
      fence: open?.index ?? null,
      inTable: index < tableEnd,
    };
    start = line.end + 1;
    if (open) {
      if (isClosingFence(text, open.fence)) open = null;
    } else {
      const opening = parseOpeningFence(text);
      if (opening) {
        open = { fence: opening.fence, index };
        line.fence = index;
      }
    }
    return line;
  });
}

function parseItem(line: string) {
  const match = RULE.test(line) ? null : LIST_ITEM.exec(line);
  if (!match) return null;
  const marker = match[2]!;
  const format: ComposerListFormat = match[4]
    ? "taskList"
    : /\d/.test(marker)
      ? "orderedList"
      : "bulletList";
  return {
    format,
    indent: match[1]!,
    marker,
    space: match[3] ?? " ",
    prefix: match[0].length,
  };
}

const columnOf = (item: { indent: string; marker: string; space: string }) =>
  contentColumn(item.indent, item.marker.length, item.space);

function finish(lines: Line[], replaced: Replaced[], selection: { start: number; end: number }) {
  const place = (offset: number) => {
    let added = 0;
    for (const [index, line] of lines.entries()) {
      const next = replaced[index]!;
      if (offset <= line.end) {
        const into = Math.max(0, offset - line.start - next.before);
        return line.start + added + next.after + into;
      }
      added += next.text.length - line.text.length;
    }
    return offset + added;
  };
  return {
    value: replaced.map(({ text }) => text).join("\n"),
    start: place(selection.start),
    end: place(selection.end),
  };
}

function toggleCodeBlock(
  lines: Line[],
  first: number,
  last: number,
  value: string,
  selection: { start: number; end: number },
): ComposerTextEdit | null {
  const { fence } = lines[first]!;
  if (fence !== null) {
    const inside = lines.filter((line) => line.fence === fence);
    if (lines[last]!.fence !== fence) return null;
    const closed =
      inside.length > 1 &&
      isClosingFence(inside.at(-1)!.text, parseOpeningFence(inside[0]!.text)!.fence);
    const body = inside.slice(1, closed ? -1 : undefined);
    const from = inside[0]!.start;
    const bodyStart = body[0]?.start ?? from;
    const text = body.map((line) => line.text).join("\n");
    const place = (offset: number) => from + Math.max(0, Math.min(text.length, offset - bodyStart));
    return {
      value: value.slice(0, from) + text + value.slice(inside.at(-1)!.end),
      start: place(selection.start),
      end: place(selection.end),
    };
  }
  const touched = lines.slice(first, last + 1);
  if (touched.some((line) => line.fence !== null || line.inTable)) return null;
  const body = touched.map((line) => line.text).join("\n");
  const longest = Math.max(2, ...[...body.matchAll(/`+/g)].map(([run]) => run.length));
  const fenceText = "`".repeat(longest + 1);
  const from = touched[0]!.start;
  const shift = fenceText.length + (body ? 1 : 0);
  return {
    value: `${value.slice(0, from)}${fenceText}${body ? `\n${body}` : ""}\n${fenceText}${value.slice(from + body.length)}`,
    start: selection.start + shift,
    end: selection.end + shift,
  };
}

/** Turns a block style of the selected lines on or off in the prompt's Markdown. */
export function toggleComposerBlock(
  value: string,
  selection: { start: number; end: number },
  format: ComposerBlockFormat,
): ComposerTextEdit | null {
  const lines = readLines(value);
  const first = lines.findIndex((line) => selection.start <= line.end);
  let last = lines.findIndex((line) => selection.end <= line.end);
  if (first < 0 || last < 0) return null;
  if (last > first && selection.end === lines[last]!.start) last -= 1;
  if (format === "codeBlock") return toggleCodeBlock(lines, first, last, value, selection);

  const isTouched = (line: Line, index: number) =>
    index >= first &&
    index <= last &&
    line.fence === null &&
    !line.inTable &&
    !RULE.test(line.text) &&
    (first === last || line.text.trim() !== "");
  const touched = lines.filter(isTouched);
  if (touched.length === 0) return null;
  const replaced = lines.map(({ text }): Replaced => ({ text, before: 0, after: 0 }));

  if (format === "blockquote") {
    const off = touched.every((line) => QUOTE.test(line.text));
    for (const [index, line] of lines.entries()) {
      if (!isTouched(line, index)) continue;
      const before = QUOTE.exec(line.text)?.[0].length ?? 0;
      if (!off && before > 0) continue;
      replaced[index] = off
        ? { text: line.text.slice(before), before, after: 0 }
        : { text: `> ${line.text}`, before: 0, after: 2 };
    }
    return finish(lines, replaced, selection);
  }

  const off = touched.every((line) => parseItem(line.text)?.format === format);
  // The next number at each indent, from the items above the selection.
  const counters = new Map<number, number>();
  if (format === "orderedList" && !off) {
    let innermost = Number.POSITIVE_INFINITY;
    for (let index = first - 1; index >= 0; index -= 1) {
      const item = parseItem(lines[index]!.text);
      if (!item) break;
      const width = indentWidth(item.indent);
      if (width >= innermost) continue;
      innermost = width;
      if (item.format === "orderedList") counters.set(width, Number.parseInt(item.marker, 10) + 1);
    }
  }
  // Items below one whose text moved right move with it, or they would no longer be nested in it.
  const moved: { indent: number; by: number }[] = [];
  for (let index = first; index < lines.length; index += 1) {
    const line = lines[index]!;
    const mine = isTouched(line, index);
    const item = line.fence === null ? parseItem(line.text) : null;
    if (!mine && index > last && !item) break;
    if (!mine && !item) continue;
    const width = indentWidth(item?.indent ?? "");
    while (moved.length > 0 && moved.at(-1)!.indent >= width) moved.pop();
    const indent = (item?.indent ?? "") + " ".repeat(moved.at(-1)?.by ?? 0);
    if (mine && off) {
      replaced[index] = { text: line.text.slice(item!.prefix), before: item!.prefix, after: 0 };
      continue;
    }
    let marker = item?.marker ?? "-";
    const numbered = mine ? format === "orderedList" : item!.format === "orderedList";
    if (mine) marker = "-";
    if (numbered && (mine || counters.has(width))) {
      const delimiter = item && /\d/.test(item.marker) ? item.marker.at(-1)! : ".";
      const number = counters.get(width) ?? 1;
      for (const key of counters.keys()) if (key > width) counters.delete(key);
      counters.set(width, number + 1);
      marker = `${number}${delimiter}`;
    }
    const space = mine ? " " : item!.space;
    const before = mine
      ? (item?.prefix ?? (QUOTE.exec(line.text) ?? HEADING.exec(line.text))?.[0].length ?? 0)
      : item!.indent.length + item!.marker.length;
    const prefix = mine
      ? `${indent}${marker} ${format === "taskList" ? "[ ] " : ""}`
      : `${indent}${marker}`;
    replaced[index] = {
      text: prefix + line.text.slice(before),
      before,
      after: prefix.length,
    };
    if (item) {
      const by = columnOf({ indent, marker, space }) - columnOf(item);
      moved.push({ indent: width, by: Math.max(0, by) });
    }
  }
  return finish(lines, replaced, selection);
}

/** Leaves the address selected, so that a paste replaces it. */
export function insertComposerLink(
  value: string,
  selection: { start: number; end: number },
): ComposerTextEdit {
  const selected = value.slice(selection.start, selection.end);
  // A link holds no line end and no other link, which chips are in the Markdown.
  const usable = selected !== "" && !/[\n[\]]/.test(selected);
  const from = usable ? selection.start : selection.end;
  const label = usable ? selected : "text";
  const start = from + label.length + 3;
  return {
    value: `${value.slice(0, from)}[${label}](url)${value.slice(selection.end)}`,
    start,
    end: start + 3,
  };
}
