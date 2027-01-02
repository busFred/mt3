import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { AuthPreviewOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { THREAD_JUMP_KEYBINDING_COMMANDS } from "@t3tools/contracts/keybindings";
import { foldSearchText } from "@t3tools/shared/path";
import {
  type AnyRouter,
  type NavigateOptions,
  RouterContextProvider,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import {
  BotIcon,
  ChevronDownIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import {
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  Fragment,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import {
  chatPaneOwner,
  chatPaneProject,
  closeChatPane,
  closeColumnTabs,
  closeMissingChatTab,
  closeMissingToolTabs,
  closePaneTabByUser,
  columnChatOf,
  doubleClickPaneTab,
  findChatWindow,
  focusPane,
  focusShownTab,
  followPaneFocus,
  jumpToChatTab,
  openChatIn,
  openChatInWindow,
  isColumnInUse,
  openDraftToSide,
  putColumnBehind,
  openListTab,
  openToolInChat,
  ownerChatKeys,
  paneIdInUse,
  paneTabThreadRef,
  readToolSurface,
  registerToolTabCloser,
  requestPaneFocus,
  showPaneTab,
  showTabInOtherWindow,
  shownToolOf,
  showThreadChat,
  splitEmptyPane,
  takesSavedLayout,
  updateChatPages,
  windowThread,
} from "../chatPaneActions";
import {
  activeChatTab,
  allPaneTabs,
  canAddChatPane,
  chatPaneGeometry,
  chatPanes,
  chatTabKey,
  columnPlaces,
  columnSideChats,
  columnTools,
  findChatPane,
  focusChatPane,
  focusedChatPane,
  isChatTab,
  keepLastChatPane,
  lastFocusedChatTab,
  MAIN_PANE_WINDOW,
  openChatTab,
  openPaneTab,
  paneTabInUse,
  paneWindowId,
  paneWindowOwnerTab,
  paneWindowSpace,
  reconcilePromotedChatPanes,
  resizeChatPanes,
  resolvePromotedChatTarget,
  showBesideChat,
  showsSingleChatPane,
  readTabPages,
  setWindowPaneLayout,
  windowPaneLayout,
  type ChatPane,
  type ChatPaneLayout,
  type PaneTab,
  type ToolTab,
} from "../chatPaneLayout.logic";
import { updateChatPaneLayout, updatePaneLayouts, useChatPaneStore } from "../chatPaneStore";
import {
  ComposerHandleContext,
  useComposerHandleContext,
  type ComposerHandleRef,
} from "../composerHandleContext";
import { useComposerDraftStore, type DraftId } from "../composerDraftStore";
import { isCommandPaletteOpen } from "../commandPaletteBus";
import {
  registerCommandPaletteWindow,
  useCommandPalettePlace,
  useCommandPaletteStore,
} from "../commandPaletteStore";
import { useResizeDrag } from "../hooks/useResizeDrag";
import { useRightPanelSurfaceClose } from "../hooks/useRightPanelSurfaceClose";
import { getClientSettings, useClientSettings } from "../hooks/useSettings";
import { useStableCallback } from "../hooks/useStableCallback";
import { hasNoThread, isListTabs, listLinkOf } from "../listTabs";
import { isColumnCover } from "../columnCover";
import { isToolTab, setColumnBehind, shownSideChat, sideTabInUse } from "../pageColumn.logic";
import { APP_DISPLAY_NAME } from "../branding";
import { WorkspaceFrame } from "../workspaces/WorkspaceFrame";
import { WorkspaceWindowContext } from "../workspaces/windows";
import { showLinkedCitation } from "../lib/assistantCitationNavigation";
import { scrollStripByWheel } from "../lib/stripWheel";
import { fitWaitingTabs } from "../lib/keepTabInView";
import { observeResize } from "../lib/observeResize";
import { useOwnerWindow } from "../lib/ownerWindow";
import { cn } from "../lib/utils";
import { BrowserSurfacePlaceContext } from "../browser/browserSurfaceStore";
import { previewRuntimeTabId } from "../browser/previewRuntimeTabId";
import { shortcutLabelForCommand } from "../keybindings";
import { isTerminalCloseConfirmPending } from "../lib/terminalCloseConfirm";
import { getTerminalFocusOwner, preserveFocusOnPanePointer } from "../lib/terminalFocus";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { TerminalBarColumn } from "./terminal/WindowTerminalBar";
import { useThreadGone } from "./useThreadGone";
import { readThreadPreviewState, useThreadPreviewState } from "../previewStateStore";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { useShownTabs, useStuckTabCount, useStuckTabPlace } from "../tabFront";
import { hasTab, isIconTab } from "../tabFront.logic";
import {
  type CommandHandlers,
  dispatchMenuAction,
  isInsideKeybindingCapture,
  registerCommands,
  registerMenuAction,
} from "../shortcuts/dispatcher";
import { readProject, readThreadShell, useProject, useQuietThreadShell } from "../state/entities";
import { useProjectIconFallbacks } from "../state/projects";
import { useUiStateStore } from "../uiStateStore";
import { previewEnvironment } from "../state/preview";
import { primaryServerKeybindingsAtom } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { useUnlistedThread } from "../state/unlistedThread";
import { environmentThreadShells } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { revealPaneWindow } from "../threadPopoutStore";
import { resolveThreadRouteTarget, setRouterThread, type ThreadRouteTarget } from "../threadRoutes";
import { ensurePierreIconSprite } from "../pierre-icons";
import { startPaneWindows } from "../paneWindows";
import type { AppRouter } from "../router";
import { adoptSavedPanels, writeShownTabs } from "../toolTabBridge";
import { recallCheckoutIsRepo } from "./ChatView.logic";
import {
  ChatPaneSlots,
  EMPTY_CHAT_PANE_ATOM,
  ChatPaneTabsSlot,
  ChatPaneTitleBar,
  titleBarStripStyle,
} from "./ChatPaneTitleBar";
import { addBrowserSurface } from "./preview/addBrowserSurface";
import {
  floatPanelSurfaceOnClose,
  panelBrowserTabId,
  panelSurfaceMiniPlayerSource,
} from "./preview/agentOpenedPreviews";
import { subscribePreviewAction } from "./preview/previewActionBus";
import {
  DeviceTabNameInput,
  previewTabIdOf,
  TabAudioButton,
  tabAudioState,
} from "./RightPanelTabs";
import { ToolLauncherBody, ToolLauncherMenu } from "./toolTab/ToolLauncher";
import {
  ToolTabIcon,
  useTerminalTabLabels,
  useToolSurface,
  useToolTabTitle,
} from "./toolTab/toolTabLabel";
import { ToolTabView, useToolThread } from "./toolTab/ToolTabView";
import { useUnsavedFileSurfaces } from "./toolTab/threadSurfaceState";
import { installChatRouteCommands } from "../shortcuts/chatRouteCommands";
import { installWindowPaletteCommands } from "../shortcuts/commandPaletteCommands";
import { isRightPanelShortcutBlockedByContextMenu } from "../shortcuts/rightPanelShortcuts";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "./chat/composerFocusRedirect";
import { preventMiddleButtonDefault, TabFrame, TabList, TabTitle } from "./TabFrame";
import { ThreadRouteView } from "./ThreadRouteView";
import { registerOpenFavoriteEditorCommand } from "./chat/OpenInPickerShortcut";
import { startChatPaneTabDrag } from "./chat/threadContextDrag";
import { ThreadTitleInput } from "./ThreadTitleInput";
import { useChatTabMenuEntries, usePaneTabMenu, useToolTabMenuEntries } from "./usePaneTabMenu";
import { Button } from "./ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSearchInput,
  MenuSeparator,
  MenuTrigger,
} from "./ui/menu";
import { Popover, PopoverPopup } from "./ui/popover";
import { usePortalContainer } from "./ui/portal-container";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { SidebarInset } from "./ui/sidebar";
import { ProjectFavicon } from "./ProjectFavicon";
import { resolveThreadLastVisitedAt } from "./Sidebar.logic";
import { resolveSidebarStatusDot, SidebarDottedIcon } from "./sidebar/SidebarStatusDot";
import { needsYouSurfaceClassName } from "./sidebar/needsYouSurface";
import { useHeldTabRows, useTabFront } from "./useTabFront";
import { useTabLongWait, useTabNeedsYou, WaitingTabMark } from "./WaitingTabs";

function usePaneTabTitle(target: PaneTab) {
  const gt = useGT();
  const toolTitle = useToolTabTitle(isChatTab(target) ? null : target);
  const ref = target.kind === "server" ? target.threadRef : null;
  const title = useAtomValue(
    ref ? environmentThreadShells.quietThreadShellAtom(ref) : EMPTY_CHAT_PANE_ATOM,
    (shell) => shell?.title,
  );
  const unlisted = useUnlistedThread(ref);
  if (!isChatTab(target)) return toolTitle;
  return title ?? unlisted?.title ?? (target.kind === "draft" ? gt`New thread` : gt`Thread`);
}

function PaneTabIcon({ tab }: { tab: PaneTab }) {
  return isChatTab(tab) ? <ChatTabIcon tab={tab} /> : <ToolTabIcon tab={tab} />;
}

function ChatTabIcon({ tab }: { tab: ThreadRouteTarget }) {
  const ref = tab.kind === "server" ? tab.threadRef : null;
  const shell = useQuietThreadShell(ref);
  const draft = useComposerDraftStore((store) =>
    tab.kind === "draft" ? store.getDraftSession(tab.draftId) : null,
  );
  const unlisted = useUnlistedThread(ref);
  const environmentId = ref?.environmentId ?? draft?.environmentId;
  const projectId = (shell ?? draft ?? unlisted)?.projectId;
  const project = useProject(
    environmentId && projectId ? scopeProjectRef(environmentId, projectId) : null,
  );
  const grouping = useClientSettings(selectProjectGroupingSettings);
  const fallbacks = useProjectIconFallbacks(project, grouping);
  if (shell?.lineage.sideChat) return <MessageSquareIcon aria-hidden className="size-3.5" />;
  if (shell?.lineage.relationshipToParent === "subagent")
    return <BotIcon aria-hidden className="size-3.5" />;
  if (project === null) return <MessagesSquareIcon aria-hidden className="size-3.5" />;
  return <ProjectFavicon project={project} fallbackProjects={fallbacks} className="size-3.5" />;
}

function RecentTabOption({
  tab,
  selected,
  onSelect,
}: {
  tab: PaneTab;
  selected: boolean;
  onSelect: () => void;
}) {
  const title = usePaneTabTitle(tab);
  const needsYou = useTabNeedsYou(tab);
  const longWait = useTabLongWait(tab);
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      ref={selected ? (node) => node?.scrollIntoView({ block: "nearest" }) : undefined}
      onClick={onSelect}
      className={cn(
        "relative flex w-full cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted aria-selected:bg-accent aria-selected:text-accent-foreground",
        needsYou && needsYouSurfaceClassName(false, "row", longWait),
      )}
    >
      <PaneTabIcon tab={tab} />
      <span className="truncate">{title}</span>
    </button>
  );
}

function RecentTabAnnouncement({ tab }: { tab: PaneTab }) {
  const title = usePaneTabTitle(tab);
  return <>{title}</>;
}

function ChatPaneTabSwitcher({
  pane,
  tabs,
  enabled,
}: {
  pane: ChatPane;
  /** In the order their row shows. */
  tabs: readonly PaneTab[];
  enabled: boolean;
}) {
  const gt = useGT();
  const router = useRouter();
  const view = useOwnerWindow();
  const anchor = useRef<HTMLSpanElement>(null);
  const history = useRef<PaneTab[]>([]);
  const [picker, setPicker] = useState<{ tabs: PaneTab[]; index: number } | null>(null);
  useHeldTabRows(picker !== null);
  // Keyup can arrive before React commits the first picker render.
  const pending = useRef<PaneTab | null>(null);
  const finish = useStableCallback((tab: PaneTab | null) => {
    if (pending.current) {
      pending.current = null;
      setPicker(null);
    }
    if (tab) void showPaneTab(router, tab, { windowId: paneWindowId(pane.id) });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks pane activations and owns the focused pane's keyboard scope until focus or tabs change
  useLayoutEffect(() => {
    const active = activeChatTab(pane);
    if (active === null) {
      history.current = [];
      return;
    }
    const remaining = new Map(tabs.map((tab) => [chatTabKey(tab), tab]));
    const recent = [active];
    remaining.delete(chatTabKey(active));
    for (const tab of history.current) {
      const key = chatTabKey(tab);
      const current = remaining.get(key);
      if (current) recent.push(current);
      remaining.delete(key);
    }
    recent.push(...remaining.values());
    history.current = recent;
    if (!enabled || tabs.length < 2) return;
    const cycle = (mru: boolean, direction: 1 | -1) => (event: KeyboardEvent) => {
      if (isCommandPaletteOpen(view)) return false;
      event.preventDefault();
      event.stopPropagation();
      const order = mru ? recent : tabs;
      const current = mru ? (pending.current ?? active) : active;
      const index = (order.indexOf(current) + direction + order.length) % order.length;
      const tab = order[index]!;
      if (!mru || !event.ctrlKey) finish(tab);
      else {
        pending.current = tab;
        setPicker({ tabs: recent, index });
      }
    };
    const unregister = registerCommands(
      {
        "chatPane.nextRecentTab": cycle(true, 1),
        "chatPane.previousRecentTab": cycle(true, -1),
        "chatPane.nextTab": cycle(false, 1),
        "chatPane.previousTab": cycle(false, -1),
      },
      {
        view,
        capture: true,
        context: () => ({ vscodeLayout: true }),
        onKeyDown: (event) => {
          if (!pending.current || event.key !== "Escape") return false;
          event.preventDefault();
          event.stopPropagation();
          finish(null);
        },
      },
    );
    const release = (event: KeyboardEvent) => {
      if (event.key === "Control" && !event.ctrlKey && pending.current) finish(pending.current);
    };
    const cancel = () => finish(null);
    view.addEventListener("keyup", release, true);
    view.addEventListener("blur", cancel);
    return () => {
      unregister();
      view.removeEventListener("keyup", release, true);
      view.removeEventListener("blur", cancel);
      cancel();
    };
  }, [enabled, finish, pane, tabs, view]);

  return (
    <>
      <span ref={anchor} className="absolute start-1/2 top-9 size-px" />
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {picker ? <RecentTabAnnouncement tab={picker.tabs[picker.index]!} /> : null}
      </span>
      {picker ? (
        <Popover
          open
          onOpenChange={(open) => {
            if (!open) finish(null);
          }}
        >
          <PopoverPopup
            anchor={anchor}
            width="md"
            padding="none"
            initialFocus={false}
            finalFocus={false}
          >
            <div
              role="listbox"
              aria-label={gt`Recent tabs`}
              className="max-h-[90dvh] overflow-y-auto p-1"
            >
              {picker.tabs.map((tab, index) => (
                <RecentTabOption
                  key={chatTabKey(tab)}
                  tab={tab}
                  selected={picker.index === index}
                  onSelect={() => finish(tab)}
                />
              ))}
            </div>
          </PopoverPopup>
        </Popover>
      ) : null}
    </>
  );
}

/** A chat tab's icon with its session's status. */
export function ChatTabStatusIcon({
  tab,
  name,
  children,
}: {
  tab: ThreadRouteTarget;
  /** The icon, where it is not the one of its tab in a group. */
  children?: ReactNode;
  /** For the hint of a tab that is only this icon. */
  name?: string | undefined;
}) {
  const gt = useGT();
  const ref = tab.kind === "server" ? tab.threadRef : null;
  const status = useAtomValue(
    ref ? environmentThreadShells.threadShellAtom(ref) : EMPTY_CHAT_PANE_ATOM,
    (shell) => (shell ? resolveThreadListRowStatus(shell) : "ready"),
  );
  const localLastVisitedAt = useUiStateStore((state) =>
    ref ? state.threadLastVisitedAtById[scopedThreadKey(ref)] : undefined,
  );
  const isUnread = useAtomValue(
    ref ? environmentThreadShells.threadShellAtom(ref) : EMPTY_CHAT_PANE_ATOM,
    (shell) =>
      shell !== null &&
      hasUnseenCompletion({
        ...shell,
        lastVisitedAt: resolveThreadLastVisitedAt(shell.lastVisitedAt, localLastVisitedAt),
      }),
  );
  const ownDot = useAtomValue(
    ref ? environmentThreadShells.threadShellAtom(ref) : EMPTY_CHAT_PANE_ATOM,
    (shell) => (shell ? resolveSidebarStatusDot(shell, isUnread) : null),
  );
  const needsYou = useTabNeedsYou(tab);
  const longWait = useTabLongWait(tab);
  const dot = needsYou ? (longWait ? "long-wait" : "attention") : ownDot;
  const statusLabel = {
    connecting: gt`Connecting`,
    reconnecting: gt`Reconnecting`,
    offline: gt`Offline`,
    approval: gt`Needs approval`,
    input: gt`Needs input`,
    action: gt`Needs you`,
    request: gt`Needs attention`,
    preparing: gt`Setting up`,
    working: gt({ context: "thread status" })`Working`,
    waiting: gt({ context: "thread status" })`Waiting`,
    failed: gt`Failed`,
    limited: gt`Rate limited`,
    ready: gt`Done`,
  }[status];
  const asksItself = ["approval", "input", "action", "request"].includes(status);
  const label = needsYou && !asksItself ? gt`A thread in its sections needs you` : statusLabel;
  return (
    <SharedTooltipTrigger
      render={
        <span
          className={cn(
            "relative inline-flex shrink-0",
            // The hint opens anywhere on the small tab.
            name !== undefined && "after:absolute after:-inset-2",
          )}
        />
      }
      label={
        name === undefined ? (
          label
        ) : (
          <div className="flex flex-col gap-0.5">
            <span>{name}</span>
            {dot ? <span className="text-muted-foreground">{label}</span> : null}
          </div>
        )
      }
      side="bottom"
      disabled={dot === null && name === undefined}
    >
      <SidebarDottedIcon dot={dot} className="size-3.5">
        {children ?? <PaneTabIcon tab={tab} />}
      </SidebarDottedIcon>
      {dot ? <span className="sr-only">{label}</span> : null}
    </SharedTooltipTrigger>
  );
}

function ChatPaneTab({ pane, tab }: { pane: ChatPane; tab: ThreadRouteTarget }) {
  const router = useRouter();
  const title = usePaneTabTitle(tab);
  const ref = tab.kind === "server" ? tab.threadRef : null;
  const [renaming, setRenaming] = useState(false);
  const key = chatTabKey(tab);
  const menuEntries = useChatTabMenuEntries(tab, () => setRenaming(true), hasTab(pane, key));
  return (
    <PaneTabFrame
      pane={pane}
      tab={tab}
      title={title}
      onClose={() => closePaneTabByUser(router, pane, tab)}
      menuEntries={menuEntries}
      nameInput={
        renaming && ref ? (
          <ThreadTitleInput
            threadRef={ref}
            title={title}
            onDone={() => setRenaming(false)}
            className="mx-1 w-40"
          />
        ) : null
      }
    >
      <ChatTabStatusIcon tab={tab} name={isIconTab(pane, key) ? title : undefined} />
      <PaneTabTitle pane={pane} tab={tab} title={title} />
    </PaneTabFrame>
  );
}

function PaneTabTitle({ pane, tab, title }: { pane: ChatPane; tab: PaneTab; title: string }) {
  return <TabTitle isPreview={pane.previewTabKey === chatTabKey(tab)} title={title} />;
}

const cssVariables = (variables: Readonly<Record<`--${string}`, number>>) =>
  variables as CSSProperties;

/** A tab of a group, which can wait for the user or be small. */
function PaneTabFrame({
  pane,
  tab,
  title,
  menuEntries,
  nameInput = null,
  ...props
}: {
  pane: ChatPane;
  tab: PaneTab;
  menuEntries: Parameters<ReturnType<typeof usePaneTabMenu>>[1];
} & Pick<
  ComponentProps<typeof TabFrame>,
  "title" | "onClose" | "nameInput" | "mark" | "children"
>) {
  const router = useRouter();
  const openMenu = usePaneTabMenu(pane, tab);
  const selected = pane.activeTabKey === chatTabKey(tab);
  const needsYou = useTabNeedsYou(tab);
  const longWait = useTabLongWait(tab);
  const stuckPlace = useStuckTabPlace(pane, chatTabKey(tab));
  const isSmall = isIconTab(pane, chatTabKey(tab)) && nameInput === null;
  const isShrinkable = needsYou !== undefined && !selected && nameInput === null;
  return (
    <TabFrame
      {...props}
      title={title}
      selected={selected}
      nameInput={nameInput}
      needsYou={needsYou}
      onShow={() => void showPaneTab(router, tab, { windowId: paneWindowId(pane.id) })}
      onDoubleClick={() => doubleClickPaneTab(pane, tab)}
      onMenu={(event) => void openMenu(event, menuEntries)}
      onPointerDown={(event) => startChatPaneTabDrag(event, tab, title)}
      style={stuckPlace === -1 ? undefined : cssVariables({ "--stuck-place": stuckPlace })}
      className={cn(
        isShrinkable && "group-data-short/tabs:w-8 group-data-short/tabs:overflow-hidden",
        isSmall && "w-8 overflow-hidden",
        stuckPlace !== -1 &&
          "group-data-short/tabs:sticky group-data-short/tabs:start-[calc(var(--stuck-place)*2rem)] group-data-short/tabs:z-10",
        needsYou && needsYouSurfaceClassName(selected, "tab", longWait),
      )}
      closeClassName={cn(isShrinkable && "group-data-short/tabs:hidden", isSmall && "hidden")}
    />
  );
}

/** Where a tool tab belongs, when that is not the chat the user last used. */
function ToolTabOwner({ tab }: { tab: ToolTab }) {
  const gt = useGT();
  const { shell, project } = useToolThread(tab.threadRef);
  const surface = useToolSurface(tab);
  if (surface?.kind === "terminal" && surface.cwd !== undefined) return <>{surface.cwd}</>;
  const chat = shell?.title ?? gt`New thread`;
  return <>{project ? `${project.title} · ${chat}` : chat}</>;
}

/** What the tab of a tool is made of, in a group and beside its chat. While mounted, it can close. */
export function useToolTabParts({
  tab,
  isPreview,
  hintOwner,
}: {
  readonly tab: ToolTab;
  readonly isPreview: boolean;
  /** Whether its hint says which chat it is of. */
  readonly hintOwner: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const { threadRef } = tab;
  const title = usePaneTabTitle(tab);
  const surface = useToolSurface(tab);
  const { workspaceRoot } = useToolThread(threadRef);
  const { surfaceIds: unsaved } = useUnsavedFileSurfaces(threadRef.environmentId, workspaceRoot);
  const { closeSurface, closeConfirmed, terminalLabels } = useRightPanelSurfaceClose({
    threadRef,
    terminalLabelsById: useTerminalTabLabels(tab),
    inGroups: true,
  });
  const close = useStableCallback(() => {
    if (surface) closeSurface(surface);
  });
  const closeNow = useStableCallback(() => {
    if (surface) closeConfirmed([surface]);
  });
  const readTerminalLabels = useStableCallback(() => (surface ? terminalLabels([surface]) : []));
  const key = chatTabKey(tab);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lets shortcuts and other tabs' menus close this tab with its confirmations
  useLayoutEffect(
    () =>
      registerToolTabCloser(key, {
        close,
        closeConfirmed: closeNow,
        terminalLabels: readTerminalLabels,
      }),
    [close, closeNow, key, readTerminalLabels],
  );
  const [renaming, setRenaming] = useState(false);
  const menuEntries = useToolTabMenuEntries(tab, () => setRenaming(true));
  const previews = useThreadPreviewState(threadRef);
  const pageId = surface ? previewTabIdOf(surface, previews.sessions) : null;
  return {
    title,
    close,
    menuEntries,
    nameInput: renaming ? (
      <DeviceTabNameInput
        title={title}
        onFinish={(name) => {
          setRenaming(false);
          useRightPanelStore
            .getState()
            .renameDevice(
              threadRef,
              tab.surfaceId,
              name,
              m(msg({ context: "a simulator or emulator" })`Device`),
            );
        }}
      />
    ) : null,
    mark:
      pageId === null ? null : (
        <TabAudioButton
          title={title}
          audio={tabAudioState(previews.desktopByTabId[pageId] ?? null)}
          runtimeTabId={previewRuntimeTabId(threadRef, previews.serverEpoch, pageId)}
        />
      ),
    children: (
      <>
        <span className="relative inline-flex shrink-0">
          <ToolTabIcon tab={tab} />
          {unsaved.has(tab.surfaceId) ? (
            <span
              role="img"
              aria-label={gt`Unsaved changes`}
              className="absolute -end-0.5 -bottom-0.5 size-1.5 rounded-full bg-current"
            />
          ) : null}
        </span>
        <SharedTooltipTrigger
          render={<span className="flex min-w-0" />}
          side="bottom"
          label={
            <div className="flex flex-col gap-0.5">
              <span>{surface?.kind === "file" ? surface.relativePath : title}</span>
              {hintOwner && !isListTabs(threadRef) ? (
                <span className="text-muted-foreground">
                  <ToolTabOwner tab={tab} />
                </span>
              ) : null}
            </div>
          }
        >
          <TabTitle isPreview={isPreview} title={title} />
        </SharedTooltipTrigger>
      </>
    ),
  };
}

function ToolPaneTab({
  pane,
  tab,
  lastChatThreadKey,
}: {
  pane: ChatPane;
  tab: ToolTab;
  lastChatThreadKey: string | null;
}) {
  const gt = useGT();
  const { close, menuEntries, ...parts } = useToolTabParts({
    tab,
    isPreview: pane.previewTabKey === chatTabKey(tab),
    hintOwner: scopedThreadKey(tab.threadRef) !== lastChatThreadKey,
  });
  const windowId = paneWindowId(pane.id);
  const readEntries = async () => [
    // The page's own menu has this entry.
    ...(columnChatOf(tab) && readToolSurface(tab)?.kind !== "update-page"
      ? [{ label: gt`Back to its chat`, run: () => openToolInChat(tab, { windowId }) }]
      : []),
    ...(await menuEntries(pane.id)),
  ];
  return (
    <PaneTabFrame {...parts} pane={pane} tab={tab} onClose={close} menuEntries={readEntries} />
  );
}

/**
 * Closes a thread's tabs once it is deleted, or archived unless the settings keep those, and its
 * tools once it is hidden. The chat on screen leaves its route first, so it closes itself.
 */
function TabOwnerWatch({
  threadRef,
  hasTools,
  windowId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly hasTools: boolean;
  readonly windowId: number;
}) {
  const router = useRouter();
  // Its detail loads when its tab shows, not before.
  const closesArchived = useClientSettings((settings) => settings.closeTabOnArchive);
  const { missing, hidden } = useThreadGone(threadRef, hasTools, !closesArchived);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the tabs of a thread the server no longer has
  useEffect(() => {
    if (missing) closeMissingChatTab(router, { kind: "server", threadRef }, true, windowId);
    else if (hidden) closeMissingToolTabs(router, threadRef);
  }, [hidden, missing, router, threadRef, windowId]);
  return null;
}

function OtherPaneItem({ pane, tab }: { pane: ChatPane; tab: PaneTab | null }) {
  const gt = useGT();
  const router = useRouter();
  return (
    <MenuItem
      onClick={() => {
        void focusPane(router, pane.id);
        requestPaneFocus(paneWindowId(pane.id));
      }}
    >
      {tab ? <RecentTabAnnouncement tab={tab} /> : gt`Empty group`}
    </MenuItem>
  );
}

/** The tabs of the groups that have no room now, beside the shown group's own. */
function OtherPaneTabs({ panes, before }: { panes: readonly ChatPane[]; before: boolean }) {
  const gt = useGT();
  return panes.map((pane) => {
    if (pane.tabs.length === 0) return null;
    const line = <span aria-hidden className="mx-1 my-1.5 w-px shrink-0 bg-border" />;
    return (
      <Fragment key={pane.id}>
        {before ? null : line}
        <div
          role="group"
          aria-label={gt`Another group`}
          className="flex shrink-0 items-stretch gap-0.5"
        >
          <OtherPaneTabsInOrder pane={pane} />
        </div>
        {before ? line : null}
      </Fragment>
    );
  });
}

function OtherPaneTabsInOrder({ pane }: { pane: ChatPane }) {
  return useShownTabs(pane).map((tab) => (
    <OtherPaneTab key={chatTabKey(tab)} pane={pane} tab={tab} />
  ));
}

function OtherPaneTab({ pane, tab }: { pane: ChatPane; tab: PaneTab }) {
  const router = useRouter();
  const title = usePaneTabTitle(tab);
  const needsYou = useTabNeedsYou(tab);
  const longWait = useTabLongWait(tab);
  return (
    <button
      type="button"
      data-needs-you={needsYou}
      onClick={() => void showPaneTab(router, tab, { windowId: paneWindowId(pane.id) })}
      onPointerDown={(event) => startChatPaneTabDrag(event.nativeEvent, tab, title)}
      className={cn(
        "relative flex min-h-7 min-w-0 max-w-56 shrink-0 cursor-pointer select-none items-center gap-1.5 px-2 text-sm text-muted-foreground hover:bg-(--surface-raised) focus-visible:outline-2 focus-visible:outline-ring",
        needsYou && needsYouSurfaceClassName(false, "tab", longWait),
      )}
    >
      {isChatTab(tab) ? <ChatTabStatusIcon tab={tab} /> : <ToolTabIcon tab={tab} />}
      <span className="truncate">{title}</span>
    </button>
  );
}

/** With more tabs than this, the group's menu has a field to find one. */
const TAB_FILTER_THRESHOLD = 8;

/** The group's tabs as menu rows, then its other entries. */
function GroupMenuItems({
  pane,
  tabs,
  filterable,
  children,
}: {
  pane: ChatPane;
  tabs: readonly PaneTab[];
  filterable: boolean;
  children: ReactNode;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const items = (
    <>
      {tabs.length === 0 ? null : (
        <MenuGroup>
          <MenuGroupLabel>{gt`Open tabs`}</MenuGroupLabel>
          <MenuRadioGroup value={pane.activeTabKey}>
            {tabs.map((tab) => (
              <GroupMenuTab key={chatTabKey(tab)} pane={pane} tab={tab} query={query} />
            ))}
            <p className="hidden px-2 py-1 text-sm text-muted-foreground only:block">
              {gt`No matching tabs`}
            </p>
          </MenuRadioGroup>
        </MenuGroup>
      )}
      {query.trim() === "" ? (
        <>
          {tabs.length === 0 ? null : <MenuSeparator />}
          {children}
        </>
      ) : null}
    </>
  );
  if (!filterable) return items;
  return (
    <>
      <MenuSearchInput
        autoFocus
        render={<MenuPrimitive.Input />}
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing || query.trim() === "") return;
          const menu = event.currentTarget.closest('[data-slot="menu-popup"]');
          // An entry chosen with the arrow keys opens itself.
          if (menu?.querySelector('[role="menuitemradio"][data-highlighted]')) return;
          event.preventDefault();
          menu?.querySelector<HTMLElement>('[role="menuitemradio"]')?.click();
        }}
        placeholder={gt`Search tabs`}
        aria-label={gt`Search tabs`}
      />
      <MenuPrimitive.List>{items}</MenuPrimitive.List>
    </>
  );
}

function GroupMenuTab({ pane, tab, query }: { pane: ChatPane; tab: PaneTab; query: string }) {
  const gt = useGT();
  const router = useRouter();
  const title = usePaneTabTitle(tab);
  const needsYou = useTabNeedsYou(tab);
  const longWait = useTabLongWait(tab);
  const row = useRef<HTMLDivElement>(null);
  const needle = foldSearchText(query.trim());
  if (needle !== "" && !foldSearchText(title).includes(needle)) return null;
  const close = () => {
    // The menu hears no key once the entry with the focus is gone. It counts its entries, so the
    // focus goes to one before this.
    if (row.current?.contains(row.current.ownerDocument.activeElement)) {
      const before = row.current.previousElementSibling?.querySelector<HTMLElement>("[role]");
      (before ?? row.current.closest<HTMLElement>('[role="menu"]'))?.focus();
    }
    closePaneTabByUser(router, pane, tab);
  };
  return (
    <div
      ref={row}
      className={cn(
        "group/menu-tab relative",
        needsYou && needsYouSurfaceClassName(false, "row", longWait),
      )}
      onMouseDown={(event) => preventMiddleButtonDefault(event.nativeEvent)}
      onAuxClick={(event) => {
        if (event.button === 1) close();
      }}
    >
      <MenuRadioItem
        value={chatTabKey(tab)}
        closeOnClick
        onClick={() => void showPaneTab(router, tab, { windowId: paneWindowId(pane.id) })}
        onKeyDown={(event) => {
          if (event.key === "Delete") close();
        }}
      >
        <span className="flex min-w-0 max-w-72 items-center gap-2 pe-6">
          <PaneTabIcon tab={tab} />
          <MenuItemLabel>{title}</MenuItemLabel>
          <MenuRadioItemIndicator />
        </span>
      </MenuRadioItem>
      <span
        className={cn(
          "absolute end-1.5 top-1/2 flex -translate-y-1/2 pointer-fine:opacity-0 group-hover/menu-tab:opacity-100",
          isIconTab(pane, chatTabKey(tab)) && "hidden",
        )}
      >
        <Button
          size="icon-micro"
          variant="ghost-muted"
          tabIndex={-1}
          aria-label={gt`Close ${{ title }}`}
          onClick={close}
        >
          <XIcon />
        </Button>
      </span>
    </div>
  );
}

/** What a tool tab or an empty group draws in, as the right panel's own body did. */
function ToolArea({
  label,
  focusKey,
  children,
}: {
  label: string;
  focusKey: string;
  children: ReactNode;
}) {
  return (
    <div
      {...workspaceAreaProps("panel", 4, label)}
      data-workspace-focus-key={focusKey}
      data-preview-panel-mode="inline"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background outline-none"
    >
      <div className="flex min-h-0 flex-1 flex-col" data-right-panel-surface-content>
        {children}
      </div>
    </div>
  );
}

export function ToolPaneBody({
  tab,
  visible,
  focused,
}: {
  tab: ToolTab;
  visible: boolean;
  focused: boolean;
}) {
  const gt = useGT();
  const title = useToolTabTitle(tab);
  return (
    <ToolArea label={gt`Workspace panel: ${{ title }}`} focusKey={`panel:${chatTabKey(tab)}`}>
      <ToolTabView
        key={scopedThreadKey(tab.threadRef)}
        threadRef={tab.threadRef}
        surfaceId={tab.surfaceId}
        visible={visible}
        focused={focused}
      />
    </ToolArea>
  );
}

function PaneGroup({
  pane,
  panes,
  owner,
  lastChatThreadKey,
  maximized,
  focused,
  live,
  isSideChatLive,
  singleGroup,
  background,
  canSplit,
  target,
  promotedDraftId,
  menuOpen,
  onMenuOpenChange,
  style,
  titleBarStyle,
  besideListButton,
}: {
  pane: ChatPane;
  panes: readonly ChatPane[];
  owner: ScopedThreadRef | null;
  lastChatThreadKey: string | null;
  maximized: boolean;
  focused: boolean;
  /** Whether its chat takes the window's chat shortcuts, also while a tool of it has the focus. */
  live: boolean;
  /** The same for the side chat beside its chat. */
  isSideChatLive: boolean;
  singleGroup: boolean;
  background: boolean;
  canSplit: { readonly right: boolean; readonly down: boolean };
  target: ThreadRouteTarget | null;
  promotedDraftId: DraftId | null;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  style: CSSProperties;
  /** The place of its tabs in the title bar. Null for a group below another one. */
  titleBarStyle: CSSProperties | null;
  /** Whether its tabs are the first after the button that shows the session list. */
  besideListButton: boolean;
}) {
  const gt = useGT();
  const router = useRouter();
  const active = activeChatTab(pane);
  const visible = !background && (!singleGroup || focused);
  const pages = useChatPaneStore((state) =>
    target === null ? null : (readTabPages(state, paneWindowId(pane.id), target)?.column ?? null),
  );
  const isSideChatInUse = sideTabInUse(pages) !== null;
  const paletteComposer = useComposerHandleContext();
  const localComposer = useRef<ComposerHandleRef["current"]>(null);
  const focus = (pointerTarget?: HTMLElement) => {
    if (focused || background) return;
    if (pointerTarget && isChatTab(active)) preserveFocusOnPanePointer(pointerTarget);
    void focusPane(router, pane.id);
  };
  const newTabShortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "rightPanel.new",
    { context: { rightPanelOpen: true, terminalFocus: false } },
  );
  const strip = useRef<HTMLDivElement>(null);
  const attachTabStrip = (element: HTMLDivElement | null) => {
    strip.current = element;
    if (element === null) return undefined;
    const stopWheel = scrollStripByWheel(element);
    const stopFit = fitWaitingTabs(element);
    return () => {
      stopWheel?.();
      stopFit();
    };
  };
  useTabFront(pane, strip, besideListButton);
  const stuckTabs = useStuckTabCount(pane);
  const tabs = useShownTabs(pane);
  const place = panes.indexOf(pane);
  const withoutRoom = singleGroup && !maximized && focused;
  const [actionsOpen, setActionsOpen] = useState(false);
  useHeldTabRows(actionsOpen);
  // An open menu keeps its field: closing a tab in it can pass the threshold.
  const hasManyTabs = tabs.length > TAB_FILTER_THRESHOLD;
  const [tabsFilterable, setTabsFilterable] = useState(hasManyTabs);
  if (!actionsOpen && tabsFilterable !== hasManyTabs) setTabsFilterable(hasManyTabs);
  const menu = (
    <Menu open={actionsOpen} onOpenChange={setActionsOpen}>
      <SharedTooltipTrigger
        render={
          <MenuTrigger
            render={<Button variant="ghost" size="icon-xs" aria-label={gt`All tabs and layout`} />}
          />
        }
        label={gt`All tabs and layout`}
        side="bottom"
        disabled={actionsOpen}
      >
        <ChevronDownIcon />
      </SharedTooltipTrigger>
      <MenuPopup align="end">
        <GroupMenuItems pane={pane} tabs={tabs} filterable={tabsFilterable}>
          <MenuItem
            disabled={!canSplit.right}
            onClick={() => splitEmptyPane(router, pane.id, "right")}
          >
            {gt`Split right`}
          </MenuItem>
          <MenuItem
            disabled={!canSplit.down}
            onClick={() => splitEmptyPane(router, pane.id, "down")}
          >
            {gt`Split down`}
          </MenuItem>
          <MenuItem
            disabled={!canSplit.right || chatPaneProject(active) === null}
            onClick={() => openDraftToSide(router, pane)}
          >
            {gt`Open to the side`}
          </MenuItem>
          {panes.length > 1 ? (
            <MenuItem
              disabled={singleGroup && !maximized}
              onClick={() => {
                if (!focused) void focusPane(router, pane.id);
                updateChatPaneLayout(
                  (current) => ({ ...current, maximized: !focused || !current.maximized }),
                  paneWindowId(pane.id),
                );
              }}
            >
              {maximized ? gt`Restore chat panes` : gt`Maximize chat pane`}
            </MenuItem>
          ) : null}
          <MenuItem
            onClick={() => void closeChatPane(router, pane)}
          >{gt`Close chat pane`}</MenuItem>
          {singleGroup
            ? panes
                .filter((other) => other.id !== pane.id)
                .map((other) => (
                  <OtherPaneItem key={other.id} pane={other} tab={activeChatTab(other)} />
                ))
            : null}
        </GroupMenuItems>
      </MenuPopup>
    </Menu>
  );
  // A searchable menu needs its own filter scope.
  const actions = tabsFilterable ? (
    <MenuPrimitive.FilterProvider filter={null}>{menu}</MenuPrimitive.FilterProvider>
  ) : (
    menu
  );
  const titleBar = use(ChatPaneTabsSlot);
  const inTitleBar = titleBar !== null && titleBarStyle !== null;
  const tabBar = (
    <div
      data-chat-pane-tab-bar={pane.id}
      className={cn(
        "flex min-w-0 items-center gap-0.5 px-1.5",
        inTitleBar ? "absolute inset-y-0" : "h-[2.1875rem] shrink-0 border-b border-border",
      )}
      style={inTitleBar ? titleBarStyle : undefined}
      inert={background}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) focus();
      }}
    >
      <div
        ref={attachTabStrip}
        data-chat-pane-tabs=""
        data-drag-region-clipped-no-drag=""
        className="group/tabs flex min-w-0 gap-0.5 self-end overflow-x-auto [scrollbar-width:none] data-short:[--stuck-tabs:var(--waiting-tabs)] data-short:scroll-ps-[calc(var(--waiting-tabs)*2rem)]"
        style={cssVariables({ "--waiting-tabs": stuckTabs })}
      >
        <WaitingTabMark tabs={tabs} end={false} />
        {withoutRoom ? <OtherPaneTabs panes={panes.slice(0, place)} before /> : null}
        <TabList
          label={gt`Open tabs`}
          count={tabs.length}
          selected={tabs.findIndex((tab) => chatTabKey(tab) === pane.activeTabKey)}
          onShow={(index) =>
            void showPaneTab(router, tabs[index]!, {
              moveKeyboard: false,
              windowId: paneWindowId(pane.id),
            })
          }
        >
          {tabs.map((tab) =>
            tab.kind === "tool" ? (
              <ToolPaneTab
                key={chatTabKey(tab)}
                pane={pane}
                tab={tab}
                lastChatThreadKey={lastChatThreadKey}
              />
            ) : (
              <ChatPaneTab key={chatTabKey(tab)} pane={pane} tab={tab} />
            ),
          )}
        </TabList>
        {withoutRoom ? <OtherPaneTabs panes={panes.slice(place + 1)} before={false} /> : null}
        <WaitingTabMark tabs={tabs} end />
      </div>
      <Menu open={menuOpen} onOpenChange={onMenuOpenChange}>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  className="shrink-0 [-webkit-app-region:no-drag]"
                  aria-label={gt`Open in this group`}
                />
              }
            />
          }
          label={
            newTabShortcut
              ? gt`Open in this group (${{ shortcut: newTabShortcut }})`
              : gt`Open in this group`
          }
          side="bottom"
          disabled={menuOpen}
        >
          <PlusIcon />
        </SharedTooltipTrigger>
        {menuOpen ? (
          <ToolLauncherMenu
            paneId={pane.id}
            owner={owner}
            onClose={() => onMenuOpenChange(false)}
          />
        ) : null}
      </Menu>
      {/* However many tabs there are, some of the bar stays free to drag the window by. */}
      <span aria-hidden className={cn("flex-1 self-stretch", inTitleBar && "min-w-[32px]")} />
      <div className="shrink-0 [-webkit-app-region:no-drag]">{actions}</div>
    </div>
  );
  return (
    <section
      data-chat-pane={pane.id}
      data-chat-pane-focused={focused}
      hidden={singleGroup && !focused}
      style={style}
      className={cn(
        "group/chat-pane absolute min-h-0 min-w-0 rounded-lg border border-border bg-background data-[chat-pane-focused=true]:border-t-primary",
        singleGroup && !focused ? "hidden" : "flex flex-col",
      )}
    >
      <ChatPaneTabSwitcher pane={pane} tabs={tabs} enabled={focused && !background} />
      {inTitleBar ? createPortal(tabBar, titleBar) : tabBar}
      <div
        className="flex min-h-0 flex-1 overflow-hidden rounded-b-lg"
        onPointerDownCapture={(event) => focus(event.currentTarget)}
        onFocusCapture={() => focus()}
      >
        <BrowserSurfacePlaceContext value={`${style.left ?? 0} ${style.top ?? 0}`}>
          {active?.kind === "tool" ? (
            <ToolPaneBody tab={active} visible={visible} focused={focused && !background} />
          ) : target ? (
            <ComposerHandleContext
              value={live ? (paletteComposer ?? localComposer) : localComposer}
            >
              <ChatPaneSlots
                value={{
                  focused: focused && !isSideChatInUse,
                  paneFocused: focused,
                  visible,
                  pages,
                  sideChat:
                    shownSideChat(pages) === null
                      ? null
                      : {
                          focused: focused && isSideChatInUse,
                          live: isSideChatLive,
                          background,
                          composer: paletteComposer,
                        },
                }}
              >
                <ThreadRouteView
                  target={target}
                  background={background}
                  unfocused={!live}
                  pane
                  {...(promotedDraftId === null ? {} : { promotedDraftId })}
                />
              </ChatPaneSlots>
            </ComposerHandleContext>
          ) : (
            <ToolArea label={gt`Empty group`} focusKey={`panel:group:${pane.id}`}>
              <ToolLauncherBody
                paneId={pane.id}
                owner={owner}
                open={focused && !background && !menuOpen}
              />
            </ToolArea>
          )}
        </BrowserSurfacePlaceContext>
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 z-40 hidden rounded-lg border-2 border-primary/70 bg-primary/20 group-data-[chat-pane-drop]/chat-pane:block group-data-[chat-pane-drop=left]/chat-pane:right-1/2 group-data-[chat-pane-drop=right]/chat-pane:left-1/2 group-data-[chat-pane-drop=up]/chat-pane:bottom-1/2 group-data-[chat-pane-drop=down]/chat-pane:top-1/2"
      />
    </section>
  );
}

type PaneDivider = ReturnType<typeof chatPaneGeometry>["dividers"][number];

function paneRectStyle({ x, y, width, height }: PaneDivider["rect"]): CSSProperties {
  return {
    left: `var(--chat-pane-drag-left, ${x}px)`,
    top: `var(--chat-pane-drag-top, ${y}px)`,
    width: `var(--chat-pane-drag-width, ${width}px)`,
    height: `var(--chat-pane-drag-height, ${height}px)`,
  };
}

function setPaneDragRect(element: HTMLElement | undefined, rect?: PaneDivider["rect"]) {
  if (!element) return;
  for (const [property, value] of Object.entries({
    left: rect?.x,
    top: rect?.y,
    width: rect?.width,
    height: rect?.height,
  })) {
    const name = `--chat-pane-drag-${property}`;
    if (value === undefined) element.style.removeProperty(name);
    else element.style.setProperty(name, `${value}px`);
  }
}

function PaneSplitter({
  divider,
  layout,
  size,
}: {
  divider: PaneDivider;
  layout: ChatPaneLayout;
  size: Parameters<typeof chatPaneGeometry>[1];
}) {
  const gt = useGT();
  const { split, index, rect, space, lengths, minima } = divider;
  const horizontal = split.direction === "horizontal";
  const current = lengths[index]!;
  const total = current + lengths[index + 1]!;
  const min = minima[index]!;
  const max = total - minima[index + 1]!;
  const sizesFor = (pixels: number) =>
    lengths.map(
      (length, i) => (i === index ? pixels : i === index + 1 ? total - pixels : length) / space,
    );
  const windowId = paneWindowId(chatPanes(split)[0]!.id);
  const resize = (pixels: number) =>
    updateChatPaneLayout((layout) => resizeChatPanes(layout, split, sizesFor(pixels)), windowId);
  const {
    cancel,
    refresh: _refresh,
    ...handlers
  } = useResizeDrag<HTMLDivElement>((event) => {
    const grid = event.currentTarget.parentElement;
    if (!grid || space <= 0 || min >= max) return null;
    const elements = new Map(
      Array.from(
        grid.querySelectorAll<HTMLElement>(
          ":scope > [data-chat-pane], :scope > [data-chat-pane-divider]",
        ),
        (element) =>
          [element.dataset.chatPane ?? element.dataset.chatPaneDivider, element] as const,
      ),
    );
    const strips = new Map(
      Array.from(
        grid.ownerDocument.querySelectorAll<HTMLElement>(
          "[data-chat-pane-title-bar] [data-chat-pane-tab-bar]",
        ),
        (strip) => [strip.dataset.chatPaneTabBar, strip] as const,
      ),
    );
    return {
      width: current,
      edge: horizontal ? "right" : "bottom",
      bounds: { min, max },
      resize: (pixels) => {
        const root = resizeChatPanes(layout, split, sizesFor(pixels)).root!;
        const { groups, dividers } = chatPaneGeometry(root, size);
        for (const { pane, rect } of groups) {
          setPaneDragRect(elements.get(String(pane.id)), rect);
          setPaneDragRect(strips.get(String(pane.id)), rect);
        }
        for (const { path, index, rect } of dividers) {
          setPaneDragRect(elements.get(`${path}:${index}`), rect);
        }
        return pixels;
      },
      cleanup: () => {
        for (const element of [...elements.values(), ...strips.values()]) setPaneDragRect(element);
      },
      finish: (pixels, moved) => {
        if (moved) resize(pixels);
      },
      cancelOnInterrupt: true,
    };
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the pointer and preview when the captured geometry changes
  useLayoutEffect(() => {
    if (layout.root && size.width > 0 && size.height > 0) return cancel;
    return undefined;
  }, [cancel, layout.root, size]);
  return (
    <div
      {...handlers}
      role="separator"
      data-chat-pane-splitter={horizontal ? "vertical" : "horizontal"}
      data-chat-pane-divider={`${divider.path}:${index}`}
      onDoubleClick={() => {
        cancel();
        updateChatPaneLayout(
          (current) =>
            resizeChatPanes(
              current,
              split,
              split.children.map(() => 1 / split.children.length),
            ),
          windowId,
        );
      }}
      aria-label={gt`Resize chat panes`}
      aria-orientation={horizontal ? "vertical" : "horizontal"}
      aria-valuenow={Math.round((current / space) * 100)}
      aria-valuemin={Math.round((min / space) * 100)}
      aria-valuemax={Math.round((max / space) * 100)}
      tabIndex={min < max ? 0 : -1}
      style={paneRectStyle(rect)}
      className={cn(
        "absolute z-30 touch-none select-none rounded-sm hover:bg-border focus-visible:bg-primary/60 active:bg-primary/60",
        horizontal ? "cursor-col-resize" : "cursor-row-resize",
      )}
      onKeyDown={(event) => {
        const previous = horizontal ? "ArrowLeft" : "ArrowUp";
        const next = horizontal ? "ArrowRight" : "ArrowDown";
        if (min >= max || (event.key !== previous && event.key !== next)) return;
        event.preventDefault();
        resize(Math.max(min, Math.min(max, current + (event.key === previous ? -16 : 16))));
      }}
    />
  );
}

interface SyncedRoute {
  readonly key: string;
  readonly target: ThreadRouteTarget;
}

const promotionIn =
  (redirects: Readonly<Record<string, ScopedThreadRef>>) =>
  (draftId: DraftId): ScopedThreadRef | null =>
    Object.hasOwn(redirects, draftId) ? (redirects[draftId] ?? null) : null;

/** The main window's groups, which follow the URL and keep it on their focused tab. */
export function ChatPaneHost({
  target,
  background,
}: {
  target: ThreadRouteTarget;
  background: boolean;
}) {
  const router = useRouter();
  const stored = useChatPaneStore((state) => state.layout);
  const resolvePromotion = promotionIn(
    useComposerDraftStore((state) => state.promotedDraftRedirects),
  );
  const routeTarget = resolvePromotedChatTarget(target, resolvePromotion);
  const routeKey = chatTabKey(routeTarget);
  const reconciled = reconcilePromotedChatPanes(stored, resolvePromotion);
  const openElsewhere = useChatPaneStore((state) =>
    state.windows.some(
      (entry) =>
        entry.workspaceId === undefined && findChatPane(entry.layout, routeTarget) !== undefined,
    ),
  );
  const layout = reconciled.root
    ? reconciled
    : openElsewhere
      ? keepLastChatPane(reconciled)
      : openChatTab(reconciled, routeTarget, "route");
  // Null while a navigation loads: until it commits, the location is ahead of `target`.
  const routeFocus = useRouterState({
    select: (state) => (state.isLoading ? null : (state.location.state.chatPaneFocus ?? "")),
  });
  const synced = useRef<SyncedRoute | null>(null);
  const leftForModal = useRef(false);
  const adopted = useRef(false);
  const syncRoute = useStableCallback((focus: string, resumes: boolean) => {
    const before = reconcilePromotedChatPanes(useChatPaneStore.getState().layout, resolvePromotion);
    const pane = focusedChatPane(before);
    const active = pane && paneTabInUse(useChatPaneStore.getState(), pane);
    const routeRef = paneTabThreadRef(routeTarget);
    const activeRef = active && paneTabThreadRef(active);
    if (
      resumes &&
      pane &&
      (active && paneTabThreadRef(active)
        ? activeRef && routeRef && scopedThreadKey(activeRef) === scopedThreadKey(routeRef)
        : leftForModal.current)
    ) {
      updateChatPaneLayout(() => before);
    } else {
      const layouts = useChatPaneStore.getState();
      const tool = [...allPaneTabs(layouts), ...columnTools(layouts)].find(
        (tab) => tab.kind === "tool" && chatTabKey(tab) === focus,
      );
      const empty = chatPanes(before.root).find(
        (entry) => entry.activeTabKey === null && focus === `group:${entry.id}`,
      );
      const { href } = router.history.location;
      // A tab is in one window, so a route to one of another window's tabs shows it there. The
      // URL then goes back to what this window shows.
      const elsewhere = !empty && showTabInOtherWindow(router, tool ?? routeTarget);
      if (elsewhere) showLinkedCitation(href);
      updatePaneLayouts((layouts) => {
        const show = (layout: ChatPaneLayout) =>
          setWindowPaneLayout(layouts, MAIN_PANE_WINDOW, layout);
        return elsewhere
          ? show(keepLastChatPane(before))
          : empty
            ? show(focusChatPane(before, empty.id))
            : tool
              ? findChatPane(before, tool)
                ? show(openPaneTab(before, tool, { paneId: null, mode: "route" }))
                : (showBesideChat(show(before), tool, MAIN_PANE_WINDOW) ?? show(before))
              : openChatIn(show(before), routeTarget, "route", MAIN_PANE_WINDOW);
      });
      if (useChatPaneStore.getState().layout.focusedPaneId !== before.focusedPaneId)
        requestPaneFocus(MAIN_PANE_WINDOW);
    }
    leftForModal.current = false;
    if (!adopted.current) {
      adopted.current = true;
      adoptSavedPanels(routeRef);
    }
    void followPaneFocus(router, { replace: true });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records route changes while pane actions can stage a layout for the pending navigation
  useLayoutEffect(() => {
    if (background) {
      if (synced.current) leftForModal.current = true;
      synced.current = null;
      return;
    }
    if (routeFocus === null) return;
    const previous = synced.current;
    const key = `${routeKey} ${routeFocus}`;
    if (previous?.key === key) return;
    synced.current = { key, target };
    // Sending a draft renames its route in place, which is no request to leave its tool tab.
    const promoted = previous?.target.kind === "draft" && routeKey.startsWith("server:");
    const firstShown = takesSavedLayout();
    const resumes = previous
      ? promoted &&
        chatTabKey(resolvePromotedChatTarget(previous.target, readPromotion)) === routeKey
      : leftForModal.current || firstShown;
    syncRoute(routeFocus, resumes);
  }, [background, routeFocus, routeKey, syncRoute, synced, target]);
  return (
    <SidebarInset className="min-h-0 overflow-hidden overscroll-y-none" inert={background}>
      <PaneGrid
        windowId={MAIN_PANE_WINDOW}
        stored={stored}
        reconciled={reconciled}
        layout={layout}
        background={background}
        route={{ target, routeTarget }}
        ownerTab={routeTarget}
      />
    </SidebarInset>
  );
}

/** The main window's groups while its URL names no chat, as with every tab closed. */
export function UnroutedChatPaneHost() {
  const stored = useChatPaneStore((state) => state.layout);
  const resolvePromotion = promotionIn(
    useComposerDraftStore((state) => state.promotedDraftRedirects),
  );
  const layout = keepLastChatPane(reconcilePromotedChatPanes(stored, resolvePromotion));
  return (
    <SidebarInset className="min-h-0 overflow-hidden overscroll-y-none">
      <PaneGrid
        windowId={MAIN_PANE_WINDOW}
        stored={stored}
        reconciled={layout}
        layout={layout}
        background={false}
        route={null}
        ownerTab={null}
      />
    </SidebarInset>
  );
}

/** What a window beside the main one shows: a title bar over its own groups. */
export function PaneWindow({
  windowId,
  named,
}: {
  readonly windowId: number;
  readonly named: boolean;
}) {
  const appRouter = useRouter();
  const [router] = useState(() => createPaneWindowRouter(appRouter, windowId));
  const view = useOwnerWindow();
  const composerRef = useRef<ComposerHandleRef["current"]>(null);
  const popups = usePortalContainer();
  const m = useStableCallback(useMessages());
  const covered = useCommandPalettePlace(({ place }) => place?.view === view);
  const inert = useCommandPaletteStore((state) => state.open) && covered;
  const ownerTab = useChatPaneStore((state) => paneWindowOwnerTab(state, windowId));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives the native window the palette and new-thread keys, for the thread it is on
  useEffect(() => {
    const stops = [
      registerCommandPaletteWindow({ view, popups, router, composerRef }),
      installWindowPaletteCommands(view, () => ({ vscodeLayout: true })),
      installChatRouteCommands(router, m, view),
      registerOpenFavoriteEditorCommand(view),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [m, popups, router, view]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a window that comes to the front with the keyboard nowhere, as after a start, gives it to its tool
  useEffect(() => {
    const giveKeyboard = () => {
      const { activeElement, body } = view.document;
      if (activeElement === null || activeElement === body) requestPaneFocus(windowId);
    };
    if (view.document.hasFocus()) giveKeyboard();
    view.addEventListener("focus", giveKeyboard);
    return () => view.removeEventListener("focus", giveKeyboard);
  }, [view, windowId]);
  const [tabsSlot, setTabsSlot] = useState<HTMLElement | null>(null);
  const stored = useChatPaneStore((state) => windowPaneLayout(state, windowId));
  const workspaceId = useChatPaneStore((state) => paneWindowSpace(state, windowId));
  const isHome = useChatPaneStore(
    (state) => state.windows.find((entry) => entry.id === windowId)?.isHome === true,
  );
  const resolvePromotion = promotionIn(
    useComposerDraftStore((state) => state.promotedDraftRedirects),
  );
  const layout = reconcilePromotedChatPanes(stored, resolvePromotion);
  const pane = focusedChatPane(layout);
  const layouts = useChatPaneStore();
  const tab = pane && paneTabInUse(layouts, pane);
  // Its last tab just left, and the native window is about to close.
  if (layout.root === null) return null;
  const grid = (
    <PaneGrid
      windowId={windowId}
      stored={stored}
      reconciled={layout}
      layout={layout}
      background={false}
      route={null}
      ownerTab={ownerTab}
    />
  );
  const announcement = tab ? <RecentTabAnnouncement tab={tab} /> : null;
  if (workspaceId !== null && isHome) {
    const threadRef = tab && paneTabThreadRef(tab);
    return (
      <RouterContextProvider router={router}>
        <WorkspaceWindowContext value={workspaceId}>
          <div className="contents" inert={inert}>
            <ComposerHandleContext value={composerRef}>
              <WorkspaceFrame
                workspaceId={workspaceId}
                windowId={windowId}
                named={named}
                target={
                  tab && isChatTab(tab) ? tab : threadRef ? { kind: "server", threadRef } : null
                }
              >
                <div className="sr-only">{announcement}</div>
                {grid}
              </WorkspaceFrame>
            </ComposerHandleContext>
          </div>
        </WorkspaceWindowContext>
      </RouterContextProvider>
    );
  }
  return (
    <RouterContextProvider router={router}>
      <WorkspaceWindowContext value={workspaceId}>
        <div className="contents" inert={inert}>
          {named ? tab ? <PaneWindowTitle tab={tab} /> : <title>{APP_DISPLAY_NAME}</title> : null}
          <div className="sr-only">{announcement}</div>
          <ChatPaneTitleBar tabsRef={setTabsSlot} hasSidebar={false} />
          <ChatPaneTabsSlot value={tabsSlot}>
            <TerminalBarColumn windowId={windowId}>
              <ComposerHandleContext value={composerRef}>{grid}</ComposerHandleContext>
            </TerminalBarColumn>
          </ChatPaneTabsSlot>
        </div>
      </WorkspaceWindowContext>
    </RouterContextProvider>
  );
}

/** React moves it to the head of the document it is drawn in, which names the native window. */
function PaneWindowTitle({ tab }: { readonly tab: PaneTab }) {
  return <title>{usePaneTabTitle(tab)}</title>;
}

/**
 * The router as another window's groups use it. The app has one router, and its location is what
 * the main window shows. Going to a chat from here shows it: in the window that has it, or else in
 * this one. Every other page is the main window's, which comes forward, as it does for its chats.
 */
function createPaneWindowRouter(router: AppRouter, windowId: number): AppRouter {
  const navigate = (options: NavigateOptions) => {
    const list = listLinkOf(router, options);
    if (list) return openListTab(list, paneIdInUse(windowId));
    const location = router.buildLocation(options);
    const target = resolveThreadRouteTarget(router.matchRoutes(location).at(-1)?.params ?? {});
    if (target === null || findChatWindow(target, windowId) === MAIN_PANE_WINDOW) {
      revealPaneWindow(MAIN_PANE_WINDOW);
      return router.navigate(options);
    }
    showLinkedCitation(location.href);
    return openChatInWindow(router, windowId, target);
  };
  const own: AppRouter = Object.create(router, { navigate: { value: navigate } });
  setRouterThread(own, () => windowThread(windowId));
  return own;
}

/** Keeps the native windows of this layout open while it is on. */
export function PaneWindows() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the layout's native windows, and closes them with the layout or the app shell
  useEffect(() => startPaneWindows(PaneWindow, ensurePierreIconSprite), []);
  return null;
}

/** One window's groups, the splitters between them, and the keys that act on them. */
function PaneGrid({
  windowId,
  stored,
  reconciled,
  layout,
  background,
  route,
  ownerTab,
}: {
  windowId: number;
  /** The layout as saved, and with the drafts that became threads since. */
  stored: ChatPaneLayout;
  reconciled: ChatPaneLayout;
  /** What shows, which has a group also when the saved layout has none. */
  layout: ChatPaneLayout;
  background: boolean;
  /** What the URL names. Null in another window than the main one, and while it names no chat. */
  route: { readonly target: ThreadRouteTarget; readonly routeTarget: ThreadRouteTarget } | null;
  /** The tab whose thread empty groups work for while the window has no chat. */
  ownerTab: PaneTab | null;
}) {
  const router = useRouter();
  const view = useOwnerWindow();
  const isMain = windowId === MAIN_PANE_WINDOW;
  const besideList = useChatPaneStore(
    (state) => isMain || state.windows.some(({ id, isHome }) => id === windowId && isHome),
  );
  const [grid, setGrid] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [menuPaneId, setMenuPaneId] = useState<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- replaces promoted draft tabs in persistent storage
  useLayoutEffect(() => {
    updateChatPaneLayout((current) => (current === stored ? reconciled : current), windowId);
  }, [reconciled, stored, windowId]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes the space available for the chat grid
  useLayoutEffect(() => {
    if (grid)
      return observeResize(grid, () => {
        setSize({ width: grid.clientWidth, height: grid.clientHeight });
        // A narrow grid shows one group, so tools leave or join the screen with no layout change.
        writeShownTabs();
      });
  }, [grid]);

  const root = layout.root!;
  const singleGroup = showsSingleChatPane(layout, size);
  const { groups, dividers } = chatPaneGeometry(root, size);
  const panes = groups.map(({ pane }) => pane);
  const focusedPane = focusedChatPane(layout);
  const layouts = useChatPaneStore();
  const focusedTab = focusedPane ? paneTabInUse(layouts, focusedPane) : null;
  const lastChat = lastFocusedChatTab(layout);
  const lastChatRef = lastChat && paneTabThreadRef(lastChat);
  const owner = focusedPane ? chatPaneOwner(layout, focusedTab, ownerTab) : null;
  // A focused tool leaves its own chat in charge of the shortcuts, never another thread's.
  const liveKeys =
    focusedTab === null
      ? new Set(lastChat ? [chatTabKey(lastChat)] : [])
      : isChatTab(focusedTab)
        ? new Set([chatTabKey(focusedTab)])
        : ownerChatKeys(focusedTab.threadRef);
  const isLive = (pane: ChatPane) => pane.activeTabKey !== null && liveKeys.has(pane.activeTabKey);
  const sideChats = columnSideChats(layouts).filter((entry) => entry.windowId === windowId);
  const isSideChatLive = (pane: ChatPane) =>
    sideChats.some(
      ({ chat, threadRef, isShown }) =>
        isShown &&
        chatTabKey(chat) === pane.activeTabKey &&
        liveKeys.has(chatTabKey({ kind: "server", threadRef })),
    );
  const tabOwners = new Map<string, { threadRef: ScopedThreadRef; hasTools: boolean }>();
  for (const tab of panes.flatMap((pane) => pane.tabs)) {
    if (tab.kind === "draft" || hasNoThread(tab.threadRef)) continue;
    const key = scopedThreadKey(tab.threadRef);
    const hasTools = tab.kind === "tool" || tabOwners.get(key)?.hasTools === true;
    tabOwners.set(key, { threadRef: tab.threadRef, hasTools });
  }
  for (const { threadRef } of sideChats) {
    const key = scopedThreadKey(threadRef);
    tabOwners.set(key, { threadRef, hasTools: tabOwners.get(key)?.hasTools === true });
  }
  for (const { entry, tab, windowId: at } of columnPlaces(layouts)) {
    if (at === windowId && isToolTab(entry))
      tabOwners.set(scopedThreadKey(tab.threadRef), { threadRef: tab.threadRef, hasTools: true });
  }
  const focusOwnerTool = usePaneToolCommands(owner, focusedPane, windowId);
  const runCommand = useStableCallback((action: PaneCommand) => {
    if (background || isCommandPaletteOpen(view) || !focusedPane) return false;
    switch (action) {
      case "open":
        return openDraftToSide(router, focusedPane);
      case "closeTab":
        if (isLayerOpen(view)) return false;
        // The key that asked for a terminal's close must not answer the question.
        if (isTerminalCloseConfirmPending(view)) return true;
        const shownTab = activeChatTab(focusedPane);
        if (isChatTab(shownTab) && closeFocusedPage(view, windowId, shownTab)) return true;
        if (shownTab) closePaneTabByUser(router, focusedPane, shownTab);
        else if (panes.length > 1) void closeChatPane(router, focusedPane);
        return true;
      case "close":
        void closeChatPane(router, focusedPane);
        return true;
      case "newTab":
        if (menuPaneId === null && isLayerOpen(view)) return false;
        setMenuPaneId(focusedPane.id);
        return true;
      case "toggleTool":
      case "toggleDiff":
      case "togglePreview":
        if (isLayerOpen(view)) return false;
        if (action === "toggleTool" && !focusOwnerTool("last")) setMenuPaneId(focusedPane.id);
        else if (action === "toggleDiff") return focusOwnerTool("diff");
        else if (action === "togglePreview") return focusOwnerTool("preview");
        return true;
      case "maximize":
        if (panes.length < 2 || (singleGroup && !layout.maximized)) return false;
        updateChatPaneLayout(
          (current) => ({ ...current, maximized: !current.maximized }),
          windowId,
        );
        return true;
      case "next":
      case "previous": {
        if (panes.length < 2) return false;
        const index = panes.indexOf(focusedPane) + (action === "next" ? 1 : -1);
        void focusPane(router, panes[(index + panes.length) % panes.length]!.id);
        requestPaneFocus(windowId);
        return true;
      }
    }
  });
  const [commandRef] = useState(() => (node: HTMLDivElement | null) => {
    if (node === null) return;
    const handle = (action: PaneCommand) => (event: KeyboardEvent) => {
      if (isInsideKeybindingCapture(event.target)) return false;
      if (event.repeat ? action !== "closeTab" : !runCommand(action)) return false;
      event.preventDefault();
      // A chat's own listener on the window would run the same key for its thread's panel.
      event.stopImmediatePropagation();
    };
    const stops = [
      registerCommands(
        {
          "chatPane.openToSide": handle("open"),
          "chatPane.focusNext": handle("next"),
          "chatPane.focusPrevious": handle("previous"),
          "chatPane.close": handle("close"),
          "chatPane.toggleMaximized": handle("maximize"),
        },
        { view, context: () => ({ vscodeLayout: true }) },
      ),
      // Capture, so the keys also leave a terminal or an editor that would take them.
      registerCommands(
        {
          "rightPanel.close": handle("closeTab"),
          // The terminal bar is no tab: its own terminal closes, not the chat above it.
          "terminal.close": (event) =>
            getTerminalFocusOwner(view.document) === "drawer" ? false : handle("closeTab")(event),
          "rightPanel.new": handle("newTab"),
          "rightPanel.toggle": handle("toggleTool"),
          "rightPanel.toggleMaximized": handle("maximize"),
          "diff.toggle": handle("toggleDiff"),
        },
        { view, capture: true, context: () => ({ vscodeLayout: true, rightPanelOpen: true }) },
      ),
      // In the main window the sidebar runs the tab numbers, and the app the closed views.
      ...(isMain ? [] : [registerPaneWindowCommands(view, windowId, router)]),
      // A focused desktop page forwards the same keys.
      ...(isMain
        ? [
            registerMenuAction("rightPanel.close", () => runCommand("closeTab")),
            registerMenuAction("rightPanel.new", () => runCommand("newTab")),
            registerMenuAction("rightPanel.toggle", () => runCommand("toggleTool")),
            registerMenuAction("rightPanel.toggleMaximized", () => runCommand("maximize")),
          ]
        : []),
      subscribePreviewAction((action) => {
        if (action === "toggle-panel") runCommand("togglePreview");
      }, view),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  });
  // A desktop page is drawn outside its group, so a press in it does not reach the group.
  const onPagePress = useEffectEvent((event: PointerEvent) => {
    if (background || !(event.target instanceof Element)) return;
    const page = event.target.closest<HTMLElement>("[data-preview-viewport]");
    if (!page) return;
    const pane = panes.find((entry) =>
      Array.from(
        document.querySelectorAll<HTMLElement>(
          `[data-chat-pane="${entry.id}"] [data-browser-surface-slot]`,
        ),
      ).some((slot) => slot.dataset.browserSurfaceSlot === page.dataset.previewViewport),
    );
    const tab = pane && shownToolOf(useChatPaneStore.getState(), pane);
    if (!pane || !tab) return;
    const surface = readToolSurface(tab);
    // An agent's clicks in the page look the same, and must not move the user's focus.
    if (
      surface?.kind === "preview" &&
      surface.resourceId !== null &&
      readThreadPreviewState(tab.threadRef).desktopByTabId[surface.resourceId]?.controller ===
        "agent"
    )
      return;
    // As a press in the column does, for a page of the side chat there.
    const chat = activeChatTab(pane);
    const pages = isChatTab(chat)
      ? readTabPages(useChatPaneStore.getState(), windowId, chat)
      : null;
    if (pages) putColumnBehind(pages.threadRef, windowId, false);
    if (pane !== focusedPane) void focusPane(router, pane.id);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hears the presses a desktop page replays in its own layer
  useEffect(() => {
    if (!isMain) return;
    document.addEventListener("pointerdown", onPagePress);
    return () => document.removeEventListener("pointerdown", onPagePress);
  }, [isMain]);
  const previousPanes = chatPanes(stored.root);
  return (
    <>
      <div
        data-chat-pane-workspace=""
        className={cn(
          "flex min-h-0 min-w-0 flex-1 overflow-hidden bg-(--app-chrome-background) p-1.5",
          besideList ? "ps-0" : "pt-0",
        )}
      >
        <div ref={setGrid} data-chat-pane-grid="" className="relative min-h-0 min-w-0 flex-1">
          {groups.map(({ pane, rect }) => {
            const focused = pane.id === focusedPane?.id;
            const live = isLive(pane);
            const previous = previousPanes.find((candidate) => candidate.id === pane.id);
            const previousTab = previous && activeChatTab(previous);
            const active = activeChatTab(pane);
            const tab = isChatTab(active) ? active : null;
            const promotedDraftId =
              tab?.kind === "server" &&
              previousTab?.kind === "draft" &&
              chatTabKey(resolvePromotedChatTarget(previousTab, readPromotion)) === chatTabKey(tab)
                ? previousTab.draftId
                : null;
            return (
              <PaneGroup
                key={pane.id}
                pane={pane}
                panes={panes}
                owner={chatPaneOwner(layout, paneTabInUse(layouts, pane), ownerTab)}
                lastChatThreadKey={lastChatRef && scopedThreadKey(lastChatRef)}
                maximized={layout.maximized}
                focused={focused}
                live={live}
                isSideChatLive={isSideChatLive(pane)}
                singleGroup={singleGroup}
                background={background}
                canSplit={{
                  right: canAddChatPane(layout, pane.id, "right", size),
                  down: canAddChatPane(layout, pane.id, "down", size),
                }}
                target={
                  live &&
                  route?.target.kind === "draft" &&
                  tab &&
                  chatTabKey(tab) === chatTabKey(route.routeTarget)
                    ? route.target
                    : tab
                }
                promotedDraftId={promotedDraftId}
                menuOpen={menuPaneId === pane.id}
                onMenuOpenChange={(open) => setMenuPaneId(open ? pane.id : null)}
                style={singleGroup ? { inset: 0 } : paneRectStyle(rect)}
                besideListButton={besideList && (singleGroup ? focused : pane === panes[0])}
                titleBarStyle={
                  singleGroup
                    ? focused
                      ? titleBarStripStyle({ x: 0, width: size.width }, size.width)
                      : null
                    : rect.y === 0
                      ? titleBarStripStyle(rect, size.width)
                      : null
                }
              />
            );
          })}
          {singleGroup
            ? null
            : dividers.map((divider) => (
                <PaneSplitter
                  key={`${divider.path}:${divider.index}`}
                  divider={divider}
                  layout={layout}
                  size={size}
                />
              ))}
        </div>
      </div>
      {[...tabOwners].map(([key, { threadRef, hasTools }]) => (
        <TabOwnerWatch key={key} threadRef={threadRef} hasTools={hasTools} windowId={windowId} />
      ))}
      <div ref={commandRef} hidden />
    </>
  );
}

const readPromotion = (draftId: DraftId) =>
  useComposerDraftStore.getState().getPromotedDraftRedirect(draftId);

type PaneCommand =
  | "open"
  | "next"
  | "previous"
  | "close"
  | "closeTab"
  | "newTab"
  | "maximize"
  | "toggleTool"
  | "toggleDiff"
  | "togglePreview";

/**
 * Closes the tab beside a chat that has the keyboard, whose next tab then has it, or the side chat
 * in use there. A chat takes the keyboard by itself.
 */
function closeFocusedPage(view: Window, windowId: number, chat: ThreadRouteTarget) {
  const readPages = () => readTabPages(useChatPaneStore.getState(), windowId, chat);
  const pages = readPages();
  if (!pages || !isColumnInUse(windowId, pages.threadRef)) return false;
  const strip = view.document.querySelector(
    `[data-chat-pages="${CSS.escape(scopedThreadKey(pages.threadRef))}"]`,
  );
  closeColumnTabs(pages.threadRef, windowId, [pages.column.shownId]);
  if (sideTabInUse(readPages()?.column ?? null) === null)
    view.requestAnimationFrame(() =>
      strip?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(),
    );
  return true;
}

const isLayerOpen = (view: Window) =>
  isRightPanelShortcutBlockedByContextMenu("rightPanel.close") ||
  view.document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null;

function registerPaneWindowCommands(view: Window, windowId: number, router: AnyRouter) {
  const commands: CommandHandlers = {
    "view.reopenClosed": (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) dispatchMenuAction("view.reopenClosed");
    },
  };
  for (const [index, command] of THREAD_JUMP_KEYBINDING_COMMANDS.entries()) {
    commands[command] = (event) => {
      event.preventDefault();
      event.stopPropagation();
      jumpToChatTab(router, index, windowId);
    };
  }
  return registerCommands(commands, { view, context: () => ({ vscodeLayout: true }) });
}

/**
 * Opens or focuses a tool of `owner`'s thread from the keyboard, or goes back from the one that
 * already has the focus. False when there is nothing to show.
 */
function usePaneToolCommands(
  owner: ScopedThreadRef | null,
  pane: ChatPane | undefined,
  windowId: number,
) {
  const router = useRouter();
  const openPreview = useAtomCommand(previewEnvironment.open, "browser open");
  return (kind: "last" | "diff" | "preview"): boolean => {
    if (!owner || !pane) return false;
    const store = useRightPanelStore.getState();
    const { surfaces, activeSurfaceId } = selectThreadRightPanelState(store.byThreadKey, owner);
    const active = activeChatTab(pane);
    const tool = shownToolOf(useChatPaneStore.getState(), pane);
    const focused = tool ? surfaces.find((surface) => surface.id === tool.surfaceId) : null;
    if (kind === "last") {
      if (isChatTab(active) ? goBackToChat(active, windowId) : focused)
        return showThreadChat(router, owner, windowId);
      const tools = surfaces.filter((surface) => surface.kind !== "thread");
      const last = tools.find((surface) => surface.id === activeSurfaceId) ?? tools[0];
      if (!last) return false;
      store.activateSurface(owner, last.id);
      return true;
    }
    if (kind === "diff") {
      if (focused?.kind === "diff") closePaneTabByUser(router, pane, tool!);
      else if (canShowDiff(owner)) store.open(owner, "diff");
      else return false;
      return true;
    }
    if (focused?.kind === "preview") {
      // The page stays open: it floats if the user wants that, and the shortcut brings it back.
      const source = panelSurfaceMiniPlayerSource(focused);
      if (source) {
        floatPanelSurfaceOnClose(owner, source, {
          autoShowFloatingPreview: getClientSettings().browserAutoShowFloatingPreview,
          previewState: readThreadPreviewState(owner),
          deviceState: null,
        });
      }
      store.close(owner);
      return true;
    }
    if (!readEnvironmentScope(owner.environmentId, AuthPreviewOperateScope)) return false;
    const last = surfaces.find((surface) => surface.id === activeSurfaceId);
    const tabId = panelBrowserTabId(
      readThreadPreviewState(owner),
      last?.kind === "preview" ? last.resourceId : null,
    );
    if (tabId) store.openBrowser(owner, tabId);
    else void addBrowserSurface({ threadRef: owner, openPreview });
    return true;
  };
}

/** Puts a chat in front of what covers it or has the keyboard beside it. False without either. */
function goBackToChat(chat: ThreadRouteTarget, windowId: number) {
  const pages = readTabPages(useChatPaneStore.getState(), windowId, chat);
  if (!pages || !isColumnInUse(windowId, pages.threadRef)) return false;
  if (isColumnCover(windowId, pages.threadRef))
    updateChatPages(pages.threadRef, windowId, (now) => setColumnBehind(now, true));
  focusShownTab(windowId);
  return true;
}

/** Whether a thread has changes to show: a repository, or a diff it has open already. */
function canShowDiff(threadRef: ScopedThreadRef) {
  const shell = readThreadShell(threadRef);
  const draft = useComposerDraftStore.getState().getDraftSessionByRef(threadRef);
  const projectId = shell?.projectId ?? draft?.projectId;
  const project =
    projectId === undefined
      ? null
      : readProject(scopeProjectRef(threadRef.environmentId, projectId));
  if (!project) return false;
  const cwd = (shell ?? draft)?.worktreePath ?? project.workspaceRoot;
  return (
    recallCheckoutIsRepo(threadRef.environmentId, cwd) !== false ||
    (project.trackedFolders?.length ?? 0) > 0 ||
    selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, threadRef).surfaces.some(
      (surface) => surface.kind === "diff",
    )
  );
}
