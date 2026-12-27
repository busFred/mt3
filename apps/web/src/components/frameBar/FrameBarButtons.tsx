import { cn } from "~/lib/utils";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  BellIcon,
  CalendarClockIcon,
  ChartNoAxesColumnIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  SettingsIcon,
  SquareTerminalIcon,
} from "lucide-react";
import {
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useState,
  useSyncExternalStore,
} from "react";

import {
  isListInFront,
  openListTab,
  paneIdInUse,
  setThreadDrawerOpen,
  subscribeChatPanes,
} from "../../chatPaneActions";
import {
  chatPanes,
  chatTabKey,
  MAIN_PANE_WINDOW,
  windowPaneLayout,
} from "../../chatPaneLayout.logic";
import { useChatPaneStore } from "../../chatPaneStore";
import { openCommandPalette } from "../../commandPaletteBus";
import { useComposerDraftStore } from "../../composerDraftStore";
import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { useThreadRouteTarget } from "../../hooks/useThreadRouteTarget";
import { settingsShortcutLabel, shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import {
  isDrawerTerminalShown,
  selectThreadTerminalUiState,
  useTerminalUiStateStore,
} from "../../terminalUiStateStore";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { isSidebarUtilityPage } from "../sidebar/mainAppLocation";
import { TerminalButtonMenu } from "../terminal/TerminalMachineMenu";
import { useToolThread } from "../toolTab/ToolTabView";
import { InlineButton } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuShortcut, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../ui/sidebar";
import { UsageLimitsHover } from "../usage/UsageLimitsHover";
import { useFrameBar } from "./frameBarContext";
import { NOTICE_ICONS } from "./NoticeRow";

const NO_THREAD = scopeThreadRef(EnvironmentId.make("none"), ThreadId.make("none"));

/** Where the buttons stand, which decides where their menus open. */
type Along = "row" | "column";

const popupPlace = (along: Along) =>
  along === "row"
    ? ({ side: "top", align: "start" } as const)
    : ({ side: "right", align: "end" } as const);

function useCloseMobileSidebar() {
  const { isMobile, setOpenMobile } = useSidebarMobile();
  return () => {
    if (isMobile) setOpenMobile(false);
  };
}

/** Whether a page such as Settings stands over the groups of the main window. */
const useIsCovered = (windowId: number) =>
  useLocation({
    select: ({ pathname }) => windowId === MAIN_PANE_WINDOW && isSidebarUtilityPage(pathname),
  });

function CountMark({
  count,
  className = "absolute end-0 top-0",
}: {
  readonly count: number;
  readonly className?: string;
}) {
  return count === 0 ? null : (
    <span
      aria-hidden
      className={cn(
        "grid h-3.5 min-w-3.5 place-items-center bg-notice px-0.5 text-3xs leading-none font-semibold text-white forced-color-adjust-none",
        className,
      )}
    >
      {count}
    </span>
  );
}

function BarButton({
  label,
  along,
  render,
  isActive = false,
  children,
  ...props
}: {
  readonly label: string;
  readonly along: Along;
  /** The part that opens a menu or a popup from it. */
  readonly render?: (button: ReactElement) => ReactElement;
  readonly isActive?: boolean;
  readonly children: ReactNode;
  readonly onClick?: () => void;
  readonly onContextMenu?: ((event: MouseEvent<HTMLElement>) => void) | undefined;
  readonly disabled?: boolean;
  readonly "aria-pressed"?: boolean;
}) {
  const button = (
    <SidebarMenuButton
      size="icon"
      type="button"
      aria-label={label}
      isActive={isActive}
      className="relative"
      {...props}
    />
  );
  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={render ? render(button) : button}
        label={label}
        side={along === "row" ? "top" : "right"}
      >
        {children}
      </SharedTooltipTrigger>
    </SidebarMenuItem>
  );
}

function GearMenu({ along }: { readonly along: Along }) {
  const gt = useGT();
  const navigate = useNavigate();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { update, popup, setPopup } = useFrameBar();
  const closeMobileSidebar = useCloseMobileSidebar();
  const paletteShortcut = shortcutLabelForCommand(keybindings, "commandPalette.toggle");
  const { run, version, isReady, isDownloading } = update;
  const runs = run !== null || isDownloading || update.providerUpdates.updating;
  const leadTo = (to: "/settings" | "/settings/keybindings" | "/settings/appearance") => () => {
    closeMobileSidebar();
    void navigate({ to });
  };
  return (
    <Menu open={popup === "gear"} onOpenChange={(open) => setPopup("gear", open)} modal={false}>
      <BarButton
        along={along}
        label={isReady ? gt`Menu, an update is ready` : gt`Menu`}
        render={(button) => <MenuTrigger render={button} />}
      >
        <SettingsIcon />
        <CountMark count={isReady ? 1 : 0} />
      </BarButton>
      <MenuPopup {...popupPlace(along)}>
        <MenuItem
          onClick={() => {
            closeMobileSidebar();
            openCommandPalette();
          }}
        >
          <T>Command Palette…</T>
          {paletteShortcut ? <MenuShortcut>{paletteShortcut}</MenuShortcut> : null}
        </MenuItem>
        <MenuSeparator />
        <MenuItem onClick={leadTo("/settings")}>
          <T>Settings</T>
          {isElectron ? <MenuShortcut>{settingsShortcutLabel()}</MenuShortcut> : null}
        </MenuItem>
        <MenuItem onClick={leadTo("/settings/keybindings")}>
          <T>Keyboard Shortcuts</T>
        </MenuItem>
        <MenuItem onClick={leadTo("/settings/appearance")}>
          <T>Themes</T>
        </MenuItem>
        <MenuSeparator />
        <MenuItem
          onClick={() => {
            if (runs) setPopup("bell", true);
            else update.chooseUpdates();
          }}
        >
          <span className={isReady ? "font-semibold" : undefined}>
            {runs
              ? gt`Show the running update`
              : !isReady
                ? gt`Check for updates…`
                : version === null
                  ? gt`Install updates…`
                  : gt`Update to ${{ version }}…`}
          </span>
          <CountMark count={isReady ? 1 : 0} className="ms-auto" />
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function UsageButton({ along }: { readonly along: Along }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { setPopup } = useFrameBar();
  const closeMobileSidebar = useCloseMobileSidebar();
  const [hidden] = useHiddenNavigationEntries();
  if (hidden.includes("usage")) return null;
  return (
    <SidebarMenuItem className="shrink-0">
      <UsageLimitsHover
        side={along === "column" ? "right" : undefined}
        onOpenChange={(open) => setPopup("usage", open)}
        trigger={
          <SidebarMenuButton
            size="icon"
            type="button"
            aria-label={gt`Usage`}
            onClick={() => {
              closeMobileSidebar();
              void navigate({ to: "/usage" });
            }}
          >
            <ChartNoAxesColumnIcon />
          </SidebarMenuButton>
        }
      />
    </SidebarMenuItem>
  );
}

function TasksButton({ along }: { readonly along: Along }) {
  const gt = useGT();
  const { windowId } = useFrameBar();
  const closeMobileSidebar = useCloseMobileSidebar();
  const isInFront = useSyncExternalStore(subscribeChatPanes, () =>
    isListInFront(windowId, "scheduled-task-list"),
  );
  const isCovered = useIsCovered(windowId);
  const isPressed = isInFront && !isCovered;
  return (
    <BarButton
      along={along}
      label={gt`Scheduled tasks`}
      isActive={isPressed}
      aria-pressed={isPressed}
      onClick={() => {
        closeMobileSidebar();
        void openListTab({ kind: "scheduled-task-list" }, paneIdInUse(windowId));
      }}
    >
      <CalendarClockIcon />
    </BarButton>
  );
}

function DismissedNotices() {
  const gt = useGT();
  const m = useMessages();
  const { dismissed } = useFrameBar();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [isOpen, setOpen] = useState(false);
  const Chevron = isOpen ? ChevronDownIcon : ChevronRightIcon;
  return (
    <>
      <button
        type="button"
        aria-expanded={isOpen}
        data-dismissed-fold=""
        className="flex w-full cursor-pointer items-center gap-2 border-t border-border px-3 py-2 text-start text-sm outline-hidden ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
        onClick={() => setOpen(!isOpen)}
      >
        <Chevron aria-hidden className="size-4 shrink-0 rtl:-scale-x-100" />
        <T>Dismissed</T>
        <span className="text-muted-foreground tabular-nums">{dismissed.length}</span>
      </button>
      {isOpen ? (
        <ul className="max-h-72 overflow-y-auto border-t border-border">
          {dismissed.map(({ notice: { kind, title, at }, restore }) => {
            const Icon = NOTICE_ICONS[kind];
            const time = formatDayAwareTimestamp(
              new Date(at).toISOString(),
              timestampFormat,
              undefined,
              undefined,
              m,
            );
            return (
              <li
                key={`${at}:${kind}:${title}`}
                className="flex items-start gap-2.5 border-t border-border px-3 py-2.5 text-muted-foreground first:border-t-0"
              >
                <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium wrap-anywhere">
                    {kind === "back" ? gt`${{ machine: title }} is back` : title}
                  </p>
                  <p className="mt-0.5 text-xs">{gt`Dismissed ${{ time }}`}</p>
                </div>
                {restore === null ? null : (
                  <span className="text-xs">
                    <InlineButton onClick={restore}>
                      <T>Show again</T>
                    </InlineButton>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
    </>
  );
}

function NoticeBell({ along }: { readonly along: Along }) {
  const gt = useGT();
  const { notices, dismissed, dismissAll, fresh, popup, setPopup } = useFrameBar();
  return (
    <Popover open={popup === "bell"} onOpenChange={(open) => setPopup("bell", open)}>
      <BarButton
        along={along}
        label={fresh === 0 ? gt`Notices` : gt`Notices, ${{ count: fresh }} new`}
        render={(button) => <PopoverTrigger render={button} />}
      >
        <BellIcon />
        <CountMark count={fresh} />
      </BarButton>
      <PopoverPopup {...popupPlace(along)} padding="none" width="md" aria-label={gt`Notices`}>
        <div data-notices="">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2">
            <h2 className="min-w-0 flex-1 text-sm font-semibold">
              <T>Notices</T>
            </h2>
            {notices.length === 0 ? null : (
              <span className="text-xs">
                <InlineButton onClick={dismissAll}>
                  <T>Dismiss all</T>
                </InlineButton>
              </span>
            )}
          </div>
          {notices.length === 0 ? (
            <p className="px-3 py-2.5 text-sm text-muted-foreground">
              <T>Nothing new.</T>
            </p>
          ) : (
            <ul>{notices.map(({ row }) => row)}</ul>
          )}
          {dismissed.length === 0 ? null : <DismissedNotices />}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Shows the terminals below the chat the window is on, or hides them; they run on either way. */
export function TerminalButton({ along }: { readonly along: Along }) {
  const gt = useGT();
  const router = useRouter();
  const { windowId } = useFrameBar();
  const closeMobileSidebar = useCloseMobileSidebar();
  const target = useThreadRouteTarget();
  const draft = useComposerDraftStore((state) =>
    target?.kind === "draft" ? state.getDraftSession(target.draftId) : null,
  );
  const threadRef =
    target?.kind === "server"
      ? target.threadRef
      : draft && (draft.promotedTo ?? scopeThreadRef(draft.environmentId, draft.threadId));
  const { project } = useToolThread(threadRef ?? NO_THREAD);
  const canOperate = useEnvironmentScope(
    (threadRef ?? NO_THREAD).environmentId,
    AuthTerminalOperateScope,
  );
  const isOpen = useTerminalUiStateStore((state) =>
    isDrawerTerminalShown(selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef)),
  );
  const isChatInFront = useChatPaneStore(
    (state) =>
      target !== null &&
      chatPanes(windowPaneLayout(state, windowId).root).some(
        ({ activeTabKey }) => activeTabKey === chatTabKey(target),
      ),
  );
  const isCovered = useIsCovered(windowId);
  const isShown = isOpen && isChatInFront && !isCovered;
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "terminal.toggle",
  );
  const name = isShown ? gt`Hide the terminal` : gt`Show the terminal`;
  const isUsable = threadRef !== null && project !== null && canOperate;
  const button = (openMenu?: (event: MouseEvent<HTMLElement>) => void) => (
    <BarButton
      along={along}
      onContextMenu={openMenu}
      label={
        !isUsable
          ? gt`Terminal: open a chat of a project first`
          : shortcut
            ? `${name} (${shortcut})`
            : name
      }
      isActive={isShown}
      aria-pressed={isShown}
      disabled={!isUsable}
      onClick={() => {
        if (threadRef === null) return;
        closeMobileSidebar();
        setThreadDrawerOpen(router, threadRef, windowId, !isShown);
      }}
    >
      <SquareTerminalIcon />
    </BarButton>
  );
  return isUsable ? (
    <TerminalButtonMenu
      threadRef={threadRef}
      {...popupPlace(along)}
      onOpened={() => {
        closeMobileSidebar();
        setThreadDrawerOpen(router, threadRef, windowId, true);
      }}
    >
      {button}
    </TerminalButtonMenu>
  ) : (
    button()
  );
}

/** The buttons at the start of the bar: the terminal's stands apart at its end. */
export function FrameBarButtons({ along }: { readonly along: Along }) {
  return (
    <>
      <GearMenu along={along} />
      <UsageButton along={along} />
      <TasksButton along={along} />
      <NoticeBell along={along} />
    </>
  );
}
