import { cn } from "~/lib/utils";
import { useAtomValue } from "@effect/atom-react";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  BellIcon,
  CalendarClockIcon,
  ChartNoAxesColumnIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PanelBottomIcon,
  PanelLeftIcon,
  PinIcon,
  SettingsIcon,
  SquareTerminalIcon,
} from "lucide-react";
import {
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  useState,
  useSyncExternalStore,
} from "react";

import {
  isListInFront,
  openListTab,
  paneIdInUse,
  setTerminalBarOpen,
  subscribeChatPanes,
} from "../../chatPaneActions";
import { MAIN_PANE_WINDOW } from "../../chatPaneLayout.logic";
import { openCommandPalette } from "../../commandPaletteBus";
import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { settingsShortcutLabel, shortcutLabelForCommand } from "../../keybindings";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { isDrawerTerminalShown } from "../../terminalUiStateStore";
import { dateTimeFormatOf, formatDayAwareTimestamp } from "../../timestampFormat";
import { isSidebarUtilityPage } from "../sidebar/mainAppLocation";
import { DrawerMachinesPopup, useDrawerMachines } from "../terminal/TerminalMachineMenu";
import { useTerminalBar } from "../terminal/useTerminalBar";
import { InlineButton } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuShortcut, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebar, useSidebarMobile } from "../ui/sidebar";
import { UsageLimitsHover } from "../usage/UsageLimitsHover";
import { useFrameBar } from "./frameBarContext";
import { useRestToPeek } from "./ListPeek";
import { type ListButtonId, listButtonsInOrder } from "./listButtonOrder";
import { NOTICE_ICONS } from "./NoticeRow";
import { useWaitingCount } from "./waitingSessions";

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
  isWaiting = false,
  className = "absolute end-0 top-0",
}: {
  readonly count: number;
  /** Sessions that wait for the user, in their yellow. */
  readonly isWaiting?: boolean;
  readonly className?: string;
}) {
  return count === 0 ? null : (
    <span
      aria-hidden
      className={cn(
        "grid h-3.5 min-w-3.5 place-items-center px-0.5 text-3xs leading-none font-semibold forced-color-adjust-none",
        isWaiting ? "bg-attention text-black" : "bg-notice text-white",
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
  readonly onPointerEnter?: (event: PointerEvent<HTMLElement>) => void;
  readonly onPointerLeave?: () => void;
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
    // In a narrow list the buttons of the row give way evenly, so that the last one stays inside.
    <SidebarMenuItem className={cn(along === "row" ? "min-w-6 shrink *:max-w-full" : "shrink-0")}>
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
    <SidebarMenuItem className={cn(along === "row" ? "min-w-6 shrink *:max-w-full" : "shrink-0")}>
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
  const { dismissed } = useFrameBar();
  const timestampFormat = useClientSettings(dateTimeFormatOf);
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
            const time = formatDayAwareTimestamp(new Date(at).toISOString(), timestampFormat);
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

/** Brings the hidden session list back: over the page while the mouse rests here, for good by a click. */
export function ListButton({ along }: { readonly along: Along }) {
  const gt = useGT();
  const { setOpen } = useSidebar();
  const rest = useRestToPeek();
  const waiting = useWaitingCount();
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "sidebar.toggle",
  );
  const name = shortcut ? gt`Show the session list (${{ shortcut }})` : gt`Show the session list`;
  return (
    <BarButton
      along={along}
      label={waiting === 0 ? name : gt`${{ name }}, ${{ count: waiting }} waiting for you`}
      onClick={() => setOpen(true)}
      {...rest}
    >
      <PanelLeftIcon />
      <CountMark count={waiting} isWaiting />
    </BarButton>
  );
}

/** Whether the list has its own place, or slides over the page while the mouse is there. */
export function PinListButton() {
  const gt = useGT();
  const { isMobile, open, setOpen, setPeeking } = useSidebar();
  if (isMobile) return null;
  return (
    <BarButton
      along="row"
      label={open ? gt`Slide the list away when the mouse leaves` : gt`Keep the list open`}
      isActive={open}
      aria-pressed={open}
      onClick={() => {
        setOpen(!open);
        if (open) setPeeking(true);
      }}
    >
      <PinIcon />
    </BarButton>
  );
}

/**
 * Lists the machines a new terminal can start on. With no choice between machines it shows or hides
 * the terminals at the bottom of the window; they run on either way.
 */
export function TerminalButton({ along }: { readonly along: Along }) {
  const gt = useGT();
  const { windowId } = useFrameBar();
  const closeMobileSidebar = useCloseMobileSidebar();
  const { barRef, chatRef, state, canStart } = useTerminalBar(windowId);
  const machines = useDrawerMachines(chatRef);
  const [isMenuOpen, setMenuOpen] = useState(false);
  const isShown = isDrawerTerminalShown(state);
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "terminal.toggle",
  );
  const toggle = () => {
    closeMobileSidebar();
    setTerminalBarOpen(windowId, !isShown);
  };
  if (machines.length > 0) {
    return (
      <Menu open={isMenuOpen} onOpenChange={setMenuOpen} modal={false}>
        <BarButton
          along={along}
          label={gt`Terminal`}
          isActive={isShown}
          onContextMenu={(event) => {
            event.preventDefault();
            setMenuOpen(true);
          }}
          render={(button) => <MenuTrigger render={button} />}
        >
          <SquareTerminalIcon />
        </BarButton>
        <DrawerMachinesPopup
          drawerRef={barRef}
          chatRef={chatRef}
          machines={machines}
          onOpened={closeMobileSidebar}
          {...popupPlace(along)}
        >
          <MenuItem onClick={toggle}>
            <PanelBottomIcon aria-hidden />
            {isShown ? <T>Hide the terminals</T> : <T>Show the terminals</T>}
            {shortcut ? <MenuShortcut>{shortcut}</MenuShortcut> : null}
          </MenuItem>
          <MenuSeparator />
        </DrawerMachinesPopup>
      </Menu>
    );
  }
  const name = isShown ? gt`Hide the terminal` : gt`Show the terminal`;
  const isUsable = canStart || state.terminalIds.length > 0;
  return (
    <BarButton
      along={along}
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
      onClick={toggle}
    >
      <SquareTerminalIcon />
    </BarButton>
  );
}

const BUTTONS = {
  settings: GearMenu,
  notices: NoticeBell,
  tasks: TasksButton,
  usage: UsageButton,
} satisfies Record<ListButtonId, unknown>;

/** The buttons at the start of the bar: the terminal's stands apart at its end. */
export function FrameBarButtons({ along }: { readonly along: Along }) {
  const order = useClientSettings((settings) => settings.listButtonOrder);
  return (
    <>
      {listButtonsInOrder(order).map((id) => {
        const Button = BUTTONS[id];
        return <Button key={id} along={along} />;
      })}
    </>
  );
}
