import { expect, it } from "vite-plus/test";

import type { RowBoxes, Span } from "../chat/timelineColumnLayout";
import { findPageInsets, findPageStart, layOutPage, type PageBlock } from "./pageColumns.logic";

const LINE = 22;
const PADDING = 24;
const VIEWPORT = 800;
const STEP = VIEWPORT - 40 - PADDING;

/** Sections of a heading, paragraphs and one figure of this height, below each other. */
function page(figures: ReadonlyArray<number>) {
  const blocks: Array<PageBlock & { readonly boxes: RowBoxes }> = [];
  let top = PADDING;
  const add = (height: number, isHeading: boolean, boxes: RowBoxes) => {
    blocks.push({ top, bottom: top + height, isHeading, boxes });
    top += height + 10;
  };
  const text = (count: number, isHeading = false) =>
    add(count * LINE, isHeading, {
      lines: Array.from({ length: count }, (_, line): Span => [line * LINE + 3, line * LINE + 19]),
      blocks: [],
    });
  for (const height of figures) {
    text(1, true);
    text(5);
    text(2);
    add(height, false, { lines: [], blocks: [[0, height]] });
    text(9);
  }
  const height = top + 64;
  const placed = (kind: keyof RowBoxes) =>
    blocks.flatMap((block) =>
      block.boxes[kind].map(([from, to]): Span => [block.top + from, block.top + to]),
    );
  return {
    blocks,
    height,
    whole: placed("blocks"),
    pieces: [...placed("lines"), ...placed("blocks")],
  };
}

it.each([
  { columnCount: 2, figures: [256, 180, 420, 90, 256, 600, 300, 256] },
  { columnCount: 3, figures: [90, 420, 256, 256, 700, 180, 300, 90, 256, 420, 256, 300] },
])("shows every line of a page once, in $columnCount columns", ({ columnCount, figures }) => {
  const { blocks, height, whole, pieces } = page(figures);
  const input = {
    blocks,
    boxesOf: (block: number) => blocks[block]!.boxes,
    columnCount,
    step: STEP,
    viewport: VIEWPORT,
    height,
    padding: PADDING,
  };
  const start = findPageStart(input);
  const insets = findPageInsets(input, start);
  let known: { top: number; before: boolean } | null = null;
  const end = height - start - VIEWPORT;
  for (let scrollTop = 0; scrollTop <= end; scrollTop += 11) {
    const { columns, lastBlock } = layOutPage({
      ...input,
      start,
      insets,
      scrollTop,
      wasBefore: (top) => (known?.top === top ? known.before : null),
    });
    known = lastBlock;
    const at = `scrolled by ${scrollTop}`;
    for (const [index, { from, to, shift }] of columns.entries()) {
      // One column goes on where the last one stops, between lines and around whole blocks.
      if (index > 0) expect(from, at).toBe(columns[index - 1]!.to);
      expect(
        pieces.filter(([top, bottom]) => top < to - 1 && bottom > to + 1),
        at,
      ).toEqual([]);
      if (to < Infinity) {
        const foot = pieces.filter(([, bottom]) => bottom <= to + 1 && bottom > from);
        const last = Math.max(...foot.map(([, bottom]) => bottom));
        const headings = blocks.filter(({ isHeading }) => isHeading);
        expect(
          headings.some(({ top, bottom }) => last > top && last < bottom),
          at,
        ).toBe(false);
      }
      // Whatever a column has beside another one is inside the pane.
      for (const [top, bottom] of pieces) {
        if (top < from || bottom > to) continue;
        if (index > 0) expect(top + shift - scrollTop, at).toBeGreaterThanOrEqual(-1);
        if (index < columnCount - 1)
          expect(bottom + shift - scrollTop, at).toBeLessThanOrEqual(VIEWPORT);
      }
    }
    if (scrollTop === 0) {
      expect(columns[0]!.shift).toBe(0);
      const firstOfLast = Math.min(
        ...blocks.map((block) => block.top).filter((top) => top >= columns.at(-1)!.from - 1),
      );
      expect(firstOfLast + columns.at(-1)!.shift).toBeGreaterThanOrEqual(PADDING - 1);
    }
    const lastLine = pieces.at(-1 - whole.length)![1];
    if (scrollTop + 11 > end)
      expect(lastLine + columns.at(-1)!.shift - scrollTop).toBeLessThanOrEqual(VIEWPORT);
  }
});
