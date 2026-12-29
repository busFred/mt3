import { useLocation } from "@tanstack/react-router";
import { T } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";

import { MAIN_PANE_WINDOW } from "../../chatPaneLayout.logic";
import { cn } from "../../lib/utils";
import { isSidebarUtilityPage, useNavigateToMainApp } from "../sidebar/mainAppLocation";
import { SidebarThreadUndoNotice } from "../sidebar/SidebarThreadUndoNotice";
import { InlineButton } from "../ui/button";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebarMobile,
  useSidebarVisibility,
} from "../ui/sidebar";
import { FrameBarButtons, PinListButton, TerminalButton } from "./FrameBarButtons";
import { useFrameBar } from "./frameBarContext";

/** Words only for what needs the user: an update that failed, or a restart to put off. The bell shows one that runs. */
function StatusText() {
  const { status } = useFrameBar();
  if (status === null || (!status.failed && status.onLater === null)) return null;
  return (
    <SidebarMenuItem className="min-w-0 flex-1">
      <div className="flex items-center gap-1.5 ps-1 text-xs">
        <button
          type="button"
          className={cn(
            "min-w-0 flex-1 cursor-pointer truncate text-start tabular-nums outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset",
            status.failed ? "font-medium text-destructive" : "text-sidebar-foreground",
          )}
          onClick={status.show}
        >
          {status.label}
        </button>
        {status.onLater ? (
          <InlineButton onClick={status.onLater}>
            <T>Later</T>
          </InlineButton>
        ) : null}
      </div>
    </SidebarMenuItem>
  );
}

function BackButton() {
  const { windowId } = useFrameBar();
  const navigateToMainApp = useNavigateToMainApp();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const isOnUtilityPage = useLocation({
    select: ({ pathname }) => windowId === MAIN_PANE_WINDOW && isSidebarUtilityPage(pathname),
  });
  if (!isOnUtilityPage) return null;
  return (
    <SidebarMenuItem className="min-w-0 shrink">
      <SidebarMenuButton
        onClick={() => {
          if (isMobile) setOpenMobile(false);
          void navigateToMainApp();
        }}
      >
        <ArrowLeftIcon />
        <span>
          <T>Back</T>
        </span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** The bar below the session list. While the list is hidden, the handle has its buttons. */
export function FrameBarRow() {
  const isVisible = useSidebarVisibility();
  if (!isVisible) return <div className="h-8" />;
  return (
    <SidebarMenu className="flex-row items-center">
      <FrameBarButtons along="row" />
      <BackButton />
      <SidebarThreadUndoNotice />
      <StatusText />
      {/* Takes back one of the two gaps beside it. */}
      <li aria-hidden className="ms-auto -me-1" />
      <PinListButton />
      <TerminalButton along="row" />
    </SidebarMenu>
  );
}
