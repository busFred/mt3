import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, Var } from "gt-react";
import { ExternalLinkIcon, FileChartColumnIcon, XIcon } from "lucide-react";
import type { CSSProperties } from "react";

import { openUpdatePage, updateChatPages, updatePageTab } from "~/chatPaneActions";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { scrollStripByWheel } from "~/lib/stripWheel";
import { cn } from "~/lib/utils";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { closeColumnPage, keepColumnPage, type PageColumn } from "~/pageColumn.logic";
import { sessionUpdateRowsAtom } from "~/state/sessionUpdates";
import { textDirection } from "~/textDirection";
import { paneWindowIdOf } from "~/threadPopoutStore";
import { startColumnPageDrag } from "../chat/threadContextDrag";
import { TabFrame, TabList, TabTitle } from "../TabFrame";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useColumnPageMenu } from "../usePaneTabMenu";
import { UpdateMark } from "./UpdateMark";
import UpdatePage from "./UpdatePage";

/** The update pages beside a chat, or over it where both have no room, with a tab for each. */
export function ChatPages({
  threadRef,
  pages: column,
  cwd,
  visible,
  isCover,
  style,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly pages: PageColumn;
  readonly cwd: string | undefined;
  readonly visible: boolean;
  readonly isCover: boolean;
  readonly style?: CSSProperties | undefined;
}) {
  const gt = useGT();
  const windowId = paneWindowIdOf(useOwnerWindow());
  const threadKey = scopedThreadKey(threadRef);
  const rows = useAtomValue(sessionUpdateRowsAtom(threadKey));
  const openMenu = useColumnPageMenu(threadRef, column);
  const pages = column.pages.map((page) => {
    const row = rows.find(({ id }) => id === page.id);
    return {
      ...page,
      row,
      name:
        (row?.name ?? page.name) || gt({ context: "name of an update page not read yet" })`Update`,
    };
  });
  const shown = pages.find(({ id }) => id === column.shownId)!;
  const update = (change: (column: PageColumn) => PageColumn | null) =>
    updateChatPages(threadRef, windowId, change);
  const show = (shownId: PageColumn["shownId"]) => update((now) => ({ ...now, shownId }));
  return (
    <div
      {...workspaceAreaProps("panel", 4, gt`Update pages beside the chat`)}
      data-workspace-focus-key={`panel:pages:${threadKey}`}
      data-chat-pages=""
      style={style}
      className={cn(
        "flex min-h-0 min-w-0 flex-col bg-background outline-none",
        isCover ? "absolute inset-0 z-30" : "shrink-0 border-s border-border",
      )}
    >
      <div
        data-chat-pane-tab-bar=""
        className="flex h-8 shrink-0 items-center gap-0.5 border-b border-border px-1.5"
      >
        <div
          ref={(element) => (element ? scrollStripByWheel(element) : undefined)}
          data-chat-pane-tabs=""
          className="flex min-w-0 gap-0.5 self-end overflow-x-auto [scrollbar-width:none]"
        >
          <TabList
            label={gt`Open update pages`}
            count={pages.length}
            selected={pages.indexOf(shown)}
            onShow={(index) => show(pages[index]!.id)}
          >
            {pages.map(({ id, name, row }) => (
              <TabFrame
                key={id}
                title={name}
                selected={id === column.shownId}
                onShow={() => show(id)}
                onDoubleClick={() => update((now) => keepColumnPage(now, id))}
                onClose={() => update((now) => closeColumnPage(now, id))}
                onMenu={(event) => void openMenu(event, id)}
                onPointerDown={(event) =>
                  startColumnPageDrag(event, updatePageTab(threadRef, id), name)
                }
                mark={row?.mark ? <UpdateMark mark={row.mark} /> : null}
              >
                <FileChartColumnIcon aria-hidden className="size-4 shrink-0" />
                <span dir={textDirection(name)} className="flex min-w-0">
                  <TabTitle isPreview={column.previewId === id} title={name} />
                </span>
              </TabFrame>
            ))}
          </TabList>
        </div>
        <span aria-hidden className="flex-1" />
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              className="shrink-0"
              aria-label={gt`Open in new tab`}
              onClick={() => openUpdatePage(threadRef, shown, "kept", windowId, "tab")}
            />
          }
          label={gt`Open in new tab`}
          side="bottom"
        >
          <ExternalLinkIcon />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              className="me-1 shrink-0"
              aria-label={gt`Close the column`}
              onClick={() => update(() => null)}
            />
          }
          label={gt`Close the column`}
          side="bottom"
        >
          <XIcon />
        </SharedTooltipTrigger>
      </div>
      <UpdatePage
        key={shown.id}
        threadRef={threadRef}
        pageId={shown.id}
        name={shown.name}
        cwd={cwd}
        visible={visible}
        besideChat={isCover ? "covers" : "beside"}
      />
    </div>
  );
}

/** Where a dragged page goes back beside its chat. */
export function PageDropSpot({
  title,
  isFree,
  style,
}: {
  readonly title: string;
  /** Whether it has its own room beside the chat, or lies over the pages that are there. */
  readonly isFree: boolean;
  /** Its width beside the chat; without one it lies over the chat's end half. */
  readonly style?: CSSProperties | undefined;
}) {
  return (
    <div
      style={style}
      className={cn(
        "pointer-events-none flex bg-background p-2",
        style && isFree
          ? "shrink-0 border-s border-border"
          : cn("absolute inset-y-0 end-0 z-40", !style && "w-1/2"),
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 border-2 border-dashed border-primary bg-primary/12 px-4 text-center text-sm font-semibold text-foreground">
        <T>Drop here</T>
        <span className="max-w-full wrap-anywhere">
          <T>
            <Var>
              <bdi>{title}</bdi>
            </Var>{" "}
            goes back into this chat
          </T>
        </span>
      </div>
    </div>
  );
}
