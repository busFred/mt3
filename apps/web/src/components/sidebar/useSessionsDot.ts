import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";

import { useUiStateStore } from "../../uiStateStore";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import {
  mostUrgentSidebarDot,
  resolveSidebarStatusDot,
  type SidebarStatusDot,
} from "./SidebarStatusDot";

/** The most urgent state among these sessions and `sectionDot`, that of the sections inside them. */
export function useSessionsDot(
  threads: readonly EnvironmentThreadShell[],
  sectionDot: SidebarStatusDot | null,
): SidebarStatusDot | null {
  const lastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  return mostUrgentSidebarDot([
    sectionDot,
    ...threads.map((thread) => {
      const lastVisitedAt = resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        lastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
      );
      const visited = { ...thread, lastVisitedAt };
      return resolveSidebarStatusDot(visited, hasUnseenCompletion(visited));
    }),
  ]);
}
