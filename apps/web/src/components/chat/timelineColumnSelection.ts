import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { textPlace } from "./justifiedText/justifiedText";
import { LIST_COLUMN, type TimelineColumnsController } from "./timelineColumnsController";

/**
 * Text selection over several timeline columns. The browser selects in the order of the page, where
 * the list stands before the columns that show what comes earlier, so a drag from one column into
 * another would select all that it did not pass. Such a drag selects in the list's own rows, which
 * are in reading order and stay mounted while they are selected; the columns paint their copies.
 */

const SELECTION_HIGHLIGHT = "t3-timeline-columns-selection";
const SELECTED_ATTRIBUTE = "data-timeline-columns-selection";
const ROW_SELECTOR = "[data-timeline-row-id]";
const COLUMNS_SELECTOR = "[data-timeline-columns]";
const FIELD_SELECTOR = "input,textarea,[contenteditable]";
const CONTROL_SELECTOR = `a,button,[role=button],${FIELD_SELECTOR}`;
/** Frames to wait for the list to mount the rows of a selection. */
const MAX_MOUNT_FRAMES = 60;

/** A place in a row's text, the same in each copy of the row. */
interface RowPlace {
  readonly rowId: string;
  readonly offset: number;
}

interface Pointer {
  readonly x: number;
  readonly y: number;
}

interface Press {
  readonly column: number;
  readonly at: Pointer;
  readonly clicks: number;
  pointer: Pointer;
  /** What was selected as the drag began: a caret, or the word of a double click. */
  origin: { readonly start: RowPlace; readonly end: RowPlace } | null;
  isSelecting: boolean;
  /** The drag left its column or began outside it. From then on the browser's selection is replaced. */
  hasCrossed: boolean;
  isHeld: boolean;
  frames: number;
}

const elementOf = (node: Node) => (isElementOfAnyWindow(node) ? node : node.parentElement);
const rowOf = (node: Node) => elementOf(node)?.closest<HTMLElement>(ROW_SELECTOR) ?? null;
const columnOf = (node: Node) =>
  Number(
    elementOf(node)?.closest<HTMLElement>("[data-timeline-column]")?.dataset.timelineColumn ??
      LIST_COLUMN,
  );

const rowsIn = (viewport: HTMLElement, column: number) =>
  column === LIST_COLUMN
    ? [...viewport.querySelectorAll<HTMLElement>(ROW_SELECTOR)].filter(
        (row) => row.closest(COLUMNS_SELECTOR) === null,
      )
    : [
        ...viewport.querySelectorAll<HTMLElement>(
          `[data-timeline-column="${column}"] ${ROW_SELECTOR}`,
        ),
      ];

function textOffset(row: Element, node: Node, offset: number) {
  const range = row.ownerDocument.createRange();
  range.setStart(row, 0);
  range.setEnd(node, offset);
  return range.toString().length;
}

function placeOf(node: Node, offset: number): RowPlace | null {
  const row = rowOf(node);
  const rowId = row?.dataset.timelineRowId;
  return row && rowId !== undefined ? { rowId, offset: textOffset(row, node, offset) } : null;
}

/** The place in the text of `rows` nearest to a point, among the lines between `top` and `bottom`. */
function nearestPlace(
  rows: ReadonlyArray<HTMLElement>,
  { x, y }: Pointer,
  { top, bottom }: { readonly top: number; readonly bottom: number },
): RowPlace | null {
  const range = rows[0]?.ownerDocument.createRange();
  if (!range) return null;
  let best: { readonly node: Text; readonly line: DOMRect; readonly away: number } | null = null;
  const away = (box: DOMRect) =>
    Math.max(box.top - y, y - box.bottom, 0) * 10_000 + Math.max(box.left - x, x - box.right, 0);
  const visit = (element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    if (box.height > 0 && (box.bottom < top || box.top > bottom)) return;
    const isText = getComputedStyle(element).userSelect !== "none" && element.offsetWidth !== 1;
    for (const child of element.childNodes) {
      if (isElementOfAnyWindow(child)) visit(child as HTMLElement);
      else if (isText && child.nodeType === Node.TEXT_NODE) {
        range.selectNodeContents(child);
        for (const line of range.getClientRects()) {
          const middle = (line.top + line.bottom) / 2;
          if (line.width === 0 || middle < top || middle > bottom) continue;
          if (!best || away(line) < best.away)
            best = { node: child as Text, line, away: away(line) };
        }
      }
    }
  };
  for (const row of rows) visit(row);
  // TypeScript does not see what `visit` assigns.
  const found = best as { readonly node: Text; readonly line: DOMRect } | null;
  if (!found) return null;
  let offset = 0;
  let distance = Infinity;
  for (let index = 0; index < found.node.length; index += 1) {
    range.setStart(found.node, index);
    range.setEnd(found.node, index + 1);
    for (const box of range.getClientRects()) {
      if (box.bottom <= found.line.top + 1 || box.top >= found.line.bottom - 1) continue;
      for (const [edge, at] of [
        [box.left, index],
        [box.right, index + 1],
      ] as const) {
        if (Math.abs(edge - x) >= distance) continue;
        distance = Math.abs(edge - x);
        offset = at;
      }
    }
  }
  return placeOf(found.node, offset);
}

/** The parts of a range in the list that the columns before it show too, in their own rows. */
export function rangesInColumns(viewport: HTMLElement, range: Range): Range[] {
  const root = viewport.querySelector(COLUMNS_SELECTOR);
  if (!root || range.collapsed || root.contains(range.startContainer)) return [];
  const listRows = new Map(
    rowsIn(viewport, LIST_COLUMN)
      .filter((row) => range.intersectsNode(row))
      .map((row) => [row.dataset.timelineRowId, row]),
  );
  if (listRows.size === 0) return [];
  return [...root.querySelectorAll<HTMLElement>(ROW_SELECTOR)].flatMap((copy) => {
    const row = listRows.get(copy.dataset.timelineRowId);
    if (!row) return [];
    const shown = copy.ownerDocument.createRange();
    shown.selectNodeContents(copy);
    const { startContainer, startOffset, endContainer, endOffset } = range;
    if (row.contains(startContainer)) {
      const start = textOffset(row, startContainer, startOffset);
      const { node, offset } = textPlace({ container: copy, offset: start }, true);
      shown.setStart(node, offset);
    }
    if (row.contains(endContainer)) {
      const end = textOffset(row, endContainer, endOffset);
      const { node, offset } = textPlace({ container: copy, offset: end }, false);
      shown.setEnd(node, offset);
    }
    return shown.collapsed ? [] : [shown];
  });
}

/** Whether a click is on what a column paints as selected, while the selection itself is in the list. */
export function isOnSelectedCopy({
  target,
  clientX,
  clientY,
}: Pick<MouseEvent, "target" | "clientX" | "clientY">): boolean {
  if (!isElementOfAnyWindow(target) || !target.closest(`[${SELECTED_ATTRIBUTE}]`)) return false;
  const doc = target.ownerDocument;
  const caret = doc.caretPositionFromPoint(clientX, clientY);
  const highlight = doc.defaultView?.CSS.highlights?.get(SELECTION_HIGHLIGHT);
  if (!caret || !highlight) return false;
  return [...highlight].some(
    (part) =>
      "isPointInRange" in part && (part as Range).isPointInRange(caret.offsetNode, caret.offset),
  );
}

/** Follows the selection in one timeline. `onWantedRows` runs as `wantedRows` changes. */
export function followColumnSelection(
  viewport: HTMLElement,
  controller: TimelineColumnsController,
  onWantedRows: () => void,
) {
  const doc = viewport.ownerDocument;
  const view = doc.defaultView!;
  let press: Press | null = null;
  let wanted: ReadonlyArray<string> = [];
  let frame: number | null = null;
  let painted: ReadonlyArray<Range> = [];
  /** The last selection was in this timeline. */
  let isWatching = false;

  const columnAt = (x: number) => {
    let nearest = LIST_COLUMN;
    let distance = Infinity;
    for (let column = LIST_COLUMN; ; column += 1) {
      const shown = controller.shownIn(column);
      if (!shown) return nearest;
      const away = Math.max(shown.left - x, x - shown.right, 0);
      if (away < distance) [nearest, distance] = [column, away];
    }
  };

  const placeAt = (column: number, pointer: Pointer) => {
    const shown = controller.shownIn(column);
    if (!shown) return null;
    const { left, right, top, bottom } = shown;
    const x = Math.max(left + 1, Math.min(right - 1, pointer.x));
    const y = Math.max(top + 1, Math.min(bottom - 1, pointer.y));
    const caret = doc.caretPositionFromPoint(x, y);
    if (caret && viewport.contains(caret.offsetNode) && columnOf(caret.offsetNode) === column) {
      const line = caret.getClientRect();
      const middle = line ? (line.top + line.bottom) / 2 : y;
      const place = placeOf(caret.offsetNode, caret.offset);
      if (place && middle > top && middle < bottom) return place;
    }
    return nearestPlace(rowsIn(viewport, column), { x, y }, { top, bottom });
  };

  const want = (rowIds: ReadonlyArray<string>) => {
    if (rowIds.length === wanted.length && rowIds.every((id, index) => id === wanted[index]))
      return;
    wanted = rowIds;
    onWantedRows();
  };

  /** Whether the list has the rows from one to the other, as far as they are on the screen. */
  const hasRowsBetween = (listRows: ReadonlySet<string | undefined>, from: string, to: string) => {
    const shown = [
      ...new Set(
        [...viewport.querySelectorAll<HTMLElement>(`${COLUMNS_SELECTOR} ${ROW_SELECTOR}`)].map(
          (row) => row.dataset.timelineRowId,
        ),
      ),
    ];
    const ends = [shown.indexOf(from), shown.indexOf(to)].map((at) => (at < 0 ? shown.length : at));
    return shown.slice(Math.min(...ends), Math.max(...ends)).every((id) => listRows.has(id));
  };

  /** Selects from where the drag began to a place, in the rows of one column. */
  const selectIn = (
    column: number,
    { start, end }: NonNullable<Press["origin"]>,
    focus: RowPlace,
  ) => {
    const rows = rowsIn(viewport, column);
    const rowIds = rows.map((row) => row.dataset.timelineRowId);
    const order = (a: RowPlace, b: RowPlace) =>
      rowIds.indexOf(a.rowId) - rowIds.indexOf(b.rowId) || a.offset - b.offset;
    if (![start, end, focus].every(({ rowId }) => rowIds.includes(rowId))) return false;
    if (column === LIST_COLUMN && !hasRowsBetween(new Set(rowIds), start.rowId, focus.rowId))
      return false;
    const isBackward = order(focus, start) < 0;
    const pointOf = ({ rowId, offset }: RowPlace, isStart: boolean) =>
      textPlace({ container: rows[rowIds.indexOf(rowId)]!, offset }, isStart);
    const from = pointOf(isBackward ? end : start, !isBackward);
    const to = pointOf(!isBackward && order(focus, end) < 0 ? end : focus, isBackward);
    const selection = doc.getSelection();
    if (
      selection?.anchorNode !== from.node ||
      selection.anchorOffset !== from.offset ||
      selection.focusNode !== to.node ||
      selection.focusOffset !== to.offset
    )
      selection?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
    return true;
  };

  const release = () => {
    press = null;
    if (frame !== null) view.cancelAnimationFrame(frame);
    frame = null;
    want([]);
  };

  const follow = () => {
    frame = null;
    if (!press?.isSelecting) return;
    const column = columnAt(press.pointer.x);
    const focusNode = doc.getSelection()?.focusNode;
    press.hasCrossed ||=
      column !== press.column || (focusNode != null && columnOf(focusNode) !== press.column);
    if (!press.hasCrossed) return;
    const { origin } = press;
    const focus = placeAt(column, press.pointer);
    if (origin && focus) {
      const isDone =
        (column === press.column && selectIn(column, origin, focus)) ||
        selectIn(LIST_COLUMN, origin, focus);
      if (!isDone) {
        want([origin.start.rowId, origin.end.rowId, focus.rowId]);
        press.frames += 1;
      } else if (!press.isHeld) return release();
    }
    if (!press.isHeld && (!origin || !focus || press.frames > MAX_MOUNT_FRAMES)) return release();
    // The browser extends its own selection again before each frame while the button is down.
    schedule();
  };
  const schedule = () => {
    frame ??= view.requestAnimationFrame(follow);
  };

  /** Where the drag began, read before the browser extends its selection by the first move. */
  const findOrigin = (from: Press) => {
    const { at, clicks, column } = from;
    const selection = doc.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    if (
      range &&
      viewport.contains(range.startContainer) &&
      columnOf(range.startContainer) === column &&
      range.collapsed === (clicks === 1)
    ) {
      const start = placeOf(range.startContainer, range.startOffset);
      const end = placeOf(range.endContainer, range.endOffset);
      if (start && end) {
        from.origin = { start, end };
        return;
      }
    }
    // Between two columns the browser begins in some other row.
    const place = placeAt(column, at);
    from.origin = place && { start: place, end: place };
    from.hasCrossed = true;
  };

  const onMouseDown = (event: MouseEvent) => {
    release();
    // The browser drops a selection when another text is clicked, which the copy is to it.
    if (event.button === 2 && isOnSelectedCopy(event)) event.preventDefault();
    if (event.button !== 0 || event.defaultPrevented) return;
    if (!viewport.querySelector(COLUMNS_SELECTOR)) return;
    const isOnControl =
      isElementOfAnyWindow(event.target) && event.target.closest(CONTROL_SELECTOR) !== null;
    const pointer = { x: event.clientX, y: event.clientY };
    const { anchorNode, anchorOffset } = (event.shiftKey && !isOnControl && doc.getSelection()) || {
      anchorNode: null,
      anchorOffset: 0,
    };
    const anchor =
      anchorNode && viewport.contains(anchorNode) ? placeOf(anchorNode, anchorOffset) : null;
    press = {
      column: anchorNode && anchor ? columnOf(anchorNode) : columnAt(pointer.x),
      at: pointer,
      clicks: event.detail,
      pointer,
      origin: anchor && { start: anchor, end: anchor },
      isSelecting: anchor !== null,
      hasCrossed: false,
      isHeld: true,
      frames: 0,
    };
    if (anchor) schedule();
  };
  const onMouseMove = (event: MouseEvent) => {
    if (!press?.isHeld) return;
    if ((event.buttons & 1) === 0) return release();
    if (!press.origin) findOrigin(press);
    press.pointer = { x: event.clientX, y: event.clientY };
    schedule();
  };
  const onMouseUp = (event: MouseEvent) => {
    if (!press?.isHeld || event.button !== 0) return;
    press.isHeld = false;
    press.frames = 0;
    press.pointer = { x: event.clientX, y: event.clientY };
    if (frame !== null) view.cancelAnimationFrame(frame);
    follow();
    if (!press?.hasCrossed) release();
  };
  const onSelectStart = ({ target }: Event) => {
    if (!press) return;
    const element = target !== null && "nodeType" in target ? elementOf(target as Node) : null;
    if (element?.closest(FIELD_SELECTOR)) release();
    else press.isSelecting = true;
  };

  const clearPaint = () => {
    const highlight = view.CSS.highlights?.get(SELECTION_HIGHLIGHT);
    for (const range of painted) highlight?.delete(range);
    painted = [];
  };
  /** Shows in the columns what is selected in the list. */
  const paint = () => {
    const selection = doc.getSelection();
    const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null;
    const isInTimeline = range !== null && viewport.contains(range.startContainer);
    // Every key typed in the message box comes here too, once for each chat on the screen.
    if (!isInTimeline && !isWatching) return;
    clearPaint();
    observer.disconnect();
    isWatching = isInTimeline;
    const root = viewport.querySelector(COLUMNS_SELECTOR);
    const isInList = isInTimeline && root?.contains(range.startContainer) !== true;
    root?.toggleAttribute(SELECTED_ATTRIBUTE, isInList);
    if (!isInList) return;
    const scroller = elementOf(range.startContainer)?.closest(".messages-timeline-scroll");
    // The columns come and go beside the list's content.
    if (scroller) observer.observe(scroller, { childList: true });
    const registry = view.CSS.highlights;
    if (!root || !registry) return;
    painted = rangesInColumns(viewport, range);
    const highlight = registry.get(SELECTION_HIGHLIGHT) ?? new view.Highlight();
    registry.set(SELECTION_HIGHLIGHT, highlight);
    for (const part of painted) highlight.add(part);
    observer.observe(root, { childList: true, characterData: true, subtree: true });
  };
  // Scrolling and new text bring other rows and text nodes into the columns.
  const observer = new view.MutationObserver(paint);

  viewport.addEventListener("mousedown", onMouseDown);
  view.addEventListener("mousemove", onMouseMove, true);
  view.addEventListener("mouseup", onMouseUp, true);
  view.addEventListener("dragstart", release, true);
  view.addEventListener("blur", release);
  doc.addEventListener("selectstart", onSelectStart);
  doc.addEventListener("selectionchange", paint);
  return {
    /** Rows the list must mount before a selection can reach them. */
    wantedRows: () => wanted,
    dispose: () => {
      viewport.removeEventListener("mousedown", onMouseDown);
      view.removeEventListener("mousemove", onMouseMove, true);
      view.removeEventListener("mouseup", onMouseUp, true);
      view.removeEventListener("dragstart", release, true);
      view.removeEventListener("blur", release);
      doc.removeEventListener("selectstart", onSelectStart);
      doc.removeEventListener("selectionchange", paint);
      if (frame !== null) view.cancelAnimationFrame(frame);
      observer.disconnect();
      clearPaint();
    },
  };
}
