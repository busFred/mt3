import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { FileChartColumnIcon } from "lucide-react";
import { type MouseEvent, useSyncExternalStore } from "react";

import { openUpdatePage, subscribeChatPanes, updatePageInFront } from "~/chatPaneActions";
import { openContextMenuFromKeyboard } from "~/contextMenuSource";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { paneWindowIdOf } from "~/threadPopoutStore";
import { STATUS_PAGE_ID } from "../statusPage/statusPageId";
import { useStatusPageMenu, useStatusPageName } from "../statusPage/useStatusPage";
import { useSidebar } from "../ui/sidebar";
import { useIsClickedRow } from "./clickedRow";
import { sidebarOpenRowClassName } from "./SidebarSectionLine";

/** Opens the page about the sessions that this one started. Level with the headings below it. */
export function SidebarStatusRow({
  threadRef,
  sessionKey,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly sessionKey: string;
}) {
  const windowId = paneWindowIdOf(useOwnerWindow());
  const name = useStatusPageName();
  const { isMobile, setOpenMobile } = useSidebar();
  const openMenu = useStatusPageMenu(threadRef);
  const active = useSyncExternalStore(subscribeChatPanes, () =>
    updatePageInFront(windowId, threadRef, STATUS_PAGE_ID),
  );
  const rowKey = `${sessionKey}:status`;
  const isClicked = useIsClickedRow(rowKey, active);
  // As a session's own row: a click shows a preview, Alt opens to the side, the others keep it.
  const open = (event: MouseEvent) => {
    if (event.type === "auxclick" && event.button !== 1) return;
    event.preventDefault();
    if (isMobile) setOpenMobile(false);
    const keep = event.metaKey || event.ctrlKey || event.button === 1 || event.type === "dblclick";
    const mode = event.altKey ? "side" : keep ? "kept" : "preview";
    openUpdatePage(threadRef, { id: STATUS_PAGE_ID, name }, mode, windowId);
  };
  return (
    <button
      type="button"
      data-sidebar-row={rowKey}
      data-sidebar-parent={sessionKey}
      aria-current={active ? "page" : undefined}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={open}
      onDoubleClick={open}
      onAuxClick={open}
      onContextMenu={(event) => void openMenu(event, STATUS_PAGE_ID)}
      onKeyDown={openContextMenuFromKeyboard}
      className={cn(
        "flex w-full cursor-pointer items-center gap-1.5 rounded-md py-1 ps-1 pe-1.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        active
          ? sidebarOpenRowClassName(isClicked)
          : "text-sidebar-muted-foreground hover:bg-sidebar-row-hover",
      )}
    >
      {/* Where the headings have their arrow. */}
      <span aria-hidden className="size-3.5 shrink-0" />
      <FileChartColumnIcon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{name}</span>
    </button>
  );
}
