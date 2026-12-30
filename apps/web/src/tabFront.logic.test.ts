import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import {
  chatTabKey,
  EMPTY_CHAT_PANE_LAYOUT,
  openChatTab,
  openWorkspaceWindows,
  type PaneTab,
  setChatPages,
  setWindowPaneLayout,
} from "./chatPaneLayout.logic";
import { openColumnPage } from "./pageColumn.logic";
import {
  nextTabFront,
  sessionsWithoutTab,
  smallTabsWithoutWait,
  storedTabIndex,
  stuckTabCount,
  tabsWithFront,
} from "./tabFront.logic";

const chat = (name: string): PaneTab => ({
  kind: "server",
  threadRef: { environmentId: EnvironmentId.make("machine"), threadId: ThreadId.make(name) },
});
const [a, b, c, d] = ["a", "b", "c", "d"].map(chat) as [PaneTab, PaneTab, PaneTab, PaneTab];
const keys = (...tabs: PaneTab[]) => tabs.map(chatTabKey);

it("shows waiting tabs first and gives them their place back, whatever happened to the others", () => {
  const front = nextTabFront({ waiting: keys(d, b), activeTabKey: chatTabKey(a), front: [] });
  expect(tabsWithFront([a, b, c, d], front)).toEqual([d, b, a, c]);

  // One is answered, one was closed and one opened meanwhile.
  const later = nextTabFront({ waiting: keys(d), activeTabKey: chatTabKey(c), front });
  expect(tabsWithFront([b, c, d], later)).toEqual([d, b, c]);
  expect(tabsWithFront([b, c, d], [])).toEqual([b, c, d]);
});

it("leaves the open tab where it is until the user goes to another one", () => {
  const waiting = keys(c);
  const whileOpen = nextTabFront({ waiting, activeTabKey: chatTabKey(c), front: [] });
  expect(tabsWithFront([a, b, c], whileOpen)).toEqual([a, b, c]);
  const afterwards = nextTabFront({ waiting, activeTabKey: chatTabKey(a), front: whileOpen });
  expect(tabsWithFront([a, b, c], afterwards)).toEqual([c, a, b]);
  // Opened at the front, it stays there too.
  expect(nextTabFront({ waiting, activeTabKey: chatTabKey(c), front: afterwards })).toEqual(
    afterwards,
  );
});

it("closes a small tab once its chat waits no more, and not before the chat is loaded", () => {
  const pane = {
    id: 1,
    tabs: [a, b, c, d],
    activeTabKey: chatTabKey(a),
    previewTabKey: null,
    smallTabKeys: keys(b, c, d),
  };
  const threads = [a, b, c].map((tab) => ({
    environmentId: EnvironmentId.make("machine"),
    id: tab.kind === "draft" ? ThreadId.make("") : tab.threadRef.threadId,
  }));
  expect(smallTabsWithoutWait(pane, keys(b), threads)).toEqual(keys(c));
});

it("stores a dropped tab beside the one it was dropped before", () => {
  const front = keys(d);
  // Shown: d a b c.
  expect([0, 1, 2, 3, 4].map((shown) => storedTabIndex([a, b, c, d], front, shown))).toEqual([
    0, 0, 1, 2, 4,
  ]);
});

it("shows sessions without a tab among the waiting ones, and counts them where a tab is dropped", () => {
  const front = nextTabFront({ waiting: keys(d, b, c), activeTabKey: chatTabKey(a), front: [] });
  expect(tabsWithFront([a, b], front, [c, d])).toEqual([d, b, c, a]);
  // One that got its tab meanwhile shows once, and one that is no longer at the front not at all.
  expect(tabsWithFront([a, b, c], keys(b, c), [c, d])).toEqual([b, c, a]);
  expect([0, 3, 4].map((shown) => storedTabIndex([a, b], front, shown, [c, d]))).toEqual([0, 0, 2]);
});

it("finds the waiting sessions that no window has open, also not beside their chat", () => {
  const session = (name: string) => `machine:${name}`;
  const open = (windowId: number, tab: PaneTab) => (layouts: typeof empty) =>
    setWindowPaneLayout(layouts, windowId, openChatTab(EMPTY_CHAT_PANE_LAYOUT, tab, "pinned"));
  const empty = openWorkspaceWindows({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [] }, "w");
  const waiting = ["a", "b", "c", "side"].map(session);
  expect(sessionsWithoutTab(waiting, empty)).toEqual(waiting);
  const inBoth = open(empty.windows[0]!.id, b)(open(0, a)(empty));
  expect(sessionsWithoutTab(waiting, inBoth)).toEqual(["c", "side"].map(session));
  const chatA = { environmentId: EnvironmentId.make("machine"), threadId: ThreadId.make("a") };
  const column = openColumnPage(null, { sideChat: ThreadId.make("side") });
  const beside = setChatPages(inBoth, 0, chatA, column);
  expect(sessionsWithoutTab(waiting, beside)).toEqual(["c"].map(session));
});

it("keeps at most three waiting tabs in sight, and only those before the open one", () => {
  expect(stuckTabCount(["1", "2", "3", "4"], "9")).toBe(3);
  expect(stuckTabCount(["1", "2", "3", "4"], "2")).toBe(1);
  expect(stuckTabCount([], null)).toBe(0);
});
