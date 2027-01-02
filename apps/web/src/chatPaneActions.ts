import type { AnyRouter } from "@tanstack/react-router";
import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import type { UpdatePageClick } from "@t3tools/contracts/settings";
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
  closePaneWindow,
  closeTools,
  closeWorkspaceWindows,
  columnPaneTab,
  columnPlaces,
  columnSideChats,
  columnTools,
  dropPaneTab,
  findChatPane,
  findBarWindow,
  firstPaneId,
  findColumnPlace,
  findPaneTabWindow,
  findSideChatColumn,
  findTabPlace,
  focusChatPane,
  focusedChatPane,
  isChatTab,
  isOnlyOpenTab,
  isSmallTab,
  keepChatPages,
  keepLastChatPane,
  keepWindowPane,
  lastFocusedChatTab,
  MAIN_PANE_WINDOW,
  openChatTab,
  openPaneTab,
  openBesideChat,
  openPageBesideChat,
  openPaneWindow,
  openSideChatTab,
  openWorkspaceWindows,
  paneWindowBar,
  paneWindowId,
  paneWindowIds,
  paneWindowOwnerTab,
  paneWindowHome,
  paneWindowSpace,
  paneTabInUse,
  paneTabWindows,
  pinChatTab,
  placeToolTab,
  putChatInFront,
  readChatPages,
  readTabPages,
  reconcilePromotedChatPanes,
  removeChatPane,
  removeChatTab,
  reopenPaneTab,
  resolvePromotedChatTarget,
  setChatPages,
  setWindowPaneLayout,
  showBesideChat,
  shrinkPaneTab,
  splitChatPane,
  standingWindow,
  takeOutOfColumn,
  toolColumnTab,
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
import { isColumnCover } from "./columnCover";
import { closeWaiting } from "./components/frameBar/waitingSessions";
import { placeInDrawer, startDefaultTerminal } from "./components/terminal/drawerTerminals";
import { newTerminalId } from "./components/terminal/openTerminals";
import { toastManager } from "./components/ui/toast";
import { isTabWaiting } from "./components/WaitingTabs";
import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "./composerDraftStore";
import { createNewThreadHandler } from "./hooks/useHandleNewThread";
import { getClientSettings } from "./hooks/useSettings";
import { focusedPlace } from "./lib/previewFocus";
import { confirmTerminalClose } from "./lib/terminalCloseConfirm";
import {
  focusActiveDrawerTerminal,
  focusTerminal,
  preserveFocusOnPanePointer,
} from "./lib/terminalFocus";
import { requestWorkspaceFocus } from "./lib/workspaceFocus";
import { readLocalApi } from "./localApi";
import {
  followListLink,
  hasNoThread,
  listTabsRef,
  type ListLink,
  type ListTabKind,
} from "./listTabs";
import { isMachineTerminals, machineTerminalsRef } from "./machineTerminals";
import {
  closeColumnPage,
  columnTabId,
  isPageTab,
  isToolTab,
  keepColumnPage,
  keepColumnTabs,
  markColumnTool,
  type PageColumn,
  setColumnBehind,
  shownSideTab,
  sideTabInUse,
  sideChatTabId,
  updatePageSurfaceId,
} from "./pageColumn.logic";
import { readThreadPreviewState } from "./previewStateStore";
import {
  type FileTabMode,
  isPreviewSurface,
  opensBesideChat,
  type RightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "./rightPanelStore";
import { mSource as m } from "gt-react";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { readThreadShell } from "./state/entities";
import {
  findPaneWithoutTab,
  leaveTabFront,
  readShownTabs,
  readTabFront,
  readWithoutTab,
} from "./tabFront";
import { storedTabIndex } from "./tabFront.logic";
import { environmentThreadShells } from "./state/threads";
import { terminalBarRef } from "./terminalBar";
import {
  isDrawerTerminalShown,
  placesOfOwner,
  selectThreadTerminalUiState,
  useTerminalUiStateStore,
} from "./terminalUiStateStore";
import {
  paneWindowIdOf,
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

/** The tab of an update page, whether or not it is open. */
export const updatePageTab = (threadRef: ScopedThreadRef, pageId: string): ToolTab => ({
  kind: "tool",
  threadRef,
  surfaceId: updatePageSurfaceId(pageId),
});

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

/** As `ownerChatKeys`, with the tab of the chat that this one stands beside in `windowId`. */
export function chatPlaceKeys(
  threadRef: ScopedThreadRef,
  { windowId, isInUse = false }: { readonly windowId?: number; readonly isInUse?: boolean } = {},
): ReadonlySet<string> {
  const key = scopedThreadKey(threadRef);
  const beside = columnSideChats(useChatPaneStore.getState()).filter(
    (place) =>
      scopedThreadKey(place.threadRef) === key &&
      (windowId === undefined || place.windowId === windowId) &&
      (!isInUse || place.isInUse),
  );
  return new Set([...ownerChatKeys(threadRef), ...beside.map(({ chat }) => chatTabKey(chat))]);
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

/** The thread a group's menu opens tools for: its tab's in use, or in an empty group the last chat's. */
export function chatPaneOwner(
  layout: ChatPaneLayout,
  front: PaneTab | null,
  /** Stands in while the window has no chat open: the main window's route, else its last tool. */
  fallback: PaneTab | null,
): ScopedThreadRef | null {
  const tab = [front, lastFocusedChatTab(layout), fallback].find(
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
  // Beside its own chat a tool leaves the keys to that chat, so the URL names only the chat.
  const beside = findToolBeside(tab, MAIN_PANE_WINDOW);
  if (beside && scopedThreadKey(beside.chatRef) === scopedThreadKey(tab.threadRef))
    return { ...chatPaneRoute(beside.chat), state: {} };
  const chat = hasNoChat(tab)
    ? (lastFocusedChatTab(layout) ?? (mainRouter ? routeTargetOf(mainRouter) : null))
    : threadChatTarget(tab.threadRef);
  return chat && { ...chatPaneRoute(chat), state: { chatPaneFocus: chatTabKey(tab) } };
}

/** Where a tool stands beside a chat, while it has no tab in a group. */
const findToolBeside = (tool: ToolTab, windowId: number) => {
  const layouts = currentPaneLayouts();
  return findPaneTabWindow(layouts, tool, windowId) === undefined
    ? findColumnPlace(layouts, tool, windowId)
    : undefined;
};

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
  const tab = pane && paneTabInUse(currentPaneLayouts(), pane);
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
  const tab = paneTabInUse(currentPaneLayouts(), pane);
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

/** Moves the keyboard into what a window's focused chat has beside it. */
export function focusBesideChat(windowId: number) {
  const view = paneWindowView(windowId);
  if (view) requestWorkspaceFocus({ area: "panel" }, view.document);
}

/** Moves the keyboard into a window's focused tab, a chat's composer too. */
export function focusShownTab(windowId: number) {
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
  const owner =
    pane &&
    chatPaneOwner(layout, paneTabInUse(layouts, pane), paneWindowOwnerTab(layouts, windowId));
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
  if (isChatTab(tab)) readySideChatIcon(tab, requested);
  updatePaneLayouts(() => {
    const layouts = currentPaneLayouts();
    if (isChatTab(tab) && isSideChatIcon(layouts, tab, requested))
      return openChatIn(layouts, tab, "route", requested);
    const place = findTabPlace(layouts, tab, requested);
    const waitsIn = place === undefined ? findPaneWithoutTab(tab, requested) : undefined;
    if (isChatTab(tab) && waitsIn !== undefined) {
      const inUse = focusChatPane(windowPaneLayout(layouts, requested), waitsIn);
      return openChatIn(setWindowPaneLayout(layouts, requested, inUse), tab, "route", requested);
    }
    const windowId = place ?? requested;
    if (findPaneTabWindow(layouts, tab, requested) === undefined) {
      const beside = showBesideChat(layouts, tab, requested);
      if (beside) return beside;
    }
    const layout = windowPaneLayout(layouts, windowId);
    return setWindowPaneLayout(
      layouts,
      windowId,
      openPaneTab(layout, tab, { paneId: layout.focusedPaneId, mode: "route" }),
    );
  });
  const windowId = findTabPlace(currentPaneLayouts(), tab, requested) ?? requested;
  const router = mainRouter ?? anyRouter;
  const navigated =
    windowId !== MAIN_PANE_WINDOW
      ? Promise.resolve()
      : routeTargetOf(router)
        ? followPaneFocus(router)
        : router.navigate(paneTabLocation(tab) ?? { to: "/" });
  revealPaneWindow(windowId, takeFocus);
  if (tab.kind === "tool" && findToolBeside(tab, windowId)) {
    if (takeFocus || moveKeyboard) focusBesideChat(windowId);
  } else if (takeFocus) focusShownTab(windowId);
  else if (moveKeyboard) requestPaneFocus(windowId);
  return navigated;
}

/** Shows a thread's chat, opening it in `windowId` when it has no tab. */
export function showThreadChat(
  router: AnyRouter,
  threadRef: ScopedThreadRef,
  windowId: number,
): true {
  const target = threadChatTarget(threadRef);
  openChatTarget(target, "route", windowId);
  void showPaneTab(router, target, { windowId });
  return true;
}

/** Shows a tab of the main window that is in one dragged out of it. False when it is not. */
export function showTabInOtherWindow(router: AnyRouter, tab: PaneTab): boolean {
  const windowId = findTabPlace(currentPaneLayouts(), tab, MAIN_PANE_WINDOW);
  if (windowId === undefined || windowId === MAIN_PANE_WINDOW) return false;
  if (isChatTab(tab)) openChatTarget(tab, "route", MAIN_PANE_WINDOW);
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
  findTabPlace(currentPaneLayouts(), resolvedChatTarget(target), from);

/**
 * Goes to a chat a click in another window asked for: where it is open, else in that window's
 * focused group. A side chat opens beside its parent.
 */
export function openChatInWindow(router: AnyRouter, windowId: number, target: ThreadRouteTarget) {
  const chat = resolvedChatTarget(target);
  openChatTarget(chat, "route", windowId);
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
  const terminalId = running ?? newTerminalId(threadRef);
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

interface OpenedPage {
  readonly id: SessionUpdateId;
  readonly name: string | undefined;
}

/** Opens a page that belongs to no session, as the one of a group, in a tab like those of lists. */
export const openOwnPage = (page: OpenedPage, windowId = paneWindowInUse()) =>
  openUpdatePage(
    listTabsRef(paneWindowSpace(currentPaneLayouts(), windowId)),
    page,
    "kept",
    windowId,
    "tab",
  );

/** How a click opens an update page: as a preview, to stay, or in a group beside the one in use. */
export type UpdatePageOpenMode = FileTabMode | "side";

/** The group beside the one in use, a new one if there is none. Null without room for it. */
function paneToTheSide(tab: ToolTab, windowId: number): number | null {
  const layout = currentChatPaneLayout(windowId);
  const size = chatPaneGridSize(windowId);
  const placed = placeToolTab(layout, tab, { size, holdsFiles: () => false });
  const paneId = findChatPane(placed, tab)?.id ?? null;
  if (paneId === layout.focusedPaneId) {
    reportSplitUnavailable();
    return null;
  }
  if (chatPanes(layout.root).some(({ id }) => id === paneId)) return paneId;
  const split = splitChatPane(layout, layout.focusedPaneId, null, "right", size);
  updateChatPaneLayout(() => split, windowId);
  return split.focusedPaneId;
}

/**
 * Opens an update page where `place` or else the setting has it: beside its chat or in a tab of its
 * own. To the side is always a tab.
 */
export function openUpdatePage(
  threadRef: ScopedThreadRef,
  page: OpenedPage,
  mode: UpdatePageOpenMode,
  windowId = paneWindowInUse(),
  place: UpdatePageClick = getClientSettings().updatePageClick,
) {
  // A side chat beside its chat has no column of its own.
  const isBeside =
    findSideChatColumn(currentPaneLayouts(), { kind: "server", threadRef }, windowId) !== undefined;
  if (mode === "side" || place === "tab" || isBeside)
    openUpdatePageTab(threadRef, page, mode, windowId);
  else openUpdatePageInChat(threadRef, page, { mode, windowId });
}

/** The window that has the chat of these pages open, for someone in the window `from`. */
const chatPagesWindow = (threadRef: ScopedThreadRef, from: number) =>
  findPaneTabWindow(currentPaneLayouts(), { kind: "server", threadRef }, from);

/**
 * Shows an update page in its chat's column, where the chat is or else in `windowId`. It leaves the
 * tab it has in that space.
 */
export function openUpdatePageInChat(
  threadRef: ScopedThreadRef,
  page: OpenedPage,
  {
    mode = "kept",
    windowId: from = paneWindowInUse(),
    index,
    dragged,
  }: {
    readonly mode?: FileTabMode;
    readonly windowId?: number;
    readonly index?: number | undefined;
    /** The window it was dragged out of, whose workspace it leaves. */
    readonly dragged?: number | undefined;
  } = {},
) {
  if (!mainRouter) return;
  const chat: PaneTab = { kind: "server", threadRef };
  const open = chatPagesWindow(threadRef, from);
  const windowId = open ?? from;
  if (open === undefined) {
    if (mode === "preview") updatePaneLayouts(keepSideChatsInUse);
    updateChatPaneLayout(
      (layout) =>
        openChatPaneTarget(reconciled(layout), chat, mode === "preview" ? "preview" : "pinned"),
      windowId,
    );
  }
  const own = updatePageTab(threadRef, page.id);
  const surface = readToolSurface(own);
  const before = currentPaneLayouts();
  const next = openPageBesideChat(before, threadRef, page, windowId, {
    preview: mode === "preview",
    index,
    from: dragged,
  });
  const hadTab = paneTabWindows(next, own).length < paneTabWindows(before, own).length;
  updatePaneLayouts(() => next);
  if (hadTab && surface !== null) {
    useRightPanelStore.getState().closeSurface(threadRef, surface.id);
    // It did not close, so nothing is there to open again.
    if (surface.kind === "update-page")
      useClosedViewStore.getState().forget({ kind: "panel-tab", threadRef, surface });
  }
  const shownIn = standingWindow(next, before, windowId);
  void showPaneTab(mainRouter, chat, { windowId: shownIn, takeFocus: shownIn !== from });
}

/** Changes the tabs beside a chat; null closes the column. */
export const updateChatPages = (
  threadRef: ScopedThreadRef,
  windowId: number,
  update: (column: PageColumn) => PageColumn | null,
) =>
  updateBesideChat(threadRef, windowId, (layouts) => {
    const column = readChatPages(layouts, windowId, threadRef);
    return column === null ? layouts : setChatPages(layouts, windowId, threadRef, update(column));
  });

function updateBesideChat(
  threadRef: ScopedThreadRef,
  windowId: number,
  update: (layouts: PaneLayouts) => PaneLayouts,
) {
  const readInUse = () => {
    const tab = sideTabInUse(chatPagesIn(windowId, threadRef));
    return tab && columnTabId(tab);
  };
  const before = readInUse();
  updatePaneLayouts(update);
  // The URL names the chat in use, also when that is the one beside the group's own.
  if (before !== readInUse() && windowId === MAIN_PANE_WINDOW && mainRouter)
    void followPaneFocus(mainRouter);
}

/** Makes a chat or the side chat beside it the one in use, once the user is in it. */
export function putColumnBehind(threadRef: ScopedThreadRef, windowId: number, isBehind: boolean) {
  const column = chatPagesIn(windowId, threadRef);
  if (shownSideTab(column) !== null && (column?.isBehind === true) !== isBehind)
    updateChatPages(threadRef, windowId, (now) => setColumnBehind(now, isBehind));
}

/** For a chat with a side chat beside it: once the user is in the chat, it is the one in use. */
export const chatInUseProps = (threadRef: ScopedThreadRef, view: Window) => {
  const takeUse = () => putColumnBehind(threadRef, paneWindowIdOf(view), true);
  return {
    onPointerDownCapture: ({ currentTarget }: { readonly currentTarget: Element }) => {
      const pane = currentTarget.closest<HTMLElement>("[data-chat-pane]");
      const column = chatPagesIn(paneWindowIdOf(view), threadRef);
      if (pane && sideTabInUse(column) !== null) preserveFocusOnPanePointer(pane);
      takeUse();
    },
    onFocusCapture: takeUse,
  };
};

/**
 * Closes tabs beside a chat as the user does. A side chat goes on, and can be reopened. One that
 * waits for the user is left as an icon in the chat's group, unless its menu closes it `forGood`.
 * A tool closes as its tab in a group does, after asking once about all of them.
 */
export function closeColumnTabs(
  threadRef: ScopedThreadRef,
  windowId: number,
  ids: ReadonlyArray<string>,
  forGood = false,
) {
  const pages = chatPagesIn(windowId, threadRef)?.pages ?? [];
  const tools = pages.flatMap((tab) =>
    isToolTab(tab) && ids.includes(columnTabId(tab)) ? [columnPaneTab(threadRef, tab)] : [],
  );
  const [tool] = tools;
  if (tool === undefined) closeColumnChatsAndPages(threadRef, windowId, ids, forGood);
  else if (ids.length === 1) toolTabClosers.get(chatTabKey(tool))?.close();
  else
    void confirmToolTabsClose(tools, windowId).then((confirmed) => {
      if (!confirmed) return;
      closeColumnChatsAndPages(threadRef, windowId, ids, forGood);
      for (const tab of tools) toolTabClosers.get(chatTabKey(tab))?.closeConfirmed();
    });
}

function closeColumnChatsAndPages(
  threadRef: ScopedThreadRef,
  windowId: number,
  ids: ReadonlyArray<string>,
  forGood: boolean,
) {
  const closing: string[] = [];
  const waiting: ThreadRouteTarget[] = [];
  for (const tab of chatPagesIn(windowId, threadRef)?.pages ?? []) {
    const id = columnTabId(tab);
    if (isToolTab(tab) || !ids.includes(id)) continue;
    closing.push(id);
    if (isPageTab(tab)) continue;
    const sideChatRef = { ...threadRef, threadId: tab.sideChat };
    const target: ThreadRouteTarget = { kind: "server", threadRef: sideChatRef };
    if (!forGood && isTabWaiting(target)) {
      waiting.push(target);
      continue;
    }
    // A place from an earlier tab of its own would win over the one it closes from now.
    closedPlaces.delete(chatTabKey(target));
    useClosedViewStore.getState().remember({ kind: "chat", threadRef: sideChatRef });
  }
  updateBesideChat(threadRef, windowId, (layouts) => {
    const left = waiting.reduce(
      (all, target) => takeOutOfColumn(all, target, windowId, { small: true }),
      layouts,
    );
    const column = closing.reduce<PageColumn | null>(
      (now, id) => now && closeColumnPage(now, id),
      readChatPages(left, windowId, threadRef),
    );
    return setChatPages(left, windowId, threadRef, column);
  });
}

/** Leaves the side chats that wait for the user as icons in the group of their chat, which closes. */
const leaveWaitingSideChats = (target: PaneTab, windowId: number) =>
  updatePaneLayouts((layouts) =>
    columnSideChats(layouts).reduce((all, { chat, threadRef, windowId: at }) => {
      const sideChat: ThreadRouteTarget = { kind: "server", threadRef };
      return at === windowId && chatTabKey(chat) === chatTabKey(target) && isTabWaiting(sideChat)
        ? takeOutOfColumn(all, sideChat, windowId, { small: true })
        : all;
    }, layouts),
  );

/** Closes an update page beside its chat in every window, as when it was deleted. */
export function closeUpdatePageInChats(threadRef: ScopedThreadRef, pageId: string) {
  for (const windowId of paneWindowIds(useChatPaneStore.getState()))
    updateChatPages(threadRef, windowId, (column) => closeColumnPage(column, pageId));
}

/**
 * Whether the user is in what stands beside a chat, and not in the chat: it lies over the chat, its
 * side chat is in use, or the keyboard is there. All that acts on "the tab in use" asks here.
 */
export function isColumnInUse(
  windowId: number,
  chatRef: ScopedThreadRef,
  layouts: PaneLayouts = useChatPaneStore.getState(),
): boolean {
  const column = readChatPages(layouts, windowId, chatRef);
  if (column === null) return false;
  if (isColumnCover(windowId, chatRef)) return !column.isBehind;
  if (sideTabInUse(column) !== null) return true;
  const view = paneWindowView(windowId);
  const pages = view && focusedPlace(view.document)?.closest<HTMLElement>("[data-chat-pages]");
  return pages?.dataset.chatPages === scopedThreadKey(chatRef);
}

/** The pages beside a chat, for the window that shows it. */
const chatPagesIn = (windowId: number, threadRef: ScopedThreadRef): PageColumn | null =>
  readChatPages(useChatPaneStore.getState(), windowId, threadRef);

/** The tool that a group has on screen: in its open tab, or beside the chat there. */
export function shownToolOf(layouts: PaneLayouts, pane: ChatPane): ToolTab | null {
  const tab = activeChatTab(pane);
  if (!isChatTab(tab)) return tab;
  const windowId = paneWindowId(pane.id);
  const pages = readTabPages(layouts, windowId, tab);
  if (!pages || (pages.column.isBehind && isColumnCover(windowId, pages.threadRef))) return null;
  const shown = pages.column.pages.find((entry) => columnTabId(entry) === pages.column.shownId);
  const tool = shown && isToolTab(shown) ? columnPaneTab(pages.threadRef, shown) : null;
  return tool?.kind === "tool" ? tool : null;
}

/** The page a tool tab stands for, while its chat's column has it. */
const findColumnPage = ({ threadRef, surfaceId }: ToolTab, windowId: number) =>
  chatPagesIn(windowId, threadRef)
    ?.pages.filter(isPageTab)
    .find(({ id }) => updatePageSurfaceId(id) === surfaceId);

/** Makes a page of a chat's column a tab of `paneId`, ready to be moved from there. */
function takePageFromChat(tab: ToolTab, from: number, paneId: number) {
  const { threadRef } = tab;
  const page = findColumnPage(tab, from);
  if (page === undefined) return;
  openInPane(paneId, threadRef, () =>
    useRightPanelStore.getState().openUpdatePage(threadRef, page),
  );
  // It can be in another space, which leaves the column as it is.
  updateChatPages(threadRef, from, (column) => closeColumnPage(column, page.id));
}

/**
 * Gives a side chat's update pages tabs of their own before it goes beside its chat: they have no
 * place in the column of another chat, as its tools have.
 */
function leaveSidePages(threadRef: ScopedThreadRef, from: number) {
  const paneId = paneIdInUse(from);
  const pages = chatPagesIn(from, threadRef)?.pages.filter(isPageTab) ?? [];
  if (paneId !== null)
    for (const { id } of pages) takePageFromChat(updatePageTab(threadRef, id), from, paneId);
}

/** Puts a tab of a chat's column where it was dropped, as a tab of a group, where it is kept. */
export function dropColumnPage(tab: PaneTab, from: number, drop: ChatPaneDrop) {
  if (!hasRoomForDrop(tab, drop)) {
    reportSplitUnavailable();
    return;
  }
  if (isChatTab(tab)) {
    dropChatPaneTab(tab, drop, from);
    return;
  }
  keepChatPaneTab(tab, from);
  if (findColumnPage(tab, from)) takePageFromChat(tab, from, drop.paneId);
  dropChatPaneTab(tab, drop);
}

/** Closes the place a side chat has beside its chat, in the space of `windowId`. */
function closeSideChatIn(target: PaneTab, windowId: number): boolean {
  const place = findSideChatColumn(currentPaneLayouts(), target, windowId);
  if (!place) return false;
  updateChatPages(place.chat.threadRef, place.windowId, (column) =>
    closeColumnPage(column, sideChatTabId(place.threadRef.threadId)),
  );
  return true;
}

/** Gives a tab of a chat's column a window of its own. */
export function moveColumnPageToNewWindow(
  tab: PaneTab,
  from: number,
  at: { readonly x: number; readonly y: number } | null = null,
) {
  const paneId = paneIdInUse(from);
  if (!isChatTab(tab) && findColumnPage(tab, from) && paneId !== null)
    takePageFromChat(tab, from, paneId);
  moveTabToNewWindow(tab, at);
}

/** The chat a thread's tools stand beside: its own, or for a side chat beside its chat that one. */
function chatForTools(threadRef: ScopedThreadRef, windowId: number) {
  const beside = findSideChatColumn(currentPaneLayouts(), { kind: "server", threadRef }, windowId);
  return beside
    ? { chat: beside.chat, threadRef: beside.chat.threadRef }
    : { chat: threadChatTarget(threadRef), threadRef };
}

/** The chat that a tab can stand beside: the one a page or a tool is of, or a side chat's parent. */
export function columnChatOf(tab: PaneTab): ScopedThreadRef | null {
  if (tab.kind !== "tool") {
    const parent = sideChatParent(tab);
    return parent && !isChatGone(parent) ? parent.threadRef : null;
  }
  if (hasNoThread(tab.threadRef)) return null;
  if (tab.surfaceId.startsWith(updatePageSurfaceId(""))) return tab.threadRef;
  const surface = readToolSurface(tab);
  if (surface === null || !opensBesideChat(surface)) return null;
  const { chat, threadRef } = chatForTools(tab.threadRef, paneWindowInUse());
  return isChatGone(chat) ? null : threadRef;
}

/** Puts a tab dragged out of the window `dragged` beside its chat, before the tab at `index`. */
export function dropPageInChat(
  tab: PaneTab,
  windowId: number,
  index: number | undefined,
  dragged: number,
) {
  if (isChatTab(tab)) {
    if (tab.kind === "server") openSideChatInChat(tab.threadRef, { windowId, index, dragged });
    return;
  }
  const { threadRef } = tab;
  const surface = readToolSurface(tab);
  const page =
    surface?.kind === "update-page"
      ? { id: surface.pageId, name: surface.name }
      : findColumnPage(tab, dragged);
  if (page) openUpdatePageInChat(threadRef, page, { windowId, index, dragged });
  else if (surface) openToolInChat(tab, { windowId, index });
}

/** Puts a tool beside its chat, out of the tab it has. */
export function openToolInChat(
  tab: ToolTab,
  {
    windowId: from = paneWindowInUse(),
    index,
  }: { readonly windowId?: number; readonly index?: number | undefined } = {},
) {
  if (!mainRouter) return;
  const beside = chatForTools(tab.threadRef, from);
  const windowId = findPaneTabWindow(currentPaneLayouts(), beside.chat, from) ?? from;
  if (windowId !== MAIN_PANE_WINDOW && staysInMainWindow(tab)) {
    reportStaysInMainWindow();
    return;
  }
  keepChatPaneTab(tab);
  updatePaneLayouts(() =>
    openBesideChat(currentPaneLayouts(), beside, tab, windowId, { mode: "pinned", index }),
  );
  void showPaneTab(mainRouter, tab, { windowId, takeFocus: windowId !== from });
}

/** Puts a side chat beside its chat, out of the tab it has in that space or was dragged from. */
export function openSideChatInChat(
  threadRef: ScopedThreadRef,
  {
    windowId: from = paneWindowInUse(),
    index,
    dragged = from,
  }: {
    readonly windowId?: number;
    readonly index?: number | undefined;
    readonly dragged?: number;
  } = {},
) {
  const tab = { kind: "server", threadRef } as const;
  const parent = sideChatParent(tab);
  if (!mainRouter || !parent) return;
  // Also where it goes: the chat can be open there too, with pages of its own beside it.
  for (const windowId of new Set([dragged, from])) leaveSidePages(threadRef, windowId);
  const before = currentPaneLayouts();
  const { layout } = before;
  updatePaneLayouts(() =>
    openBesideChat(before, { chat: parent, threadRef: parent.threadRef }, tab, from, {
      mode: "pinned",
      index,
      from: dragged,
    }),
  );
  const standing = standingWindow(currentPaneLayouts(), before, from);
  const windowId = findTabPlace(currentPaneLayouts(), tab, standing) ?? standing;
  void showPaneTab(mainRouter, tab, { windowId, takeFocus: windowId !== from });
  if (windowId !== MAIN_PANE_WINDOW && currentPaneLayouts().layout !== layout)
    void followPaneFocus(mainRouter, { replace: true });
}

/** Makes a side chat or a tool beside its chat a tab of its own, in the same group. */
export function openInOwnTab(tab: PaneTab, windowId: number) {
  if (!isChatTab(tab)) keepChatPaneTab(tab);
  updatePaneLayouts(() => takeOutOfColumn(currentPaneLayouts(), tab, windowId));
  if (mainRouter) void showPaneTab(mainRouter, tab, { windowId });
}

/** Lets a chat that is no side chat of this one any more leave the column, as a tab of its own. */
export function releaseSideChat(threadRef: ScopedThreadRef, windowId: number) {
  updatePaneLayouts(() =>
    takeOutOfColumn(currentPaneLayouts(), { kind: "server", threadRef }, windowId),
  );
  if (windowId === MAIN_PANE_WINDOW && mainRouter)
    void followPaneFocus(mainRouter, { replace: true });
}

/** Opens an update page in a tab in `windowId`, or shows the one the window's space has. */
function openUpdatePageTab(
  threadRef: ScopedThreadRef,
  page: OpenedPage,
  mode: UpdatePageOpenMode,
  windowId = paneWindowInUse(),
) {
  if (!mainRouter) return;
  const tab = updatePageTab(threadRef, page.id);
  const isOpen = findPaneTabWindow(currentPaneLayouts(), tab, windowId) !== undefined;
  const paneId = mode === "side" && !isOpen ? paneToTheSide(tab, windowId) : paneIdInUse(windowId);
  if (paneId === null) return;
  openInPane(paneId, threadRef, () =>
    useRightPanelStore
      .getState()
      .openUpdatePage(threadRef, page, mode === "preview" ? "preview" : "kept"),
  );
  if (
    mode === "side" &&
    isOpen &&
    focusedChatPane(currentChatPaneLayout(windowId))?.id === paneId
  ) {
    const toSide = readTabToSide(tab);
    if (toSide && !toSide.disabled) toSide.run();
  }
  // Another page of the main window can be on screen, which hides the groups.
  void showPaneTab(mainRouter, tab, { windowId });
}

/** Whether "Open to the side" can do something for an update page. */
export function canOpenUpdatePageToSide(tab: ToolTab, windowId: number) {
  const layout = currentChatPaneLayout(windowId);
  if (findPaneTabWindow(currentPaneLayouts(), tab, windowId) !== undefined)
    return readTabToSide(tab)?.disabled === false;
  const placed = placeToolTab(layout, tab, {
    size: chatPaneGridSize(windowId),
    holdsFiles: () => false,
  });
  return findChatPane(placed, tab)?.id !== layout.focusedPaneId;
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

/** Whether the group in use of a window shows this update page. */
export const updatePageInFront = (windowId: number, threadRef: ScopedThreadRef, pageId: string) =>
  focusedChatPane(windowPaneLayout(useChatPaneStore.getState(), windowId))?.activeTabKey ===
  chatTabKey(updatePageTab(threadRef, pageId));

/** The update page the group in use of a window shows, also beside its chat, or null. */
export function frontUpdatePage(windowId: number) {
  const active = focusedChatPane(windowPaneLayout(useChatPaneStore.getState(), windowId));
  const tab = active?.tabs.find((entry) => chatTabKey(entry) === active.activeTabKey);
  if (tab?.kind === "server") {
    const column = chatPagesIn(windowId, tab.threadRef);
    const page = column?.isBehind
      ? undefined
      : column?.pages.filter(isPageTab).find(({ id }) => id === column.shownId);
    return page ? { threadRef: tab.threadRef, pageId: page.id } : null;
  }
  const surface = tab?.kind === "tool" && !hasNoChat(tab) ? readToolSurface(tab) : null;
  return tab?.kind === "tool" && surface?.kind === "update-page"
    ? { threadRef: tab.threadRef, pageId: surface.pageId }
    : null;
}

/** Where the terminals at the bottom of a window are kept. */
const windowTerminalBar = (windowId: number): ScopedThreadRef =>
  terminalBarRef(paneWindowBar(useChatPaneStore.getState(), windowId));

export const viewTerminalBar = (view: Window): ScopedThreadRef =>
  windowTerminalBar(paneWindowIdOf(view));

/** The chat in front of a window: its focused tab, or the chat a focused file or diff is of. */
export function chatInFront(layouts: PaneLayouts, windowId: number): ScopedThreadRef | null {
  const pane = focusedChatPane(windowPaneLayout(layouts, windowId));
  const tab = pane && paneTabInUse(layouts, pane);
  return tab ? paneTabThreadRef(tab) : null;
}

const readDrawer = (drawerRef: ScopedThreadRef) =>
  selectThreadTerminalUiState(
    useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
    drawerRef,
  );

/** Moves a chat's terminals from the bars of other windows to this window's. False without any. */
export function bringTerminalsHere(threadRef: ScopedThreadRef, windowId: number): boolean {
  const barRef = windowTerminalBar(windowId);
  const terminals = useTerminalUiStateStore.getState();
  const others = placesOfOwner(terminals.terminalUiStateByThreadKey, threadRef).filter(
    ({ drawerRef }) => scopedThreadKey(drawerRef) !== scopedThreadKey(barRef),
  );
  const first = others[0];
  if (first === undefined) return false;
  for (const { drawerRef } of others) terminals.moveTerminalsToBar(drawerRef, barRef, threadRef);
  focusTerminal(barRef, placeInDrawer(barRef, { threadRef, terminalId: first.terminalId }));
  return true;
}

/**
 * Opens a window's terminal bar with the keyboard in it, or closes it. One without a terminal gets
 * those the chat in front has in another window, else a new one.
 */
export function setTerminalBarOpen(windowId: number, open: boolean) {
  const barRef = windowTerminalBar(windowId);
  const isEmpty = readDrawer(barRef).terminalIds.length === 0;
  if (open && isEmpty) {
    const chatRef = chatInFront(currentPaneLayouts(), windowId);
    if (chatRef === null || !bringTerminalsHere(chatRef, windowId))
      startDefaultTerminal(barRef, chatRef);
    return;
  }
  useTerminalUiStateStore.getState().setTerminalOpen(barRef, open);
  focusActiveDrawerTerminal(barRef);
  if (!open) focusShownTab(windowId);
}

/** Folded to its row, a bar opens again, as the row hides what the user asks for. */
export const toggleTerminalBar = (windowId: number) =>
  setTerminalBarOpen(windowId, !isDrawerTerminalShown(readDrawer(windowTerminalBar(windowId))));

/** The window that shows a chat, or else one of its tools; `from` before others. */
function chatWindow(threadRef: ScopedThreadRef, from: number): number | undefined {
  const layouts = currentPaneLayouts();
  const key = scopedThreadKey(threadRef);
  return (
    findTabPlace(layouts, threadChatTarget(threadRef), from) ??
    [from, ...paneWindowIds(layouts)].find((id) =>
      chatPanes(windowPaneLayout(layouts, id).root).some((pane) =>
        pane.tabs.some((tab) => tab.kind === "tool" && scopedThreadKey(tab.threadRef) === key),
      ),
    ) ??
    // Open only in another workspace.
    paneTabWindows(layouts, threadChatTarget(threadRef))[0]
  );
}

/** The window whose bar a terminal goes to: the one that shows its chat, else `from`. */
const terminalWindow = (threadRef: ScopedThreadRef, from: number) =>
  (isMachineTerminals(threadRef) ? undefined : chatWindow(threadRef, from)) ?? from;

/** The bar new terminals of a chat go to by themselves. Null while no window shows the chat. */
export function chatTerminalBar(threadRef: ScopedThreadRef): ScopedThreadRef | null {
  const windowId = chatWindow(threadRef, paneWindowInUse());
  return windowId === undefined ? null : windowTerminalBar(windowId);
}

/** The chats that a window shows, each once. */
export function openChats(layouts: PaneLayouts): ReadonlyArray<ScopedThreadRef> {
  const refs = [
    ...allPaneTabs(layouts).flatMap((tab) => paneTabThreadRef(tab) ?? []),
    ...columnSideChats(layouts).map(({ threadRef }) => threadRef),
  ];
  return [...new Map(refs.map((ref) => [scopedThreadKey(ref), ref])).values()];
}

/**
 * Moves the terminals that older versions and the other layouts keep below a chat to the bar of
 * the window that shows the chat. The others wait below theirs until it is opened. An empty bar
 * looks as the first drawer does: one that was open, and before others the one of the chat in front.
 */
export function moveDrawersToBars() {
  const layouts = currentPaneLayouts();
  const fronts = new Set(
    paneWindowIds(layouts).flatMap((id) => {
      const front = chatInFront(layouts, id);
      return front ? scopedThreadKey(front) : [];
    }),
  );
  const rank = (threadRef: ScopedThreadRef) =>
    (readDrawer(threadRef).terminalOpen ? 2 : 0) + (fronts.has(scopedThreadKey(threadRef)) ? 1 : 0);
  for (const threadRef of openChats(layouts).toSorted((a, b) => rank(b) - rank(a))) {
    if (readDrawer(threadRef).terminalIds.length === 0) continue;
    const barRef = chatTerminalBar(threadRef);
    if (barRef) useTerminalUiStateStore.getState().moveTerminalsToBar(threadRef, barRef);
  }
}

/** Shows a terminal in the bar of the window that shows its chat, and where that is. */
export function showInTerminalBar(threadRef: ScopedThreadRef, terminalId: string) {
  const drawerRef = windowTerminalBar(terminalWindow(threadRef, paneWindowInUse()));
  return { drawerRef, id: placeInDrawer(drawerRef, { threadRef, terminalId }) };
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
  windowId: number,
): Promise<boolean> {
  const view = paneWindowView(windowId) ?? window;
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

/** Where a tool stood beside a chat when it was closed. */
export interface ClosedColumnTool {
  readonly tab: ToolTab;
  readonly windowId: number;
  readonly chatRef: ScopedThreadRef;
  readonly index: number;
}

const closedPlaces = new Map<string, ClosedPaneTab>();
const closedColumnTools = new Map<string, ClosedColumnTool>();

function rememberIn<T extends { readonly tab: PaneTab }>(places: Map<string, T>, closed: T) {
  const key = chatTabKey(closed.tab);
  closedPlaces.delete(key);
  closedColumnTools.delete(key);
  places.set(key, closed);
  if (places.size > 20) places.delete(places.keys().next().value!);
}

export const rememberClosedTab = (closed: ClosedPaneTab) => rememberIn(closedPlaces, closed);
export const rememberClosedColumnTool = (closed: ClosedColumnTool) =>
  rememberIn(closedColumnTools, closed);

/** A later window can get the id of one that closed, and must not get its tabs. */
export function forgetClosedPlaces(windowId: number) {
  for (const [key, { paneId }] of closedPlaces)
    if (paneWindowId(paneId) === windowId) closedPlaces.delete(key);
  for (const [key, closed] of closedColumnTools)
    if (closed.windowId === windowId) closedColumnTools.delete(key);
}

function rememberClosedChat(closed: ClosedPaneTab | null) {
  if (!closed || !isChatTab(closed.tab)) return;
  const threadRef = paneTabThreadRef(closed.tab);
  if (!threadRef) return;
  // The chat still has its tab in the store here, and with it what stands beside it.
  rememberClosedTab({ ...closed, column: chatPagesIn(paneWindowId(closed.paneId), threadRef) });
  useClosedViewStore.getState().remember({ kind: "chat", threadRef });
}

/** Drops tools whose surface is gone, and marks the others in columns as their surfaces are now. */
const withSurfaces = (layouts: PaneLayouts): PaneLayouts => {
  const tools = [...allPaneTabs(layouts), ...columnTools(layouts)].filter(
    (tab): tab is ToolTab => tab.kind === "tool" && readToolSurface(tab) === null,
  );
  return columnPlaces(layouts).reduce(
    (all, { windowId, chatRef, entry, tab }) => {
      const surface = isToolTab(entry) && tab.kind === "tool" ? readToolSurface(tab) : null;
      const column = surface && readChatPages(all, windowId, chatRef);
      if (!surface || !column || tab.kind !== "tool") return all;
      const marked = toolColumnTab(chatRef, tab, isPreviewSurface(surface));
      return isToolTab(entry) && marked.preview === entry.preview
        ? all
        : setChatPages(all, windowId, chatRef, markColumnTool(column, marked));
    },
    closeTools(layouts, tools),
  );
};

/** Settles tabs with the surfaces there are, as after another layout, a window or a workspace. */
export const settleTools = () => updatePaneLayouts(withSurfaces);

/** Puts a closed tab back in its window, with what stood beside it. */
function reopenTabIn(layouts: PaneLayouts, place: ClosedPaneTab): PaneLayouts {
  const { tab, column } = place;
  const windowId = paneWindowId(place.paneId);
  const opened = setWindowPaneLayout(
    layouts,
    windowId,
    reopenPaneTab(windowPaneLayout(layouts, windowId), place, chatPaneGridSize(windowId)),
  );
  const threadRef = isChatTab(tab) ? paneTabThreadRef(tab) : null;
  if (!threadRef || !column || readChatPages(opened, windowId, threadRef)) return opened;
  // A tool of it can have opened in another place since.
  const left = keepColumnTabs(column, (entry) => {
    const own = columnPaneTab(threadRef, entry);
    return !isToolTab(entry) || findTabPlace(opened, own, windowId) === undefined;
  });
  return withSurfaces(setChatPages(opened, windowId, threadRef, left));
}

/** Puts a reopened tool back beside its chat. Without that chat it stays where it opened. */
function putToolBackBesideChat(tab: ToolTab, { windowId, chatRef, index }: ClosedColumnTool) {
  const chat = threadChatTarget(chatRef);
  updatePaneLayouts(() => {
    const layouts = currentPaneLayouts();
    return findPaneTabWindow(layouts, chat, windowId) === undefined
      ? layouts
      : openBesideChat(layouts, { chat, threadRef: chatRef }, tab, windowId, {
          mode: "pinned",
          index,
        });
  });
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
  const columnPlace = closedColumnTools.get(closedKey);
  closedPlaces.delete(closedKey);
  closedColumnTools.delete(closedKey);
  if (columnPlace && !isChatTab(tab)) putToolBackBesideChat(tab, columnPlace);
  const layouts = currentPaneLayouts();
  const inUse = paneWindowInUse();
  const windowId = [
    place && paneWindowId(place.paneId),
    findTabPlace(layouts, tab, inUse),
    inUse,
  ].find((id) => id !== undefined && paneWindowIds(layouts).includes(id))!;
  if (place) {
    updatePaneLayouts(() => {
      const own = findPaneTabWindow(layouts, tab, windowId);
      const others = own === undefined ? layouts : closePaneTabIn(layouts, tab, [own]);
      return reopenTabIn(others, { ...place, tab });
    });
  }
  if (windowId === MAIN_PANE_WINDOW) return paneTabLocation(tab)?.state ?? {};
  if (isChatTab(tab)) openChatTarget(tab, "route", windowId);
  void showPaneTab(router, tab, { windowId });
  return null;
}

/** Whether the window in use, or another of its space, has the thread's chat open. */
export function isChatOpenInPanes(threadRef: ScopedThreadRef) {
  return findChatWindow(threadChatTarget(threadRef), paneWindowInUse()) !== undefined;
}

/**
 * Whether the URL names a chat that is not the one in use: one that was closed or is small, which
 * stays there while the main window's group shows none, or one behind the tab with every scheduled task.
 */
export function isRouteChatAside(target: ThreadRouteTarget) {
  if (isListInFront(MAIN_PANE_WINDOW, "scheduled-task-list")) return true;
  const { layout } = useChatPaneStore.getState();
  const chat = resolvedChatTarget(target);
  const owner = findChatPane(layout, chat);
  return (
    focusedChatPane(layout)?.activeTabKey === null &&
    (owner === undefined || isSmallTab(owner, chatTabKey(chat)))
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
    findPaneTabWindow(currentPaneLayouts(), resolvedChatTarget(target), windowId) !== undefined ||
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
      isOnlyOpenTab(pane, chatTabKey(target)) ||
      !canAddChatPane(layout, pane.id, "right", chatPaneGridSize(windowId)),
    run: () => dropChatPaneTab(target, { paneId: pane.id, direction: "right" }),
  };
}

/**
 * Keeps a previewed tab open, wherever it stands: the one way to. A tool's surface says that it is
 * a preview, and its group or column follows that.
 */
export function keepChatPaneTab(target: PaneTab, from = paneWindowInUse()) {
  if (!isChatTab(target)) {
    const page = findColumnPage(target, from);
    if (page) updateChatPages(target.threadRef, from, (column) => keepColumnPage(column, page.id));
    const surface = readToolSurface(target);
    if (surface?.kind === "file")
      useRightPanelStore.getState().keepFile(target.threadRef, surface.relativePath);
    if (surface?.kind === "update-page")
      useRightPanelStore.getState().updateUpdatePage(target.threadRef, surface.id, { keep: true });
    return;
  }
  const chat = resolvedChatTarget(target);
  const windowId = findPaneTabWindow(currentPaneLayouts(), chat, from);
  if (windowId !== undefined)
    updateChatPaneLayout((layout) => pinChatTab(reconciled(layout), chat), windowId);
  const place = findSideChatColumn(currentPaneLayouts(), chat, from);
  if (place)
    updateChatPages(place.chat.threadRef, place.windowId, (column) =>
      keepColumnPage(column, sideChatTabId(place.threadRef.threadId)),
    );
}

function sideChatParent(target: ThreadRouteTarget) {
  if (target.kind !== "server") return null;
  const lineage = readThreadShell(target.threadRef)?.lineage;
  if (!lineage?.sideChat || !lineage.parentThreadId) return null;
  return {
    kind: "server" as const,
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

/** Whether a side chat only waits as an icon, which opens beside its chat again. */
function isSideChatIcon(layouts: PaneLayouts, target: ThreadRouteTarget, from: number) {
  const windowId = findPaneTabWindow(layouts, target, from);
  const pane =
    windowId === undefined ? undefined : findChatPane(windowPaneLayout(layouts, windowId), target);
  if (!pane || !isSmallTab(pane, chatTabKey(target))) return false;
  const parent = sideChatParent(target);
  return parent !== null && getClientSettings().updatePageClick === "chat" && !isChatGone(parent);
}

const readySideChatIcon = (target: ThreadRouteTarget, from: number) => {
  if (target.kind === "server" && isSideChatIcon(currentPaneLayouts(), target, from))
    leaveSidePages(target.threadRef, from);
};

/** Keeps the previewed side chats that wait for the user, or hold what they wrote, from the next preview. */
const keepSideChatsInUse = (layouts: PaneLayouts): PaneLayouts =>
  keepChatPages(
    columnSideChats(layouts).reduce((all, { chat, threadRef, windowId }) => {
      const column = readChatPages(all, windowId, chat.threadRef);
      const id = sideChatTabId(threadRef.threadId);
      return column?.previewId === id &&
        (isTabWaiting({ kind: "server", threadRef }) ||
          composerDraftHasUserContent(useComposerDraftStore.getState().getComposerDraft(threadRef)))
        ? setChatPages(all, windowId, chat.threadRef, keepColumnPage(column, id))
        : all;
    }, layouts),
  );

/**
 * Opens a chat for the window `from`, or puts it in front where its space has it. A side chat
 * stands beside its chat, unless the setting asks for a tab.
 */
export function openChatIn(
  before: PaneLayouts,
  target: ThreadRouteTarget,
  mode: "preview" | "pinned" | "route",
  from: number,
): PaneLayouts {
  const layouts = mode === "preview" ? keepSideChatsInUse(before) : before;
  const own = isSideChatIcon(layouts, target, from)
    ? undefined
    : findPaneTabWindow(layouts, target, from);
  const beside = own === undefined ? findSideChatColumn(layouts, target, from) : undefined;
  // Until its thread has loaded, a saved place says whose side chat it is.
  const parent =
    beside && readThreadShell(beside.threadRef) === null ? beside.chat : sideChatParent(target);
  if (
    target.kind === "server" &&
    own === undefined &&
    parent &&
    (beside || (getClientSettings().updatePageClick === "chat" && !isChatGone(parent)))
  ) {
    askedSideChat = null;
    return openBesideChat(layouts, { chat: parent, threadRef: parent.threadRef }, target, from, {
      mode,
    });
  }
  const windowId = own ?? from;
  const opened = setWindowPaneLayout(
    layouts,
    windowId,
    openChatPaneTarget(windowPaneLayout(layouts, windowId), target, mode),
  );
  return target.kind === "server" ? putChatInFront(opened, windowId, target.threadRef) : opened;
}

const openChatTarget = (
  target: ThreadRouteTarget,
  mode: "preview" | "pinned" | "route",
  from: number,
) => {
  readySideChatIcon(target, from);
  updatePaneLayouts(() => openChatIn(currentPaneLayouts(), target, mode, from));
};

function openChatPaneTarget(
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
    openChatTarget(target, mode, windowId);
    return showPaneTab(router, target, { windowId });
  }
  if (showTabInOtherWindow(router, target)) return Promise.resolve();
  openChatTarget(target, mode, MAIN_PANE_WINDOW);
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
  const beside = findSideChatColumn(currentPaneLayouts(), target, windowId);
  if (beside) {
    const pane = findChatPane(currentChatPaneLayout(beside.windowId), beside.chat)!;
    dropColumnPage(target, beside.windowId, { paneId: pane.id, direction: "right" });
    return true;
  }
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
  if (!isChatTab(resolved) && findTabPlace(layouts, resolved, windowId) === undefined) return;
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
      : {
          ...drop,
          index: storedTabIndex(
            pane.tabs,
            readTabFront(pane.id),
            drop.index,
            readWithoutTab(pane.id),
          ),
        };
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

const drawerTerminalId = (tab: ToolTab) =>
  tab.surfaceId.startsWith("terminal:") ? tab.surfaceId.slice("terminal:".length) : null;

/**
 * Makes a terminal of a bar a tab of `paneId`, where the same shell goes on. The tab is ready to
 * be moved from there to where the user wants it.
 */
function takeTerminalFromBar({ threadRef, surfaceId }: ToolTab, paneId: number) {
  const terminalId = drawerTerminalId({ kind: "tool", threadRef, surfaceId });
  if (terminalId === null) return;
  const { terminalUiStateByThreadKey, closeTerminal } = useTerminalUiStateStore.getState();
  const places = placesOfOwner(terminalUiStateByThreadKey, threadRef).filter(
    (place) => place.terminalId === terminalId,
  );
  const cwd = isMachineTerminals(threadRef)
    ? places
        .map(({ drawerRef, id }) => readDrawer(drawerRef).owners?.[id]?.cwd)
        .find((folder) => folder !== undefined)
    : undefined;
  openInPane(paneId, threadRef, () =>
    useRightPanelStore.getState().openTerminal(threadRef, terminalId, cwd),
  );
  for (const { drawerRef, id } of places) closeTerminal(drawerRef, id);
  focusTerminal(threadRef, terminalId);
}

/** Puts a terminal of a bar where it was dropped, as a tab. */
export function dropDrawerTerminal(tab: ToolTab, drop: ChatPaneDrop) {
  if (!hasRoomForDrop(tab, drop)) {
    reportSplitUnavailable();
    return;
  }
  takeTerminalFromBar(tab, drop.paneId);
  dropChatPaneTab(tab, drop);
}

/** Gives a terminal of a bar a window of its own. */
export function moveDrawerTerminalToNewWindow(
  tab: ToolTab,
  at: { readonly x: number; readonly y: number } | null = null,
) {
  const paneId = paneIdInUse();
  if (paneId === null) return;
  takeTerminalFromBar(tab, paneId);
  moveTabToNewWindow(tab, at);
}

/** Whether a tab is a terminal, which every window's bar takes. */
export const canMoveToTerminalBar = (tab: PaneTab): tab is ToolTab =>
  !isChatTab(tab) && readToolSurface(tab)?.kind === "terminal";

const barPlacesOf = (tab: ToolTab) =>
  placesOfOwner(
    useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
    tab.threadRef,
  ).filter(({ terminalId }) => terminalId === drawerTerminalId(tab));

/** Whether a window's bar takes a dragged terminal: a tab, or one of another window's bar. */
export function takesTerminal(windowId: number, tab: ToolTab): boolean {
  if (canMoveToTerminalBar(tab)) return true;
  const barKey = scopedThreadKey(windowTerminalBar(windowId));
  const places = barPlacesOf(tab);
  return (
    places.length > 0 && places.every(({ drawerRef }) => scopedThreadKey(drawerRef) !== barKey)
  );
}

/**
 * Puts a terminal in the bar of a window: a tab with what it is split into, or one of another
 * window's bar. Without a window named it is the one that shows the terminal's chat, else the one
 * the tab is in.
 */
export function moveTerminalToBar(tab: ToolTab, into?: number) {
  const { threadRef } = tab;
  const surface = readToolSurface(tab);
  const layouts = currentPaneLayouts();
  const from = findPaneTabWindow(layouts, tab, paneWindowInUse()) ?? paneWindowInUse();
  const windowId =
    into ??
    terminalWindow(threadRef, hasWindowToItself(tab) ? paneWindowHome(layouts, from) : from);
  const barRef = windowTerminalBar(windowId);
  if (surface?.kind === "terminal") {
    const split = surface.splitDirection === "vertical" ? "splitTerminalVertical" : "splitTerminal";
    const folder =
      isMachineTerminals(threadRef) && surface.cwd !== undefined ? { cwd: surface.cwd } : {};
    const placed = surface.terminalIds.map((terminalId, index) =>
      placeInDrawer(
        barRef,
        { threadRef, terminalId },
        { how: index === 0 ? "newTerminal" : split, ...folder },
      ),
    );
    const active = placed[surface.terminalIds.indexOf(surface.activeTerminalId)];
    if (active !== undefined) useTerminalUiStateStore.getState().setActiveTerminal(barRef, active);
  } else {
    const [place] = barPlacesOf(tab);
    if (place === undefined) return;
    const { cwd, worktreePath } = readDrawer(place.drawerRef).owners?.[place.id] ?? {};
    placeInDrawer(
      barRef,
      { threadRef, terminalId: place.terminalId },
      {
        ...(cwd === undefined ? {} : { cwd }),
        ...(worktreePath === undefined ? {} : { worktreePath }),
      },
    );
  }
  // What opens next opens in the window in use, and one it was alone in closes behind it.
  if (windowId !== paneWindowInUse()) continueInPaneWindow(windowId);
  if (surface) useRightPanelStore.getState().closeSurface(threadRef, surface.id);
  focusActiveDrawerTerminal(barRef);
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
  const from = findTabPlace(currentPaneLayouts(), tab, inUse);
  if (!isChatTab(tab) && from === undefined) return;
  if (hasWindowToItself(tab)) {
    if (at) paneWindowView(from!)?.moveTo(at.x, at.y);
    revealPaneWindow(from!);
    return;
  }
  // A window opens with a tab the user chose to have there, so it is no longer a preview.
  keepChatPaneTab(tab, inUse);
  const place = findTabPlace(currentPaneLayouts(), tab, inUse);
  updatePaneLayouts(() => openPaneWindow(currentPaneLayouts(), tab, at, place ?? inUse));
  if (place === MAIN_PANE_WINDOW && mainRouter) void followPaneFocus(mainRouter, { replace: true });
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
  // A tool can have closed while the workspace was.
  updatePaneLayouts((layouts) => withSurfaces(openWorkspaceWindows(layouts, workspaceId)));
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
  const layouts = currentPaneLayouts();
  const windowIds = [paneWindowInUse(), ...paneWindowIds(layouts)].flatMap(
    (id) => findTabPlace(layouts, target, id) ?? [],
  );
  const windowId = windowIds[0];
  if (windowId === undefined || windowId === MAIN_PANE_WINDOW) return false;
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
  const inUse = (pane: ChatPane) => paneTabInUse(currentPaneLayouts(), pane);
  const active = focused && inUse(focused);
  const place = active && !isChatTab(active) && paneTabLocation(active, next);
  if (place) {
    await router.navigate({ ...place, replace: true });
    return router.history.location.state.chatPaneFocus === chatTabKey(active);
  }
  if (stay && focused && !active) return true;
  const panes = chatPanes(next.root);
  for (const pane of focused ? [focused, ...panes.filter((pane) => pane !== focused)] : panes) {
    for (const tab of [
      inUse(pane),
      ...pane.tabs.filter((tab) => {
        const key = chatTabKey(tab);
        return key !== pane.activeTabKey && !isSmallTab(pane, key);
      }),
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

/**
 * Closes chats the user is not looking at any more, keeping their places. One that waits for the
 * user becomes small instead, unless the user is `done` with it.
 */
function closeHiddenChats(paneId: number, tabs: ReadonlyArray<PaneTab>, done = false) {
  const windowId = paneWindowId(paneId);
  for (const tab of tabs) {
    if (!isChatTab(tab)) continue;
    if (!done && isTabWaiting(resolvedChatTarget(tab))) {
      updateChatPaneLayout(
        () =>
          shrinkPaneTab(
            currentChatPaneLayout(windowId),
            paneId,
            chatTabKey(resolvedChatTarget(tab)),
          ),
        windowId,
      );
      continue;
    }
    leaveWaitingSideChats(resolvedChatTarget(tab), windowId);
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
  if (!(await confirmToolTabsClose(tabs, paneWindowId(paneId)))) return;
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
  if (!asked || !(await confirmToolTabsClose(asked.tabs, windowId))) return;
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

/** Closes every group of a window, and with the last one the window. Stops at a tab the user keeps. */
export async function closeWindowTabs(windowId: number) {
  if (!mainRouter) return;
  for (const pane of chatPanes(currentChatPaneLayout(windowId).root)) {
    await closeChatPane(mainRouter, pane);
    const left = chatPanes(currentChatPaneLayout(windowId).root).find(({ id }) => id === pane.id);
    if (left && left.tabs.length > 0) return;
  }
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
  if (!owner) return closeSideChatIn(target, windowId);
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
  const tools = [...allPaneTabs(layouts), ...columnTools(layouts)].filter(
    (tab): tab is ToolTab => tab.kind === "tool" && scopedThreadKey(tab.threadRef) === key,
  );
  if (tools.length === 0) return;
  const next = closeTools(layouts, tools);
  updatePaneLayouts(() => next);
  if (next.layout !== layouts.layout && next.layout.focusedPaneId === layouts.layout.focusedPaneId)
    void followPaneFocus(router, { replace: true });
}

/** Closes small tabs whose chats wait for nothing any more. */
export function closeSmallTabs(paneId: number, keys: ReadonlyArray<string>) {
  updateChatPaneLayout(
    (layout) =>
      keys.reduce((next, key) => {
        const pane = chatPanes(next.root).find(({ id }) => id === paneId);
        return pane && isSmallTab(pane, key) ? removeChatTab(next, paneId, key) : next;
      }, layout),
    paneWindowId(paneId),
  );
}

/** Leaves a chat that waits for the user as an icon at the front of its row. */
async function shrinkChatTab(anyRouter: AnyRouter, pane: ChatPane, target: ThreadRouteTarget) {
  const router = mainRouter ?? anyRouter;
  const windowId = paneWindowId(pane.id);
  const isMain = windowId === MAIN_PANE_WINDOW;
  const key = chatTabKey(target);
  const layout = currentChatPaneLayout(windowId);
  const owner = findChatPane(layout, target);
  if (owner?.id !== pane.id || isSmallTab(owner, key)) return;
  const isInUse = key === owner.activeTabKey && pane.id === layout.focusedPaneId;
  if (
    isMain &&
    isInUse &&
    !(await navigateAfterClose(router, shrinkPaneTab(layout, pane.id, key), new Set([key]), true))
  )
    return;
  updateChatPaneLayout(
    () => shrinkPaneTab(currentChatPaneLayout(windowId), pane.id, key),
    windowId,
  );
  if (isMain) await followPaneFocus(router, { replace: true });
  if (isInUse) requestPaneFocus(windowId);
}

/** Closes a chat tab. One the user closed can be reopened; a missing thread's cannot. */
async function closeChatTab(
  anyRouter: AnyRouter,
  pane: ChatPane,
  target: ThreadRouteTarget,
  byUser = true,
) {
  const router = mainRouter ?? anyRouter;
  const windowId = paneWindowId(pane.id);
  const isMain = windowId === MAIN_PANE_WINDOW;
  const key = chatTabKey(resolvedChatTarget(target));
  if (byUser) leaveWaitingSideChats(resolvedChatTarget(target), windowId);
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

/**
 * Closes a session's chat in every window, or only in `onlyWindow`, once the user is done with it.
 * Returns what puts its tabs back, or null without a tab.
 */
export async function closeThreadChat(
  router: AnyRouter,
  threadRef: ScopedThreadRef,
  onlyWindow?: number,
) {
  const target = threadChatTarget(threadRef);
  const key = chatTabKey(target);
  // A window's bar names it for good, while a later window can get the id of one that closed.
  const places: { readonly bar: string; readonly place: ClosedPaneTab }[] = [];
  for (const windowId of paneWindowIds(currentPaneLayouts())) {
    if (onlyWindow !== undefined && windowId !== onlyWindow) continue;
    const pane = findChatPane(currentChatPaneLayout(windowId), target);
    if (!pane) continue;
    const bar = paneWindowBar(currentPaneLayouts(), windowId);
    if (pane.activeTabKey === key) await closeChatTab(router, pane, target);
    else closeHiddenChats(pane.id, [target], true);
    const place = closedPlaces.get(key);
    if (place?.paneId === pane.id) places.push({ bar, place });
  }
  const columns = columnSideChats(currentPaneLayouts()).flatMap((entry) => {
    if (
      scopedThreadKey(entry.threadRef) !== scopedThreadKey(threadRef) ||
      (onlyWindow !== undefined && entry.windowId !== onlyWindow)
    )
      return [];
    const bar = paneWindowBar(currentPaneLayouts(), entry.windowId);
    const id = sideChatTabId(threadRef.threadId);
    const index = chatPagesIn(entry.windowId, entry.chat.threadRef)!.pages.findIndex(
      (tab) => columnTabId(tab) === id,
    );
    closeSideChatIn(target, entry.windowId);
    return [{ bar, index }];
  });
  if (places.length === 0 && columns.length === 0) return null;
  return async () => {
    for (const { bar, index } of columns) {
      const windowId = findBarWindow(currentPaneLayouts(), bar);
      if (windowId !== undefined) openSideChatInChat(threadRef, { windowId, index });
    }
    if (places.length > 0) await reopenThreadChat(router, threadRef, places);
  };
}

/** Puts a chat back in every place whose window is still open, and shows it in the one in use. */
async function reopenThreadChat(
  router: AnyRouter,
  threadRef: ScopedThreadRef,
  places: ReadonlyArray<{ readonly bar: string; readonly place: ClosedPaneTab }>,
) {
  const inUse = paneWindowInUse();
  const open = places.flatMap(({ bar, place }) =>
    findBarWindow(currentPaneLayouts(), bar) === paneWindowId(place.paneId) ? [place] : [],
  );
  const shown = open.find(({ paneId }) => paneWindowId(paneId) === inUse) ??
    open.at(-1) ?? {
      ...places.at(-1)!.place,
      paneId: currentChatPaneLayout(inUse).focusedPaneId ?? firstPaneId(inUse),
      beside: null,
    };
  for (const place of open) {
    if (place === shown) continue;
    const windowId = paneWindowId(place.paneId);
    updatePaneLayouts((layouts) =>
      findPaneTabWindow(layouts, place.tab, windowId) === undefined
        ? reopenTabIn(layouts, place)
        : layouts,
    );
  }
  const target = threadChatTarget(threadRef);
  const windowId = paneWindowId(shown.paneId);
  if (findPaneTabWindow(currentPaneLayouts(), target, windowId) !== undefined) return;
  closedPlaces.set(chatTabKey(target), shown);
  const state = restoreClosedTab(router, { kind: "chat", threadRef });
  if (state === null) return;
  await (mainRouter ?? router).navigate({ ...chatPaneRoute(target), state });
}

/**
 * Closes any tab as the user does, from its button or the close shortcut. A chat that waits for the
 * user only becomes small, unless its menu closes it `forGood`: then its row shows it again only once
 * it waits anew.
 */
export function closePaneTabByUser(
  router: AnyRouter,
  pane: ChatPane,
  tab: PaneTab,
  forGood = false,
) {
  if (isChatTab(tab)) {
    const target = resolvedChatTarget(tab);
    if (forGood && target.kind === "server") {
      const space = paneWindowSpace(currentPaneLayouts(), paneWindowId(pane.id));
      closeWaiting(space, scopedThreadKey(target.threadRef));
      leaveTabFront(chatTabKey(target));
    }
    if (!forGood && isTabWaiting(target)) void shrinkChatTab(router, pane, target);
    else void closeChatTab(router, pane, tab);
  } else toolTabClosers.get(chatTabKey(tab))?.close();
}
