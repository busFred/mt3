import { create } from "zustand";

import type { ChatPane, PaneTab } from "./chatPaneLayout.logic";
import { stuckTabCount, tabsWithFront } from "./tabFront.logic";

const NONE: readonly string[] = [];

/** Which tabs stand first in each group now. A way of showing them, so it is never saved. */
export const useTabFrontStore = create<{
  readonly front: Readonly<Record<number, readonly string[]>>;
  /** Drags and menus under way, in any window: while there is one, no row changes its order. */
  readonly holds: number;
}>()(() => ({ front: {}, holds: 0 }));

export const readTabFront = (paneId: number) => useTabFrontStore.getState().front[paneId] ?? NONE;

export function setTabFront(paneId: number, keys: readonly string[] | null) {
  useTabFrontStore.setState(({ front: { [paneId]: _before, ...rest } }) => ({
    front: keys === null ? rest : { ...rest, [paneId]: keys },
  }));
}

/** A tab the user puts somewhere by hand stays there, also while it waits. */
export function leaveTabFront(key: string) {
  for (const [paneId, keys] of Object.entries(useTabFrontStore.getState().front))
    if (keys.includes(key))
      setTabFront(
        Number(paneId),
        keys.filter((other) => other !== key),
      );
}

/** Keeps every tab row as it is until the returned function is called. */
export function holdTabRows(): () => void {
  useTabFrontStore.setState(({ holds }) => ({ holds: holds + 1 }));
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    useTabFrontStore.setState(({ holds }) => ({ holds: holds - 1 }));
  };
}

export const readShownTabs = (pane: ChatPane): readonly PaneTab[] =>
  tabsWithFront(pane.tabs, readTabFront(pane.id));

export const useStuckTabCount = (pane: ChatPane): number =>
  useTabFrontStore((state) => stuckTabCount(state.front[pane.id] ?? NONE, pane.activeTabKey));

/** The tab's place among those that keep it, or -1. */
export const useStuckTabPlace = (pane: ChatPane, key: string): number =>
  useTabFrontStore((state) => {
    const front = state.front[pane.id] ?? NONE;
    return front.slice(0, stuckTabCount(front, pane.activeTabKey)).indexOf(key);
  });

export const useShownTabs = (pane: ChatPane): readonly PaneTab[] => {
  const front = useTabFrontStore((state) => state.front[pane.id] ?? NONE);
  return tabsWithFront(pane.tabs, front);
};
