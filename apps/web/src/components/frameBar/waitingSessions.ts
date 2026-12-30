import { useEffect } from "react";
import { create } from "zustand";

import { useWorkspaceWindow } from "../../workspaces/windows";
import type { NeedsYouEntry } from "../sidebar/needsYou.logic";

type Wait = Pick<NeedsYouEntry, "key" | "since">;
type Waits = Readonly<Record<string, readonly Wait[]>>;

const NOBODY: readonly Wait[] = [];

/** By window: what its list shows as waiting, and the waits whose icon the user closed. */
const useWaits = create<{ readonly listed: Waits; readonly closed: Waits }>()(() => ({
  listed: {},
  closed: {},
}));

const windowOf = (workspaceId: string | null) => workspaceId ?? "";

const isSameWait = (a: Wait, b: Wait) => a.key === b.key && a.since === b.since;

const listWaiting = (workspaceId: string | null, waits: readonly Wait[]) =>
  useWaits.setState((state) => {
    const id = windowOf(workspaceId);
    const before = state.listed[id] ?? NOBODY;
    if (
      before.length === waits.length &&
      waits.every((wait, index) => isSameWait(wait, before[index]!))
    )
      return state;
    // Only a wait without a time looks the same when it comes again.
    const closed = (state.closed[id] ?? NOBODY).filter(
      (wait) => wait.since !== null || waits.some((other) => isSameWait(wait, other)),
    );
    return {
      listed: { ...state.listed, [id]: waits },
      closed: { ...state.closed, [id]: closed },
    };
  });

/** Leaves the session out of `useWaitingKeys` until it waits anew. */
export const closeWaiting = (workspaceId: string | null, key: string) =>
  useWaits.setState((state) => {
    const id = windowOf(workspaceId);
    const wait = state.listed[id]?.find((each) => each.key === key);
    return wait === undefined
      ? state
      : { closed: { ...state.closed, [id]: [...(state.closed[id] ?? NOBODY), wait] } };
  });

/** Tells what stands in for the window's hidden list which sessions wait in it. */
export function useListWaiting(workspaceId: string | null, waits: readonly Wait[]) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- what stands in for a hidden list is drawn outside of it
  useEffect(() => listWaiting(workspaceId, waits), [waits, workspaceId]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a list that is gone shows nobody
  useEffect(() => () => listWaiting(workspaceId, NOBODY), [workspaceId]);
}

export function useWaitingCount(): number {
  const id = windowOf(useWorkspaceWindow());
  return useWaits(({ listed }) => listed[id]?.length ?? 0);
}

/** The keys of the sessions that wait in this window's list, one a line, without the closed ones. */
export function useWaitingKeys(): string {
  const id = windowOf(useWorkspaceWindow());
  return useWaits(({ listed, closed }) =>
    (listed[id] ?? NOBODY)
      .filter((wait) => !closed[id]?.some((other) => isSameWait(wait, other)))
      .map(({ key }) => key)
      .join("\n"),
  );
}
