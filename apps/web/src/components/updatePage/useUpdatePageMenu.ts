import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import type { SessionUpdateRow } from "@t3tools/contracts/sessionUpdates";
import { useGT } from "gt-react";
import type { MouseEvent } from "react";

import {
  canMoveToNewWindow,
  canOpenUpdatePageToSide,
  moveTabToNewWindow,
  openUpdatePageTab,
  readToolSurface,
  updatePageTab,
} from "~/chatPaneActions";
import { contextMenuSourceOf } from "~/contextMenuSource";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { readLocalApi } from "~/localApi";
import { paneWindowIdOf, threadPopoutsSupported } from "~/threadPopoutStore";
import { useUpdatePageActions } from "./useUpdatePageActions";

type UpdatePageMenuId = "side" | "window" | "settle" | "unread" | "copy" | "delete";

/** The menu of an update page, for its row in the session list and for its tab. */
export function useUpdatePageMenu(threadRef: ScopedThreadRef) {
  const gt = useGT();
  const view = useOwnerWindow();
  const actions = useUpdatePageActions(threadRef);
  /** A tab's own menu already offers the windows it can move to. */
  const readMenu = (row: SessionUpdateRow, place: "list" | "tab") => {
    const tab = updatePageTab(threadRef, row.id);
    const windowId = paneWindowIdOf(view);
    const isOpen = readToolSurface(tab) !== null;
    const blocked = !actions.canChange;
    const items: ReadonlyArray<ContextMenuItem<UpdatePageMenuId>> = [
      {
        id: "side",
        label: gt`Open to the side`,
        disabled: !canOpenUpdatePageToSide(tab, windowId),
      },
      ...(place === "list" && threadPopoutsSupported
        ? [
            {
              id: "window" as const,
              label: gt`Move to new window`,
              disabled: isOpen && !canMoveToNewWindow(tab),
            },
          ]
        : []),
      {
        id: "settle",
        label: row.isSettled
          ? gt({ context: "verb, take the page out of the settled ones" })`Open again`
          : gt({ context: "verb, put the page away as done" })`Settle`,
        separatorBefore: true,
        disabled: blocked,
      },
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
    const run = (id: UpdatePageMenuId) => {
      switch (id) {
        case "side":
          openUpdatePageTab(threadRef, row, "side", windowId);
          break;
        case "window":
          if (!isOpen) openUpdatePageTab(threadRef, row, "kept", windowId);
          moveTabToNewWindow(tab);
          break;
        case "settle":
          void actions.setSettled(row, !row.isSettled);
          break;
        case "unread":
          void actions.markUnread(row);
          break;
        case "copy":
          void actions.copyLink(row);
          break;
        case "delete":
          void actions.remove(row);
          break;
      }
    };
    return { items, run };
  };
  const openMenu = async (event: MouseEvent, row: SessionUpdateRow) => {
    event.preventDefault();
    event.stopPropagation();
    const { items, run } = readMenu(row, "list");
    const clicked = await readLocalApi()?.contextMenu.show(
      items,
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (clicked != null) run(clicked);
  };
  return { readMenu, openMenu };
}
