import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import {
  allPaneTabs,
  chatTabKey,
  type ChatPane,
  columnSideChats,
  isSmallTab,
  type PaneLayouts,
  type PaneTab,
} from "./chatPaneLayout.logic";

/**
 * The tabs as their row shows them: those that wait for the user first, the rest as stored.
 * `withoutTab` are sessions that wait and have none, which show only at the front.
 */
export function tabsWithFront(
  tabs: readonly PaneTab[],
  front: readonly string[],
  withoutTab: readonly PaneTab[] = [],
): readonly PaneTab[] {
  const byKey = new Map([...withoutTab, ...tabs].map((tab) => [chatTabKey(tab), tab]));
  const first = front.flatMap((key) => byKey.get(key) ?? []);
  if (first.length === 0) return tabs;
  const atFront = new Set(first);
  return [...first, ...tabs.filter((tab) => !atFront.has(tab))];
}

export const hasTab = (pane: ChatPane, key: string) =>
  pane.tabs.some((tab) => chatTabKey(tab) === key);

/** Whether the row shows only an icon for it: a small tab, or a session that waits without a tab. */
export const isIconTab = (pane: ChatPane, key: string) =>
  isSmallTab(pane, key) || !hasTab(pane, key);

/** Which of these sessions, by key, have no tab in any window and stand beside no chat that has one. */
export function sessionsWithoutTab(keys: readonly string[], layouts: PaneLayouts): string[] {
  const open = new Set(
    [...allPaneTabs(layouts), ...columnSideChats(layouts)].flatMap((place) =>
      "kind" in place && place.kind !== "server" ? [] : [scopedThreadKey(place.threadRef)],
    ),
  );
  return keys.filter((key) => !open.has(key));
}

/**
 * Which tabs should stand first, by key. `waiting` is in the order of the session list. The open
 * tab stays where it is when it begins to wait: the user is already there.
 */
export const nextTabFront = (input: {
  readonly waiting: readonly string[];
  readonly activeTabKey: string | null;
  readonly front: readonly string[];
}): readonly string[] =>
  input.waiting.filter((key) => key !== input.activeTabKey || input.front.includes(key));

/** The small tabs whose chats wait for nothing any more. A chat that is not loaded yet can still. */
export function smallTabsWithoutWait(
  pane: ChatPane,
  waiting: readonly string[],
  threads: readonly Pick<EnvironmentThreadShell, "environmentId" | "id">[],
): string[] {
  const small = pane.tabs.filter((tab) => {
    const key = chatTabKey(tab);
    return isSmallTab(pane, key) && !waiting.includes(key);
  });
  if (small.length === 0) return [];
  const loaded = new Set(
    threads.map(({ environmentId, id }) => scopedThreadKey(scopeThreadRef(environmentId, id))),
  );
  return small.flatMap((tab) =>
    tab.kind === "server" && loaded.has(scopedThreadKey(tab.threadRef)) ? [chatTabKey(tab)] : [],
  );
}

const MAX_STUCK_TABS = 3;

/** How many tabs of the front keep their place in a row that is too short: those before the open one. */
export function stuckTabCount(front: readonly string[], activeTabKey: string | null): number {
  const open = activeTabKey === null ? -1 : front.indexOf(activeTabKey);
  return Math.min(open === -1 ? front.length : open, MAX_STUCK_TABS);
}

/** The stored place for a tab dropped at a shown one: before the next tab that stands in order. */
export function storedTabIndex(
  tabs: readonly PaneTab[],
  front: readonly string[],
  shownIndex: number,
  withoutTab: readonly PaneTab[] = [],
): number {
  const next = tabsWithFront(tabs, front, withoutTab)
    .slice(shownIndex)
    .find((tab) => !front.includes(chatTabKey(tab)));
  return next ? tabs.indexOf(next) : tabs.length;
}
