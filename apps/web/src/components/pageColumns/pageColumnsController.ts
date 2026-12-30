import { isElementOfAnyWindow } from "~/lib/ownerWindow";
import { REVEAL_EVENT } from "../chat/markdownFragments";
import { type RowBoxes, SEAM_OVERLAP_PX } from "../chat/timelineColumnLayout";
import {
  describeBlock,
  LINES_REACH_PX,
  measureLines,
  type MovedBlock,
  WHOLE_SELECTOR,
} from "../chat/timelineColumnsController";
import {
  findPageInsets,
  findPageStart,
  layOutPage,
  type PageBlock,
  type PageColumn,
} from "./pageColumns.logic";

/**
 * The columns of a page. Its text stays one document in one narrow lane, and each block is moved from
 * there to its column, so selection, focus, find and screen readers see a page like any other. Only
 * a block that a split cuts needs a picture of itself for the other column: an inert copy.
 */

const PAGE_WHOLE_SELECTOR = `${WHOLE_SELECTOR},.chat-markdown-codeblock,.chat-markdown-table-container,.chat-markdown-figure,.chat-markdown-pseudocode,[data-markdown-math="display"]`;
/** What only holds blocks. */
const FLOW_SELECTOR = "[data-columns-flow],.chat-markdown,.contents";
const HEADING_SELECTOR = "h1,h2,h3,h4,h5,h6,[data-columns-heading]";
/** Runs along other blocks, and is cut wherever they are. */
const RULE_SELECTOR = "[data-columns-rule]";
/** The strip is measured in windows of this height, so that a long block costs no more. */
const WINDOW_PX = 2 * LINES_REACH_PX;
/** The highlights a copy shows like its original. */
const SELECTION_HIGHLIGHT = "t3-page-columns-selection";
const FIND_HIGHLIGHTS = ["t3-file-find", "t3-file-find-active"];
/** Less than this of a block is no part of it: the layout splits beside it as closely. */
const CUT_PX = 1.5;
/** Near enough to a place that no scroll position reaches exactly: a line. */
const NEAR_PX = 24;
/** The line that says where a block went, `h-7`. */
const NOTE_HEIGHT_PX = 28;

export interface PageColumnsGeometry {
  readonly count: number;
  /** From one column's start edge to the next one's. */
  readonly stride: number;
  readonly width: number;
}

interface PageSurface {
  readonly scroller: HTMLElement;
  /** Holds the strip, and is as high as what there is to scroll. */
  readonly content: HTMLElement;
  /** The parts of the strip that are mounted. */
  readonly flows: () => Iterable<Element>;
  /** Off where the page's own list keeps the reader's place as its text changes. */
  readonly keepsPlace: boolean;
  /** After the blocks went to their columns. */
  readonly onLaid: () => void;
}

interface Block extends PageBlock {
  readonly element: HTMLElement;
  readonly left: number;
  readonly width: number;
}

interface Copy {
  readonly host: HTMLElement;
  readonly clone: Element;
}

/** A block's other columns, each with a copy of it. */
type Copies = Map<number, Copy>;

function* blocksIn(parent: Element): Generator<Element> {
  for (const child of parent.children)
    if (child.matches(FLOW_SELECTOR)) yield* blocksIn(child);
    else yield child;
}

/** The node of `copy` that stands where `node` does in `original`. */
function sameNode(node: Node, original: Element, copy: Element): Node | null {
  const path: number[] = [];
  for (let at = node; at !== original;) {
    const parent = at.parentNode;
    if (!parent) return null;
    path.push(Array.prototype.indexOf.call(parent.childNodes, at));
    at = parent;
  }
  return path.reduceRight<Node | null>((at, index) => at?.childNodes[index] ?? null, copy);
}

function sameRange(range: AbstractRange, original: Element, copy: Element): Range | null {
  const doc = original.ownerDocument;
  const within = doc.createRange();
  within.selectNodeContents(original);
  const live = doc.createRange();
  live.setStart(range.startContainer, range.startOffset);
  live.setEnd(range.endContainer, range.endOffset);
  if (live.collapsed || !live.intersectsNode(original)) return null;
  if (live.compareBoundaryPoints(live.START_TO_START, within) > 0)
    within.setStart(live.startContainer, live.startOffset);
  if (live.compareBoundaryPoints(live.END_TO_END, within) < 0)
    within.setEnd(live.endContainer, live.endOffset);
  const start = sameNode(within.startContainer, original, copy);
  const end = sameNode(within.endContainer, original, copy);
  if (!start || !end) return null;
  const result = doc.createRange();
  result.setStart(start, within.startOffset);
  result.setEnd(end, within.endOffset);
  return result;
}

export function createPageColumns() {
  let surface: PageSurface | null = null;
  let geometry: PageColumnsGeometry | null = null;
  /** What was asked for, also while no page is attached. */
  let wanted: PageColumnsGeometry | null = null;
  let layer: HTMLElement | null = null;
  let observer: MutationObserver | null = null;
  let beginning: { readonly start: number; readonly insets: ReadonlyArray<number> } | null = null;
  /** The beginning was not laid out as it is now. */
  let isBeginningOld = true;
  let height = 0;
  let columns: ReadonlyArray<PageColumn> = [];
  let blocks: ReadonlyArray<Block> = [];
  /** The block at the last column's top, by what it begins in, as that can move on the strip. */
  let lastBlock: {
    readonly element: HTMLElement;
    readonly offset: number;
    readonly before: boolean;
  } | null = null;
  /** The column that has the block itself where a split cuts one: the pointer's, or the focus's. */
  let side = 0;
  let placed = new Map<HTMLElement, { readonly x: number; readonly y: number }>();
  let copies = new Map<HTMLElement, Copies>();
  /** What the reader has at the top of the first column. */
  let place: { readonly element: HTMLElement; readonly offset: number } | null = null;
  let notes: ReadonlyArray<MovedBlock> = [];
  let noted = "";
  let toOther = new Map<string, number>();
  let gapHeights = new Map<string, number>();
  let painted: Array<readonly [Highlight, Range]> = [];
  const boxes = new WeakMap<
    Element,
    { readonly width: number; readonly height: number; readonly windows: Map<number, RowBoxes> }
  >();
  const listeners = new Set<() => void>();

  const padding = () =>
    surface ? Number.parseFloat(getComputedStyle(surface.content).paddingTop) || 0 : 0;

  /** Where every mounted block is in the lane, from the page's top. */
  const readBlocks = ({ content, flows }: PageSurface): Block[] => {
    const origin = content.getBoundingClientRect();
    const found: Block[] = [];
    for (const flow of flows())
      for (const element of blocksIn(flow)) {
        const box = element.getBoundingClientRect();
        if (box.height <= 1 || !("style" in element)) continue;
        const { x, y } = placed.get(element as HTMLElement) ?? { x: 0, y: 0 };
        const top = box.top - y - origin.top;
        found.push({
          element: element as HTMLElement,
          top,
          bottom: top + box.height,
          left: box.left - x - origin.left,
          width: box.width,
          isHeading: element.matches(HEADING_SELECTOR),
        });
      }
    return found.sort((a, b) => a.top - b.top || a.left - b.left);
  };

  const boxesOf = ({ element, width, top, bottom }: Block, y: number, maxHeight: number) => {
    let known = boxes.get(element);
    if (known?.width !== width || known.height !== bottom - top)
      boxes.set(element, (known = { width, height: bottom - top, windows: new Map() }));
    const index = Math.floor(y / WINDOW_PX);
    let measured = known.windows.get(index);
    if (!measured) {
      const from = index * WINDOW_PX;
      measured = measureLines(element, from - WINDOW_PX, from + 2 * WINDOW_PX, {
        selector: PAGE_WHOLE_SELECTOR,
        maxHeight,
      });
      // A block that is one whole piece holds no such piece itself.
      const own = bottom - top;
      if (own <= maxHeight && element.matches(PAGE_WHOLE_SELECTOR))
        measured = { lines: [], blocks: [[0, own]] };
      known.windows.set(index, measured);
    }
    return measured;
  };

  const dropCopies = (element: HTMLElement) => {
    for (const { host } of copies.get(element)?.values() ?? []) host.remove();
    copies.delete(element);
  };

  /** Inert, so neither Tab, find in page, a selection nor a screen reader meets it. */
  const makeCopy = ({ element, width, top, bottom }: Block, content: HTMLElement): Copy => {
    const doc = element.ownerDocument;
    const host = doc.createElement("div");
    host.style.cssText = `position:absolute;width:${width}px;height:${bottom - top}px`;
    let inner = host;
    const holders: Element[] = [];
    for (let at = element.parentElement; at && at !== content; at = at.parentElement)
      holders.unshift(at);
    // What the block inherits, and the classes that style it.
    for (const holder of holders) {
      const shell = doc.createElement("div");
      shell.className = holder.className;
      shell.style.cssText = (holder as HTMLElement).style.cssText;
      shell.style.display = "contents";
      const dir = holder.getAttribute("dir");
      if (dir) shell.dir = dir;
      inner.append(shell);
      inner = shell;
    }
    const clone = element.cloneNode(true) as HTMLElement;
    for (const marked of [clone, ...clone.querySelectorAll("[id]")]) marked.removeAttribute("id");
    clone.style.translate = "";
    clone.style.clipPath = "";
    clone.style.margin = "0";
    clone.style.float = "none";
    clone.style.width = `${width}px`;
    if (element.matches(RULE_SELECTOR)) {
      clone.style.position = "static";
      clone.style.height = `${bottom - top}px`;
    }
    inner.append(clone);
    return { host, clone };
  };

  const followInnerScrolls = (element: HTMLElement) => {
    for (const { clone } of copies.get(element)?.values() ?? []) {
      const targets = clone.querySelectorAll("*");
      for (const [index, source] of element.querySelectorAll("*").entries()) {
        if (source.scrollLeft !== 0 || source.scrollTop !== 0 || targets[index]?.scrollLeft !== 0)
          targets[index]?.scrollTo(source.scrollLeft, source.scrollTop);
      }
    }
  };

  const clearHighlights = () => {
    for (const [highlight, range] of painted) highlight.delete(range);
    painted = [];
  };

  /** Shows in the copies what is selected or found in their originals. */
  const paintHighlights = () => {
    clearHighlights();
    const view = surface?.content.ownerDocument.defaultView;
    const registry = view?.CSS.highlights;
    if (!view || !registry || copies.size === 0) return;
    const paint = (highlight: Highlight, ranges: Iterable<AbstractRange>) => {
      for (const range of ranges)
        for (const [original, others] of copies)
          for (const { clone } of others.values()) {
            const shown = sameRange(range, original, clone);
            if (shown) painted.push([highlight, shown]);
          }
    };
    const selection = view.getSelection();
    const isSelecting = selection !== null && selection.rangeCount > 0 && !selection.isCollapsed;
    layer?.toggleAttribute("data-page-columns-selection", isSelecting);
    if (isSelecting) {
      const highlight = registry.get(SELECTION_HIGHLIGHT) ?? new view.Highlight();
      registry.set(SELECTION_HIGHLIGHT, highlight);
      paint(highlight, [selection.getRangeAt(0)]);
    }
    for (const name of FIND_HIGHLIGHTS) {
      const highlight = registry.get(name);
      if (highlight) paint(highlight, [...highlight]);
    }
    for (const [highlight, range] of painted) highlight.add(range);
  };

  const setStyle = (element: HTMLElement, translate: string, clipPath: string) => {
    if (element.style.translate !== translate) element.style.translate = translate;
    if (element.style.clipPath !== clipPath) element.style.clipPath = clipPath;
  };

  const clearBlock = (element: HTMLElement) => {
    setStyle(element, "", "");
    dropCopies(element);
  };

  /** Moves one block to its column, and copies of it to the others that show a part. */
  const placeBlock = (block: Block, { stride }: PageColumnsGeometry, content: HTMLElement) => {
    const { element, top, bottom } = block;
    const partIn = ({ from, to }: PageColumn) => Math.min(bottom, to) - Math.max(top, from);
    const showing = columns.flatMap((column, index) => (partIn(column) > CUT_PX ? [index] : []));
    const [first = columns.findIndex(({ to }) => to >= top)] = showing;
    const own = showing.includes(side)
      ? side
      : showing.reduce(
          (most, at) => (partIn(columns[at]!) > partIn(columns[most]!) ? at : most),
          first,
        );
    const styleIn = (index: number) => {
      const { from, to, shift } = columns[index]!;
      const cutTop = Math.max(0, from - top);
      const cutBottom = Math.max(0, bottom - to);
      return {
        x: index * stride,
        y: shift,
        clip:
          showing.length > 1
            ? `inset(${cutTop > 0 ? `${cutTop}px` : "-100vh"} -100vw ${cutBottom > 0 ? `${cutBottom}px` : "-100vh"} -100vw)`
            : "",
      };
    };
    const { x, y, clip } = styleIn(own);
    placed.set(element, { x, y });
    setStyle(element, x === 0 && y === 0 ? "" : `${x}px ${y}px`, clip);
    const others = showing.filter((index) => index !== own);
    if (others.length === 0) {
      if (copies.has(element)) dropCopies(element);
      return;
    }
    const known: Copies = copies.get(element) ?? new Map();
    const free = [...known].filter(([index]) => !others.includes(index)).map(([, copy]) => copy);
    const next: Copies = new Map();
    let isNew = false;
    for (const index of others) {
      const copy = known.get(index) ?? free.pop() ?? makeCopy(block, content);
      next.set(index, copy);
      if (!copy.host.isConnected) {
        layer?.append(copy.host);
        isNew = true;
      }
      const style = styleIn(index);
      copy.host.style.top = `${top}px`;
      copy.host.style.left = `${block.left}px`;
      setStyle(copy.host, `${style.x}px ${style.y}px`, style.clip);
    }
    for (const copy of free) copy.host.remove();
    copies.set(element, next);
    if (isNew) followInnerScrolls(element);
  };

  const setNotes = (gaps: ReturnType<typeof layOutPage>["gaps"], free: number) => {
    toOther = new Map(gaps.map((gap) => [`${gap.column}:${gap.edge}`, gap.toOther]));
    const next = gaps.flatMap((gap) => {
      const element = blocks.find(
        ({ element, top, bottom }) =>
          bottom > gap.block[0] + 1 &&
          top < gap.block[1] - 1 &&
          (element.matches(PAGE_WHOLE_SELECTOR) || element.querySelector(PAGE_WHOLE_SELECTOR)),
      )?.element;
      if (!element || gap.height < NOTE_HEIGHT_PX) return [];
      const { column, edge, height: gapHeight } = gap;
      return [{ note: { column, edge, ...describeBlock(element) }, gapHeight }];
    });
    const root = surface?.scroller;
    gapHeights = new Map(
      next.map(({ note: { column, edge }, gapHeight }) => [
        `${column}:${edge}`,
        edge === "foot" ? gapHeight + free : gapHeight,
      ]),
    );
    const key = JSON.stringify(next.map(({ note }) => note));
    if (key !== noted) {
      noted = key;
      notes = next.map(({ note }) => note);
      for (const listener of listeners) listener();
    }
    for (const { note } of next)
      root
        ?.querySelector<HTMLElement>(`[data-page-column="${note.column}"]`)
        ?.style.setProperty(
          `--timeline-gap-${note.edge}`,
          `${gapHeights.get(`${note.column}:${note.edge}`)}px`,
        );
  };

  const rememberPlace = (at: number) => {
    const first =
      at > 1
        ? blocks.find(({ element, bottom }) => bottom > at && !element.matches(RULE_SELECTOR))
        : null;
    place = first ? { element: first.element, offset: at - first.top } : null;
  };

  /** The same for a page in one column, without a look at what is further down. */
  const readPlace = ({ scroller, flows }: PageSurface): typeof place => {
    if (scroller.scrollTop <= 1) return null;
    const top = scroller.getBoundingClientRect().top;
    let first: typeof place = null;
    for (const flow of flows())
      for (const element of blocksIn(flow)) {
        const box = element.getBoundingClientRect();
        if (box.bottom <= top || element.matches(RULE_SELECTOR)) continue;
        if (!first || top - box.top > first.offset)
          first = { element: element as HTMLElement, offset: top - box.top };
        break;
      }
    return first;
  };

  const forgetMutations = (records: ReadonlyArray<MutationRecord>) => {
    let changed = false;
    for (const { target, type } of records) {
      if (layer?.contains(target)) continue;
      changed ||= type !== "childList" || target !== surface?.content;
      for (let at: Node | null = target; at && at !== surface?.content; at = at.parentNode) {
        if (!placed.has(at as HTMLElement)) continue;
        boxes.delete(at as HTMLElement);
        dropCopies(at as HTMLElement);
      }
    }
    if (changed) isBeginningOld = true;
    return changed;
  };

  /** Puts every block where it belongs for the scroll position. */
  const lay = () => {
    if (!surface || !geometry || !layer) return;
    const { scroller, content } = surface;
    if (scroller.clientHeight === 0) return;
    forgetMutations(observer?.takeRecords() ?? []);
    if (layer.parentElement !== content) content.append(layer);
    blocks = readBlocks(surface);
    const inRows = blocks.filter(({ element }) => !element.matches(RULE_SELECTOR));
    if (inRows.length === 0) return;
    const viewport = scroller.clientHeight;
    const free = padding();
    const step = Math.max(1, viewport - SEAM_OVERLAP_PX - free);
    scroller.style.setProperty("--timeline-block-max-height", `${step}px`);
    const input = {
      blocks: inRows,
      boxesOf: (block: number, y: number) => boxesOf(inRows[block]!, y, step),
      columnCount: geometry.count,
      step,
      viewport,
      height,
      padding: free,
    };
    // A long file mounts only what is near, and its beginning only while that is.
    const farStart = (geometry.count - 1) * step;
    let movedBy = 0;
    if (isBeginningOld && inRows[0]!.top <= free + 1) {
      const start = findPageStart(input);
      // Scrolled away from it, the columns keep what they show.
      if (scroller.scrollTop > 0) movedBy = (beginning?.start ?? farStart) - start;
      beginning = { start, insets: findPageInsets(input, start) };
      isBeginningOld = false;
    }
    beginning ??= { start: farStart, insets: [] };
    const contentHeight = `${Math.max(viewport, Math.ceil(height - beginning.start))}px`;
    if (content.style.height !== contentHeight) content.style.height = contentHeight;
    if (movedBy !== 0) scroller.scrollTop += movedBy;
    const { scrollTop } = scroller;
    const lastTop =
      (inRows.find(({ element }) => element === lastBlock?.element)?.top ?? Number.NaN) +
      (lastBlock?.offset ?? 0);
    const laid = layOutPage({
      ...input,
      ...beginning,
      scrollTop,
      wasBefore: (top) => (Math.abs(lastTop - top) < 1 ? lastBlock!.before : null),
    });
    ({ columns } = laid);
    const seam = laid.lastBlock;
    const from = seam && inRows.find(({ bottom }) => bottom > seam.top + 1);
    lastBlock = from
      ? { element: from.element, offset: seam.top - from.top, before: seam.before }
      : null;
    const before = [...copies.values()].flatMap((others) => [...others.values()]);
    for (const element of placed.keys())
      if (!element.isConnected) {
        dropCopies(element);
        placed.delete(element);
      }
    for (const block of blocks) placeBlock(block, geometry, content);
    setNotes(laid.gaps, free - 8);
    const after = [...copies.values()].flatMap((others) => [...others.values()]);
    if (after.length !== before.length || after.some((copy, index) => copy !== before[index]))
      paintHighlights();
    rememberPlace(scrollTop - columns[0]!.shift);
    // Only what React and the page's own code change is news.
    observer?.takeRecords();
    surface.onLaid();
  };

  const readHeight = () => {
    if (!surface) return 0;
    const { content } = surface;
    const last = [...content.children].findLast((child) => child !== layer);
    if (!last) return 0;
    const end = last.getBoundingClientRect().bottom - content.getBoundingClientRect().top;
    return end + (Number.parseFloat(getComputedStyle(content).paddingBottom) || 0);
  };

  /** Scrolls until this place of the strip is at the top of the first column, with free room there. */
  const scrollToPlace = (y: number, margin = 0) => {
    if (!surface) return;
    const { scroller } = surface;
    scroller.scrollTop = y;
    // Around a whole block the column stands still for a while, or jumps past the place. Then it may
    // hide the free room, but nothing below that, or begin a line too early.
    let by = 0;
    let last = 0;
    let wasPast = false;
    for (let tries = 0; geometry && tries < 12; tries += 1) {
      lay();
      const over = scroller.scrollTop - (columns[0]?.shift ?? 0) - y;
      if (Math.abs(over) <= 0.5 || (wasPast && over < 0 && over > -NEAR_PX)) break;
      if (tries > 5 && over <= margin) break;
      wasPast ||= over > 0;
      if (over < 0) by = wasPast ? over / 2 : over;
      else by = Math.abs(over - last) < 0.5 ? 2 * by : over;
      last = over;
      scroller.scrollTop -= by;
    }
  };

  const topOf = (element: Element) => {
    if (!surface) return 0;
    let y = element.getBoundingClientRect().top - surface.content.getBoundingClientRect().top;
    for (let at: Element | null = element; at; at = at.parentElement)
      y -= placed.get(at as HTMLElement)?.y ?? 0;
    return y;
  };

  const returnToPlace = () => {
    if (!place?.element.isConnected) return;
    const { element, offset } = place;
    scrollToPlace(topOf(element) + Math.min(offset, element.offsetHeight));
  };

  /** The page or the pane has another size, or its text changed. */
  const refresh = () => {
    if (!surface || !geometry) return;
    const wasAt = surface.scroller.scrollTop - (columns[0]?.shift ?? 0);
    const kept = place;
    const next = readHeight();
    if (next !== height) isBeginningOld = true;
    height = next;
    lay();
    if (!surface.keepsPlace || !kept?.element.isConnected) return;
    if (Math.abs(topOf(kept.element) + kept.offset - wasAt) < 1) return;
    place = kept;
    returnToPlace();
  };

  const setSide = (next: number) => {
    if (next === side || !geometry || next < 0 || next >= geometry.count) return;
    side = next;
    if (copies.size > 0) lay();
  };

  const followPointer = (event: PointerEvent) => {
    if (!surface || !geometry) return;
    const [block] = blocks;
    if (!block) return;
    const { left } = surface.content.getBoundingClientRect();
    const lane = left + Math.min(...blocks.map((entry) => entry.left));
    const x = event.clientX - lane;
    setSide(Math.floor((x + (geometry.stride - geometry.width) / 2) / geometry.stride));
  };

  const followFocus = ({ target }: FocusEvent) => {
    if (!isElementOfAnyWindow(target)) return;
    const y = topOf(target) + target.getBoundingClientRect().height / 2;
    setSide(columns.findIndex(({ from, to }) => y >= from && y <= to));
  };

  const reveal = (event: Event) => {
    if (!geometry || !isElementOfAnyWindow(event.target)) return;
    event.preventDefault();
    scrollToPlace(topOf(event.target));
  };

  const followScroll = () => {
    if (geometry) lay();
    // The place to go on from should the page be split.
    else if (surface) place = readPlace(surface);
  };

  const followInner = ({ target }: Event) => {
    if (!isElementOfAnyWindow(target) || target === surface?.scroller) return;
    for (const element of copies.keys()) if (element.contains(target)) followInnerScrolls(element);
  };

  const clear = () => {
    clearHighlights();
    for (const element of placed.keys()) clearBlock(element);
    placed = new Map();
    copies = new Map();
    columns = [];
    beginning = lastBlock = null;
    isBeginningOld = true;
    layer?.remove();
    layer = null;
    observer?.disconnect();
    observer = null;
    surface?.scroller.style.removeProperty("--timeline-block-max-height");
    surface?.content.style.removeProperty("height");
    surface?.content.style.removeProperty("overflow");
    surface?.content.removeAttribute("data-page-columns");
    surface?.scroller.style.removeProperty("overflow-anchor");
    if (notes.length > 0) {
      notes = [];
      noted = "";
      for (const listener of listeners) listener();
    }
  };

  const start = ({ content, scroller }: PageSurface) => {
    const view = content.ownerDocument.defaultView;
    if (!view) return;
    layer = content.ownerDocument.createElement("div");
    layer.setAttribute("aria-hidden", "true");
    layer.inert = true;
    layer.style.cssText = "position:absolute;top:0;left:0;width:0;height:0";
    content.append(layer);
    content.style.overflow = "clip";
    content.dataset.pageColumns = "";
    scroller.style.setProperty("overflow-anchor", "none");
    observer = new view.MutationObserver((records) => {
      if (forgetMutations(records)) refresh();
    });
    observer.observe(content, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "style", "open", "hidden", "src", "data-wrap"],
    });
  };

  const applyGeometry = () => {
    if (
      !surface ||
      (wanted?.count === geometry?.count &&
        wanted?.stride === geometry?.stride &&
        wanted?.width === geometry?.width)
    )
      return;
    const kept = place;
    clear();
    geometry = wanted;
    if (geometry) {
      start(surface);
      height = readHeight();
      lay();
    }
    if (!kept) return;
    place = kept;
    returnToPlace();
  };

  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notes: () => notes,
    /** How high the gap of a note is as it comes; later the scroll sets it. */
    gapHeight: (column: number, edge: MovedBlock["edge"]) =>
      gapHeights.get(`${column}:${edge}`) ?? 0,
    bringBack: ({ column, edge }: MovedBlock) => {
      const by = toOther.get(`${column}:${edge}`);
      if (by !== undefined && surface) surface.scroller.scrollTop += by;
    },
    attach: (next: PageSurface) => {
      surface = next;
      const { scroller, content } = next;
      const doc = content.ownerDocument;
      scroller.addEventListener("scroll", followScroll, { passive: true });
      content.addEventListener("scroll", followInner, { passive: true, capture: true });
      scroller.addEventListener("pointermove", followPointer, { passive: true });
      scroller.addEventListener("pointerdown", followPointer, { passive: true });
      content.addEventListener("focusin", followFocus);
      content.addEventListener(REVEAL_EVENT, reveal);
      doc.addEventListener("selectionchange", paintHighlights);
      applyGeometry();
      return () => {
        clear();
        geometry = place = null;
        surface = null;
        scroller.removeEventListener("scroll", followScroll);
        content.removeEventListener("scroll", followInner, { capture: true });
        scroller.removeEventListener("pointermove", followPointer);
        scroller.removeEventListener("pointerdown", followPointer);
        content.removeEventListener("focusin", followFocus);
        content.removeEventListener(REVEAL_EVENT, reveal);
        doc.removeEventListener("selectionchange", paintHighlights);
      };
    },
    /** After the lane has the column's width; null for one column. */
    setGeometry: (next: PageColumnsGeometry | null) => {
      wanted = next;
      applyGeometry();
    },
    refresh,
    /** The part that the first column begins with, and how far below its top that begins. */
    firstShown: (selector: string) => {
      const part = geometry && place?.element.closest<HTMLElement>(selector);
      return place && part
        ? { part, offset: topOf(part) - topOf(place.element) - place.offset - padding() }
        : null;
    },
    /** Shows a part again as `firstShown` told. */
    showFirst: (part: Element, offset: number) => {
      if (geometry) scrollToPlace(topOf(part) - offset - padding());
    },
    /** After find has marked its matches. */
    paintHighlights,
    height: readHeight,
    /** What a column shows before the next one goes on. */
    step: () => (surface ? surface.scroller.clientHeight - SEAM_OVERLAP_PX - padding() : 0),
    scrollToElement: (element: Element, margin = 0) =>
      scrollToPlace(topOf(element) - margin, margin),
  };
}
export type PageColumnsController = ReturnType<typeof createPageColumns>;
