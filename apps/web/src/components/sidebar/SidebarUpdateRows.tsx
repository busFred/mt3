import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUpdateRow } from "@t3tools/contracts/sessionUpdates";
import { type MouseEvent, useState, useSyncExternalStore } from "react";

import { openUpdatePage, subscribeChatPanes, updatePageInFront } from "~/chatPaneActions";
import { openContextMenuFromKeyboard } from "~/contextMenuSource";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { sessionUpdateRowsAtom } from "~/state/sessionUpdates";
import { textDirection } from "~/textDirection";
import { paneWindowIdOf } from "~/threadPopoutStore";
import { groupUpdateRows, type MovedPages, moveUpdateRow } from "../updatePage/updateRows.logic";
import { UpdateMark } from "../updatePage/UpdateMark";
import { useUpdatePageActions } from "../updatePage/useUpdatePageActions";
import { useUpdatePageMenu } from "../updatePage/useUpdatePageMenu";
import { SidebarPointerSensor } from "../Sidebar.pointer";
import { useSidebar } from "../ui/sidebar";
import { useIsClickedRow } from "./clickedRow";
import { hidePinnedRowDrag, showPinnedRowDrag } from "./pinnedRowDrag";
import { SIDEBAR_CHILD_ROW_CLASS_NAME, sidebarOpenRowClassName } from "./SidebarSectionLine";
import { SidebarRowTitle } from "./SidebarStatusDot";

const ROW = "data-update-row";
const DRAG_DISTANCE_PX = 6;

/** Drags a page's row between the open ones of its group. A finger scrolls the list instead. */
function startRowDrag(event: PointerEvent, id: string, onDrop: (over: string) => void) {
  if (!event.isPrimary || event.button !== 0 || event.pointerType === "touch") return;
  const row = (event.target as Element | null)?.closest<HTMLElement>(`[${ROW}]`);
  const list = row?.closest("ul") ?? null;
  const show = (point: Parameters<typeof showPinnedRowDrag>[2]) =>
    showPinnedRowDrag(list, id, point, () => true, ROW);
  return new SidebarPointerSensor({
    event,
    active: id,
    options: {
      distance: DRAG_DISTANCE_PX,
      onAttach: () => {},
      onFinish: hidePinnedRowDrag,
      onMove: (point) => {
        show(point);
        return true;
      },
      onDrop: (point) => {
        const over = show(point);
        if (over !== null) onDrop(over);
        return true;
      },
    },
    onStart: () => {},
    onMove: () => {},
    onPending: () => {},
    onAbort: () => {},
    onCancel: () => {},
    onEnd: () => {},
  });
}

/** A session's pages for its group, with what the rows do. */
export function useUpdateRows(threadKey: string, threadRef: ScopedThreadRef) {
  const rows = useAtomValue(sessionUpdateRowsAtom(threadKey));
  const { canChange, move } = useUpdatePageActions(threadRef);
  const [moved, setMoved] = useState<MovedPages | null>(null);
  const { open, settled, unseen } = groupUpdateRows(rows, moved);
  const moveRow = async (row: SessionUpdateRow, to: string | -1 | 1) => {
    const change = moveUpdateRow(open, row.id, to);
    if (change === null) return;
    const mine = { from: rows, open: change.open };
    setMoved(mine);
    const kept = await move(row.id, change.beforeId);
    if (!kept) setMoved((current) => (current === mine ? null : current));
  };
  return { open, settled, unseen, moveRow: canChange ? moveRow : null };
}

export function SidebarUpdateRow({
  threadRef,
  row,
  groupKey,
  onMove,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly row: SessionUpdateRow;
  readonly groupKey: string;
  /** Null for a settled page, and where the owner may not change the order. */
  readonly onMove: ((row: SessionUpdateRow, to: string | -1 | 1) => Promise<void>) | null;
}) {
  const view = useOwnerWindow();
  const windowId = paneWindowIdOf(view);
  const { isMobile, setOpenMobile } = useSidebar();
  const { openMenu } = useUpdatePageMenu(threadRef);
  const active = useSyncExternalStore(subscribeChatPanes, () =>
    updatePageInFront(windowId, threadRef, row.id),
  );
  const rowKey = `${groupKey}:${row.id}`;
  const isClicked = useIsClickedRow(rowKey, active);
  // As a session's own row: a click shows a preview, Alt opens to the side, the others keep it.
  const open = (event: MouseEvent) => {
    if (event.type === "auxclick" && event.button !== 1) return;
    event.preventDefault();
    if (isMobile) setOpenMobile(false);
    const keep = event.metaKey || event.ctrlKey || event.button === 1 || event.type === "dblclick";
    openUpdatePage(threadRef, row, event.altKey ? "side" : keep ? "kept" : "preview", windowId);
  };
  return (
    <div {...(onMove ? { [ROW]: row.id } : {})} className="data-[pin-lifted]:opacity-35">
      <button
        type="button"
        data-sidebar-row={rowKey}
        data-sidebar-parent={groupKey}
        aria-current={active ? "page" : undefined}
        aria-keyshortcuts={onMove ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
        onPointerDown={(event) => {
          event.stopPropagation();
          if (onMove) startRowDrag(event.nativeEvent, row.id, (over) => void onMove(row, over));
        }}
        onClick={open}
        onDoubleClick={open}
        onAuxClick={open}
        onContextMenu={(event) => void openMenu(event, row)}
        onKeyDown={(event) => {
          if (onMove && event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
            event.preventDefault();
            event.stopPropagation();
            void onMove(row, event.key === "ArrowUp" ? -1 : 1);
            return;
          }
          openContextMenuFromKeyboard(event);
        }}
        className={cn(SIDEBAR_CHILD_ROW_CLASS_NAME, active && sidebarOpenRowClassName(isClicked))}
      >
        <SidebarRowTitle end={row.mark ? <UpdateMark mark={row.mark} /> : null}>
          <span className={cn("block", row.mark && "font-semibold")} dir={textDirection(row.name)}>
            {row.name}
          </span>
        </SidebarRowTitle>
      </button>
    </div>
  );
}
