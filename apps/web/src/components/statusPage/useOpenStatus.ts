import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentThreadShells } from "~/state/threads";
import { useOpenUpdatePage } from "../updatePage/useOpenUpdatePage";
import { GROUP_STATUS_PAGE_ID, STATUS_PAGE_ID } from "./statusPageId";
import { useStatusPageName } from "./useStatusPage";

/** The session whose tab the page of a group is: its first one, so that each group has one page. */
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
  return {
    ofSession: (threadRef: ScopedThreadRef) =>
      openPage(threadRef, STATUS_PAGE_ID, "kept", undefined, name),
    /** Always a tab of its own: a group has no chat to stand beside. */
    ofGroup: (groupId: string) => {
      const threads = appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom);
      const host = groupHost(threads, groupId);
      if (host) openPage(host, GROUP_STATUS_PAGE_ID, "kept", "tab", name);
    },
  };
}
