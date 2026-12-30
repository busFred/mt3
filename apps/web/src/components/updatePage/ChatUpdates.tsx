import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUpdateRow, SessionUpdateSectionId } from "@t3tools/contracts/sessionUpdates";
import { useGT } from "gt-react";
import { ChevronRightIcon, FileChartColumnIcon, MessageSquareIcon } from "lucide-react";
import { type MouseEvent, useState } from "react";

import { openUpdatePage, updateChatPages } from "~/chatPaneActions";
import { openContextMenuFromKeyboard } from "~/contextMenuSource";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useClientSettings } from "~/hooks/useSettings";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { type PageColumn, setColumnBehind, shownSideChat } from "~/pageColumn.logic";
import { sessionUpdateRowsAtom } from "~/state/sessionUpdates";
import { textDirection } from "~/textDirection";
import { paneWindowIdOf } from "~/threadPopoutStore";
import { dateTimeFormatOf, formatTimeOrDay } from "~/timestampFormat";
import {
  SIDEBAR_ROW_OPEN_CLASS_NAME,
  sidebarRowClassName,
  SidebarSectionLine,
} from "../sidebar/SidebarSectionLine";
import { SidebarRowTitle } from "../sidebar/SidebarStatusDot";
import { SectionBar } from "../sidebar/SidebarTopSectionBar";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { askForSection } from "./sectionJump";
import { UpdateMark } from "./UpdateMark";
import { groupUpdateRows } from "./updateRows.logic";
import { useUpdatePageMenu } from "./useUpdatePageMenu";

const ROW_BUTTON_CLASS_NAME =
  "flex min-w-0 flex-1 cursor-pointer items-start gap-1.5 py-1.25 pe-2.5 text-start text-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** A page, and below it its sections while they are shown. */
function PageRow({
  threadRef,
  row,
  isShown,
  isExpanded,
  onExpand,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly row: SessionUpdateRow;
  readonly isShown: boolean;
  readonly isExpanded: boolean;
  readonly onExpand: (isExpanded: boolean) => void;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const { openMenu } = useUpdatePageMenu(threadRef);
  const timestampFormat = useClientSettings(dateTimeFormatOf);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const outline = row.outline ?? [];
  // As in the session list: a click shows a preview, Alt opens to the side, the others keep it.
  const open = (event: MouseEvent, sectionId: SessionUpdateSectionId | null) => {
    if (event.type === "auxclick" && event.button !== 1) return;
    event.preventDefault();
    const keep = event.metaKey || event.ctrlKey || event.button === 1 || event.type === "dblclick";
    const mode = event.altKey ? "side" : keep ? "kept" : "preview";
    askForSection(threadRef, row.id, sectionId);
    openUpdatePage(threadRef, row, mode, paneWindowIdOf(view), "chat");
  };
  const opens = (sectionId: SessionUpdateSectionId | null) => {
    const onOpen = (event: MouseEvent) => open(event, sectionId);
    return { onClick: onOpen, onDoubleClick: onOpen, onAuxClick: onOpen };
  };
  return (
    <>
      <li className={sidebarRowClassName(0)}>
        <div
          className={cn(
            "flex items-start text-sidebar-foreground hover:bg-sidebar-row-hover",
            isShown && SIDEBAR_ROW_OPEN_CLASS_NAME,
          )}
        >
          {outline.length > 0 ? (
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-label={gt`Sections of ${{ page: row.name }}`}
              onClick={() => onExpand(!isExpanded)}
              className="flex shrink-0 cursor-pointer items-start self-stretch py-2 ps-1.5 pe-1 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <ChevronRightIcon className={cn("size-3.5", isExpanded && "rotate-90")} />
            </button>
          ) : (
            <span aria-hidden className="w-6 shrink-0" />
          )}
          <button
            type="button"
            aria-current={isShown ? "page" : undefined}
            {...opens(null)}
            onContextMenu={(event) => void openMenu(event, row)}
            onKeyDown={openContextMenuFromKeyboard}
            className={ROW_BUTTON_CLASS_NAME}
          >
            {row.mark ? <UpdateMark mark={row.mark} /> : null}
            <SidebarRowTitle
              end={
                <span className="flex items-center text-xs tabular-nums">
                  {formatTimeOrDay(row.updatedAt, timestampFormat, now)}
                </span>
              }
            >
              <span
                className={cn("block", row.mark && "font-semibold")}
                dir={textDirection(row.name)}
              >
                {row.name}
              </span>
            </SidebarRowTitle>
          </button>
        </div>
      </li>
      {isExpanded
        ? outline.map((section, index) => (
            <li
              key={section.id}
              // The last line ends the page, so it is as long as the line of a page.
              className={cn(
                sidebarRowClassName(1),
                index === outline.length - 1 && "after:start-0",
              )}
            >
              <SidebarSectionLine />
              <button
                type="button"
                {...opens(section.id)}
                className={cn(
                  ROW_BUTTON_CLASS_NAME,
                  "w-full ps-3 text-sidebar-foreground hover:bg-sidebar-row-hover",
                )}
              >
                <span className="shrink-0 tabular-nums">{index + 1}.</span>
                {/* On a new page every section is new, which its own tag says once. */}
                {section.mark && row.mark !== "new" ? <UpdateMark mark={section.mark} /> : null}
                <span
                  className="line-clamp-2 min-w-0 flex-1 wrap-anywhere"
                  dir={textDirection(section.heading)}
                >
                  {section.heading}
                </span>
              </button>
            </li>
          ))
        : null}
    </>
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

/** Lists the pages of a chat's session. Where the column covers the chat, it goes between the two. */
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
  const [expanded, setExpanded] = useState<ReadonlySet<SessionUpdateRow["id"]>>(new Set());
  const switches = isCover && pages !== null;
  if (rows.length === 0 && !switches) return null;
  const { open: openRows, settled, archived, unseen } = groupUpdateRows(rows, null);
  const isShown = switches ? !pages.isBehind : pages !== null && shownSideChat(pages) === null;
  const hasPages = rows.length > 0;
  const label = hasPages
    ? gt({ context: "pages an agent keeps for the user about a session" })`Updates`
    : gt`Side chats`;
  const onOpenChange = (next: boolean) => {
    if (!next || !switches) return setOpen(next);
    updateChatPages(threadRef, paneWindowIdOf(view), (column) =>
      setColumnBehind(column, column.isBehind !== true),
    );
  };
  const renderRow = (row: SessionUpdateRow) => (
    <PageRow
      key={row.id}
      threadRef={threadRef}
      row={row}
      isShown={isShown && pages?.shownId === row.id}
      isExpanded={expanded.has(row.id)}
      onExpand={(isExpanded) =>
        setExpanded(
          (ids) => new Set(isExpanded ? [...ids, row.id] : [...ids].filter((id) => id !== row.id)),
        )
      }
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
        {hasPages ? <FileChartColumnIcon /> : <MessageSquareIcon />}
        {label}
        {unseen > 0 ? (
          <Badge variant="outline">
            {gt({ context: "how many update pages are new or changed" })`${{ count: unseen }} new`}
          </Badge>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup aria-label={label} align="end" padding="none">
        <ul className="flex max-h-(--available-height) min-h-74 w-72 flex-col overflow-y-auto bg-sidebar text-sidebar-foreground">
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
