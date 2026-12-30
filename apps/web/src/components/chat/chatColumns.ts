import {
  CHAT_LINE_WIDTH_STEP,
  LOWEST_CHAT_MIN_LINE_WIDTH,
  MAX_CHAT_COLUMNS,
  MAX_CHAT_LINE_WIDTH,
  MIN_CHAT_LINE_WIDTH,
  type ChatColumnsWhenNarrow,
} from "@t3tools/contracts/settings";

export const CHAT_COLUMN_GAP = 24;
export interface ChatColumnsRequest {
  readonly columns: number;
  readonly fit: boolean;
  /** Null follows the chat width setting. */
  readonly lineWidth: number | null;
  /**
   * Characters per line below which columns do not fit. A chat that keeps its columns goes down to
   * the lowest value of this setting instead. A narrower line width asked for wins.
   */
  readonly minLineWidth: number;
  readonly whenNarrow: ChatColumnsWhenNarrow;
  /** How many columns the chat's content fills; null shows all of them however short it is. */
  readonly filled: number | null;
}

export interface ChatColumns {
  /** The columns it shows. */
  readonly count: number;
  /** The columns it shows once its content fills them. */
  readonly fullCount: number;
  /** Columns the pane fits at the shortest lines allowed. */
  readonly maxCount: number;
  /** Characters per line. */
  readonly chars: number;
  /** The widest line on offer: one that keeps a fixed count, or any that fits one column. */
  readonly maxChars: number;
  /** One column's width in pixels. */
  readonly width: number;
}

const columnWidth = (chars: number, charWidth: number) => Math.ceil(chars * charWidth);

/** The room `count` columns take, gaps included. */
export const spanWidth = (count: number, width: number, gap = CHAT_COLUMN_GAP) =>
  count * width + (count - 1) * gap;

/** A line of the chat, to measure how wide its letters are. */
export const LINE_WIDTH_SAMPLE =
  "The side panel and the chat tabs share one shortcut. The app checks where your focus is, then decides which one to close.";

export const clampLineWidth = (chars: number) =>
  Math.max(
    MIN_CHAT_LINE_WIDTH,
    Math.min(MAX_CHAT_LINE_WIDTH, Math.round(chars / CHAT_LINE_WIDTH_STEP) * CHAT_LINE_WIDTH_STEP),
  );

/** The line width asked for, in characters; a chat width preset counts as the width it draws. */
const requestedLineWidth = (request: ChatColumnsRequest, charWidth: number, presetWidth: number) =>
  request.lineWidth ?? clampLineWidth(presetWidth / charWidth);

/** Shortens the lines step by step, down to the shortest allowed, before it drops columns. */
export function resolveChatColumns({
  request,
  available,
  charWidth,
  presetWidth,
  gap = CHAT_COLUMN_GAP,
}: {
  readonly request: ChatColumnsRequest;
  readonly available: number;
  readonly charWidth: number;
  readonly presetWidth: number;
  readonly gap?: number;
}): ChatColumns {
  const fitting = (chars: number) =>
    Math.max(
      1,
      Math.min(
        MAX_CHAT_COLUMNS,
        Math.floor((available + gap) / (columnWidth(chars, charWidth) + gap)),
      ),
    );
  const lineWidth = requestedLineWidth(request, charWidth, presetWidth);
  const shortest = Math.min(
    request.whenNarrow === "keep" ? LOWEST_CHAT_MIN_LINE_WIDTH : request.minLineWidth,
    lineWidth,
  );
  const maxCount = fitting(shortest);
  const count = request.fit
    ? fitting(lineWidth)
    : request.whenNarrow === "one" && request.columns > maxCount
      ? 1
      : Math.min(request.columns, maxCount);
  const widestLine = (columns: number) => {
    let chars = MAX_CHAT_LINE_WIDTH;
    while (chars > shortest && spanWidth(columns, columnWidth(chars, charWidth), gap) > available)
      chars -= CHAT_LINE_WIDTH_STEP;
    return chars;
  };
  const maxChars = widestLine(request.fit ? 1 : count);
  const shown = Math.min(count, Math.max(1, request.filled ?? count));
  // One column on a chat width preset keeps the preset's own width.
  if (shown === 1 && request.lineWidth === null) {
    const width = Math.min(presetWidth, available);
    return {
      count: shown,
      fullCount: count,
      maxCount,
      maxChars,
      width,
      chars: Math.round(width / charWidth),
    };
  }
  // From two on they are as wide as all of them will be, so a column that joins wraps nothing anew.
  const chars = Math.min(lineWidth, widestLine(shown === 1 ? 1 : count));
  return {
    count: shown,
    fullCount: count,
    maxCount,
    maxChars,
    chars,
    width: Math.min(columnWidth(chars, charWidth), available),
  };
}

/** What a message box and its margins cover of the last column, whatever is in it now. */
const COVERED_PX = 140;
interface ColumnShares {
  readonly covered: number;
  /** A column joins once the content would fill this share of it. */
  readonly joinsAt: number;
  /** It goes again below this share, so that a new line width does not take it back at once. */
  readonly goesBelow: number;
}
/** Not for a single line of a growing chat, whose heights are only estimates while it opens. */
const CHAT_SHARES: ColumnShares = { covered: COVERED_PX, joinsAt: 0.25, goesBelow: 0.1 };
/** A finished page takes its next column as soon as it would have to scroll. */
export const PAGE_SHARES: ColumnShares = { covered: 0, joinsAt: 0, goesBelow: -0.15 };

/** The columns that content of this height fills, or `shown` while it is close to that. */
export function filledChatColumns(
  content: number,
  columnHeight: number,
  shown: number | null,
  { covered, joinsAt, goesBelow }: ColumnShares = CHAT_SHARES,
) {
  if (columnHeight <= 0) return shown;
  const reaches = (count: number, share: number) =>
    content > Math.max(1, (count - 1 + share) * columnHeight - covered);
  let count = 1;
  while (count < MAX_CHAT_COLUMNS && reaches(count + 1, joinsAt)) count += 1;
  return shown !== null && count < shown && reaches(shown, goesBelow) ? shown : count;
}
