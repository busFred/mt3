import { create } from "zustand";

import { useWorkspaceWindow } from "../../workspaces/windows";

/** How many sessions each window's list shows as waiting, for the strip that stands in for a hidden one. */
const useWaitingCounts = create<Readonly<Record<string, number>>>()(() => ({}));

const keyOf = (workspaceId: string | null) => workspaceId ?? "";

export const setWaitingCount = (workspaceId: string | null, count: number) =>
  useWaitingCounts.setState({ [keyOf(workspaceId)]: count });

export function useWaitingCount(): number {
  const key = keyOf(useWorkspaceWindow());
  return useWaitingCounts((counts) => counts[key] ?? 0);
}
