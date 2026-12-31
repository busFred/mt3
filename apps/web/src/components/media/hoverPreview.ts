import { REST_MS, REST_PX } from "@t3tools/shared/htmlRender";

import { listenInAppWindows } from "~/lib/appWindows";
import { eventDocument, isElementOfAnyWindow } from "~/lib/ownerWindow";

const WINDOW_MARGIN_PX = 24;
/** A small picture grows above its real size, up to both of these. */
const MAX_GROWTH = 3;
const MAX_GROWN_PX = 480;
/** Below this the larger one would show nothing more. */
const MIN_GAIN = 1.1;
/** The widest a page is written for. */
const PAGE_WIDTH_PX = 1144;

interface PreviewSource {
  readonly src: string;
  readonly width: number;
  readonly height: number;
  readonly release?: () => void;
}

/** For what is no picture file, such as a drawn diagram. */
const drawnSources = new WeakMap<Element, () => PreviewSource | null>();

/**
 * Marks something that shows larger while the pointer rests on it. The value can name a sharper
 * source than the picture inside it.
 */
export const hoverPreviewProps = (src?: string | null) =>
  ({ "data-hover-preview": src ?? "" }) as const;

export function setHoverPreviewSource(element: Element, read: () => PreviewSource | null) {
  drawnSources.set(element, read);
}

interface Hover {
  readonly trigger: HTMLElement;
  readonly view: Window;
  x: number;
  y: number;
  timer: number;
  preview: HTMLElement | null;
  /** The live page that stands larger itself, over an empty `preview`. */
  page?: HTMLElement;
  release: (() => void) | undefined;
}

let hover: Hover | null = null;

/** With an element: only the larger page inside it. */
export function closeHoverPreview(within?: Element) {
  if (within && !(hover?.page && within.contains(hover.page))) return;
  if (!hover) return;
  hover.view.clearTimeout(hover.timer);
  hover.preview?.remove();
  hover.release?.();
  hover = null;
}

async function readPicture(trigger: HTMLElement): Promise<PreviewSource | null> {
  const image = trigger.matches("img")
    ? (trigger as HTMLImageElement)
    : trigger.querySelector<HTMLImageElement>("img");
  for (const src of [trigger.dataset.hoverPreview, image?.currentSrc]) {
    if (!src) continue;
    const loaded = new Image();
    loaded.src = src;
    try {
      await loaded.decode();
    } catch {
      // A browser can't show every format; the picture in the chat is then a decoded copy.
      continue;
    }
    if (loaded.naturalWidth > 0)
      return { src, width: loaded.naturalWidth, height: loaded.naturalHeight };
  }
  return null;
}

/** What of the trigger is on screen: a column, a scrolled box or its own frame can cut it. */
function shownBox(element: Element) {
  let { left, top, right, bottom } = element.getBoundingClientRect();
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflow === "visible") continue;
    const box = parent.getBoundingClientRect();
    left = Math.max(left, box.left);
    top = Math.max(top, box.top);
    right = Math.min(right, box.right);
    bottom = Math.min(bottom, box.bottom);
  }
  return { left, top, width: right - left, height: bottom - top };
}

async function open(at: Hover) {
  const drawn = drawnSources.get(at.trigger);
  const source = drawn ? drawn() : await readPicture(at.trigger);
  if (!source) return;
  if (hover !== at || !at.trigger.isConnected || source.width === 0 || source.height === 0) {
    source.release?.();
    return;
  }
  const { view } = at;
  const scale = Math.min(
    Math.max(1, Math.min(MAX_GROWTH, MAX_GROWN_PX / Math.max(source.width, source.height))),
    (view.innerWidth - 2 * WINDOW_MARGIN_PX) / source.width,
    (view.innerHeight - 2 * WINDOW_MARGIN_PX) / source.height,
  );
  const [width, height] = [source.width * scale, source.height * scale];
  const picture = at.trigger.querySelector("img,svg") ?? at.trigger;
  const shown = shownBox(picture);
  if (width < shown.width * MIN_GAIN && height < shown.height * MIN_GAIN) {
    source.release?.();
    return;
  }
  const preview = showFrame(view, shown, width, height);
  const image = view.document.createElement("img");
  image.src = source.src;
  image.alt = "";
  image.className = "block size-full";
  preview.append(image);
  at.preview = preview;
  at.release = source.release;
}

/** The empty frame of a larger one, in the middle of what it enlarges as far as the window allows. */
function showFrame(
  view: Window,
  shown: ReturnType<typeof shownBox>,
  width: number,
  height: number,
) {
  const place = (middle: number, size: number, room: number) =>
    Math.min(Math.max(middle - size / 2, WINDOW_MARGIN_PX), room - WINDOW_MARGIN_PX - size);
  const preview = view.document.createElement("div");
  preview.setAttribute("aria-hidden", "true");
  preview.dataset.hoverPreviewOpen = "";
  preview.className =
    "fixed z-[150] cursor-zoom-in overflow-hidden rounded-lg bg-background shadow-2xl ring-1 ring-border [-webkit-app-region:no-drag]";
  preview.style.left = `${place(shown.left + shown.width / 2, width, view.innerWidth)}px`;
  preview.style.top = `${place(shown.top + shown.height / 2, height, view.innerHeight)}px`;
  preview.style.width = `${width}px`;
  preview.style.height = `${height}px`;
  view.document.body.append(preview);
  return preview;
}

/**
 * Shows a page larger once it reports that the pointer rests on it. The page itself grows: it goes
 * to the top layer where it stands and is scaled there, so it neither reloads nor lays out anew, and
 * what was typed is in both. `page` holds only the page's frame and has no style of its own. Its
 * owner holds it while it is large, and calls `closeHoverPreview(page)` when it goes.
 */
export function enlargePage(page: HTMLElement, onChange?: (large: boolean) => void) {
  const { ownerDocument, offsetWidth, offsetHeight } = page;
  const view = ownerDocument.defaultView ?? window;
  const frame = page.querySelector("iframe");
  if (hover?.page === page || !frame || !page.matches(":hover") || offsetWidth === 0) return;
  const room = view.innerHeight - 2 * WINDOW_MARGIN_PX;
  const wide = Math.min(PAGE_WIDTH_PX, view.innerWidth - 2 * WINDOW_MARGIN_PX) / offsetWidth;
  const whole = Math.min(wide, room / offsetHeight);
  // One too tall to grow whole is cut at the window's height and scrolls.
  const scale = whole < MIN_GAIN ? wide : whole;
  if (scale < MIN_GAIN) return;
  closeHoverPreview();
  const shown = shownBox(page);
  const middle = shown.top + shown.height / 2 - page.getBoundingClientRect().top;
  const height = Math.min(offsetHeight, room / scale);
  frame.style.minHeight = `${offsetHeight}px`;
  page.popover = "manual";
  Object.assign(page.style, {
    position: "fixed",
    inset: "auto",
    width: `${offsetWidth}px`,
    height: `${height}px`,
    margin: "0",
    padding: "0",
    border: "0",
    borderRadius: `${8 / scale}px`,
    color: "inherit",
    background: "none",
    overflow: height < offsetHeight ? "hidden auto" : "hidden",
    overscrollBehavior: "contain",
    scrollbarWidth: "thin",
    transform: `scale(${scale})`,
    transformOrigin: "0 0",
  });
  page.showPopover();
  // Beside the page, not over it: a narrower page would lay out anew.
  const width = 2 * offsetWidth - page.clientWidth;
  page.style.width = `${width}px`;
  page.scrollTop = middle - height / 2;
  const preview = showFrame(view, shown, width * scale, height * scale);
  page.style.left = preview.style.left;
  page.style.top = preview.style.top;
  const release = () => {
    if (page.matches(":popover-open")) page.hidePopover();
    page.removeAttribute("popover");
    page.removeAttribute("style");
    frame.style.minHeight = "";
    onChange?.(false);
  };
  hover = { trigger: page, view, x: 0, y: 0, timer: 0, preview, page, release };
  onChange?.(true);
}

/** A wheel closes a larger picture; over a page that scrolls it is for reading on. */
export function wheelOnPage(page: HTMLElement) {
  if (hover?.page === page && page.scrollHeight <= page.clientHeight) closeHoverPreview();
}

const isInPage = (target: EventTarget | null) =>
  isElementOfAnyWindow(target) && hover?.page?.contains(target) === true;

function onPointerMove(event: Event) {
  const { pointerType, buttons, clientX, clientY, target } = event as PointerEvent;
  if (pointerType === "touch" || !isElementOfAnyWindow(target)) return;
  if (hover?.preview?.contains(target) || hover?.page?.contains(target)) return;
  const trigger = target.closest<HTMLElement>("[data-hover-preview]");
  if (hover && hover.trigger === trigger) {
    if (hover.preview || Math.hypot(clientX - hover.x, clientY - hover.y) <= REST_PX) return;
  }
  closeHoverPreview();
  if (!trigger || buttons !== 0) return;
  const view = eventDocument(event).defaultView ?? window;
  const next: Hover = {
    trigger,
    view,
    x: clientX,
    y: clientY,
    timer: view.setTimeout(() => void open(next), REST_MS),
    preview: null,
    release: undefined,
  };
  hover = next;
}

if (typeof window !== "undefined") {
  const options = { capture: true, passive: true };
  listenInAppWindows("pointermove", onPointerMove, options);
  for (const type of ["wheel", "scroll", "resize", "contextmenu", "dragstart"])
    listenInAppWindows(
      type,
      ({ target }) => {
        if (!isInPage(target)) closeHoverPreview();
      },
      options,
    );
  // Not a field that loses the focus, which a press on the preview does as well.
  listenInAppWindows(
    "blur",
    (event) => {
      if (event.target === event.currentTarget && !isInPage(eventDocument(event).activeElement))
        closeHoverPreview();
    },
    options,
  );
  // Leaving the window sends no move.
  listenInAppWindows(
    "pointerout",
    (event) => {
      if ((event as PointerEvent).relatedTarget === null) closeHoverPreview();
    },
    options,
  );
  listenInAppWindows(
    "pointerdown",
    (event) => {
      if (!hover?.preview?.contains(event.target as Node) && !isInPage(event.target))
        closeHoverPreview();
    },
    options,
  );
  listenInAppWindows(
    "click",
    (event) => {
      const at = hover;
      if (!at?.preview?.contains(event.target as Node)) return;
      event.stopPropagation();
      closeHoverPreview();
      at.trigger.click();
    },
    { capture: true },
  );
  listenInAppWindows(
    "keydown",
    (event) => {
      if ((event as KeyboardEvent).key !== "Escape" || !hover?.preview) return;
      event.preventDefault();
      event.stopPropagation();
      closeHoverPreview();
    },
    { capture: true },
  );
}
