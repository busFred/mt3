import { T } from "gt-react";
import {
  AppWindowIcon,
  FileChartColumnIcon,
  MessagesSquareIcon,
  SquareTerminalIcon,
} from "lucide-react";
import { createPortal } from "react-dom";

import type { PaneTab } from "~/chatPaneLayout.logic";
import { textDirection } from "~/textDirection";

import { cn } from "~/lib/utils";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { usePortalContainer } from "../ui/portal-container";
import {
  NEW_WINDOW_SPOT_ATTRIBUTE,
  TERMINAL_BAR_HEIGHT,
  useThreadContextDragGhost,
} from "./threadContextDrag";

const GHOST_ICON_CLASS_NAME = "size-4 shrink-0 text-secondary-label";

/** Other tools go by their name: their icons would load with the app. */
function GhostIcon({ tab }: { tab: PaneTab | null }) {
  if (tab?.kind !== "tool") return <MessagesSquareIcon className={GHOST_ICON_CLASS_NAME} />;
  if (tab.surfaceId.startsWith("update-page:"))
    return <FileChartColumnIcon className={GHOST_ICON_CLASS_NAME} />;
  return tab.surfaceId.startsWith("terminal:") ? (
    <SquareTerminalIcon className={GHOST_ICON_CLASS_NAME} />
  ) : null;
}

export function ThreadContextDragGhost() {
  const ghost = useThreadContextDragGhost();
  const view = useOwnerWindow();
  const container = usePortalContainer();
  if (ghost?.view !== view) return null;
  const { terminalBar } = ghost;
  return createPortal(
    <>
      {terminalBar === null ? null : (
        <div
          data-terminal-bar-spot={terminalBar.over ? "over" : "shown"}
          className={cn(
            "pointer-events-none fixed z-[98]",
            terminalBar.over &&
              "after:absolute after:inset-0 after:border-2 after:border-primary/70 after:bg-primary/20",
          )}
          style={{
            left: terminalBar.left,
            top: terminalBar.top,
            width: terminalBar.width,
            height: terminalBar.height,
          }}
        >
          <div
            className="sidebar-divider-ground flex items-center gap-2 border-t border-border px-3 text-sm text-foreground"
            style={{ height: TERMINAL_BAR_HEIGHT }}
          >
            <SquareTerminalIcon aria-hidden className="size-4 shrink-0" />
            <T>Terminal bar</T>
          </div>
        </div>
      )}
      {ghost.newWindowSpot === null ? null : (
        <div
          {...{ [NEW_WINDOW_SPOT_ATTRIBUTE]: "" }}
          className={cn(
            // In the middle, and smaller in a small window, so the groups keep room to take the tab.
            "pointer-events-none fixed top-1/2 left-1/2 z-[99] flex -translate-1/2 flex-col items-center gap-2.5 border border-new-window-over bg-new-window text-lg font-bold whitespace-nowrap text-white shadow-md",
            ghost.newWindowSpot === "over" && "bg-new-window-over outline-2 outline-white",
          )}
          style={{ padding: "min(34px, 5vh) min(90px, 10vw)" }}
        >
          <AppWindowIcon className="size-11 shrink-0" />
          <T>New window</T>
        </div>
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[100] flex max-w-72 items-center gap-2 rounded-lg border bg-popover px-3 py-2 text-sm shadow-lg"
        style={{ transform: `translate(${ghost.x + 12}px, ${ghost.y + 12}px)` }}
      >
        <GhostIcon tab={ghost.tab} />
        <span className="truncate" dir={textDirection(ghost.title)}>
          {ghost.title}
        </span>
        {ghost.count > 1 ? (
          <span className="shrink-0 rounded-full bg-muted px-1.5 text-xs text-secondary-label">
            +{ghost.count - 1}
          </span>
        ) : null}
      </div>
    </>,
    container ?? document.body,
  );
}
