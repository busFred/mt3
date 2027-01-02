import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import type { UpdatePageClick } from "@t3tools/contracts/settings";
import { useNavigate } from "@tanstack/react-router";

import type { UpdatePageOpenMode } from "~/chatPaneActions";
import { getClientSettings } from "~/hooks/useSettings";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { openPanelInPlace, useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { sessionUpdateRowsAtom } from "~/state/sessionUpdates";
import { paneWindowIdOf } from "~/threadPopoutStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import { loadedVscodeLayout } from "~/vscodeLayout";

/**
 * Opens an update page from outside its session's list: with its chat or as a tab, or in the layout
 * without tabs in its session's panel, which has one place and no side.
 */
export function useOpenUpdatePage() {
  const navigate = useNavigate();
  const view = useOwnerWindow();
  return (
    threadRef: ScopedThreadRef,
    id: SessionUpdateId,
    mode: UpdatePageOpenMode,
    /** Other than what the setting says; only the layout with tabs has the choice. */
    place?: UpdatePageClick,
    /** Of a page that is in no list. */
    name?: string,
  ) => {
    const rows = appAtomRegistry.get(sessionUpdateRowsAtom(scopedThreadKey(threadRef)));
    const page = { id, name: name ?? rows.find((row) => row.id === id)?.name };
    const layout = getClientSettings().layoutMode === "vscode" ? loadedVscodeLayout() : undefined;
    if (layout) {
      layout.openUpdatePage(threadRef, page, mode, paneWindowIdOf(view), place);
      return;
    }
    openPanelInPlace(() => useRightPanelStore.getState().openUpdatePage(threadRef, page));
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };
}
