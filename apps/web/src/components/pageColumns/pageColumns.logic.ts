import {
  type ColumnsLayout,
  layOutColumns,
  type RowBoxes,
  type Span,
} from "../chat/timelineColumnLayout";

/**
 * A page in the columns of the chat. It is one strip too, counted here from its own top. The chat's
 * layout sets where the columns split; this turns that into how far each column moves its part.
 */

/** A paragraph, a list, a figure: what moves to a column as a whole, or crosses into the next. */
export interface PageBlock {
  readonly top: number;
  readonly bottom: number;
  /** Stays with the first line below it. */
  readonly isHeading: boolean;
}

/** Blocks that stand beside each other, or a heading with what it is for. */
interface PageRow {
  readonly top: number;
  readonly bottom: number;
  readonly blocks: ReadonlyArray<number>;
}

export interface PageColumn {
  /** The part of the strip it shows. The first column begins, and the last one ends, anywhere. */
  readonly from: number;
  readonly to: number;
  /** How far below its place in the strip that part is drawn. */
  readonly shift: number;
}

/** A block that went whole to one side of the split between two columns. */
export interface PageGap {
  /** The column without it, from the first. */
  readonly column: number;
  readonly edge: "top" | "foot";
  readonly height: number;
  readonly block: Span;
  /** What scrolling by brings it to that column. */
  readonly toOther: number;
}

export interface PageInput {
  readonly blocks: ReadonlyArray<PageBlock>;
  /** The lines of a block around `y`, and what in it must not be split, from its own top. */
  readonly boxesOf: (block: number, y: number) => RowBoxes;
  readonly columnCount: number;
  /** What a column shows of the strip before the next one goes on. */
  readonly step: number;
  /** How high the pane is, and the strip. */
  readonly viewport: number;
  readonly height: number;
  /** What stays free above the first line. */
  readonly padding: number;
}

function pageRows(blocks: ReadonlyArray<PageBlock>): PageRow[] {
  const rows: Array<{ top: number; bottom: number; blocks: number[] }> = [];
  let heading = false;
  for (const [index, { top, bottom, isHeading }] of blocks.entries()) {
    const last = rows.at(-1);
    if (last && (heading || top < last.bottom - 1)) {
      last.bottom = Math.max(last.bottom, bottom);
      last.blocks.push(index);
    } else rows.push({ top, bottom, blocks: [index] });
    heading = isHeading;
  }
  return rows;
}

const moved = (spans: ReadonlyArray<Span>, by: number) =>
  by === 0 ? spans : spans.map(([top, bottom]): Span => [top + by, bottom + by]);

/** What a row has around `y`, with its heading and the first line below that as one piece. */
function rowBoxes({ blocks, boxesOf, step }: PageInput, row: PageRow, y: number): RowBoxes {
  const lines: Span[] = [];
  const whole: Span[] = [];
  let headingEnd: number | null = null;
  for (const index of row.blocks) {
    const { top, isHeading } = blocks[index]!;
    const offset = top - row.top;
    const boxes = boxesOf(index, y - offset);
    lines.push(...moved(boxes.lines, offset));
    whole.push(...moved(boxes.blocks, offset));
    if (isHeading) headingEnd = blocks[index]!.bottom - row.top;
    else if (headingEnd !== null) {
      const start = boxesOf(index, 0);
      const [first] = [...start.lines, ...start.blocks].toSorted((a, b) => a[0] - b[0]);
      const end = first ? first[1] + offset : headingEnd;
      whole.push([0, end <= step ? end : headingEnd]);
      headingEnd = null;
    }
  }
  return { lines, blocks: whole };
}

function layOutAt(
  input: PageInput,
  rows: ReadonlyArray<PageRow>,
  at: number,
  wasBefore: (top: number) => boolean | null,
): ColumnsLayout {
  return layOutColumns({
    rowCount: rows.length,
    heightOf: (row) => (rows[row + 1]?.top ?? rows[row]!.bottom) - rows[row]!.top,
    anchor: { row: 0, top: rows[0]!.top - at },
    boxesAt: (row, y) => rowBoxes(input, rows[row]!, y),
    columnCount: input.columnCount - 1,
    columnHeight: input.step,
    stripTop: -Infinity,
    // What can still scroll, or what stays free below the last line of a short page.
    room: Math.abs(input.height - input.viewport - at),
    wasBefore: (row, top) => wasBefore(rows[row]!.top + top),
    maxBlockShare: 1,
  });
}

/** Where the last column is on the strip while the first one shows the page's beginning. */
export function findPageStart(input: PageInput): number {
  const rows = pageRows(input.blocks);
  let low = 0;
  let high = input.columnCount * input.step;
  while (rows.length > 0 && high - low > 0.5) {
    const middle = (low + high) / 2;
    if (middle + layOutAt(input, rows, middle, () => null).top <= 0.5) low = middle;
    else high = middle;
  }
  return Math.floor(low);
}

function placeColumns(
  input: PageInput,
  start: number,
  scrollTop: number,
  wasBefore: (top: number) => boolean | null,
) {
  const rows = pageRows(input.blocks);
  const at = start + scrollTop;
  const { seams, ends, listTop } = layOutAt(input, rows, at, wasBefore);
  const columns: PageColumn[] = ends.map((end, index) => ({
    from: index === ends.length - 1 ? -Infinity : at + seams[index + 1]!.start,
    to: at + seams[index]!.stop,
    shift: scrollTop + input.step - at - end,
  }));
  columns.reverse();
  // The page's beginning never stands lower than the top of its column.
  columns[0] = { ...columns[0]!, shift: Math.min(columns[0]!.shift, scrollTop) };
  columns.push({ from: at + seams[0]!.start, to: Infinity, shift: scrollTop - at - listTop });
  return { rows, at, seams, columns };
}

/** At the page's beginning: how much lower each later column has to start for the same free top. */
export function findPageInsets(input: PageInput, start: number): ReadonlyArray<number> {
  const { rows, columns } = placeColumns(input, start, 0, () => null);
  return columns.map(({ from, shift }, column) => {
    if (column === 0) return 0;
    let first = Infinity;
    for (const row of rows) {
      if (row.bottom <= from + 1) continue;
      if (row.top >= from - 1) first = Math.min(first, row.top);
      else
        for (const [top] of [
          ...rowBoxes(input, row, from - row.top).lines,
          ...rowBoxes(input, row, from - row.top).blocks,
        ])
          if (row.top + top >= from - 1) first = Math.min(first, row.top + top);
      if (first < Infinity) break;
    }
    return first === Infinity ? 0 : input.padding - first - shift;
  });
}

/** What each column shows, from the first. */
export function layOutPage(
  input: PageInput & {
    readonly start: number;
    readonly insets: ReadonlyArray<number>;
    readonly scrollTop: number;
    /** Whether a block of this top stood before the last column the last time. */
    readonly wasBefore: (top: number) => boolean | null;
  },
) {
  const { start, insets, scrollTop, columnCount } = input;
  const { rows, at, seams, columns } = placeColumns(
    input,
    start,
    scrollTop,
    // The beginning looks the same however the page was scrolled there.
    scrollTop <= 0 ? () => null : input.wasBefore,
  );
  const shown = columns.map((column, index) => {
    const inset = insets[index] ?? 0;
    return {
      ...column,
      shift: column.shift + Math.sign(inset) * Math.max(0, Math.abs(inset) - scrollTop),
    };
  });
  const gaps = seams.flatMap(({ row, start: from, stop, block }, index): PageGap[] => {
    if (!block) return [];
    const after = columnCount - 1 - index;
    const top = rows[row]!.top;
    const column = block.before ? after : after - 1;
    const { shift } = shown[column]!;
    return [
      {
        column,
        edge: block.before ? "top" : "foot",
        height: block.before
          ? at + from + shift - scrollTop
          : input.step - (at + stop + shift - scrollTop),
        block: [top + block.top, top + block.bottom],
        toOther: block.toOther,
      },
    ];
  });
  const last = seams[0]!.block;
  return {
    columns: shown,
    gaps,
    /** Where the strip is at the top of the last column. */
    at,
    lastBlock: last && { top: rows[seams[0]!.row]!.top + last.top, before: last.before },
  };
}
