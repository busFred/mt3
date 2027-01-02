import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { AuthPreviewOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUpdateRow } from "@t3tools/contracts/sessionUpdates";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import type { MouseEvent as ReactMouseEvent } from "react";

import { previewRuntimeTabId } from "../browser/previewRuntimeTabId";
import { useFileBrowserMenu } from "../browser/useFileBrowserMenu";
import {
  canMoveToTerminalBar,
  canMoveToNewWindow,
  closeChatPane,
  closeColumnTabs,
  closeOtherPaneTabs,
  columnChatOf,
  closePaneTabByUser,
  dropDrawerTerminal,
  hasRoomForDrop,
  keepChatPaneTab,
  moveDrawerTerminalToNewWindow,
  moveTabToMainWindow,
  moveTabToNewWindow,
  moveTerminalToBar,
  openInOwnTab,
  openInPane,
  openSideChatInChat,
  paneIdInUse,
  readTabToSide,
} from "../chatPaneActions";
import {
  type ChatPane,
  chatTabKey,
  columnPaneTab,
  MAIN_PANE_WINDOW,
  type PaneTab,
  paneWindowId,
  type ToolTab,
} from "../chatPaneLayout.logic";
import { contextMenuSourceOf } from "../contextMenuSource";
import {
  columnTabId,
  isPageTab,
  isPreviewTab,
  isSideChatTab,
  type PageColumn,
} from "../pageColumn.logic";
import { readLocalApi } from "../localApi";
import { isPreviewSupportedInRuntime, readThreadPreviewState } from "../previewStateStore";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useThreadActionMenu } from "../hooks/useThreadActionMenu";
import { useEnvironmentSupportsServerBrowser } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { sessionUpdateRowsAtom } from "../state/sessionUpdates";
import { holdTabRows, readShownTabs } from "../tabFront";
import { hasTab } from "../tabFront.logic";
import { useOwnerWindow } from "../lib/ownerWindow";
import { paneWindowIdOf, threadPopoutsSupported } from "../threadPopoutStore";
import type { ThreadRouteTarget } from "../threadRoutes";
import { copyWorkspaceFilePath } from "./chat/useRightPanelActions";
import { previewBridge } from "./preview/previewBridge";
import { previewTabIdOf, tabMuteMenuItem } from "./RightPanelTabs";
import { useAddBrowserTab } from "./toolTab/useAddBrowserTab";
import { useToolSurface } from "./toolTab/toolTabLabel";
import { isStatusPage } from "./statusPage/statusPageId";
import { useUpdatePageMenu } from "./updatePage/useUpdatePageMenu";
import { useToolThread } from "./toolTab/ToolTabView";

type TabMenuEntry = Omit<ContextMenuItem, "id" | "children"> & {
  readonly children?: ReadonlyArray<TabMenuEntry>;
  /** Not called for an entry that only opens its children. */
  readonly run: () => void;
};

type TabMenuEntries = ReadonlyArray<TabMenuEntry> | Promise<ReadonlyArray<TabMenuEntry>>;

/** Gives each entry its place as its id, and finds the entry of an id again. */
function menuOfEntries(entries: ReadonlyArray<TabMenuEntry>) {
  const byId = new Map<string, TabMenuEntry>();
  const itemsOf = (list: ReadonlyArray<TabMenuEntry>, prefix: string): ContextMenuItem[] =>
    list.map((entry, index) => {
      const id = `${prefix}${index}`;
      byId.set(id, entry);
      const { children, run: _run, ...item } = entry;
      return { ...item, id, ...(children ? { children: itemsOf(children, `${id}.`) } : {}) };
    });
  return { items: itemsOf(entries, ""), run: (id: string) => byId.get(id)?.run() };
}

const menuEntriesOf = <T extends string>(
  items: ReadonlyArray<ContextMenuItem<T>>,
  run: (id: T) => void,
): ReadonlyArray<TabMenuEntry> =>
  items.map(({ id, children, ...item }) => ({
    ...item,
    ...(children ? { children: menuEntriesOf(children, run) } : {}),
    run: () => run(id),
  }));

/** Opens a tab's menu: what its kind offers, then the ways to close it and the tabs around it. */
export function usePaneTabMenu(pane: ChatPane, tab: PaneTab) {
  const gt = useGT();
  const router = useRouter();
  return async (event: ReactMouseEvent, readOwn: () => TabMenuEntries) => {
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    if (!api) return;
    const position = { x: event.clientX, y: event.clientY };
    const source = contextMenuSourceOf(event);
    const all = await readOwn();
    // A page's Delete stands last, apart from the ways to close its tab.
    const isLast = (entry: TabMenuEntry) => tab.kind !== "server" && entry.destructive === true;
    const own = all.filter((entry) => !isLast(entry));
    const key = chatTabKey(tab);
    // As the row shows them: what stands to the right of a tab is what the user sees there.
    const shown = readShownTabs(pane);
    const isOther = (other: PaneTab) =>
      chatTabKey(other) !== key && hasTab(pane, chatTabKey(other));
    const others = shown.filter(isOther);
    const after = shown
      .slice(shown.findIndex((other) => chatTabKey(other) === key) + 1)
      .filter(isOther);
    const entries: ReadonlyArray<TabMenuEntry> = [
      ...(pane.previewTabKey === key
        ? [{ label: gt`Keep open`, run: () => keepChatPaneTab(tab) }]
        : []),
      ...own.map((entry, index) =>
        index === 0 && pane.previewTabKey === key && tab.kind === "server"
          ? { ...entry, separatorBefore: true }
          : entry,
      ),
      // A thread's own menu moves its chat to a window and back.
      ...(tab.kind !== "server" && canMoveToNewWindow(tab)
        ? [{ label: gt`Move to new window`, run: () => moveTabToNewWindow(tab) }]
        : []),
      ...(tab.kind === "server" || paneWindowId(pane.id) === MAIN_PANE_WINDOW
        ? []
        : [{ label: gt`Move to main window`, run: () => moveTabToMainWindow(tab) }]),
      {
        label: gt`Close`,
        separatorBefore: tab.kind === "server",
        run: () => closePaneTabByUser(router, pane, tab, true),
      },
      ...(hasTab(pane, key)
        ? [
            {
              label: gt`Close others`,
              disabled: others.length === 0,
              run: () => void closeOtherPaneTabs(router, pane.id, others, tab),
            },
            {
              label: gt`Close to the right`,
              disabled: after.length === 0,
              run: () => void closeOtherPaneTabs(router, pane.id, after, tab),
            },
            { label: gt`Close all in this group`, run: () => void closeChatPane(router, pane) },
          ]
        : []),
      ...all.filter(isLast),
    ];
    const menu = menuOfEntries(entries);
    const release = holdTabRows();
    const chosen = await api.contextMenu.show(menu.items, position, source).finally(release);
    if (chosen !== null) menu.run(chosen);
  };
}

/** What the menu of a page's tab is about; a Status page is in no list. */
const readPageRow = (threadRef: ScopedThreadRef, page: Pick<SessionUpdateRow, "id" | "name">) =>
  isStatusPage(page.id)
    ? page
    : appAtomRegistry
        .get(sessionUpdateRowsAtom(scopedThreadKey(threadRef)))
        .find(({ id }) => id === page.id);

/**
 * The menu of a tab beside its chat: what every page or side chat offers, then closing it and those
 * around it.
 */
export function useColumnPageMenu(
  threadRef: ScopedThreadRef,
  column: PageColumn,
  onRename: (id: string) => void,
) {
  const gt = useGT();
  const { pages } = column;
  const windowId = paneWindowIdOf(useOwnerWindow());
  const { readMenu } = useUpdatePageMenu(threadRef);
  const { readMenuOf } = useThreadActionMenu({
    threadRef: null,
    projectCwd: null,
    canShareWithGuest: false,
  });
  const readOwn = (pageId: string): ReadonlyArray<TabMenuEntry> => {
    const tab = pages.find((entry) => columnTabId(entry) === pageId);
    if (tab && isSideChatTab(tab)) {
      const sideChat = columnPaneTab(threadRef, tab);
      const menu = readMenuOf(sideChat.threadRef, { onStartRename: () => onRename(pageId) });
      return [
        { label: gt`Open in new tab`, run: () => openInOwnTab(sideChat, windowId) },
        ...(menu ? menuEntriesOf(menu.items, (id) => void menu.run(id)) : []),
      ];
    }
    const row = tab && isPageTab(tab) ? readPageRow(threadRef, tab) : undefined;
    const own = row && readMenu(row, "column");
    return own ? menuEntriesOf(own.items, own.run) : [];
  };
  const close = (ids: ReadonlyArray<string>, forGood = false) =>
    closeColumnTabs(threadRef, windowId, ids, forGood);
  /** What a tool offers in either place, after the ways out of the column. */
  const readToolEntries = async (
    tool: ToolTab,
    menuEntries: ReturnType<typeof useToolTabMenuEntries>,
  ): Promise<ReadonlyArray<TabMenuEntry>> => {
    const paneId = paneIdInUse(windowId);
    return [
      { label: gt`Open in new tab`, run: () => openInOwnTab(tool, windowId) },
      ...(canMoveToNewWindow(tool)
        ? [{ label: gt`Move to new window`, run: () => moveTabToNewWindow(tool) }]
        : []),
      ...(paneId === null ? [] : await menuEntries(paneId)),
    ];
  };
  return async (
    event: ReactMouseEvent,
    pageId: string,
    tool?: {
      readonly tab: ToolTab;
      readonly menuEntries: ReturnType<typeof useToolTabMenuEntries>;
    },
  ) => {
    event.preventDefault();
    event.stopPropagation();
    const position = { x: event.clientX, y: event.clientY };
    const source = contextMenuSourceOf(event);
    const all = tool ? await readToolEntries(tool.tab, tool.menuEntries) : readOwn(pageId);
    const entry = pages.find((other) => columnTabId(other) === pageId);
    const ids = pages.map(columnTabId);
    const others = ids.filter((id) => id !== pageId);
    const after = ids.slice(ids.indexOf(pageId) + 1);
    const menu = menuOfEntries([
      ...(entry && isPreviewTab(column, entry)
        ? [
            {
              label: gt`Keep open`,
              run: () => keepChatPaneTab(columnPaneTab(threadRef, entry), windowId),
            },
          ]
        : []),
      ...all.filter((entry) => entry.destructive !== true),
      { label: gt`Close`, separatorBefore: all.length > 0, run: () => close([pageId], true) },
      { label: gt`Close others`, disabled: others.length === 0, run: () => close(others) },
      { label: gt`Close to the right`, disabled: after.length === 0, run: () => close(after) },
      ...all.filter((entry) => entry.destructive === true),
    ]);
    const chosen = await readLocalApi()?.contextMenu.show(menu.items, position, source);
    if (chosen != null) menu.run(chosen);
  };
}

/** The menu of a terminal in a window's bar: the places it can go to, then closing it. */
export function useDrawerTerminalMenu(tab: ToolTab, onClose: (() => void) | null) {
  const gt = useGT();
  const view = useOwnerWindow();
  return async (event: ReactMouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const api = readLocalApi();
    const paneId = paneIdInUse(paneWindowIdOf(view));
    if (!api || paneId === null) return;
    const toSide = { paneId, direction: "right" } as const;
    const menu = menuOfEntries([
      {
        label: gt`Open to the side`,
        disabled: !hasRoomForDrop(tab, toSide),
        run: () => dropDrawerTerminal(tab, toSide),
      },
      ...(threadPopoutsSupported
        ? [{ label: gt`Move to new window`, run: () => moveDrawerTerminalToNewWindow(tab) }]
        : []),
      ...(onClose ? [{ label: gt`Close`, separatorBefore: true, run: onClose }] : []),
    ]);
    const chosen = await api.contextMenu.show(
      menu.items,
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (chosen !== null) menu.run(chosen);
  };
}

/** What a chat tab offers besides closing: its thread's own menu, or a draft's one entry. */
export function useChatTabMenuEntries(
  tab: ThreadRouteTarget,
  onRename: () => void,
  /** False for the icon of a session that waits without a tab. */
  ofOpenTab = true,
) {
  const gt = useGT();
  const windowId = paneWindowIdOf(useOwnerWindow());
  const { readMenuOf } = useThreadActionMenu({
    threadRef: null,
    projectCwd: null,
    canShareWithGuest: false,
  });
  return (): ReadonlyArray<TabMenuEntry> => {
    const menu =
      tab.kind === "server"
        ? readMenuOf(tab.threadRef, { onStartRename: onRename, ofOpenTab })
        : null;
    if (menu && tab.kind === "server")
      return [
        ...(columnChatOf(tab)
          ? [
              {
                label: gt`Back to its chat`,
                run: () => openSideChatInChat(tab.threadRef, { windowId }),
              },
            ]
          : []),
        ...menuEntriesOf(menu.items, (id) => void menu.run(id)),
      ];
    const toSide = readTabToSide(tab);
    return [
      {
        label: gt`Open to the side`,
        disabled: toSide?.disabled ?? true,
        run: () => toSide?.run(),
      },
    ];
  };
}

/** What a tool tab offers besides closing, by its kind. */
export function useToolTabMenuEntries(tab: ToolTab, onRename: () => void) {
  const gt = useGT();
  const m = useMessages();
  const { threadRef } = tab;
  const surface = useToolSurface(tab);
  const { workspaceRoot } = useToolThread(threadRef);
  const addBrowser = useAddBrowserTab(threadRef);
  const canOperatePreview = useEnvironmentScope(threadRef.environmentId, AuthPreviewOperateScope);
  const serverBrowser = useEnvironmentSupportsServerBrowser(threadRef.environmentId);
  const browserMenu = useFileBrowserMenu(threadRef.environmentId, threadRef);
  const { readMenu: readPageMenu } = useUpdatePageMenu(threadRef);
  /** `paneId` is the group it is in, or the one of the chat it stands beside. */
  return async (paneId: number): Promise<ReadonlyArray<TabMenuEntry>> => {
    switch (surface?.kind) {
      case "update-page": {
        const row = readPageRow(threadRef, { id: surface.pageId, name: surface.name });
        if (row === undefined) return [];
        const { items, run } = readPageMenu(row, "tab");
        return menuEntriesOf(items, run);
      }
      case "device":
        return [{ label: gt`Rename`, run: onRename }];
      case "file": {
        if (surface.attachment !== undefined) return [];
        const { relativePath } = surface;
        return [
          {
            label: gt`Copy path`,
            run: () => copyWorkspaceFilePath(workspaceRoot ?? null, relativePath, m),
          },
          ...(workspaceRoot
            ? menuEntriesOf(
                await browserMenu.readItems(relativePath),
                (id) => void browserMenu.run(id, workspaceRoot, relativePath),
              )
            : []),
        ];
      }
      case "preview": {
        const { sessions, desktopByTabId, serverEpoch } = readThreadPreviewState(threadRef);
        const tabId = previewTabIdOf(surface, sessions);
        const overlay = tabId === null ? null : (desktopByTabId[tabId] ?? null);
        const snapshot = tabId === null ? undefined : sessions[tabId];
        return [
          {
            label: gt`Duplicate`,
            disabled:
              snapshot === undefined ||
              !canOperatePreview ||
              !(isPreviewSupportedInRuntime() || serverBrowser),
            run: () => {
              if (snapshot) {
                openInPane(paneId, threadRef, () => addBrowser({ duplicateFrom: snapshot }));
              }
            },
          },
          {
            ...tabMuteMenuItem({ overlay, canResolveRuntimeTabId: true }, m),
            run: () => {
              if (tabId === null || overlay === null) return;
              void previewBridge
                ?.setAudioMuted(
                  previewRuntimeTabId(threadRef, serverEpoch, tabId),
                  !overlay.audioMuted,
                )
                .catch(() => undefined);
            },
          },
        ];
      }
      case "terminal":
        return canMoveToTerminalBar(tab)
          ? [{ label: gt`Move to the terminal bar`, run: () => moveTerminalToBar(tab) }]
          : [];
      default:
        return [];
    }
  };
}
