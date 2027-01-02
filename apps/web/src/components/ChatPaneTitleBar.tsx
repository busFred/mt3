import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { workspaceMark } from "@t3tools/shared/workspaces";
import { useGT } from "gt-react";
import * as Atom from "effect/reactivity/Atom";
import { SearchIcon } from "lucide-react";
import { createContext, useLayoutEffect, useRef } from "react";
import { openCommandPalette } from "../commandPaletteBus";
import type { ComposerHandleRef } from "../composerHandleContext";
import { useClientSettings } from "../hooks/useSettings";
import { shortcutLabelForCommand } from "../keybindings";
import { cn } from "../lib/utils";
import type { PageColumn } from "../pageColumn.logic";
import { primaryServerKeybindingsAtom } from "../state/server";
import { Button } from "./ui/button";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { SidebarTrigger, useSidebar, useSidebarVisibility } from "./ui/sidebar";
import { useFrameBar } from "./frameBar/frameBarContext";
import { observeResize } from "../lib/observeResize";
import { useWorkspace } from "../workspaces/data";
import { useWorkspaceWindow } from "../workspaces/windows";

export const EMPTY_CHAT_PANE_ATOM = Atom.make(null);

/** Where the groups at the top edge of a window put their tabs. */
export const ChatPaneTabsSlot = createContext<HTMLElement | null>(null);

/** Set for a chat shown in a group. The live chat takes shortcuts; only a focused one takes focus. */
export const ChatPaneSlots = createContext<{
  focused: boolean;
  /** Whether its group is, also while the side chat beside it is in use. */
  paneFocused: boolean;
  visible: boolean;
  /** The update pages and side chats its tab holds beside it. */
  pages: PageColumn | null;
  /** For a side chat beside its chat: that chat, whose title row already tells the project. */
  besideChat?: ScopedThreadRef;
  /** How the side chat beside it takes part in the group, as `focused` does for the chat. */
  sideChat: {
    readonly focused: boolean;
    readonly live: boolean;
    readonly background: boolean;
    readonly composer: ComposerHandleRef | null;
  } | null;
} | null>(null);

/**
 * The place of a group's tabs in the title bar: over the group. The groups end at the window's
 * right edge, so it counts from there and the session list never moves a tab. The first strip
 * begins at the window's left, and none covers the buttons at the ends.
 */
export function titleBarStripStyle(
  { x, width }: { readonly x: number; readonly width: number },
  gridWidth: number,
) {
  const start = `var(--chat-pane-drag-left, ${x}px)`;
  return {
    left:
      x === 0
        ? "var(--title-bar-left, 0px)"
        : `max(var(--title-bar-left, 0px), calc(100% - ${gridWidth}px + ${start}))`,
    right: `max(var(--title-bar-right, 0px), calc(${gridWidth}px - ${start} - var(--chat-pane-drag-width, ${width}px)))`,
  };
}

function SidebarToggle({ name, fill }: { name: string | undefined; fill: string | undefined }) {
  const gt = useGT();
  const { open } = useSidebar();
  const isListVisible = useSidebarVisibility();
  const { fresh, update, status } = useFrameBar();
  const failure = status?.failed ? status.label : null;
  const hasNews = !isListVisible && (fresh > 0 || update.isReady || failure !== null);
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "sidebar.toggle",
  );
  return (
    <span className="relative me-1.5 flex">
      <SharedTooltipTrigger
        render={<SidebarTrigger variant="ghost" fill={fill} aria-label={gt`Toggle main sidebar`} />}
        label={
          <>
            {name === undefined || open ? null : (
              <span className="block font-medium" dir="auto">
                {name}
              </span>
            )}
            {hasNews ? (
              <span className="block">
                {failure ?? gt`The bell or the gear below the list has news`}
              </span>
            ) : null}
            {shortcut ? gt`Toggle main sidebar (${{ shortcut }})` : gt`Toggle main sidebar`}
          </>
        }
        side="bottom"
      />
      {hasNews ? (
        <span
          aria-hidden
          data-list-news=""
          className={cn(
            "pointer-events-none absolute top-0 right-0 size-2 forced-color-adjust-none",
            failure === null ? "bg-notice" : "bg-destructive",
          )}
        />
      ) : null}
    </span>
  );
}

function SearchButton() {
  const gt = useGT();
  const shortcut = shortcutLabelForCommand(
    useAtomValue(primaryServerKeybindingsAtom),
    "commandPalette.toggle",
  );
  return (
    <SharedTooltipTrigger
      render={
        <Button
          variant="ghost"
          size="icon-xs"
          className="me-1.5 [-webkit-app-region:no-drag]"
          aria-label={gt`Command Palette`}
          onClick={() => openCommandPalette()}
        />
      }
      label={shortcut ? gt`Command Palette (${{ shortcut }})` : gt`Command Palette`}
      side="bottom"
    >
      <SearchIcon />
    </SharedTooltipTrigger>
  );
}

/** The top row of a window: its buttons at both ends, and the tabs between them. */
export function ChatPaneTitleBar({
  tabsRef,
  settingsOpen = false,
  hasSidebar = true,
  name,
}: {
  tabsRef: (node: HTMLDivElement | null) => void;
  settingsOpen?: boolean;
  /** A window without the session list has no button for it. */
  hasSidebar?: boolean;
  /** What the list is about, which its button tells while the list is closed. */
  name?: string | undefined;
}) {
  const workspace = useWorkspace(useWorkspaceWindow());
  const hasSearch = useClientSettings((settings) => settings.titleBarSearch);
  const color = workspace === null ? undefined : workspaceMark(workspace).color;
  const bar = useRef<HTMLElement>(null);
  const left = useRef<HTMLDivElement>(null);
  const right = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the strips how much room the buttons take, before paint
  useLayoutEffect(() => {
    const ends = [left.current, right.current];
    const [start, end] = ends;
    if (!bar.current || !start || !end) return;
    const { style } = bar.current;
    const measure = () => {
      style.setProperty("--title-bar-left", `${start.offsetWidth}px`);
      style.setProperty("--title-bar-right", `${end.offsetWidth}px`);
    };
    measure();
    return observeResize([start, end], measure);
  }, []);

  return (
    <header
      ref={bar}
      data-chat-pane-title-bar=""
      className={cn(
        "drag-region relative z-20 h-[calc(var(--workspace-topbar-height)+var(--workspace-controls-top))] shrink-0 border-b border-border bg-(--app-chrome-background) select-none",
        settingsOpen && "[&>*]:hidden",
      )}
    >
      <div ref={tabsRef} className="absolute inset-x-0 top-(--workspace-controls-top) bottom-0" />
      {/* The room for the system's buttons is a box, as a padding that changes tells no observer.
          Those buttons keep their side in every language, and so does what stands beside them. */}
      <div
        ref={left}
        dir="ltr"
        className="absolute top-(--workspace-controls-top) bottom-0 left-0 flex items-center forced-color-adjust-none"
        style={hasSidebar && color !== undefined ? { backgroundColor: color } : undefined}
      >
        {hasSidebar ? (
          <>
            <span className="w-(--workspace-controls-left) shrink-0" />
            <SidebarToggle name={name} fill={color} />
          </>
        ) : (
          <span className="shrink-0 [[data-popout-window-buttons]_&]:w-[var(--desktop-window-controls-inset,90px)]" />
        )}
      </div>
      <div
        ref={right}
        dir="ltr"
        className="absolute top-(--workspace-controls-top) right-0 bottom-0 flex items-center"
      >
        {hasSearch ? <SearchButton /> : null}
        <span
          className={cn(
            "shrink-0",
            hasSidebar
              ? "w-(--workspace-controls-right)"
              : "w-3 wco:w-(--workspace-native-controls-inset)",
          )}
        />
      </div>
      {color === undefined ? null : (
        <div
          aria-hidden
          data-workspace-line=""
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-1 forced-color-adjust-none"
          style={{ backgroundColor: color }}
        />
      )}
    </header>
  );
}
