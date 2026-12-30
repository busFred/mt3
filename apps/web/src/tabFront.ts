import { create } from "zustand";

import { type ChatPane, chatTabKey, type PaneTab, paneWindowId } from "./chatPaneLayout.logic";
import { stuckTabCount, tabsWithFront } from "./tabFront.logic";

const NONE: readonly string[] = [];
const NO_TABS: readonly PaneTab[] = [];

/** Which tabs stand first in each group now. A way of showing them, so it is never saved. */
export const useTabFrontStore = create<{
  readonly front: Readonly<Record<number, readonly string[]>>;
  /** The sessions among them that wait and have no tab. */
  readonly withoutTab: Readonly<Record<number, readonly PaneTab[]>>;
  /** Drags and menus under way, in any window: while there is one, no row changes its order. */
  readonly holds: number;
}>()(() => ({ front: {}, withoutTab: {}, holds: 0 }));

export const readTabFront = (paneId: number) => useTabFrontStore.getState().front[paneId] ?? NONE;

export const readWithoutTab = (paneId: number) =>
  useTabFrontStore.getState().withoutTab[paneId] ?? NO_TABS;

export function setTabFront(
  paneId: number,
  keys: readonly string[],
  withoutTab = readWithoutTab(paneId),
) {
  useTabFrontStore.setState((state) => ({
    front: { ...state.front, [paneId]: keys },
    withoutTab: { ...state.withoutTab, [paneId]: withoutTab },
  }));
}

export function clearTabFront(paneId: number) {
  useTabFrontStore.setState((state) => {
    const { [paneId]: _front, ...front } = state.front;
    const { [paneId]: _withoutTab, ...withoutTab } = state.withoutTab;
    return { front, withoutTab };
  });
}

/** The group whose row shows the session although it has no tab. */
export function findPaneWithoutTab(tab: PaneTab, windowId: number): number | undefined {
  const key = chatTabKey(tab);
  const entry = Object.entries(useTabFrontStore.getState().withoutTab).find(
    ([paneId, tabs]) =>
      paneWindowId(Number(paneId)) === windowId && tabs.some((other) => chatTabKey(other) === key),
  );
  return entry && Number(entry[0]);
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
  tabsWithFront(pane.tabs, readTabFront(pane.id), readWithoutTab(pane.id));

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
  const withoutTab = useTabFrontStore((state) => state.withoutTab[pane.id] ?? NO_TABS);
  return tabsWithFront(pane.tabs, front, withoutTab);
};
