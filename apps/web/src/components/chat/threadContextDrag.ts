import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type RefObject, useEffect, useEffectEvent, useSyncExternalStore } from "react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadContextDropRef } from "./threadContextDrop.logic";
import type { ChatPaneDrop, PaneTab, ToolTab } from "../../chatPaneLayout.logic";
import { isElectron } from "../../env";
import { eventDocument } from "../../lib/ownerWindow";
import { paneViewsByUse, paneWindowIdOf, threadPopoutsSupported } from "../../threadPopoutStore";
import { isMachineTerminals } from "../../machineTerminals";
import { loadedVscodeLayout } from "../../vscodeLayout";
import { type SensorPoint, SidebarPointerSensor } from "../Sidebar.pointer";
import { drawerWithMachineTerminal } from "../terminal/drawerMachineTerminals";

export const THREAD_CONTEXT_DROP_EVENT = "t3-thread-context-drop";

export function useThreadContextDrop(
  targetRef: RefObject<EventTarget | null>,
  environmentId: EnvironmentId,
  targetKey: string,
  onDrop: (refs: ReadonlyArray<ThreadContextDropRef>, isActive: () => boolean) => void,
) {
  const handleDrop = useEffectEvent(onDrop);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the target element to thread-context drop events and marks old drops inactive
  useEffect(() => {
    const target = targetRef.current;
    if (!target) return;
    let active = true;
    const listener = (event: Event) =>
      handleDrop((event as CustomEvent<ReadonlyArray<ThreadContextDropRef>>).detail, () => active);
    target.addEventListener(THREAD_CONTEXT_DROP_EVENT, listener);
    return () => {
      active = false;
      target.removeEventListener(THREAD_CONTEXT_DROP_EVENT, listener);
    };
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new environment or target ends the previous listener, so isActive reports false to drops still in flight for it.
    environmentId,
    targetKey,
    targetRef,
  ]);
}

const DROP_TARGET_ATTRIBUTE = "data-thread-context-drop";
/** Holds the key of the thread whose terminals the drawer shows. */
export const TERMINAL_DRAWER_ATTRIBUTE = "data-terminal-drawer-of";
const DROP_OVER_ATTRIBUTE = "data-thread-context-over";
export const NEW_WINDOW_SPOT_ATTRIBUTE = "data-new-window-spot";

export interface ThreadContextDragGhost {
  readonly x: number;
  readonly y: number;
  readonly title: string;
  readonly count: number;
  /** The window it is drawn in, which is the one under the pointer. */
  readonly view: Window;
  /** The spot that gives a dragged tab its own window; null when the tab cannot have one. */
  readonly newWindowSpot: "shown" | "over" | null;
  /** Where a chat without a terminal bar takes the dragged terminal below it. */
  readonly terminalBars: ReadonlyArray<TerminalBarSpot>;
}

interface TerminalBarSpot {
  readonly paneId: number;
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly over: boolean;
}

/** As high as the title row of the terminals, which is all of a folded drawer. */
export const TERMINAL_BAR_HEIGHT = 35;

let ghost: ThreadContextDragGhost | null = null;
const listeners = new Set<() => void>();

function setGhost(next: ThreadContextDragGhost | null) {
  if (ghost === next) return;
  ghost = next;
  // An embedded page takes the pointer as it enters, so the drag would never hear its release.
  document.documentElement.toggleAttribute("data-tab-drag", next !== null);
  for (const listener of listeners) listener();
}

export function useThreadContextDragGhost(): ThreadContextDragGhost | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => ghost,
    () => null,
  );
}

type Point = { readonly x: number; readonly y: number };
type DropMarker = { element: HTMLElement; attribute: string; value: string };
type DropTarget =
  | { marker: DropMarker; pane: ChatPaneDrop }
  | { marker: DropMarker; composer: HTMLElement }
  /** The terminals below a chat. Null marks nothing: the spot of a missing bar shows it itself. */
  | { marker: DropMarker | null; drawer: number };

/** Where a drag starts: the tabs of a group, the session list, or the terminals below a chat. */
type DragOrigin = "tabs" | "list" | "drawer";

let over: DropMarker | null = null;

function setDropMarker(next: DropMarker | null) {
  if (
    next?.element === over?.element &&
    next?.attribute === over?.attribute &&
    next?.value === over?.value
  )
    return;
  over?.element.removeAttribute(over.attribute);
  next?.element.setAttribute(next.attribute, next.value);
  over = next;
}

/** A place in one window, in that window's own coordinates. */
interface WindowPoint extends Point {
  readonly view: Window;
}

const isInside = ({ view, x, y }: WindowPoint) =>
  x >= 0 && y >= 0 && x <= view.innerWidth && y <= view.innerHeight;

/** Where a point of the screen is in `view`, whose page can be zoomed and have a native frame. */
function pointInWindow(view: Window, { screenX, screenY }: SensorPoint): WindowPoint {
  const zoom = window.desktopBridge?.getWindowZoomFactor?.() ?? 1;
  const side = Math.max(0, (view.outerWidth - view.innerWidth * zoom) / 2);
  const top = Math.max(0, view.outerHeight - view.innerHeight * zoom - side);
  return {
    view,
    x: (screenX - view.screenX - side) / zoom,
    y: (screenY - view.screenY - top) / zoom,
  };
}

/**
 * The window under the pointer. The pointer's events go to the window its drag began in, which is
 * also the one used last, so it is in front of any other. Null outside every window.
 */
function windowAt(
  source: Window,
  point: SensorPoint,
  isShown: (view: Window) => boolean,
): WindowPoint | null {
  const own = { view: source, x: point.x, y: point.y };
  if (isInside(own)) return own;
  if (loadedVscodeLayout()?.windowPositionsKnown() === false) return null;
  return (
    paneViewsByUse()
      .filter((view) => view !== source && isShown(view))
      .map((view) => pointInWindow(view, point))
      .find(isInside) ?? null
  );
}

const LANDING_MS = 250;
/** Where a new window holds the pointer that dropped its tab: over its title bar. */
const NEW_WINDOW_GRIP = { x: 60, y: 15 };
/** The size the desktop app gives a new window, to center one over the window it comes from. */
const NEW_WINDOW_SIZE = { width: 1080, height: 800 };
const NEW_WINDOW_STEP = 24;

function isOverNewWindowSpot({ view, x, y }: WindowPoint): boolean {
  const spot = view.document.querySelector(`[${NEW_WINDOW_SPOT_ATTRIBUTE}]`);
  if (!spot) return false;
  const { left, right, top, bottom } = spot.getBoundingClientRect();
  return x >= left && x <= right && y >= top && y <= bottom;
}

/** Over the middle of `view`, a step further for each window that is already open. */
function newWindowPlace(view: Window) {
  const step = ((paneViewsByUse().length - 1) % 4) * NEW_WINDOW_STEP;
  return {
    x: view.screenX + (view.outerWidth - NEW_WINDOW_SIZE.width) / 2 + step,
    y: view.screenY + (view.outerHeight - NEW_WINDOW_SIZE.height) / 2 + step,
  };
}

/**
 * Where the window positions are unknown, the released pointer still enters the window under it,
 * and that window says where. Null when none hears it.
 */
function windowPointerLandsIn(source: Window): Promise<WindowPoint | null> {
  const views = paneViewsByUse().filter((view) => view !== source);
  if (views.length === 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    const finish = (point: WindowPoint | null) => {
      window.clearTimeout(timer);
      for (const stop of stops) stop();
      resolve(point);
    };
    const timer = window.setTimeout(() => finish(null), LANDING_MS);
    const stops = views.map((view) => {
      const onPointer = (event: PointerEvent) =>
        finish({ view, x: event.clientX, y: event.clientY });
      view.document.addEventListener("pointerover", onPointer, true);
      view.document.addEventListener("pointermove", onPointer, true);
      return () => {
        view.document.removeEventListener("pointerover", onPointer, true);
        view.document.removeEventListener("pointermove", onPointer, true);
      };
    });
  });
}

const isTerminalTab = (tab: PaneTab | null): tab is ToolTab =>
  tab?.kind === "tool" && tab.surfaceId.startsWith("terminal:");

/** The key of the thread whose drawer a terminal dragged out of it is in. */
const drawerKeyOf = ({ threadRef, surfaceId }: ToolTab) =>
  scopedThreadKey(
    (isMachineTerminals(threadRef)
      ? drawerWithMachineTerminal(surfaceId.slice("terminal:".length))?.chatRef
      : null) ?? threadRef,
  );

const groupIdOf = (group: HTMLElement) => Number(group.dataset.chatPane);

function terminalBarsFor(tab: PaneTab | null, origin: DragOrigin, point: WindowPoint) {
  if (origin !== "tabs" || !isTerminalTab(tab)) return [];
  const paneIds = loadedVscodeLayout()?.groupsForTerminalBar(tab, paneWindowIdOf(point.view));
  return Array.from(point.view.document.querySelectorAll<HTMLElement>("[data-chat-pane]"))
    .filter(
      (group) =>
        paneIds?.includes(groupIdOf(group)) &&
        !group.hidden &&
        !group.closest("[inert]") &&
        !Array.from(group.querySelectorAll(`[${TERMINAL_DRAWER_ATTRIBUTE}]`)).some(
          (drawer) => !drawer.closest("[inert]") && drawer.getClientRects().length > 0,
        ),
    )
    .map((group): TerminalBarSpot => {
      const { left, bottom, width } = group.getBoundingClientRect();
      const top = bottom - TERMINAL_BAR_HEIGHT;
      const over =
        point.x >= left && point.x <= left + width && point.y >= top && point.y <= bottom;
      return { paneId: groupIdOf(group), left, top, width, over };
    });
}

function findDropTarget(
  point: WindowPoint,
  /** What a group would open, when it takes the drag. */
  tab: PaneTab | null,
  origin: DragOrigin,
  bars = terminalBarsFor(tab, origin, point),
): DropTarget | null {
  const bar = bars.find((spot) => spot.over);
  if (bar) return { drawer: bar.paneId, marker: null };
  // A live desktop page is drawn in its own layer over its group, so look under it.
  const element = point.view.document
    .elementsFromPoint(point.x, point.y)
    .find((entry) => entry.closest("[data-preview-viewport]") === null);
  const drawer = element?.closest<HTMLElement>(`[${TERMINAL_DRAWER_ATTRIBUTE}]`);
  const drawerGroup = drawer?.closest<HTMLElement>("[data-chat-pane]");
  if (
    drawer &&
    drawerGroup &&
    isTerminalTab(tab) &&
    (origin === "tabs"
      ? loadedVscodeLayout()?.canMoveToDrawer(tab)
      : drawer.getAttribute(TERMINAL_DRAWER_ATTRIBUTE) === drawerKeyOf(tab))
  )
    return {
      drawer: groupIdOf(drawerGroup),
      marker: { element: drawer, attribute: "data-terminal-drawer-over", value: "true" },
    };
  const composer =
    origin === "list" ? element?.closest<HTMLElement>(`[${DROP_TARGET_ATTRIBUTE}]`) : null;
  const composerDrop = composer
    ? { composer, marker: { element: composer, attribute: DROP_OVER_ATTRIBUTE, value: "true" } }
    : null;
  // The tabs of a group at the top edge are in the title bar, outside of it.
  const tabBar = composer ? null : element?.closest<HTMLElement>("[data-chat-pane-tab-bar]");
  const pane = !tab
    ? null
    : tabBar
      ? point.view.document.querySelector<HTMLElement>(
          `[data-chat-pane="${tabBar.dataset.chatPaneTabBar}"]`,
        )
      : element?.closest<HTMLElement>("[data-chat-pane]");
  if (!pane || pane.closest("[inert]")) return composerDrop;
  const paneId = Number(pane.dataset.chatPane);
  if (tabBar) {
    const tabs = Array.from(tabBar.querySelectorAll<HTMLElement>("[data-chat-pane-tab]"));
    const rtl = getComputedStyle(tabBar).direction === "rtl";
    const index = tabs.findIndex((tab) => {
      const { left, width } = tab.getBoundingClientRect();
      return rtl ? point.x > left + width / 2 : point.x < left + width / 2;
    });
    const beside = index === -1 ? tabs.at(-1) : tabs[index];
    if (beside) {
      return {
        pane: { paneId, index: index === -1 ? tabs.length : index },
        marker: {
          element: beside,
          attribute: "data-chat-pane-insert",
          value: index === -1 ? "after" : "before",
        },
      };
    }
    return {
      pane: { paneId },
      marker: { element: pane, attribute: "data-chat-pane-drop", value: "center" },
    };
  }
  const rect = pane.getBoundingClientRect();
  const x = (point.x - rect.left) / rect.width;
  const y = (point.y - rect.top) / rect.height;
  const distances = { left: x, right: 1 - x, up: y, down: 1 - y };
  const [edge] = (["left", "right", "up", "down"] as const)
    .filter((direction) => {
      const span = direction === "left" || direction === "right" ? rect.width : rect.height;
      const threshold = composer ? Math.max(0.1, 24 / span) : 0.25;
      return distances[direction] < threshold;
    })
    .sort((a, b) => distances[a] - distances[b]);
  if (edge === undefined && composerDrop) return composerDrop;
  return {
    pane: edge === undefined ? { paneId } : { paneId, direction: edge },
    marker: { element: pane, attribute: "data-chat-pane-drop", value: edge ?? "center" },
  };
}

function moveDrag(
  point: WindowPoint,
  label: { title: string; count: number },
  /** What a group would open, when it takes the drag. */
  tab: PaneTab | null,
  origin: DragOrigin,
  newWindowSpot: ThreadContextDragGhost["newWindowSpot"] = null,
) {
  const terminalBars = terminalBarsFor(tab, origin, point);
  const target = newWindowSpot === "over" ? null : findDropTarget(point, tab, origin, terminalBars);
  const refused =
    tab !== null &&
    target !== null &&
    "pane" in target &&
    loadedVscodeLayout()?.hasRoomForDrop(tab, target.pane) === false;
  const staysThere = origin === "drawer" && target !== null && "drawer" in target;
  setDropMarker(refused || staysThere ? null : (target?.marker ?? null));
  setGhost({ x: point.x, y: point.y, view: point.view, newWindowSpot, terminalBars, ...label });
}

export function moveThreadContextDrag(
  point: SensorPoint,
  label: { title: string; count: number },
  paneThread: ScopedThreadRef | null = null,
  /** The window whose list the threads are dragged out of. */
  view: Window = window,
) {
  if (paneThread)
    tabDrag(view, { kind: "server", threadRef: paneThread }, "list").move(point, label);
  else moveDrag({ ...point, view }, label, null, "list");
}

export function endThreadContextDrag() {
  setDropMarker(null);
  setGhost(null);
}

export function dropThreadContext(
  point: SensorPoint,
  threads: ReadonlyArray<ThreadContextDropRef>,
  onPane = false,
  view: Window = window,
): boolean {
  const threadRef = threads[0];
  if (!threadRef) return false;
  if (onPane && threads.length === 1)
    return tabDrag(view, { kind: "server", threadRef }, "list").drop(point);
  return dropThreads({ ...point, view }, threads, false);
}

function dropThreads(
  point: WindowPoint,
  threads: ReadonlyArray<ThreadContextDropRef>,
  onPane: boolean,
): boolean {
  const threadRef = threads[0];
  if (!threadRef) return false;
  const target = findDropTarget(point, onPane ? { kind: "server", threadRef } : null, "list");
  if (!target) return false;
  if ("composer" in target) {
    target.composer.dispatchEvent(new CustomEvent(THREAD_CONTEXT_DROP_EVENT, { detail: threads }));
  } else if ("pane" in target) {
    loadedVscodeLayout()?.dropChatPaneTab({ kind: "server", threadRef }, target.pane);
  }
  return true;
}

/** Drags a tab, a session of the list or a terminal of the drawer to any window or its own. */
function tabDrag(source: Window, target: PaneTab, origin: DragOrigin) {
  const layout = loadedVscodeLayout();
  // Asked once per drag for a tab, as the main window cannot go away in the middle of it.
  const mainShown = source === window || window.desktopBridge?.isMainWindowShown?.() !== false;
  const from = paneWindowIdOf(source);
  const staysInMain = layout?.staysInMainWindow(target) === true;
  // A terminal of the drawer is no tab yet, which the layout would ask for.
  const canHaveWindow =
    (origin === "drawer" ? threadPopoutsSupported : layout?.canMoveToNewWindow(target) === true) &&
    !staysInMain;
  const isShown = (view: Window) => (view === window ? mainShown : !view.document.hidden);
  const dropIn = (point: WindowPoint) => {
    if (origin === "list" && target.kind === "server")
      return dropThreads(point, [target.threadRef], true);
    const drop = findDropTarget(point, target, origin);
    if (drop && "pane" in drop) {
      if (origin === "drawer" && target.kind === "tool")
        layout?.dropDrawerTerminal(target, drop.pane);
      else layout?.dropChatPaneTab(target, drop.pane, from);
    } else if (drop && "drawer" in drop && origin === "tabs")
      layout?.moveTerminalToDrawer(target, drop.drawer);
    return true;
  };
  const moveToNewWindow = (at: Point) => {
    const place = layout?.windowPositionsKnown() === false ? null : at;
    if (origin === "drawer" && target.kind === "tool")
      layout?.moveDrawerTerminalToNewWindow(target, place);
    else layout?.moveTabToNewWindow(target, place);
  };
  const dropOutside = (point: SensorPoint) =>
    moveToNewWindow({
      x: point.screenX - NEW_WINDOW_GRIP.x,
      y: point.screenY - NEW_WINDOW_GRIP.y,
    });
  return {
    move: (point: SensorPoint, label: { title: string; count: number }) => {
      const at = windowAt(source, point, isShown);
      const spot = canHaveWindow ? (at && isOverNewWindowSpot(at) ? "over" : "shown") : null;
      if (at && (at.view === window || !staysInMain)) moveDrag(at, label, target, origin, spot);
      else {
        setDropMarker(null);
        setGhost({
          x: point.x,
          y: point.y,
          view: source,
          newWindowSpot: spot,
          terminalBars: [],
          ...label,
        });
      }
    },
    drop: (point: SensorPoint): boolean => {
      const at = windowAt(source, point, isShown);
      if (at && canHaveWindow && isOverNewWindowSpot(at)) moveToNewWindow(newWindowPlace(at.view));
      else if (at) return dropIn(at);
      else if (!isElectron) return false;
      else if (layout?.windowPositionsKnown() === false)
        void windowPointerLandsIn(source).then((landed) =>
          landed ? dropIn(landed) : dropOutside(point),
        );
      else dropOutside(point);
      return true;
    },
  };
}

function startTabDrag(event: PointerEvent, target: PaneTab, title: string, origin: DragOrigin) {
  if (!event.isPrimary || event.button !== 0 || event.pointerType === "touch") return;
  const source = eventDocument(event).defaultView ?? window;
  const label = { title, count: 1 };
  let drag: ReturnType<typeof tabDrag> | null = null;
  let release = () => {};
  return new SidebarPointerSensor({
    event,
    active: target.kind === "draft" ? target.draftId : target.threadRef.threadId,
    options: {
      distance: 6,
      onAttach: () => {},
      onFinish: () => {
        endThreadContextDrag();
        release();
      },
      onMove: (point) => {
        drag?.move(point, label);
        return true;
      },
      onDrop: (point) => drag?.drop(point) ?? false,
    },
    onStart: () => {
      if (origin === "tabs") loadedVscodeLayout()?.keepChatPaneTab(target);
      release = loadedVscodeLayout()?.holdTabRows() ?? release;
      drag = tabDrag(source, target, origin);
    },
    onMove: () => {},
    onPending: () => {},
    onAbort: () => {},
    onCancel: () => {},
    onEnd: () => {},
  });
}

export function startChatPaneTabDrag(event: PointerEvent, target: PaneTab, title: string) {
  startTabDrag(event, target, title, "tabs");
}

export function startDrawerTerminalDrag(event: PointerEvent, target: ToolTab, title: string) {
  startTabDrag(event, target, title, "drawer");
}

export function startSidebarChatDrag(
  event: PointerEvent,
  threadRef: ScopedThreadRef,
  title: string,
) {
  startTabDrag(event, { kind: "server", threadRef }, title, "list");
}

export function threadContextDropTargetProps() {
  return { [DROP_TARGET_ATTRIBUTE]: "true" } as const;
}
