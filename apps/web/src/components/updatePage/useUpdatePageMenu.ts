import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import type { SessionUpdateRow } from "@t3tools/contracts/sessionUpdates";
import { useGT } from "gt-react";
import type { MouseEvent } from "react";

import {
  canMoveToNewWindow,
  canOpenUpdatePageToSide,
  moveTabToNewWindow,
  openUpdatePage,
  readToolSurface,
  updatePageTab,
} from "~/chatPaneActions";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { readLocalApi } from "~/localApi";
import { archivesUpdatesAtom } from "~/state/sessionUpdates";
import { paneWindowIdOf, threadPopoutsSupported } from "~/threadPopoutStore";
import { GROUP_STATUS_PAGE_ID } from "../statusPage/statusPageId";
import { useUpdatePageActions } from "./useUpdatePageActions";

type UpdatePageMenuId =
  | "chat"
  | "tab"
  | "side"
  | "window"
  | "settle"
  | "archive"
  | "unread"
  | "copy"
  | "delete";

/** The menu of an update page, for its row in a list and for its tab. */
export function useUpdatePageMenu(threadRef: ScopedThreadRef) {
  const gt = useGT();
  const view = useOwnerWindow();
  const actions = useUpdatePageActions(threadRef);
  const hasArchive = useAtomValue(archivesUpdatesAtom(threadRef.environmentId));
  const readPutAway = (
    row: SessionUpdateRow,
    blocked: boolean,
  ): ReadonlyArray<ContextMenuItem<UpdatePageMenuId>> => [
    {
      id: "settle",
      label: row.isSettled
        ? gt({ context: "verb, take the page out of the settled ones" })`Open again`
        : gt({ context: "verb, put the page away as done" })`Settle`,
      separatorBefore: true,
      disabled: blocked,
    },
    ...(row.isSettled && !row.isArchived && hasArchive
      ? [
          {
            id: "archive" as const,
            label: gt({ context: "verb, put the settled page in the archive" })`Archive`,
            disabled: blocked,
          },
        ]
      : []),
    {
      id: "unread",
      label: gt`Mark unread`,
      disabled: blocked || row.mark !== null,
    },
    { id: "copy", label: gt`Copy link`, separatorBefore: true },
    {
      id: "delete",
      label: gt({ context: "verb, delete the update page" })`Delete…`,
      separatorBefore: true,
      destructive: true,
      disabled: blocked,
    },
  ];
  /**
   * A tab leaves out where it is, and its own menu already offers the windows it can move to. A
   * Status page comes without a row: there is nothing to put away.
   */
  const readMenu = (
    page: SessionUpdateRow | Pick<SessionUpdateRow, "id" | "name">,
    place: "list" | "tab" | "column",
  ) => {
    const row = "revision" in page ? page : null;
    const tab = updatePageTab(threadRef, page.id);
    const windowId = paneWindowIdOf(view);
    const isOpen = readToolSurface(tab) !== null;
    const blocked = !actions.canChange;
    const items: ReadonlyArray<ContextMenuItem<UpdatePageMenuId>> = [
      // A group has no chat of its own.
      ...(place === "column" || page.id === GROUP_STATUS_PAGE_ID
        ? []
        : [{ id: "chat" as const, label: gt`Open with session` }]),
      ...(place === "tab" ? [] : [{ id: "tab" as const, label: gt`Open in new tab` }]),
      {
        id: "side",
        label: gt`Open to the side`,
        disabled: !canOpenUpdatePageToSide(tab, windowId),
      },
      ...(place !== "tab" && threadPopoutsSupported
        ? [
            {
              id: "window" as const,
              label: gt`Move to new window`,
              disabled: isOpen && !canMoveToNewWindow(tab),
            },
          ]
        : []),
      ...(row === null ? [] : readPutAway(row, blocked)),
    ];
    const run = (id: UpdatePageMenuId) => {
      switch (id) {
        case "chat":
        case "tab":
          openUpdatePage(threadRef, page, "kept", windowId, id);
          break;
        case "side":
          openUpdatePage(threadRef, page, "side", windowId);
          break;
        case "window":
          if (!isOpen) openUpdatePage(threadRef, page, "kept", windowId, "tab");
          moveTabToNewWindow(tab);
          break;
        case "settle":
          if (row) void actions.setSettled(row, !row.isSettled);
          break;
        case "archive":
          if (row) void actions.archive(row);
          break;
        case "unread":
          if (row) void actions.markUnread(row);
          break;
        case "copy":
          if (row) void actions.copyLink(row);
          break;
        case "delete":
          if (row) void actions.remove(row);
          break;
      }
    };
    return { items, run };
  };
  const openMenu = async (event: MouseEvent, page: Parameters<typeof readMenu>[0]) => {
    event.preventDefault();
    event.stopPropagation();
    const { items, run } = readMenu(page, "list");
    const clicked = await readLocalApi()?.contextMenu.show(
      items,
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (clicked != null) run(clicked);
  };
  return { readMenu, openMenu };
}
