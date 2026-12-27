import type { AnyRouter } from "@tanstack/react-router";
import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { getMessages, msg } from "gt-react";
import {
  activeChatTab,
  allPaneTabs,
  canAddChatPane,
  chatPanes,
  chatTabKey,
  type ClosedPaneTab,
  closePaneTab,
  closePaneTabIn,
  closePaneTabs,
  closePaneWindow,
  closeWorkspaceWindows,
  dropPaneTab,
  findChatPane,
  findPaneTabWindow,
  focusChatPane,
  focusedChatPane,
  isChatTab,
  keepLastChatPane,
  keepWindowPane,
  lastFocusedChatTab,
  MAIN_PANE_WINDOW,
  openChatTab,
  openPaneTab,
  openPaneWindow,
  openSideChatTab,
  openWorkspaceWindows,
  paneWindowId,
  paneWindowIds,
  paneWindowOwnerTab,
  paneWindowHome,
  paneWindowSpace,
  paneTabWindows,
  pinChatTab,
  reconcilePromotedChatPanes,
  removeChatPane,
  removeChatTab,
  reopenPaneTab,
  resolvePromotedChatTarget,
  setWindowPaneLayout,
  splitChatPane,
  toggleExpandedChatPane,
  windowPaneLayout,
  type ChatPane,
  type ChatPaneDrop,
  type ChatPaneLayout,
  type PaneLayouts,
  type PaneTab,
  type ToolTab,
} from "./chatPaneLayout.logic";
import { updateChatPaneLayout, updatePaneLayouts, useChatPaneStore } from "./chatPaneStore";
import { type ClosedView, useClosedViewStore } from "./closedViewStore";
import { openCommandPalette } from "./commandPaletteBus";
import { agentControlledBrowserCloseConfirmation } from "./components/ChatView.logic";
import {
  drawerWithMachineTerminal,
  nextMachineTerminalId,
} from "./components/terminal/drawerMachineTerminals";
import { setDrawerOpen } from "./components/terminal/threadDrawer";
import { toastManager } from "./components/ui/toast";
import { type DraftId, useComposerDraftStore } from "./composerDraftStore";
import { createNewThreadHandler } from "./hooks/useHandleNewThread";
import { getClientSettings } from "./hooks/useSettings";
import { confirmTerminalClose } from "./lib/terminalCloseConfirm";
import { focusActiveDrawerTerminal, focusTerminal } from "./lib/terminalFocus";
import { requestWorkspaceFocus } from "./lib/workspaceFocus";
import { readLocalApi } from "./localApi";
import { followListLink, listTabsRef, type ListLink, type ListTabKind } from "./listTabs";
import { hasNoThread, isMachineTerminals, machineTerminalsRef } from "./machineTerminals";
import { readThreadPreviewState } from "./previewStateStore";
import {
  type RightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "./rightPanelStore";
import { mSource as m } from "gt-react";
import { bringHere } from "./onePlace";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { readThreadShell } from "./state/entities";
import { leaveTabFront, readShownTabs, readTabFront } from "./tabFront";
import { storedTabIndex } from "./tabFront.logic";
import { environmentThreadShells } from "./state/threads";
import { useTerminalUiStateStore } from "./terminalUiStateStore";
import {
  paneWindowInUse,
  continueInPaneWindow,
  paneWindowView,
  revealPaneWindow,
  threadPopoutsSupported,
} from "./threadPopoutStore";
import {
  buildDraftThreadRouteParams,
  buildThreadRouteParams,
  resolveThreadRouteTarget,
  type ThreadRouteTarget,
} from "./threadRoutes";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The focused tool tab, or the empty group (`group:<id>`), while the URL names its thread. */
    chatPaneFocus?: string;
  }
}

// The main window's own router. The one a component in another window has shows places instead of
// changing the URL, which only ever describes the main window.
let mainRouter: AnyRouter | undefined;

export function setChatPaneRouter(router: AnyRouter) {
  mainRouter = router;
}

function chatPaneRoute(target: ThreadRouteTarget) {
  return target.kind === "draft"
    ? { to: "/draft/$draftId" as const, params: buildDraftThreadRouteParams(target.draftId) }
    : {
        to: "/$environmentId/$threadId" as const,
        params: buildThreadRouteParams(target.threadRef),
      };
}

const hasNoChat = (tab: PaneTab) => tab.kind === "tool" && hasNoThread(tab.threadRef);

/** The thread a tab belongs to. Null for a terminal without a chat, and a list. */
export function paneTabThreadRef(tab: PaneTab): ScopedThreadRef | null {
  if (hasNoChat(tab)) return null;
  if (tab.kind !== "draft") return tab.threadRef;
  const drafts = useComposerDraftStore.getState();
  const draft = drafts.getDraftSession(tab.draftId);
  return draft
    ? { environmentId: draft.environmentId, threadId: draft.threadId }
    : drafts.getPromotedDraftRedirect(tab.draftId);
}

export function ownerChatKeys(threadRef: ScopedThreadRef): ReadonlySet<string> {
  const draftId = useComposerDraftStore.getState().getDraftIdByRef(threadRef);
  const keys = new Set([chatTabKey({ kind: "server", threadRef })]);
  if (draftId !== null) keys.add(chatTabKey({ kind: "draft", draftId }));
  return keys;
}

/** The chat a thread shows in: the tab it has, or its draft until the server has the thread. */
function threadChatTarget(threadRef: ScopedThreadRef): ThreadRouteTarget {
  const keys = ownerChatKeys(threadRef);
  const open = allPaneTabs(currentPaneLayouts())
    .filter(isChatTab)
    .find((tab) => keys.has(chatTabKey(tab)));
  if (open) return open;
  const draftId =
    readThreadShell(threadRef) === null
      ? useComposerDraftStore.getState().getDraftIdByRef(threadRef)
      : null;
  return draftId === null ? { kind: "server", threadRef } : { kind: "draft", draftId };
}

/** The thread a group's menu opens tools for: its active tab's, or in an empty group the last chat's. */
export function chatPaneOwner(
  layout: ChatPaneLayout,
  pane: ChatPane,
  /** Stands in while the window has no chat open: the main window's route, else its last tool. */
  fallback: PaneTab | null,
): ScopedThreadRef | null {
  const tab = [activeChatTab(pane), lastFocusedChatTab(layout), fallback].find(
    (candidate) => candidate && !hasNoChat(candidate),
  );
  return tab ? paneTabThreadRef(tab) : null;
}

/**
 * The main window's URL for a tab. A URL names a chat, so a tool without one keeps the chat last
 * used beside it. Null when there is none.
 */
function paneTabLocation(tab: PaneTab, layout: ChatPaneLayout = currentChatPaneLayout()) {
  if (isChatTab(tab)) return { ...chatPaneRoute(tab), state: {} };
  const chat = hasNoChat(tab)
    ? (lastFocusedChatTab(layout) ?? (mainRouter ? routeTargetOf(mainRouter) : null))
    : threadChatTarget(tab.threadRef);
  return chat && { ...chatPaneRoute(chat), state: { chatPaneFocus: chatTabKey(tab) } };
}

function routeTargetOf(router: AnyRouter) {
  return resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {});
}

// The layout saved by the last run shows as it was; later mounts follow the URL they come from.
let restoresSavedLayout = true;
let resumedTabKey: string | null = null;

export function takesSavedLayout() {
  const takes = restoresSavedLayout;
  restoresSavedLayout = false;
  return takes;
}

/**
 * Goes to the tab in front of the main window, at the start the one of the last run. Not twice in a
 * row to the same one: a tab whose chat cannot show leads back to the page that asks.
 */
export function resumeShownTab(router: AnyRouter): boolean {
  const pane = focusedChatPane(currentChatPaneLayout());
  const tab = pane && activeChatTab(pane);
  if (!tab || (isChatTab(tab) && isChatGone(resolvedChatTarget(tab)))) return false;
  const location = paneTabLocation(tab);
  if (!location || resumedTabKey === chatTabKey(tab)) return false;
  resumedTabKey = chatTabKey(tab);
  void router.navigate({ ...location, replace: true });
  return true;
}

/** Points the URL at the main window's focused tab, while a chat page is open. */
export function followPaneFocus(
  anyRouter: AnyRouter,
  { replace = false }: { replace?: boolean } = {},
): Promise<void> {
  const router = mainRouter ?? anyRouter;
  const route = routeTargetOf(router);
  const pane = focusedChatPane(currentChatPaneLayout());
  if (!pane) return Promise.resolve();
  const tab = activeChatTab(pane);
  if (!route) {
    const location =
      router.state.location.pathname === "/" && isChatTab(tab) ? paneTabLocation(tab) : null;
    return location ? router.navigate(location) : Promise.resolve();
  }
  const destination = (tab && paneTabLocation(tab)) ?? {
    ...chatPaneRoute(route),
    state: { chatPaneFocus: tab ? chatTabKey(tab) : `group:${pane.id}` },
  };
  const { href, state } = router.history.location;
  const focus = "chatPaneFocus" in destination.state ? destination.state.chatPaneFocus : undefined;
  if (href === router.buildLocation(destination).publicHref && state.chatPaneFocus === focus) {
    return Promise.resolve();
  }
  // An empty group is no page to go back to.
  return router.navigate({ ...destination, replace: replace || tab === null });
}

/** Moves the keyboard into a window's focused tool or empty group; a chat takes it by itself. */
export function requestPaneFocus(windowId: number) {
  const pane = focusedChatPane(currentChatPaneLayout(windowId));
  const tab = pane && activeChatTab(pane);
  // A window that is still opening focuses its content as it mounts.
  const view = paneWindowView(windowId);
  if (!pane || !view || isChatTab(tab)) return;
  const surface = tab && readToolSurface(tab);
  // Asked first: a terminal takes a moment to mount, and focus recovery would pick another group.
  requestWorkspaceFocus({ area: "panel" }, view.document);
  if (tab && surface?.kind === "terminal") focusTerminal(tab.threadRef, surface.activeTerminalId);
}

/** Moves the keyboard into a window's focused tab, a chat's composer too. */
function focusShownTab(windowId: number) {
  const pane = focusedChatPane(currentChatPaneLayout(windowId));
  if (!isChatTab(pane && activeChatTab(pane))) return requestPaneFocus(windowId);
  const view = paneWindowView(windowId);
  if (view) requestWorkspaceFocus({ area: "content" }, view.document);
}

/** The thread or draft a window beside the main one is on. */
export function windowThread(windowId: number): ThreadRouteTarget | null {
  const layouts = currentPaneLayouts();
  const layout = windowPaneLayout(layouts, windowId);
  const pane = focusedChatPane(layout);
  const owner = pane && chatPaneOwner(layout, pane, paneWindowOwnerTab(layouts, windowId));
  return owner ? threadChatTarget(owner) : null;
}

export function focusPane(router: AnyRouter, paneId: number) {
  const windowId = paneWindowId(paneId);
  updateChatPaneLayout((layout) => focusChatPane(reconciled(layout), paneId), windowId);
  return windowId === MAIN_PANE_WINDOW ? followPaneFocus(router) : Promise.resolve();
}

/**
 * Shows a tab and focuses its group, bringing its window forward. `windowId` is the window that
 * asks: a tab its space does not have open joins its focused group. `moveKeyboard` is false while the tab strip keeps the keyboard.
 */
export function showPaneTab(
  anyRouter: AnyRouter,
  tab: PaneTab,
  {
    moveKeyboard = true,
    windowId: requested,
    takeFocus = false,
  }: {
    moveKeyboard?: boolean;
    /** The window it was asked for in: a chat can have a tab in the main window and a workspace's. */
    windowId: number;
    /** Raises the window whatever has the keyboard, and moves it into the tab. */
    takeFocus?: boolean;
  },
) {
  const windowId = findPaneTabWindow(currentPaneLayouts(), tab, requested) ?? requested;
  updateChatPaneLayout((current) => {
    const layout = reconciled(current);
    return openPaneTab(layout, tab, { paneId: layout.focusedPaneId, mode: "route" });
  }, windowId);
  const router = mainRouter ?? anyRouter;
  const navigated =
    windowId !== MAIN_PANE_WINDOW
      ? Promise.resolve()
      : routeTargetOf(router)
        ? followPaneFocus(router)
        : router.navigate(paneTabLocation(tab) ?? { to: "/" });
  revealPaneWindow(windowId, takeFocus);
  if (takeFocus) focusShownTab(windowId);
  else if (moveKeyboard) requestPaneFocus(windowId);
  return navigated;
}

/** Shows a thread's chat, opening it in `windowId` when it has no tab. */
export function showThreadChat(
  router: AnyRouter,
  threadRef: ScopedThreadRef,
  windowId: number,
): true {
  void showPaneTab(router, threadChatTarget(threadRef), { windowId });
  return true;
}

/** Shows a tab of the main window that is in one dragged out of it. False when it is not. */
export function showTabInOtherWindow(router: AnyRouter, tab: PaneTab): boolean {
  const windowId = findPaneTabWindow(currentPaneLayouts(), tab, MAIN_PANE_WINDOW);
  if (windowId === undefined || windowId === MAIN_PANE_WINDOW) return false;
  void showPaneTab(router, tab, { windowId: MAIN_PANE_WINDOW, takeFocus: true });
  return true;
}

/** While another window shows the draft, the drafts the window in use has open; otherwise null. */
export function draftsApartFrom(draftId: DraftId): DraftId[] | null {
  const windowIds = paneTabWindows(currentPaneLayouts(), { kind: "draft", draftId });
  const inUse = paneWindowInUse();
  if (windowIds.length === 0 || windowIds.includes(inUse)) return null;
  return chatPanes(currentChatPaneLayout(inUse).root).flatMap((pane) =>
    pane.tabs.flatMap((tab) => (tab.kind === "draft" ? [tab.draftId] : [])),
  );
}

/** The window that has a chat open for someone in the window `from`. */
export const findChatWindow = (target: ThreadRouteTarget, from: number) =>
  findPaneTabWindow(currentPaneLayouts(), resolvedChatTarget(target), from);

/**
 * Goes to a chat a click in another window asked for: where it is open, else in that window's
 * focused group. A side chat opens beside its parent.
 */
export function openChatInWindow(router: AnyRouter, windowId: number, target: ThreadRouteTarget) {
  const chat = resolvedChatTarget(target);
  if (findPaneTabWindow(currentPaneLayouts(), chat, windowId) === undefined)
    updateChatPaneLayout(
      (layout) => openChatPaneTarget(reconciled(layout), chat, "route"),
      windowId,
    );
  return showPaneTab(router, chat, { windowId, takeFocus: true });
}

let asked: { readonly paneId: number; readonly threadKey: string } | null = null;

/** The group whose menu is opening one of the thread's tools. */
export const askedPaneId = (threadKey: string) =>
  asked?.threadKey === threadKey ? asked.paneId : null;

/** Runs a group's own menu action, so the thread's tab it opens lands in that group. */
export function openInPane(
  paneId: number,
  threadRef: ScopedThreadRef,
  run: () => void | PromiseLike<unknown>,
) {
  const mine = { paneId, threadKey: scopedThreadKey(threadRef) };
  asked = mine;
  const done = () => {
    if (asked === mine) asked = null;
  };
  const running = run();
  if (running) void Promise.resolve(running).then(done, done);
  else done();
}

/** The group an action goes to that names none: the focused one of the window in use. */
export const paneIdInUse = (windowId = paneWindowInUse()) =>
  focusedChatPane(currentChatPaneLayout(windowId))?.id ?? null;

/**
 * Opens a terminal without a chat on a machine, in `paneId` or else the group in use. Its viewport
 * starts the shell, as it does again when the machine's server has restarted. `terminalId` brings
 * back one that still runs there.
 */
export function openMachineTerminal(
  environmentId: EnvironmentId,
  { cwd, terminalId: running }: { readonly cwd: string; readonly terminalId?: string },
  paneId = paneIdInUse(),
) {
  if (paneId === null) return;
  const threadRef = machineTerminalsRef(environmentId);
  const terminalId = running ?? nextMachineTerminalId(environmentId);
  openInPane(paneId, threadRef, () =>
    useRightPanelStore.getState().openTerminal(threadRef, terminalId, cwd),
  );
  focusTerminal(threadRef, terminalId);
  const tab: ToolTab = { kind: "tool", threadRef, surfaceId: `terminal:${terminalId}` };
  // Another page of the main window can be on screen, which hides the groups.
  if (mainRouter) void showPaneTab(mainRouter, tab, { windowId: paneWindowId(paneId) });
}

/**
 * Shows the tab with every pull request, issue or scheduled task, in `paneId` or else the group in use. The one tab
 * the main window or a workspace has is shown again, with the row a link names.
 */
export function openListTab(
  { kind, search }: { readonly kind: ListTabKind; readonly search?: ListLink["search"] },
  paneId = paneIdInUse(),
): Promise<void> {
  const windowId = paneId === null ? paneWindowInUse() : paneWindowId(paneId);
  const threadRef = listTabsRef(paneWindowSpace(currentPaneLayouts(), windowId));
  const tab: ToolTab = { kind: "tool", threadRef, surfaceId: kind };
  if (search) followListLink(threadRef, kind, search, readToolSurface(tab) !== null);
  const open = () => useRightPanelStore.getState().open(threadRef, kind);
  if (paneId === null) open();
  else openInPane(paneId, threadRef, open);
  return mainRouter ? showPaneTab(mainRouter, tab, { windowId }) : Promise.resolve();
}

/** Whether the group in use of a window shows this list. */
export function isListInFront(windowId: number, kind: ListTabKind) {
  const layouts = useChatPaneStore.getState();
  const threadRef = listTabsRef(paneWindowSpace(layouts, windowId));
  return (
    focusedChatPane(windowPaneLayout(layouts, windowId))?.activeTabKey ===
    chatTabKey({ kind: "tool", threadRef, surfaceId: kind })
  );
}

/** Opens the drawer below a thread's chat and goes to that chat, or closes the drawer. */
export function setThreadDrawerOpen(
  router: AnyRouter,
  threadRef: ScopedThreadRef,
  windowId: number,
  open: boolean,
) {
  setDrawerOpen(threadRef, open);
  if (!open) return;
  void showThreadChat(router, threadRef, windowId);
  focusActiveDrawerTerminal(threadRef);
}

interface ToolTabCloser {
  /** Closes as the tab's own button does, which can ask first. */
  readonly close: () => void;
  readonly closeConfirmed: () => void;
  /** The terminals closing the tab ends. */
  readonly terminalLabels: () => ReadonlyArray<string>;
}

const toolTabClosers = new Map<string, ToolTabCloser>();

/** A tool tab's strip item knows how to close it: it holds the confirmations and sessions. */
export function registerToolTabCloser(key: string, closer: ToolTabCloser): () => void {
  toolTabClosers.set(key, closer);
  return () => {
    if (toolTabClosers.get(key) === closer) toolTabClosers.delete(key);
  };
}

/** Asks once about everything that closing these tabs would interrupt. */
async function confirmToolTabsClose(
  tabs: ReadonlyArray<PaneTab>,
  paneId: number,
): Promise<boolean> {
  const view = paneWindowView(paneWindowId(paneId)) ?? window;
  const pages: Array<RightPanelSurface> = [];
  const agentPages: Record<string, { readonly controller: "agent" }> = {};
  for (const tab of tabs) {
    if (isChatTab(tab)) continue;
    const surface = readToolSurface(tab);
    if (surface?.kind !== "preview" || surface.resourceId === null) continue;
    const { desktopByTabId } = readThreadPreviewState(tab.threadRef);
    if (desktopByTabId[surface.resourceId]?.controller !== "agent") continue;
    pages.push(surface);
    agentPages[surface.resourceId] = { controller: "agent" };
  }
  const message = agentControlledBrowserCloseConfirmation(pages, agentPages, await getMessages());
  if (message !== null) {
    const confirmed = await readLocalApi()
      ?.dialogs.confirm(message, { variant: "destructive" })
      .catch(() => false);
    if (!confirmed) return false;
  }
  const [first, ...rest] = tabs.flatMap(
    (tab) => toolTabClosers.get(chatTabKey(tab))?.terminalLabels() ?? [],
  );
  return first === undefined || (await confirmTerminalClose([first, ...rest], view));
}

export function readToolSurface(tab: ToolTab): RightPanelSurface | null {
  return (
    selectThreadRightPanelState(
      useRightPanelStore.getState().byThreadKey,
      tab.threadRef,
    ).surfaces.find((surface) => surface.id === tab.surfaceId) ?? null
  );
}

const closedPlaces = new Map<string, ClosedPaneTab>();

export function rememberClosedTab(closed: ClosedPaneTab) {
  const key = chatTabKey(closed.tab);
  closedPlaces.delete(key);
  closedPlaces.set(key, closed);
  if (closedPlaces.size > 20) closedPlaces.delete(closedPlaces.keys().next().value!);
}

/** A later window can get the id of one that closed, and must not get its tabs. */
export function forgetClosedPlaces(windowId: number) {
  for (const [key, { paneId }] of closedPlaces)
    if (paneWindowId(paneId) === windowId) closedPlaces.delete(key);
}

function rememberClosedChat(closed: ClosedPaneTab | null) {
  if (!closed || !isChatTab(closed.tab)) return;
  const threadRef = paneTabThreadRef(closed.tab);
  if (!threadRef) return;
  rememberClosedTab(closed);
  useClosedViewStore.getState().remember({ kind: "chat", threadRef });
}

/**
 * Puts a view that just reopened back where its tab was, else in the window in use, and returns
 * the history state for it. Null when that is not the main window, which then stays as it is.
 */
export function restoreClosedTab(
  router: AnyRouter,
  view: ClosedView,
): { chatPaneFocus?: string } | null {
  const { threadRef } = view;
  const { activeSurfaceId } = selectThreadRightPanelState(
    useRightPanelStore.getState().byThreadKey,
    threadRef,
  );
  const tab: PaneTab | null =
    view.kind === "chat"
      ? threadChatTarget(threadRef)
      : activeSurfaceId === null
        ? null
        : { kind: "tool", threadRef, surfaceId: activeSurfaceId };
  if (!tab) return {};
  const closedKey =
    view.kind === "chat"
      ? chatTabKey(tab)
      : chatTabKey({
          kind: "tool",
          threadRef,
          surfaceId: view.kind === "browser" ? `browser:${view.snapshot.tabId}` : view.surface.id,
        });
  const place = closedPlaces.get(closedKey);
  closedPlaces.delete(closedKey);
  const layouts = currentPaneLayouts();
  const inUse = paneWindowInUse();
  const windowId = [
    place && paneWindowId(place.paneId),
    findPaneTabWindow(layouts, tab, inUse),
    inUse,
  ].find((id) => id !== undefined && paneWindowIds(layouts).includes(id))!;
  if (place) {
    updatePaneLayouts(() => {
      const own = findPaneTabWindow(layouts, tab, windowId);
      const others = own === undefined ? layouts : closePaneTabIn(layouts, tab, [own]);
      return setWindowPaneLayout(
        others,
        windowId,
        reopenPaneTab(
          windowPaneLayout(others, windowId),
          { ...place, tab },
          chatPaneGridSize(windowId),
        ),
      );
    });
  }
  if (windowId === MAIN_PANE_WINDOW) return paneTabLocation(tab)?.state ?? {};
  void showPaneTab(router, tab, { windowId });
  return null;
}

/** Whether the window in use, or another of its space, has the thread's chat open. */
export function isChatOpenInPanes(threadRef: ScopedThreadRef) {
  return findChatWindow(threadChatTarget(threadRef), paneWindowInUse()) !== undefined;
}

/**
 * Whether the URL names a chat that is not the one in use: one that was closed, which stays there
 * while the main window's group is empty, or one behind the tab with every scheduled task.
 */
export function isRouteChatAside(target: ThreadRouteTarget) {
  if (isListInFront(MAIN_PANE_WINDOW, "scheduled-task-list")) return true;
  const { layout } = useChatPaneStore.getState();
  return (
    focusedChatPane(layout)?.tabs.length === 0 &&
    findChatPane(layout, resolvedChatTarget(target)) === undefined
  );
}

export const subscribeChatPanes = (listener: () => void) => useChatPaneStore.subscribe(listener);

function reconciled(layout: ChatPaneLayout) {
  return reconcilePromotedChatPanes(
    layout,
    useComposerDraftStore.getState().getPromotedDraftRedirect,
  );
}

function currentPaneLayouts(): PaneLayouts {
  const layouts = useChatPaneStore.getState();
  return paneWindowIds(layouts).reduce<PaneLayouts>(
    (all, id) => setWindowPaneLayout(all, id, reconciled(windowPaneLayout(all, id))),
    layouts,
  );
}

function currentChatPaneLayout(windowId = MAIN_PANE_WINDOW) {
  return reconciled(windowPaneLayout(useChatPaneStore.getState(), windowId));
}

function resolvedChatTarget(target: ThreadRouteTarget) {
  return resolvePromotedChatTarget(
    target,
    useComposerDraftStore.getState().getPromotedDraftRedirect,
  );
}

/** Keeps a preview tab open; on any other tab, gives its group the most room or shares it again. */
export function doubleClickPaneTab(pane: ChatPane, tab: PaneTab) {
  if (pane.previewTabKey === chatTabKey(tab)) return keepChatPaneTab(tab);
  const windowId = paneWindowId(pane.id);
  updateChatPaneLayout(
    (layout) => toggleExpandedChatPane(layout, pane.id, chatPaneGridSize(windowId)),
    windowId,
  );
}

/** The room for groups in a window, by default the main one. */
export function chatPaneGridSize(windowId = MAIN_PANE_WINDOW) {
  const view = paneWindowView(windowId) ?? window;
  const grid = view.document.querySelector<HTMLElement>("[data-chat-pane-grid]");
  if (grid && grid.clientWidth > 0 && grid.clientHeight > 0) {
    return { width: grid.clientWidth, height: grid.clientHeight };
  }
  const workspace = view.document.querySelector<HTMLElement>('[data-slot="sidebar-inset"]');
  return {
    width: workspace?.clientWidth || view.innerWidth,
    height: workspace?.clientHeight || view.innerHeight,
  };
}

function reportSplitUnavailable() {
  toastManager.add({ type: "warning", title: m(msg("No room for another chat group")) });
}

export function canOpenThreadToSide(target: ThreadRouteTarget): boolean {
  const windowId = paneWindowInUse();
  const layout = currentChatPaneLayout(windowId);
  return (
    findChatWindow(target, windowId) !== undefined ||
    canAddChatPane(layout, layout.focusedPaneId, "right", chatPaneGridSize(windowId))
  );
}

/** Moving an open tab into a group of its own beside its group. Null for a tab that is not open. */
export function readTabToSide(tab: PaneTab) {
  const layouts = currentPaneLayouts();
  const target = isChatTab(tab) ? resolvedChatTarget(tab) : tab;
  const windowId = findPaneTabWindow(layouts, target, paneWindowInUse());
  if (windowId === undefined) return null;
  const layout = windowPaneLayout(layouts, windowId);
  const pane = findChatPane(layout, target);
  if (!pane) return null;
  return {
    disabled:
      pane.tabs.length < 2 || !canAddChatPane(layout, pane.id, "right", chatPaneGridSize(windowId)),
    run: () => dropChatPaneTab(target, { paneId: pane.id, direction: "right" }),
  };
}

export function keepChatPaneTab(target: PaneTab, from = paneWindowInUse()) {
  if (!isChatTab(target)) {
    const surface = readToolSurface(target);
    if (surface?.kind === "file")
      useRightPanelStore.getState().keepFile(target.threadRef, surface.relativePath);
    return;
  }
  const chat = resolvedChatTarget(target);
  const windowId = findPaneTabWindow(currentPaneLayouts(), chat, from);
  if (windowId !== undefined)
    updateChatPaneLayout((layout) => pinChatTab(reconciled(layout), chat), windowId);
}

function sideChatParent(target: ThreadRouteTarget): ThreadRouteTarget | null {
  if (target.kind !== "server") return null;
  const lineage = readThreadShell(target.threadRef)?.lineage;
  if (!lineage?.sideChat || !lineage.parentThreadId) return null;
  return {
    kind: "server",
    threadRef: { environmentId: target.threadRef.environmentId, threadId: lineage.parentThreadId },
  };
}

let askedSideChat: { readonly parentKey: string; readonly paneId: number } | null = null;

/** Starts a side chat from a group's menu; its tab opens there once the server has the thread. */
export async function openSideChatInPane(
  parentRef: ScopedThreadRef,
  paneId: number,
  start: () => Promise<boolean>,
) {
  const mine = { parentKey: chatTabKey({ kind: "server", threadRef: parentRef }), paneId };
  askedSideChat = mine;
  const started = await start().catch(() => false);
  if (!started && askedSideChat === mine) askedSideChat = null;
}

export function openChatPaneTarget(
  layout: ChatPaneLayout,
  target: ThreadRouteTarget,
  mode: "preview" | "pinned" | "route",
) {
  const parent = sideChatParent(target);
  if (parent && askedSideChat?.parentKey === chatTabKey(parent) && !findChatPane(layout, target)) {
    const { paneId } = askedSideChat;
    if (chatPanes(layout.root).some((pane) => pane.id === paneId)) {
      askedSideChat = null;
      return openPaneTab(layout, target, { paneId, mode });
    }
  }
  const firstPane = chatPanes(layout.root)[0];
  const windowId = firstPane ? paneWindowId(firstPane.id) : MAIN_PANE_WINDOW;
  // Opening it beside a parent that another window shows would open that parent twice.
  const parentElsewhere =
    parent !== null &&
    !findChatPane(layout, parent) &&
    findPaneTabWindow(currentPaneLayouts(), parent, windowId) !== undefined;
  if (!parent || parentElsewhere || findChatPane(layout, target))
    return openChatTab(layout, target, mode);
  return openSideChatTab(layout, parent, target, chatPaneGridSize(windowId), mode);
}

/** Opens a chat in the window that asks, or shows it in the window of its space that has it. */
export function openThreadInChatPane(
  router: AnyRouter,
  requested: ThreadRouteTarget,
  mode: "preview" | "pinned",
  windowId: number,
) {
  const target = resolvedChatTarget(requested);
  if (mode === "pinned") keepChatPaneTab(target, windowId);
  if (windowId !== MAIN_PANE_WINDOW) {
    if (findChatWindow(target, windowId) === undefined)
      updateChatPaneLayout(
        (layout) => openChatPaneTarget(reconciled(layout), target, mode),
        windowId,
      );
    return showPaneTab(router, target, { windowId });
  }
  if (showTabInOtherWindow(router, target)) return Promise.resolve();
  updateChatPaneLayout((layout) => openChatPaneTarget(reconciled(layout), target, mode));
  return router.navigate(chatPaneRoute(target));
}

export function jumpToChatTab(router: AnyRouter, index: number, windowId: number) {
  const pane = focusedChatPane(currentChatPaneLayout(windowId));
  const tab = pane && readShownTabs(pane)[index];
  if (tab) void showPaneTab(router, tab, { windowId });
}

/** Splits the focused group of the window in use to show the chat, or shows it where it is open. */
export function openThreadToSide(requested: ThreadRouteTarget): boolean {
  if (!mainRouter || getClientSettings().layoutMode !== "vscode") return false;
  const windowId = paneWindowInUse();
  const layout = currentChatPaneLayout(windowId);
  const target = resolvedChatTarget(requested);
  if (findChatWindow(target, windowId) !== undefined || sideChatParent(target)) {
    keepChatPaneTab(target, windowId);
    void openChatInWindow(mainRouter, windowId, target);
    return true;
  }
  const next = splitChatPane(
    layout,
    layout.focusedPaneId,
    target,
    "right",
    chatPaneGridSize(windowId),
  );
  if (next === layout) {
    reportSplitUnavailable();
    return false;
  }
  updateChatPaneLayout(() => next, windowId);
  void showPaneTab(mainRouter, target, { windowId });
  return true;
}

export function chatPaneProject(tab: PaneTab | null) {
  if (!tab) return null;
  const drafts = useComposerDraftStore.getState();
  const owner =
    tab.kind === "draft"
      ? drafts.getDraftSession(tab.draftId)
      : (readThreadShell(tab.threadRef) ??
        (tab.kind === "tool" ? drafts.getDraftSessionByRef(tab.threadRef) : null));
  return owner ? scopeProjectRef(owner.environmentId, owner.projectId) : null;
}

function openDraft(
  router: AnyRouter,
  paneId: number,
  place: (layout: ChatPaneLayout, target: ThreadRouteTarget) => ChatPaneLayout,
  owner: PaneTab | null,
) {
  const project = chatPaneProject(owner);
  if (!project) return false;
  const windowId = paneWindowId(paneId);
  void createNewThreadHandler(router)(project, {
    openInPane: (draftId) => {
      const layout = currentChatPaneLayout(windowId);
      const target = { kind: "draft", draftId } as const;
      const next = place(layout, target);
      if (next === layout) {
        reportSplitUnavailable();
        return;
      }
      updateChatPaneLayout(() => next, windowId);
      // Draft persistence now includes the independent draft referenced by the new tab.
      useComposerDraftStore.setState({});
      return showPaneTab(router, target, { windowId });
    },
  });
  return true;
}

export function openDraftToSide(router: AnyRouter, pane: ChatPane) {
  const windowId = paneWindowId(pane.id);
  const size = chatPaneGridSize(windowId);
  if (!canAddChatPane(currentChatPaneLayout(windowId), pane.id, "right", size)) {
    reportSplitUnavailable();
    return false;
  }
  return openDraft(
    router,
    pane.id,
    (layout, target) => splitChatPane(layout, pane.id, target, "right", chatPaneGridSize(windowId)),
    activeChatTab(pane),
  );
}

/** Starts a chat in `pane`, in the project of `owner`. */
export function openDraftInPane(router: AnyRouter, paneId: number, owner: ScopedThreadRef | null) {
  const started = openDraft(
    router,
    paneId,
    (layout, target) => openPaneTab(layout, target, { paneId }),
    owner && threadChatTarget(owner),
  );
  if (started) return;
  openCommandPalette({ open: "new-thread-in" });
}

/** Splits a group; the new one is empty and takes the focus. */
export function splitEmptyPane(router: AnyRouter, paneId: number, direction: "right" | "down") {
  const windowId = paneWindowId(paneId);
  const layout = currentChatPaneLayout(windowId);
  const next = splitChatPane(layout, paneId, null, direction, chatPaneGridSize(windowId));
  if (next === layout) {
    reportSplitUnavailable();
    return;
  }
  updateChatPaneLayout(() => next, windowId);
  if (windowId === MAIN_PANE_WINDOW) void followPaneFocus(router);
  requestPaneFocus(windowId);
}

/**
 * Whether the tab cannot leave the main window: a desktop page is a webview there, which Electron
 * reloads when it moves.
 */
export function staysInMainWindow(tab: PaneTab): boolean {
  return !isChatTab(tab) && readToolSurface(tab)?.kind === "preview";
}

function reportStaysInMainWindow() {
  toastManager.add({
    type: "info",
    title: m(msg("Browser tabs stay in the main window")),
    description: m(msg("Moving the page to another window would close it.")),
  });
}

/** The layouts after a drop; null when it asks for a new group and there is no room for one. */
function layoutsAfterDrop(
  layouts: PaneLayouts,
  tab: PaneTab,
  drop: ChatPaneDrop,
  from?: number,
): PaneLayouts | null {
  const windowId = paneWindowId(drop.paneId);
  const next = dropPaneTab(layouts, tab, drop, chatPaneGridSize(windowId), from);
  if (next !== layouts || !drop.direction) return next;
  const owner = findChatPane(windowPaneLayout(layouts, windowId), tab);
  return owner?.id !== drop.paneId || owner.tabs.length > 1 ? null : next;
}

/** Whether a tab dropped there finds room, for the mark a drag shows. */
export function hasRoomForDrop(target: PaneTab, drop: ChatPaneDrop): boolean {
  const tab = isChatTab(target) ? resolvedChatTarget(target) : target;
  return !drop.direction || layoutsAfterDrop(currentPaneLayouts(), tab, drop) !== null;
}

/** Puts a tab where it was dropped. It leaves the window it was dragged `from`. */
export function dropChatPaneTab(target: PaneTab, drop: ChatPaneDrop, dragged?: number) {
  if (!mainRouter || getClientSettings().layoutMode !== "vscode") return;
  const layouts = currentPaneLayouts();
  const resolved = isChatTab(target) ? resolvedChatTarget(target) : target;
  const windowId = paneWindowId(drop.paneId);
  const from = dragged ?? findPaneTabWindow(layouts, resolved, windowId);
  // A tool closed while it was dragged has nothing to show.
  if (!isChatTab(resolved) && paneTabWindows(layouts, resolved).length === 0) return;
  if (windowId !== MAIN_PANE_WINDOW && staysInMainWindow(resolved)) {
    reportStaysInMainWindow();
    return;
  }
  const pane = chatPanes(windowPaneLayout(layouts, windowId).root).find(
    ({ id }) => id === drop.paneId,
  );
  const place =
    pane === undefined || drop.index === undefined
      ? drop
      : { ...drop, index: storedTabIndex(pane.tabs, readTabFront(pane.id), drop.index) };
  const next = layoutsAfterDrop(layouts, resolved, place, from);
  if (next === null) {
    reportSplitUnavailable();
    return;
  }
  leaveTabFront(chatTabKey(resolved));
  updatePaneLayouts(() => next);
  if (from === MAIN_PANE_WINDOW && windowId !== from)
    void followPaneFocus(mainRouter, { replace: true });
  void showPaneTab(mainRouter, resolved, { windowId, takeFocus: from !== windowId });
}

/**
 * Makes a terminal of the drawer a tab of `paneId`, where the same shell goes on. The tab is ready
 * to be moved from there to where the user wants it.
 */
function takeTerminalFromDrawer(tab: ToolTab, paneId: number) {
  const terminalId = drawerTerminalId(tab);
  if (terminalId === null) return;
  const from = isMachineTerminals(tab.threadRef) ? drawerWithMachineTerminal(terminalId) : null;
  openInPane(paneId, tab.threadRef, () =>
    useRightPanelStore.getState().openTerminal(tab.threadRef, terminalId, from?.machine.cwd),
  );
  useTerminalUiStateStore.getState().closeTerminal(from?.chatRef ?? tab.threadRef, terminalId);
  focusTerminal(tab.threadRef, terminalId);
}

const drawerTerminalId = (tab: ToolTab) =>
  tab.surfaceId.startsWith("terminal:") ? tab.surfaceId.slice("terminal:".length) : null;

/** Puts a terminal of the drawer where it was dropped, as a tab. */
export function dropDrawerTerminal(tab: ToolTab, drop: ChatPaneDrop) {
  if (!hasRoomForDrop(tab, drop)) {
    reportSplitUnavailable();
    return;
  }
  takeTerminalFromDrawer(tab, drop.paneId);
  dropChatPaneTab(tab, drop);
}

/** Gives a terminal of the drawer a window of its own. */
export function moveDrawerTerminalToNewWindow(
  tab: ToolTab,
  at: { readonly x: number; readonly y: number } | null = null,
) {
  const paneId = paneIdInUse();
  if (paneId === null) return;
  takeTerminalFromDrawer(tab, paneId);
  moveTabToNewWindow(tab, at);
}

/**
 * The chat a terminal tab goes below: its own, or for one without a chat the chat of the group it
 * is dropped on, else the one last used in its window.
 */
function chatForTerminal(tab: ToolTab, onPaneId?: number): ScopedThreadRef | null {
  if (!isMachineTerminals(tab.threadRef)) return tab.threadRef;
  const layouts = currentPaneLayouts();
  const from = findPaneTabWindow(layouts, tab, paneWindowInUse()) ?? paneWindowInUse();
  const windowIds =
    onPaneId === undefined ? [from, paneWindowHome(layouts, from)] : [paneWindowId(onPaneId)];
  for (const windowId of windowIds) {
    const layout = currentChatPaneLayout(windowId);
    const pane = chatPanes(layout.root).find(({ id }) => id === onPaneId);
    const chat = [pane && activeChatTab(pane), lastFocusedChatTab(layout)].find(
      (candidate) => candidate && isChatTab(candidate),
    );
    if (chat) return paneTabThreadRef(chat);
  }
  return null;
}

/** Whether a tab is a terminal that can go below a chat. */
export function canMoveToDrawer(tab: PaneTab): tab is ToolTab {
  return (
    !isChatTab(tab) &&
    readToolSurface(tab)?.kind === "terminal" &&
    (!hasNoThread(tab.threadRef) || chatForTerminal(tab) !== null)
  );
}

/**
 * The groups of a window that take a terminal tab below their chat: the one with the terminal's own
 * chat, else each that shows a chat.
 */
export function groupsForTerminalBar(tab: PaneTab, windowId: number): ReadonlyArray<number> {
  if (!canMoveToDrawer(tab)) return [];
  const layout = currentChatPaneLayout(windowId);
  const own = isMachineTerminals(tab.threadRef)
    ? null
    : findChatPane(layout, threadChatTarget(tab.threadRef));
  return chatPanes(layout.root).flatMap((pane) =>
    pane.id === own?.id || isChatTab(activeChatTab(pane)) ? [pane.id] : [],
  );
}

/**
 * Puts a terminal tab, with what it is split into, in the drawer below its chat. A chat without a
 * tab in that window opens in the group the terminal was dropped on.
 */
export function moveTerminalToDrawer(tab: PaneTab, onPaneId?: number) {
  if (!mainRouter || !canMoveToDrawer(tab)) return;
  const surface = readToolSurface(tab);
  const threadRef = chatForTerminal(tab, onPaneId);
  if (surface?.kind !== "terminal" || threadRef === null) return;
  const layouts = currentPaneLayouts();
  const from = findPaneTabWindow(layouts, tab, paneWindowInUse()) ?? paneWindowInUse();
  const into = onPaneId === undefined ? undefined : paneWindowId(onPaneId);
  const asked = into ?? (hasWindowToItself(tab) ? paneWindowHome(layouts, from) : from);
  const windowId = findPaneTabWindow(layouts, threadChatTarget(threadRef), asked) ?? asked;
  const drawer = useTerminalUiStateStore.getState();
  const split =
    surface.splitDirection === "vertical" ? drawer.splitTerminalVertical : drawer.splitTerminal;
  const machine =
    isMachineTerminals(tab.threadRef) && surface.cwd !== undefined
      ? { environmentId: tab.threadRef.environmentId, cwd: surface.cwd }
      : undefined;
  surface.terminalIds.forEach((terminalId, index) =>
    (index === 0 ? drawer.newTerminal : split)(threadRef, terminalId, machine),
  );
  drawer.setActiveTerminal(threadRef, surface.activeTerminalId);
  // What opens next opens in the window in use, and one it was alone in closes behind it.
  if (windowId !== from) continueInPaneWindow(windowId);
  useRightPanelStore.getState().closeSurface(tab.threadRef, surface.id);
  if (onPaneId !== undefined && windowId === into)
    updateChatPaneLayout((layout) => focusChatPane(reconciled(layout), onPaneId), windowId);
  setThreadDrawerOpen(mainRouter, threadRef, windowId, true);
  // Another window can have the drawer open already.
  bringHere(scopedThreadKey(threadRef), paneWindowView(windowId) ?? window);
}

/** Whether a tab's menu offers a window. A page's does, to say why it has to stay. */
export function canMoveToNewWindow(tab: PaneTab): boolean {
  return (
    threadPopoutsSupported &&
    (isChatTab(tab) || readToolSurface(tab) !== null) &&
    !hasWindowToItself(tab)
  );
}

/** Whether it is the only tab of a dragged-out window. A window with a list is more than its tab. */
function hasWindowToItself(tab: PaneTab) {
  const layouts = currentPaneLayouts();
  const windowId = findPaneTabWindow(layouts, tab, paneWindowInUse());
  return (
    windowId !== undefined &&
    windowId !== MAIN_PANE_WINDOW &&
    !isWorkspaceHome(layouts, windowId) &&
    chatPanes(windowPaneLayout(layouts, windowId).root).flatMap((pane) => pane.tabs).length === 1
  );
}

/** Moves a tab to a window of its own, at `at` on the screen. A chat without a tab opens there. */
export function moveTabToNewWindow(
  target: PaneTab,
  at: { readonly x: number; readonly y: number } | null = null,
) {
  if (staysInMainWindow(target)) {
    reportStaysInMainWindow();
    return;
  }
  const tab = isChatTab(target) ? resolvedChatTarget(target) : target;
  const inUse = paneWindowInUse();
  const from = findPaneTabWindow(currentPaneLayouts(), tab, inUse);
  if (!isChatTab(tab) && from === undefined) return;
  if (hasWindowToItself(tab)) {
    if (at) paneWindowView(from!)?.moveTo(at.x, at.y);
    revealPaneWindow(from!);
    return;
  }
  // A window opens with a tab the user chose to have there, so it is no longer a preview.
  keepChatPaneTab(tab, inUse);
  updatePaneLayouts(() => openPaneWindow(currentPaneLayouts(), tab, at, from ?? inUse));
  if (from === MAIN_PANE_WINDOW && mainRouter) void followPaneFocus(mainRouter, { replace: true });
}

/** Moves a tab of another window to the main window's focused group. */
export function moveTabToMainWindow(tab: PaneTab) {
  const { layout } = currentPaneLayouts();
  if (layout.focusedPaneId !== null)
    dropChatPaneTab(tab, { paneId: layout.focusedPaneId }, paneWindowInUse());
}

/** A window the user closed gives its tabs back. A workspace's own window keeps them instead. */
export function returnWindowTabs(windowId: number) {
  const layouts = useChatPaneStore.getState();
  const workspaceId = paneWindowSpace(layouts, windowId);
  if (workspaceId !== null && isWorkspaceHome(layouts, windowId)) {
    updatePaneLayouts(() => closeWorkspaceWindows(currentPaneLayouts(), workspaceId));
    return;
  }
  for (const pane of chatPanes(currentChatPaneLayout(windowId).root)) {
    // The main window's group can have a preview of its own.
    const preview = pane.tabs.find((tab) => chatTabKey(tab) === pane.previewTabKey);
    if (preview) keepChatPaneTab(preview, windowId);
  }
  updatePaneLayouts(() => closePaneWindow(currentPaneLayouts(), windowId));
  if (workspaceId !== null) return;
  if (mainRouter) void followPaneFocus(mainRouter, { replace: true });
  requestPaneFocus(MAIN_PANE_WINDOW);
}

const isWorkspaceHome = (layouts: PaneLayouts, windowId: number) =>
  layouts.windows.find(({ id }) => id === windowId)?.isHome === true;

/** Opens a workspace's windows as they were, or brings its own window forward. */
export function showWorkspaceWindow(workspaceId: string) {
  updatePaneLayouts((layouts) => openWorkspaceWindows(layouts, workspaceId));
  const home = useChatPaneStore
    .getState()
    .windows.find((entry) => entry.workspaceId === workspaceId && entry.isHome);
  // One that is still opening comes to the front by itself.
  if (home) revealPaneWindow(home.id, true);
}

/**
 * Opens a chat in a workspace's own window, or the main one for null, with the keyboard in its
 * message box.
 */
export function showChatInSpace(
  router: AnyRouter,
  workspaceId: string | null,
  threadRef: ScopedThreadRef,
) {
  const target = threadChatTarget(threadRef);
  if (workspaceId === null) return openChatInWindow(router, MAIN_PANE_WINDOW, target);
  showWorkspaceWindow(workspaceId);
  const home = useChatPaneStore
    .getState()
    .windows.find((entry) => entry.workspaceId === workspaceId && entry.isHome);
  return home === undefined ? undefined : openChatInWindow(router, home.id, target);
}

/** Closes a workspace's windows; `forget` also drops the tabs they would come back with. */
export function closeWorkspace(workspaceId: string, forget = false) {
  updatePaneLayouts((layouts) => closeWorkspaceWindows(layouts, workspaceId, forget));
}

/** Shows a chat that is open somewhere, in the window that has it. False when none has. */
export function showOpenChat(router: AnyRouter, threadRef: ScopedThreadRef): boolean {
  const target = threadChatTarget(threadRef);
  const windowIds = paneTabWindows(currentPaneLayouts(), target);
  if (windowIds.length === 0) return false;
  const windowId = findChatWindow(target, paneWindowInUse()) ?? windowIds[0]!;
  if (windowId === MAIN_PANE_WINDOW) return false;
  void showPaneTab(router, target, { windowId, takeFocus: true });
  return true;
}

function isChatGone(target: ThreadRouteTarget) {
  const drafts = useComposerDraftStore.getState();
  return target.kind === "draft"
    ? drafts.getDraftSession(target.draftId) === null
    : readThreadShell(target.threadRef)?.deletedAt != null ||
        appAtomRegistry
          .get(environmentThreadShells.hiddenThreadKeysAtom)
          .has(threadKey(target.threadRef));
}

/** Goes to the tab `next` shows. False when a navigation blocker kept the closing chat open. */
async function navigateAfterClose(
  router: AnyRouter,
  next: ChatPaneLayout,
  closedKeys: ReadonlySet<string>,
  /** Leaves the URL on the closed chat when no other is open, rather than starting a new one. */
  stay: boolean,
) {
  const focused = focusedChatPane(next);
  const active = focused && activeChatTab(focused);
  const place = active && !isChatTab(active) && paneTabLocation(active, next);
  if (place) {
    await router.navigate({ ...place, replace: true });
    return router.history.location.state.chatPaneFocus === chatTabKey(active);
  }
  if (stay && focused && !active) return true;
  const panes = chatPanes(next.root);
  for (const pane of focused ? [focused, ...panes.filter((pane) => pane !== focused)] : panes) {
    for (const tab of [
      activeChatTab(pane),
      ...pane.tabs.filter((tab) => chatTabKey(tab) !== pane.activeTabKey),
    ]) {
      if (!isChatTab(tab)) continue;
      const target = resolvedChatTarget(tab);
      if (isChatGone(target)) continue;
      await router.navigate(chatPaneRoute(target));
      const route = routeTargetOf(router);
      if (route && !closedKeys.has(chatTabKey(route))) return true;
    }
  }
  await router.navigate({ to: "/" });
  const route = routeTargetOf(router);
  return route === null || !closedKeys.has(chatTabKey(route));
}

/** Closes chats the user is not looking at any more, keeping their places. */
function closeHiddenChats(paneId: number, tabs: ReadonlyArray<PaneTab>) {
  const windowId = paneWindowId(paneId);
  for (const tab of tabs) {
    if (!isChatTab(tab)) continue;
    const { layout, closed } = closePaneTab(
      currentChatPaneLayout(windowId),
      paneId,
      chatTabKey(resolvedChatTarget(tab)),
    );
    rememberClosedChat(closed);
    updateChatPaneLayout(
      () => keepWindowPane(useChatPaneStore.getState(), windowId, layout),
      windowId,
    );
  }
}

/** Closes some tabs of a group after asking once; `keep` shows when the shown tab is one of them. */
export async function closeOtherPaneTabs(
  router: AnyRouter,
  paneId: number,
  tabs: ReadonlyArray<PaneTab>,
  keep: PaneTab,
) {
  if (!(await confirmToolTabsClose(tabs, paneId))) return;
  const pane = findChatPane(currentChatPaneLayout(paneWindowId(paneId)), keep);
  if (pane?.id !== paneId) return;
  if (tabs.some((tab) => chatTabKey(tab) === pane.activeTabKey))
    await showPaneTab(router, keep, { windowId: paneWindowId(paneId) });
  closeHiddenChats(paneId, tabs);
  for (const tab of tabs) toolTabClosers.get(chatTabKey(tab))?.closeConfirmed();
}

/** Closes a group and its tabs, after asking once about what its tools would lose. */
export async function closeChatPane(anyRouter: AnyRouter, { id }: ChatPane) {
  const router = mainRouter ?? anyRouter;
  const windowId = paneWindowId(id);
  const isMain = windowId === MAIN_PANE_WINDOW;
  const asked = chatPanes(currentChatPaneLayout(windowId).root).find((pane) => pane.id === id);
  if (!asked || !(await confirmToolTabsClose(asked.tabs, id))) return;
  const layout = currentChatPaneLayout(windowId);
  const now = chatPanes(layout.root).find((entry) => entry.id === id);
  if (!now) return;
  const askedKeys = new Set(asked.tabs.map(chatTabKey));
  const joined = now.tabs.filter((tab) => !askedKeys.has(chatTabKey(tab)));
  // A tab that joined while the question was open was not part of the answer.
  if (joined.length > 0) {
    const tabs = now.tabs.filter((tab) => askedKeys.has(chatTabKey(tab)));
    if (now.activeTabKey !== null && askedKeys.has(now.activeTabKey))
      await showPaneTab(router, joined[0]!, { windowId });
    closeHiddenChats(id, tabs);
    for (const tab of tabs) toolTabClosers.get(chatTabKey(tab))?.closeConfirmed();
    return;
  }
  const pane = now;
  const tools = pane.tabs.filter((tab) => !isChatTab(tab));
  if (isMain && tools.length === 0) {
    const next = keepLastChatPane(removeChatPane(layout, pane.id));
    if (
      pane.id === layout.focusedPaneId &&
      !(await navigateAfterClose(router, next, new Set(pane.tabs.map(chatTabKey)), true))
    )
      return;
  }
  const last = pane.tabs.filter((tab) => chatTabKey(tab) !== pane.activeTabKey);
  const active = activeChatTab(pane);
  closeHiddenChats(pane.id, active ? [...last, active] : last);
  if (pane.tabs.length === 0) {
    updateChatPaneLayout(
      (current) =>
        keepWindowPane(useChatPaneStore.getState(), windowId, removeChatPane(current, pane.id)),
      windowId,
    );
  }
  if (isMain) await followPaneFocus(router, { replace: true });
  if (tools.length === 0) requestPaneFocus(windowId);
  for (const tab of tools) toolTabClosers.get(chatTabKey(tab))?.closeConfirmed();
}

/** Closes the chat of a thread that is gone in one window, and its tools. False without a tab there. */
export function closeMissingChatTab(
  router: AnyRouter,
  target: ThreadRouteTarget,
  unfocused: boolean,
  windowId: number,
) {
  if (target.kind === "server") closeMissingToolTabs(router, target.threadRef);
  const layouts = useChatPaneStore.getState();
  const layout = windowPaneLayout(layouts, windowId);
  const owner = findChatPane(layout, target);
  if (!owner) return false;
  if (!unfocused) void closeChatTab(router, owner, target, false);
  // Only the main window's focused chat has a route to leave first, which it does itself.
  else if (
    windowId !== MAIN_PANE_WINDOW ||
    owner.id !== layout.focusedPaneId ||
    owner.activeTabKey !== chatTabKey(target)
  )
    updatePaneLayouts((current) => closePaneTabIn(current, target, [windowId]));
  return true;
}

/** Closes the tools of a thread that is gone. */
export function closeMissingToolTabs(router: AnyRouter, threadRef: ScopedThreadRef) {
  const key = scopedThreadKey(threadRef);
  const layouts = currentPaneLayouts();
  const tools = allPaneTabs(layouts).filter(
    (tab) => tab.kind === "tool" && scopedThreadKey(tab.threadRef) === key,
  );
  if (tools.length === 0) return;
  const next = closePaneTabs(layouts, tools);
  updatePaneLayouts(() => next);
  if (next.layout !== layouts.layout && next.layout.focusedPaneId === layouts.layout.focusedPaneId)
    void followPaneFocus(router, { replace: true });
}

/** Closes a chat tab. One the user closed can be reopened; a missing thread's cannot. */
export async function closeChatTab(
  anyRouter: AnyRouter,
  pane: ChatPane,
  target: ThreadRouteTarget,
  byUser = true,
) {
  const router = mainRouter ?? anyRouter;
  const windowId = paneWindowId(pane.id);
  const isMain = windowId === MAIN_PANE_WINDOW;
  const key = chatTabKey(resolvedChatTarget(target));
  const layout = currentChatPaneLayout(windowId);
  const owner = findChatPane(layout, resolvedChatTarget(target));
  if (owner?.id !== pane.id) return;
  if (isMain) {
    const next = keepLastChatPane(removeChatTab(layout, pane.id, key));
    if (
      key === owner.activeTabKey &&
      pane.id === layout.focusedPaneId &&
      !(await navigateAfterClose(router, next, new Set([key]), byUser))
    )
      return;
  }
  const { layout: closed, closed: place } = closePaneTab(
    currentChatPaneLayout(windowId),
    pane.id,
    chatTabKey(resolvedChatTarget(target)),
  );
  if (byUser) rememberClosedChat(place);
  updateChatPaneLayout(
    () => keepWindowPane(useChatPaneStore.getState(), windowId, closed),
    windowId,
  );
  if (!byUser) return;
  if (isMain) await followPaneFocus(router, { replace: true });
  requestPaneFocus(windowId);
}

/** Closes any tab as the user does, from its button or the close shortcut. */
export function closePaneTabByUser(router: AnyRouter, pane: ChatPane, tab: PaneTab) {
  if (isChatTab(tab)) void closeChatTab(router, pane, tab);
  else toolTabClosers.get(chatTabKey(tab))?.close();
}
