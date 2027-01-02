import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { getClientSettings } from "~/hooks/useSettings";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentThreadShells } from "~/state/threads";
import { paneWindowIdOf } from "~/threadPopoutStore";
import { loadedVscodeLayout } from "~/vscodeLayout";
import { useOpenUpdatePage } from "../updatePage/useOpenUpdatePage";
import { groupStatusPageId, STATUS_PAGE_ID } from "./statusPageId";
import { useStatusPageName } from "./useStatusPage";

/** In the layout without tabs, the session in whose panel the page of a group is: its first one. */
function groupHost(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  groupId: string,
): ScopedThreadRef | null {
  const [first] = threads
    .filter(({ group, archivedAt }) => group?.id === groupId && archivedAt === null)
    .sort(
      (left, right) =>
        left.createdAt.localeCompare(right.createdAt) || (left.id < right.id ? -1 : 1),
    );
  return first === undefined ? null : scopeThreadRef(first.environmentId, first.id);
}

/** Opens a Status page from outside the session list. */
export function useOpenStatus() {
  const name = useStatusPageName();
  const openPage = useOpenUpdatePage();
  const view = useOwnerWindow();
  return {
    ofSession: (threadRef: ScopedThreadRef) =>
      openPage(threadRef, STATUS_PAGE_ID, "kept", undefined, name),
    /** Always a tab of its own, which no session takes along: a group has no chat to stand beside. */
    ofGroup: (groupId: string) => {
      const page = { id: groupStatusPageId(groupId), name };
      const layout = getClientSettings().layoutMode === "vscode" ? loadedVscodeLayout() : undefined;
      if (layout) return layout.openOwnPage(page, paneWindowIdOf(view));
      const threads = appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom);
      const host = groupHost(threads, groupId);
      if (host) openPage(host, page.id, "kept", "tab", name);
    },
  };
}
