import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUpdateRow } from "@t3tools/contracts/sessionUpdates";
import { useGT } from "gt-react";
import { FileChartColumnIcon } from "lucide-react";
import { type MouseEvent, useState } from "react";

import { openUpdatePage, updateChatPages } from "~/chatPaneActions";
import { openContextMenuFromKeyboard } from "~/contextMenuSource";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useClientSettings } from "~/hooks/useSettings";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import type { PageColumn } from "~/pageColumn.logic";
import { sessionUpdateRowsAtom } from "~/state/sessionUpdates";
import { textDirection } from "~/textDirection";
import { paneWindowIdOf } from "~/threadPopoutStore";
import { formatTimeOrDay } from "~/timestampFormat";
import { SIDEBAR_ROW_OPEN_CLASS_NAME, sidebarRowClassName } from "../sidebar/SidebarSectionLine";
import { SidebarRowTitle } from "../sidebar/SidebarStatusDot";
import { SectionBar } from "../sidebar/SidebarTopSectionBar";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { UpdateMark } from "./UpdateMark";
import { groupUpdateRows } from "./updateRows.logic";
import { useUpdatePageMenu } from "./useUpdatePageMenu";

function PageRow({
  threadRef,
  row,
  isShown,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly row: SessionUpdateRow;
  readonly isShown: boolean;
}) {
  const view = useOwnerWindow();
  const { openMenu } = useUpdatePageMenu(threadRef);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  // As in the session list: a click shows a preview, Alt opens to the side, the others keep it.
  const open = (event: MouseEvent) => {
    if (event.type === "auxclick" && event.button !== 1) return;
    event.preventDefault();
    const keep = event.metaKey || event.ctrlKey || event.button === 1 || event.type === "dblclick";
    const mode = event.altKey ? "side" : keep ? "kept" : "preview";
    openUpdatePage(threadRef, row, mode, paneWindowIdOf(view), "chat");
  };
  return (
    <li className={sidebarRowClassName(0)}>
      <button
        type="button"
        aria-current={isShown ? "page" : undefined}
        onClick={open}
        onDoubleClick={open}
        onAuxClick={open}
        onContextMenu={(event) => void openMenu(event, row)}
        onKeyDown={openContextMenuFromKeyboard}
        className={cn(
          "flex w-full cursor-pointer items-start py-1.25 ps-3.5 pe-2.5 text-start text-sm text-sidebar-foreground outline-none select-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          isShown && SIDEBAR_ROW_OPEN_CLASS_NAME,
        )}
      >
        <SidebarRowTitle
          end={
            <span className="flex items-center gap-2 text-xs tabular-nums">
              {row.mark ? <UpdateMark mark={row.mark} /> : null}
              {formatTimeOrDay(row.updatedAt, timestampFormat, now)}
            </span>
          }
        >
          <span className={cn("block", row.mark && "font-semibold")} dir={textDirection(row.name)}>
            {row.name}
          </span>
        </SidebarRowTitle>
      </button>
    </li>
  );
}

/** Pages that are put away, below a bar like the one of a section of the session list. */
function PutAwayPages({
  label,
  rows,
  renderRow,
}: {
  readonly label: string;
  readonly rows: readonly SessionUpdateRow[];
  readonly renderRow: (row: SessionUpdateRow) => React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  if (rows.length === 0) return null;
  return (
    <>
      <SectionBar
        label={label}
        ground="project"
        count={rows.length}
        expanded={expanded}
        hasRows={false}
        onToggle={() => setExpanded((open) => !open)}
      />
      {expanded ? rows.map(renderRow) : null}
    </>
  );
}

/** Lists the pages of a chat's session. Where they cover the chat, it goes between the two. */
export function ChatUpdatesButton({
  threadRef,
  pages,
  isCover,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly pages: PageColumn | null;
  readonly isCover: boolean;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const rows = useAtomValue(sessionUpdateRowsAtom(scopedThreadKey(threadRef)));
  const [open, setOpen] = useState(false);
  if (rows.length === 0) return null;
  const { open: openRows, settled, archived, unseen } = groupUpdateRows(rows, null);
  const isShown = pages !== null && !(isCover && pages.isBehind);
  const label = gt({ context: "pages an agent keeps for the user about a session" })`Updates`;
  const onOpenChange = (next: boolean) => {
    if (!next || !isCover || pages === null) return setOpen(next);
    updateChatPages(threadRef, paneWindowIdOf(view), ({ isBehind, ...column }) =>
      isBehind ? column : { ...column, isBehind: true },
    );
  };
  const renderRow = (row: SessionUpdateRow) => (
    <PageRow
      key={row.id}
      threadRef={threadRef}
      row={row}
      isShown={isShown && pages.shownId === row.id}
    />
  );
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="xs"
            data-toolbar-control=""
            {...(isShown ? { "aria-pressed": true, "data-pressed": "" } : {})}
          />
        }
      >
        <FileChartColumnIcon />
        {label}
        {unseen > 0 ? (
          <Badge variant="outline">
            {gt({ context: "how many update pages are new or changed" })`${{ count: unseen }} new`}
          </Badge>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup aria-label={label} align="end" padding="none">
        <ul className="flex min-h-74 w-72 flex-col bg-sidebar text-sidebar-foreground">
          {openRows.map(renderRow)}
          <li role="presentation" className="flex-1" />
          <PutAwayPages
            label={gt({ context: "group of update pages that are done" })`Settled`}
            rows={settled}
            renderRow={renderRow}
          />
          <PutAwayPages
            label={gt({ context: "group of update pages in the archive" })`Archive`}
            rows={archived}
            renderRow={renderRow}
          />
        </ul>
      </PopoverPopup>
    </Popover>
  );
}
