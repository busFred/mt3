import { observeResize } from "~/lib/observeResize";

import { type LinePlan, planKey, planLines } from "./fitLines";
import {
  type FittedParagraph,
  type Paragraph,
  readParagraph,
  removeLines,
  staysInColumn,
  TextMeasure,
  writeLines,
} from "./paragraphDom";
import { type DivideWord, loadDivideWord, readDivideWord } from "./wordDivision";

const PARAGRAPH_SELECTOR = "[data-justify]";
/** How long a width has to stay before its lines are fitted. */
const REST_MS = 150;
/** A flexible box can be this much wider or narrower by its own text; the lines still fit. */
const SAME_WIDTH_PX = 0.1;
const MAX_KEPT_PLANS = 2_000;
const MAX_STREAMED_STARTS = 200;
const START_BOXES = 6;

interface ParagraphState {
  /** Null for one that stays plain, which is not read again until something changes. */
  readonly fitted: FittedParagraph | null;
  readonly round: number;
}

interface JustifiedRoot {
  readonly element: HTMLElement;
  readonly states: Map<HTMLElement, ParagraphState>;
  readonly mutations: MutationObserver;
  width: number;
  /** The text arrived while it was shown, so its lines stay where they were. */
  readonly streamed: boolean;
}

const contentWidth = (element: HTMLElement) => element.getBoundingClientRect().width;

/** Fits the paragraphs of one window. */
class JustifiedDocument {
  readonly #doc: Document;
  readonly #measure: TextMeasure;
  readonly #roots = new Map<HTMLElement, JustifiedRoot>();
  /** The same plan for both copies of a paragraph at a column's end, and when it scrolls back. */
  readonly #plans = new Map<string, LinePlan | null>();
  readonly #streamed = new Map<string, LinePlan>();
  readonly #resting = new Set<JustifiedRoot>();
  #restTimer: number | null = null;
  /** Counts what changes all widths, such as another font. */
  #round = 0;
  #look = "";
  #pixelRatio = 0;
  #stop: (() => void) | null = null;

  constructor(doc: Document) {
    this.#doc = doc;
    this.#measure = new TextMeasure(doc);
  }

  add(element: HTMLElement, streamed: boolean): () => void {
    const view = this.#doc.defaultView;
    if (!view) return () => {};
    release(element);
    if (this.#roots.size === 0) this.#start(view);
    const root: JustifiedRoot = {
      element,
      states: new Map(),
      mutations: new MutationObserver((records) => {
        this.#forgetChanged(root, records);
        this.#fit([root]);
      }),
      width: contentWidth(element),
      streamed,
    };
    this.#roots.set(element, root);
    justifiedRoots.set(element, root);
    root.mutations.observe(element, { childList: true, characterData: true, subtree: true });
    const stopResize = observeResize(element, () => this.#resized(root));
    this.#fit([root]);
    return () => {
      stopResize();
      root.mutations.disconnect();
      this.#resting.delete(root);
      this.#roots.delete(element);
      if (this.#roots.size === 0) {
        this.#stop?.();
        this.#stop = null;
      }
    };
  }

  /** Fits what React has just changed, before the page is drawn. */
  update(element: HTMLElement) {
    const root = this.#roots.get(element);
    const records = root?.mutations.takeRecords() ?? [];
    if (!root || records.length === 0) return;
    this.#forgetChanged(root, records);
    this.#fit([root]);
  }

  readonly fitAll = () => this.#fit([...this.#roots.values()]);

  #start(view: Window & typeof globalThis) {
    const { documentElement, fonts } = this.#doc;
    this.#look = this.#readLook();
    this.#pixelRatio = view.devicePixelRatio;
    const onFonts = () => this.#remeasure();
    // A zoom changes the letters' widths a little, and may leave the column's as it is.
    const onResize = () => {
      if (view.devicePixelRatio === this.#pixelRatio) return;
      this.#pixelRatio = view.devicePixelRatio;
      this.#remeasure();
    };
    const attributes = new MutationObserver(() => {
      const look = this.#readLook();
      if (look === this.#look) return;
      this.#look = look;
      this.#remeasure();
    });
    fonts.addEventListener("loadingdone", onFonts);
    view.addEventListener("resize", onResize);
    attributes.observe(documentElement, {
      attributeFilter: ["style", "class", "data-layout-mode", "data-no-medium-weight"],
    });
    this.#stop = () => {
      fonts.removeEventListener("loadingdone", onFonts);
      view.removeEventListener("resize", onResize);
      attributes.disconnect();
      if (this.#restTimer !== null) view.clearTimeout(this.#restTimer);
      this.#restTimer = null;
    };
  }

  /** The fonts and sizes of the settings, all of which stand on the page's root. */
  #readLook(): string {
    const root = this.#doc.documentElement;
    const { style } = root;
    return [
      style.fontSize,
      style.getPropertyValue("--font-sans"),
      style.getPropertyValue("--font-chat"),
      style.getPropertyValue("--font-mono"),
      style.getPropertyValue("--chat-text-scale"),
      root.dataset.layoutMode,
      root.hasAttribute("data-no-medium-weight"),
    ].join("|");
  }

  #remeasure() {
    this.#measure.clear();
    this.#plans.clear();
    this.#streamed.clear();
    this.#round++;
    this.fitAll();
  }

  #resized(root: JustifiedRoot) {
    const width = contentWidth(root.element);
    // A hidden tab has no width, and shows the same lines when it comes back.
    if (width === 0) return;
    if (Math.abs(width - root.width) < SAME_WIDTH_PX) {
      if (!this.#resting.has(root)) this.#fit([root]);
      return;
    }
    root.width = width;
    keepSelection(this.#doc, [root.element], () => removeAll(root));
    this.#resting.add(root);
    const view = this.#doc.defaultView;
    if (!view) return;
    if (this.#restTimer !== null) view.clearTimeout(this.#restTimer);
    this.#restTimer = view.setTimeout(() => {
      this.#restTimer = null;
      const roots = [...this.#resting];
      this.#resting.clear();
      this.#fit(roots);
    }, REST_MS);
  }

  #forgetChanged(root: JustifiedRoot, records: readonly MutationRecord[]) {
    for (const { target } of records) {
      const element = target.nodeType === 1 ? (target as Element) : target.parentElement;
      const block = element?.closest<HTMLElement>(PARAGRAPH_SELECTOR);
      const state = block && root.states.get(block);
      if (state) root.states.set(block, { ...state, round: -1 });
    }
  }

  #fit(roots: readonly JustifiedRoot[]) {
    const divideWord = readDivideWord();
    if (!divideWord) return;
    const due: Array<{ root: JustifiedRoot; blocks: HTMLElement[] }> = [];
    for (const root of roots) {
      if (this.#resting.has(root) || !root.element.isConnected) continue;
      this.#forgetChanged(root, root.mutations.takeRecords());
      const blocks: HTMLElement[] = [];
      for (const block of root.element.querySelectorAll<HTMLElement>(PARAGRAPH_SELECTOR)) {
        if (root.states.get(block)?.round !== this.#round) blocks.push(block);
      }
      for (const block of root.states.keys()) {
        if (!root.element.contains(block)) root.states.delete(block);
      }
      if (blocks.length > 0) due.push({ root, blocks });
    }
    if (due.length === 0) return;
    keepSelection(
      this.#doc,
      due.flatMap(({ blocks }) => blocks),
      () => this.#fitBlocks(due, divideWord),
    );
    for (const { root } of due) root.mutations.takeRecords();
  }

  /** Reads, then writes, then checks all at once, so the browser lays the page out only twice. */
  #fitBlocks(
    due: ReadonlyArray<{ root: JustifiedRoot; blocks: readonly HTMLElement[] }>,
    divideWord: DivideWord,
  ) {
    for (const { root, blocks } of due) {
      for (const block of blocks) {
        const fitted = root.states.get(block)?.fitted;
        if (fitted) removeLines(fitted);
      }
    }
    const planned: Array<{ root: JustifiedRoot; paragraph: Paragraph; plan: LinePlan }> = [];
    for (const { root, blocks } of due) {
      for (const block of blocks) {
        const paragraph = readParagraph(block, this.#measure, divideWord);
        const plan = paragraph && this.#plan(paragraph, root.streamed);
        root.states.set(block, {
          fitted: null,
          // One that is not on screen has no width yet.
          round: paragraph || block.getClientRects().length > 0 ? this.#round : -1,
        });
        if (paragraph && plan) planned.push({ root, paragraph, plan });
      }
    }
    const written = planned.map(({ root, paragraph, plan }) => ({
      root,
      paragraph,
      fitted: writeLines(paragraph, plan),
    }));
    for (const { root, paragraph, fitted } of written) {
      root.states.set(paragraph.block, { fitted, round: this.#round });
    }
    for (const { root, paragraph, fitted } of written.filter(
      ({ paragraph }) => !staysInColumn(paragraph),
    )) {
      removeLines(fitted);
      root.states.set(paragraph.block, { fitted: null, round: this.#round });
    }
  }

  #plan({ boxes, column }: Paragraph, streamed: boolean): LinePlan | null {
    const width = `${column.toFixed(2)}\u0003`;
    const text = planKey(boxes);
    const key = width + text;
    const start = width + planKey(boxes.slice(0, START_BOXES));
    let plan = this.#plans.get(key);
    if (plan === undefined) {
      const shown = streamed ? (this.#streamed.get(start) ?? null) : null;
      plan = planLines(boxes, column, shown, text);
    } else {
      this.#plans.delete(key);
    }
    keep(this.#plans, key, plan, MAX_KEPT_PLANS);
    if (streamed && plan) {
      this.#streamed.delete(start);
      keep(this.#streamed, start, plan, MAX_STREAMED_STARTS);
    }
    return plan;
  }
}

/** Adds an entry as the newest and lets the oldest go. */
function keep<T>(map: Map<string, T>, key: string, value: T, limit: number) {
  map.set(key, value);
  if (map.size <= limit) return;
  const oldest = map.keys().next();
  if (!oldest.done) map.delete(oldest.value);
}

interface TextPoint {
  readonly container: Element;
  readonly offset: number;
}

/** Runs `change`, which replaces text nodes in `containers`, and selects the same text again. */
function keepSelection(doc: Document, containers: readonly HTMLElement[], change: () => void) {
  const selection = doc.getSelection();
  const { anchorNode, anchorOffset = 0, focusNode, focusOffset = 0 } = selection ?? {};
  if (!selection || !anchorNode || !focusNode) return change();
  const locate = (node: Node, offset: number): TextPoint | null => {
    // The edge of an element is there before and after.
    if (node.nodeType === 1 && offset === 0) return null;
    const container = containers.find((candidate) => candidate.contains(node));
    if (!container) return null;
    const range = doc.createRange();
    range.setStart(container, 0);
    range.setEnd(node, offset);
    return { container, offset: range.toString().length };
  };
  const anchor = locate(anchorNode, anchorOffset);
  const focus = locate(focusNode, focusOffset);
  if (!anchor && !focus) return change();
  const range = selection.getRangeAt(0);
  const isBackward = range.startContainer !== anchorNode || range.startOffset !== anchorOffset;
  change();
  const place = (point: TextPoint | null, node: Node, offset: number, isStart: boolean) =>
    point ? textPlace(point, isStart) : { node, offset };
  const from = place(anchor, anchorNode, anchorOffset, !isBackward && !selection.isCollapsed);
  const to = place(focus, focusNode, focusOffset, isBackward);
  if (!from.node.isConnected || !to.node.isConnected) return;
  selection.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
}

/** The text node at an offset into a container's text; between two nodes, the later one for a start. */
export function textPlace({ container, offset }: TextPoint, isStart: boolean) {
  const walker = container.ownerDocument.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let left = offset;
  let last: Node = container;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (left < node.length || (left === node.length && !isStart)) return { node, offset: left };
    left -= node.length;
    last = node;
  }
  return { node: last, offset: last.nodeType === 3 ? (last as Text).length : 0 };
}

const documents = new WeakMap<Document, JustifiedDocument>();
const justifiedRoots = new WeakMap<HTMLElement, JustifiedRoot>();

function removeAll(root: JustifiedRoot) {
  for (const { fitted } of root.states.values()) if (fitted) removeLines(fitted);
  root.states.clear();
  root.mutations.takeRecords();
}

/** Makes the text of `element` plain again, as far as React has not already done it. */
export function release(element: HTMLElement) {
  const root = justifiedRoots.get(element);
  if (!root) return;
  justifiedRoots.delete(element);
  removeAll(root);
}

/** Only Chromium is known to break lines at our marks alone. */
export const canJustify = /Chrom(?:e|ium)\//.test(navigator.userAgent);

/** Fits the marked paragraphs in `element` and keeps them fitted. */
export function justify(element: HTMLElement, streamed: boolean): () => void {
  const { ownerDocument } = element;
  let fitter = documents.get(ownerDocument);
  if (!fitter) documents.set(ownerDocument, (fitter = new JustifiedDocument(ownerDocument)));
  const stop = fitter.add(element, streamed);
  // Without the rules for dividing words the text stays plain.
  if (!readDivideWord()) loadDivideWord().then(fitter.fitAll, () => {});
  return stop;
}

export function updateJustified(element: HTMLElement) {
  documents.get(element.ownerDocument)?.update(element);
}
