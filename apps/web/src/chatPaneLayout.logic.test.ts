import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import { describe, expect, it, vi } from "vite-plus/test";
import { DraftId } from "./composerDraftStore";
import {
  activeChatTab,
  canAddChatPane,
  chatPaneGeometry,
  chatPanes,
  chatTabKey,
  closePaneTab,
  closePaneTabIn,
  closePaneTabs,
  closePaneWindow,
  closeWorkspaceChats,
  closeWorkspaceWindows,
  dropPaneTab,
  EMPTY_CHAT_PANE_LAYOUT,
  findPaneTabWindow,
  focusedChatPane,
  focusChatPane,
  keepChatPages,
  keepPaneTabsUnique,
  lastFocusedChatTab,
  migrateV1ChatPaneLayout,
  migrateV2ChatPaneLayout,
  moveChatTab,
  normalizeChatPaneLayout,
  normalizePaneLayouts,
  openChatTab,
  openPaneTab,
  openPaneWindow,
  openWorkspaceWindows,
  paneWindowOwnerTab,
  paneWindowSpace,
  openSideChatTab,
  pinChatTab,
  placeToolTab,
  readChatPages,
  reconcilePromotedChatPanes,
  rememberFocusedChat,
  rememberFocusedTools,
  removeChatPane,
  removeChatTab,
  reopenPaneTab,
  replaceChatTab,
  resizeChatPanes,
  rewriteChatThreadRef,
  savedPaneLayouts,
  setChatPages,
  setWindowPaneLayout,
  shrinkPaneTab,
  splitChatPane,
  toggleExpandedChatPane,
  windowPaneLayout,
  type ChatPaneDrop,
  type ChatPaneLayout,
  type PaneLayouts,
  type PaneTab,
  type ToolTab,
  columnPlaces,
  columnSideChats,
  findColumnPlace,
  findTabPlace,
  moveDraftColumn,
  openBesideChat,
  openPageBesideChat,
  paneTabInUse,
  putChatInFront,
  takeOutOfColumn,
} from "./chatPaneLayout.logic";
import { createMemoryStorage } from "./lib/storage";
import { columnTabId, isPreviewTab, openColumnPage, type PageColumn } from "./pageColumn.logic";
import type { ThreadRouteTarget } from "./threadRoutes";

const server = (
  id: string,
  environment = "first",
): Extract<ThreadRouteTarget, { kind: "server" }> => ({
  kind: "server",
  threadRef: { environmentId: EnvironmentId.make(environment), threadId: ThreadId.make(id) },
});
const a = server("a");
const b = server("b");
const c = server("c", "second");
const d = server("d");
const tool = (surfaceId: string, owner = a): ToolTab => ({
  kind: "tool",
  threadRef: owner.threadRef,
  surfaceId,
});
const file = tool("file:src/a.ts ");
const diff = tool("diff");
const terminal = tool("terminal:1", b);
const tabsOf = (layout: ChatPaneLayout) => chatPanes(layout.root).map((pane) => pane.tabs);
const size = { width: 2000, height: 1200 };
const initial = openChatTab(EMPTY_CHAT_PANE_LAYOUT, a, "pinned");

describe("chat pane layout", () => {
  it("replaces the preview in place and keeps a pinned tab across previews", () => {
    const preview = openChatTab(initial, b, "preview");
    const appended = openChatTab(preview, d, "pinned");
    const replaced = openChatTab(appended, c, "preview");
    expect(focusedChatPane(replaced)).toMatchObject({
      tabs: [a, c, d],
      activeTabKey: chatTabKey(c),
      previewTabKey: chatTabKey(c),
    });
    const pinned = pinChatTab(replaced, c);
    expect(focusedChatPane(pinned)?.previewTabKey).toBeNull();
    expect(focusedChatPane(openChatTab(pinned, b, "preview"))?.tabs).toEqual([a, c, d, b]);
  });

  it("focuses an already open chat across groups without duplicating or unpinning it", () => {
    const split = splitChatPane(initial, initial.focusedPaneId, b, "right", size);
    const opened = openChatTab(split, a, "preview");
    expect(opened.focusedPaneId).toBe(initial.focusedPaneId);
    expect(focusedChatPane(opened)).toEqual(initial.root);
    expect(chatPanes(opened.root).flatMap((pane) => pane.tabs)).toEqual([a, b]);
    expect(openChatTab(opened, a, "route")).toBe(opened);
    const preview = openChatTab(opened, c, "preview");
    expect(focusedChatPane(openChatTab(preview, c, "pinned"))?.previewTabKey).toBeNull();
  });

  it("reuses the pane right of a side chat’s parent even when another group has focus", () => {
    const split = openSideChatTab(initial, a, b, size, "route");
    const below = splitChatPane(split, initial.focusedPaneId, c, "down", size);
    const next = openSideChatTab(below, a, d, size, "preview");
    expect(focusedChatPane(next)?.tabs).toEqual([b, d]);
    expect(chatPanes(next.root)).toHaveLength(3);
    const e = server("e");
    expect(focusedChatPane(openSideChatTab(next, a, e, size, "preview"))).toMatchObject({
      tabs: [b, e],
      previewTabKey: chatTabKey(e),
    });
    expect(focusedChatPane(openSideChatTab(initial, a, b, size, "preview"))?.previewTabKey).toBe(
      chatTabKey(b),
    );
    expect(openSideChatTab(initial, a, b, { ...size, width: 600 }, "route")).toEqual(
      openChatTab(initial, b, "route"),
    );
  });

  it.each([
    ["left", "horizontal", [b, a]],
    ["right", "horizontal", [a, b]],
    ["up", "vertical", [b, a]],
    ["down", "vertical", [a, b]],
  ] as const)(
    "splits %s in reading order and collapses when the last tab closes",
    (direction, axis, order) => {
      const split = splitChatPane(initial, initial.focusedPaneId, b, direction, size);
      expect(split.root).toMatchObject({ direction: axis, sizes: [0.5, 0.5] });
      expect(
        chatPaneGeometry(split.root!, size).groups.map(({ pane }) => activeChatTab(pane)),
      ).toEqual(order);
      const closed = removeChatTab(split, split.focusedPaneId!, chatTabKey(b));
      expect(closed).toEqual(initial);
      expect(removeChatTab(closed, closed.focusedPaneId!, chatTabKey(a))).toBe(
        EMPTY_CHAT_PANE_LAYOUT,
      );
    },
  );

  it("enforces group minimum dimensions and the four-group limit", () => {
    expect(
      canAddChatPane(initial, initial.focusedPaneId, "right", { width: 720, height: 240 }),
    ).toBe(false);
    expect(
      canAddChatPane(initial, initial.focusedPaneId, "right", { width: 726, height: 240 }),
    ).toBe(true);
    expect(
      canAddChatPane(initial, initial.focusedPaneId, "down", { width: 360, height: 480 }),
    ).toBe(false);
    expect(
      canAddChatPane(initial, initial.focusedPaneId, "down", { width: 360, height: 486 }),
    ).toBe(true);
    const split = splitChatPane(initial, initial.focusedPaneId, b, "right", size);
    const third = splitChatPane(split, split.focusedPaneId, c, "down", size);
    const fourth = splitChatPane(third, third.focusedPaneId, d, "left", size);
    expect(chatPanes(fourth.root)).toHaveLength(4);
    expect(splitChatPane(fourth, fourth.focusedPaneId, server("e"), "up", size)).toBe(fourth);
  });

  it("moves a preview into another group as a normal tab and inserts it at the drop slot", () => {
    const split = splitChatPane(
      openChatTab(EMPTY_CHAT_PANE_LAYOUT, a, "preview"),
      1,
      b,
      "right",
      size,
    );
    const moved = moveChatTab(split, a, split.focusedPaneId!, 0);
    expect(chatPanes(moved.root)).toEqual([
      {
        id: split.focusedPaneId,
        tabs: [a, b],
        activeTabKey: chatTabKey(a),
        previewTabKey: null,
      },
    ]);
  });

  it("retains a draft's group through promotion and deduplicates it against an open server tab", () => {
    const draft = { kind: "draft", draftId: DraftId.make("draft") } as const;
    const split = splitChatPane(initial, initial.focusedPaneId, draft, "right", size);
    const promoted = reconcilePromotedChatPanes(split, () => b.threadRef);
    expect(focusedChatPane(promoted)).toMatchObject({ id: split.focusedPaneId, tabs: [b] });
    expect(reconcilePromotedChatPanes(split, () => a.threadRef)).toEqual(initial);
  });

  it("decodes groups strictly and rejects broken invariants and legacy values", () => {
    const split = splitChatPane(initial, initial.focusedPaneId, b, "right", size);
    const [first, second] = chatPanes(split.root);
    expect(normalizeChatPaneLayout(split)).toEqual(split);
    for (const invalid of [
      undefined,
      {},
      { ...split, focusedPaneId: 99 },
      { ...split, root: { ...split.root, sizes: [0.6, 0.6] } },
      { ...split, root: { ...split.root, sizes: [0, 1] } },
      { ...split, root: { ...split.root, children: [first, { ...second, id: first!.id }] } },
      { ...split, root: { ...split.root, children: [first, { ...first, id: second!.id }] } },
      { ...initial, root: { ...initial.root, previewTabKey: "missing" } },
      { ...initial, root: { ...initial.root, tabs: [{ kind: "server", threadRef: {} }] } },
      { ...initial, root: { ...initial.root, id: 0 } },
      { ...initial, root: { ...initial.root, session: a } },
      { panes: [{ ...first, session: a }], sizes: [1], focusedPaneId: 1, maximized: false },
    ]) {
      expect(normalizeChatPaneLayout(invalid)).toBe(EMPTY_CHAT_PANE_LAYOUT);
    }
  });

  it("migrates valid legacy layouts and discards malformed legacy storage", () => {
    const legacy = {
      panes: [{ id: 1, tabs: [a], activeTabKey: chatTabKey(a), session: a }],
      sizes: [1],
      focusedPaneId: 1,
      maximized: false,
    };
    expect(migrateV1ChatPaneLayout(legacy)).toEqual(initial);
    expect(
      migrateV1ChatPaneLayout({ ...legacy, panes: [{ ...legacy.panes[0], session: b }] }),
    ).toBe(EMPTY_CHAT_PANE_LAYOUT);
  });

  it("keeps tool tabs and empty groups through a save, and rejects broken ones", () => {
    const withTools = openPaneTab(initial, file, { paneId: 1, mode: "preview" });
    const saved = rememberFocusedChat(splitChatPane(withTools, 1, null, "right", size));
    expect(tabsOf(saved)).toEqual([[a, file], []]);
    expect(normalizeChatPaneLayout(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    const pane = initial.root!;
    for (const root of [
      { ...pane, activeTabKey: null },
      { ...pane, tabs: [] },
      { ...pane, tabs: [a, file, file] },
      { ...pane, tabs: [a, { ...file, surfaceId: "" }] },
      { ...pane, tabs: [a, { ...file, kind: "later" }] },
    ]) {
      expect(normalizeChatPaneLayout({ ...initial, root })).toBe(EMPTY_CHAT_PANE_LAYOUT);
    }
    expect(chatTabKey(tool("b:c", server("a")))).not.toBe(chatTabKey(tool("c", server("a:b"))));
  });

  it("opens, moves and splits tool tabs like chats", () => {
    const opened = openPaneTab(initial, file, { paneId: 1, index: 0, reveal: "none" });
    expect(opened.root).toMatchObject({ tabs: [file, a], activeTabKey: chatTabKey(a) });
    const split = splitChatPane(opened, 1, file, "right", size);
    expect(tabsOf(split)).toEqual([[a], [file]]);
    const revealed = openPaneTab(split, diff, { paneId: 1, reveal: "activate" });
    expect(revealed.focusedPaneId).toBe(split.focusedPaneId);
    expect(chatPanes(revealed.root)[0]?.activeTabKey).toBe(chatTabKey(diff));
    expect(tabsOf(moveChatTab(revealed, file, 1, 1))).toEqual([[a, file, diff]]);
    expect(tabsOf(moveChatTab(opened, file, 1, 2))).toEqual([[a, file]]);
  });

  it("previews a tool without replacing the previewed chat it came from", () => {
    const chat = openChatTab(EMPTY_CHAT_PANE_LAYOUT, a, "preview");
    const previewed = openChatTab(chat, file, "preview");
    expect(previewed.root).toMatchObject({ tabs: [a, file], previewTabKey: chatTabKey(file) });
    expect(tabsOf(openChatTab(previewed, diff, "preview"))).toEqual([[a, diff]]);
  });

  it("focuses, resizes, fills and closes an empty group", () => {
    const split = splitChatPane(initial, 1, null, "right", size);
    const empty = focusedChatPane(split)!;
    expect(activeChatTab(empty)).toBeNull();
    expect(focusChatPane(focusChatPane(split, 1), empty.id)).toEqual(split);
    expect(focusChatPane(split, 99)).toBe(split);
    if (!split.root || !("children" in split.root)) throw new Error("expected a split");
    expect(resizeChatPanes(split, split.root, [0.3, 0.7]).root).toMatchObject({
      sizes: [0.3, 0.7],
    });
    expect(tabsOf(openChatTab(split, b, "preview"))).toEqual([[a], [b]]);
    expect(
      tabsOf(moveChatTab(openChatTab(focusChatPane(split, 1), b, "pinned"), b, empty.id)),
    ).toEqual([[a], [b]]);
    expect(removeChatPane(split, empty.id)).toEqual(initial);
    const alone = removeChatTab(split, 1, chatTabKey(a));
    expect(tabsOf(alone)).toEqual([[]]);
    expect(normalizeChatPaneLayout(alone)).toEqual(alone);
    expect(removeChatPane(alone, empty.id)).toBe(EMPTY_CHAT_PANE_LAYOUT);
  });

  it("replaces a tab in place, or shows the one already open", () => {
    const tabs = [diff, b].reduce<ChatPaneLayout>(
      (layout, tab) => openChatTab(layout, tab, "pinned"),
      openChatTab(initial, tool("files"), "preview"),
    );
    const key = chatTabKey(tool("files"));
    expect(replaceChatTab(tabs, key, file).root).toMatchObject({
      tabs: [a, file, diff, b],
      activeTabKey: chatTabKey(b),
      previewTabKey: chatTabKey(file),
    });
    expect(replaceChatTab(openChatTab(tabs, tool("files"), "route"), key, diff).root).toMatchObject(
      { tabs: [a, diff, b], activeTabKey: chatTabKey(diff), previewTabKey: null },
    );
  });

  it("reopens a closed tab at its index, or its group beside all its old neighbors", () => {
    const tabs = openChatTab(openChatTab(initial, file, "pinned"), b, "pinned");
    const inGroup = closePaneTab(tabs, 1, chatTabKey(file));
    expect(tabsOf(inGroup.layout)).toEqual([[a, b]]);
    expect(tabsOf(reopenPaneTab(inGroup.layout, inGroup.closed!, size))).toEqual([[a, file, b]]);

    const right = splitChatPane(initial, 1, b, "right", size);
    const nested = splitChatPane(right, right.focusedPaneId, c, "down", size);
    if (!nested.root || !("children" in nested.root)) throw new Error("expected a split");
    const resized = resizeChatPanes(nested, nested.root, [0.25, 0.75]);
    const { layout, closed } = closePaneTab(resized, 1, chatTabKey(a));
    expect(reopenPaneTab(layout, closed!, size).root).toEqual(resized.root);
    // Without room for the group, the tab still comes back.
    expect(tabsOf(reopenPaneTab(layout, closed!, { width: 500, height: 600 })).flat()).toContain(a);
    expect(closePaneTab(initial, 1, "missing")).toEqual({ layout: initial, closed: null });
  });

  it("rewrites every tab of one thread", () => {
    const split = splitChatPane(openChatTab(initial, file, "pinned"), 1, diff, "right", size);
    const layout = openChatTab(split, terminal, "pinned");
    expect(tabsOf(rewriteChatThreadRef(layout, a.threadRef, d.threadRef))).toEqual([
      [d, tool(file.surfaceId, d)],
      [tool("diff", d), terminal],
    ]);
  });

  it("places a tool tab by the agreed order", () => {
    const holdsFiles = (tab: ToolTab) => tab.surfaceId.startsWith("file");
    const place = (layout: ChatPaneLayout, options = {}, tab = diff) =>
      placeToolTab(layout, tab, { size, holdsFiles, ...options });
    const right = splitChatPane(initial, 1, b, "right", size);
    const three = splitChatPane(right, 1, file, "down", size);
    const [first, below, beside] = [a, file, b].map(
      (tab) => chatPanes(three.root).find((pane) => pane.tabs.includes(tab))!.id,
    ) as [number, number, number];
    const groupOf = (layout: ChatPaneLayout, tab: ToolTab = diff) =>
      chatPanes(layout.root).find((pane) => pane.tabs.includes(tab))?.id;

    expect(groupOf(place(three, { askedPaneId: beside }, file), file)).toBe(below);
    expect(groupOf(place(three, { askedPaneId: first, fromPaneId: first }))).toBe(first);
    expect(groupOf(place(three, { fromPaneId: first }))).toBe(below);
    expect(groupOf(place(right, { fromPaneId: 1 }))).toBe(right.focusedPaneId);
    expect(tabsOf(place(initial))).toEqual([[a], [diff]]);
    const background = place(initial, { reveal: "none" });
    expect(tabsOf(background)).toEqual([[a], [diff]]);
    expect(background.focusedPaneId).toBe(1);
    expect(tabsOf(place(initial, { size: { width: 700, height: 600 } }))).toEqual([[a, diff]]);
  });

  it("remembers the last chat behind a tool tab and falls back when it closes", () => {
    const split = splitChatPane(openChatTab(initial, d, "pinned"), 1, b, "right", size);
    const onTool = rememberFocusedChat(
      openChatTab(rememberFocusedChat(openChatTab(split, a, "route")), diff, "pinned"),
    );
    expect(lastFocusedChatTab(onTool)).toEqual(a);
    expect(lastFocusedChatTab(rewriteChatThreadRef(onTool, a.threadRef, c.threadRef))).toEqual(c);
    expect(lastFocusedChatTab(removeChatTab(onTool, 1, chatTabKey(a)))).toEqual(b);
    expect(
      lastFocusedChatTab(splitChatPane(EMPTY_CHAT_PANE_LAYOUT, null, null, "right", size)),
    ).toBeNull();
  });

  it("loads the newest saved layout, leaves old entries alone and keeps the drafts it names", async () => {
    const draft = { kind: "draft", draftId: DraftId.make("draft") } as const;
    const { lastChatTabKey: _, ...v2 } = openChatTab(initial, draft, "pinned");
    const v1 = {
      panes: [{ id: 1, tabs: [b], activeTabKey: chatTabKey(b), session: b }],
      sizes: [1],
      focusedPaneId: 1,
      maximized: false,
    };
    const v3 = openChatTab(initial, terminal, "pinned");
    const save = (layout: unknown) => JSON.stringify({ state: { layout }, version: 0 });
    const key = (version: number) => `t3code:chat-panes:v${version}`;
    expect(migrateV2ChatPaneLayout(v2)).toEqual({ ...v2, lastChatTabKey: null });

    const storage = createMemoryStorage();
    storage.setItem(key(3), save(openChatTab(v3, draft, "pinned")));
    vi.stubGlobal("window", { localStorage: storage });
    try {
      vi.resetModules();
      const { isDraftInPanes } = await import("./paneDrafts");
      const ownedDrafts = () =>
        [
          { id: "draft", threadRef: d.threadRef },
          { id: "b", threadRef: b.threadRef },
          { id: "c", threadRef: c.threadRef },
        ]
          .filter(({ id, threadRef }) => isDraftInPanes(id, threadRef))
          .map(({ id }) => id);
      // Drafts can be saved before the pane store loads.
      expect(ownedDrafts()).toEqual(["draft", "b"]);

      const { useChatPaneStore } = await import("./chatPaneStore");
      const windowed = openPaneWindow(
        { layout: openChatTab(v3, draft, "pinned"), windows: [] },
        draft,
        { x: 10, y: 20, width: 900, height: 700 },
      );
      const [{ layout: windowLayout, bounds }] = windowed.windows as [
        PaneLayouts["windows"][number],
      ];
      const saveWindows = (windows: unknown) =>
        JSON.stringify({ state: { layout: windowed.layout, windows }, version: 0 });
      const cases: {
        saved: Record<number, string>;
        tabs: unknown;
        windows?: unknown;
        owned: string[];
      }[] = [
        { saved: { 1: save(v1) }, tabs: [[b]], owned: [] },
        { saved: { 1: save(v1), 2: save(v2) }, tabs: [[a, draft]], owned: ["draft"] },
        {
          saved: { 1: save(v1), 2: save(v2), 3: save(v3) },
          tabs: [[a, terminal]],
          owned: ["b"],
        },
        {
          saved: { 3: saveWindows(windowed.windows) },
          tabs: [[a, terminal]],
          windows: [{ tabs: [[draft]], bounds }],
          owned: ["draft", "b"],
        },
        // A broken window is dropped alone, and a tab the main window has stays there.
        {
          saved: {
            3: saveWindows([
              null,
              { bounds },
              { layout: { root: "broken" } },
              { layout: openChatTab(windowLayout, a, "pinned"), bounds: "broken" },
            ]),
          },
          tabs: [[a, terminal]],
          windows: [{ tabs: [[draft]], bounds: null }],
          owned: ["draft", "b"],
        },
        { saved: { 2: "{broken" }, tabs: [], owned: [] },
        { saved: { 2: save(v2), 3: "{broken" }, tabs: [], owned: [] },
      ];
      for (const { saved, tabs, windows = [], owned } of cases) {
        useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [] });
        for (const version of [1, 2, 3]) {
          const value = saved[version];
          if (value === undefined) await storage.removeItem(key(version));
          else await storage.setItem(key(version), value);
        }
        await useChatPaneStore.persist.rehydrate();
        const loaded = useChatPaneStore.getState();
        expect(tabsOf(loaded.layout)).toEqual(tabs);
        expect(
          loaded.windows.map((entry) => ({ tabs: tabsOf(entry.layout), bounds: entry.bounds })),
        ).toEqual(windows);
        expect(ownedDrafts()).toEqual(owned);
        for (const version of [1, 2]) {
          expect(storage.getItem(key(version))).toBe(saved[version] ?? null);
        }
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  /** Each window's groups, the main one first, as the ids of their tabs. */
  const show = ({ layout, windows }: PaneLayouts) =>
    [layout, ...windows.map((entry) => entry.layout)].map((entry) =>
      tabsOf(entry).map((tabs) =>
        tabs.map((tab) =>
          tab.kind === "tool"
            ? tab.surfaceId
            : tab.kind === "server"
              ? tab.threadRef.threadId
              : tab.draftId,
        ),
      ),
    );
  const tabbed = [b, diff, d].reduce((layout, tab) => openChatTab(layout, tab, "pinned"), initial);
  const mainOnly: PaneLayouts = { layout: tabbed, windows: [] };

  it("moves tabs between windows, each tab staying in one of them", () => {
    const opened = openPaneWindow(mainOnly, b, { x: 5, y: 6 });
    expect(show(opened)).toEqual([[["a", "diff", "d"]], [["b"]]]);
    const [{ id, layout, bounds }] = opened.windows as [PaneLayouts["windows"][number]];
    expect(bounds).toEqual({ x: 5, y: 6 });
    const paneId = layout.focusedPaneId!;

    const inserted = dropPaneTab(opened, diff, { paneId, index: 0 }, size);
    expect(show(inserted)).toEqual([[["a", "d"]], [["diff", "b"]]]);
    const split = dropPaneTab(inserted, d, { paneId, direction: "right" }, size);
    expect(show(split)).toEqual([[["a"]], [["diff", "b"], ["d"]]]);
    // Without room for another group nothing moves.
    const small = { width: 500, height: 400 };
    expect(dropPaneTab(inserted, d, { paneId, direction: "right" }, small)).toBe(inserted);
    // The main window may lose its last tab, and a window that does closes.
    const emptied = dropPaneTab(split, a, { paneId }, size);
    expect(show(emptied)).toEqual([[[]], [["diff", "b", "a"], ["d"]]]);
    expect(show(closePaneTabs(emptied, [diff, b, a, d]))).toEqual([[[]]]);
    expect(show(dropPaneTab(opened, b, { paneId: 1, index: 1 }, size))).toEqual([
      [["a", "b", "diff", "d"]],
    ]);

    const second = openPaneWindow(split, b, null);
    expect(show(second)).toEqual([[["a"]], [["diff"], ["d"]], [["b"]]]);
    // Closing a window returns its tabs to the focused group, which shows its focused one.
    const closed = closePaneWindow(second, id);
    expect(show(closed)).toEqual([[["a", "diff", "d"]], [["b"]]]);
    expect(activeChatTab(focusedChatPane(closed.layout)!)).toEqual(d);
  });

  it("keeps a sent draft's thread in the window that had it open already", () => {
    const draft = { kind: "draft", draftId: DraftId.make("draft") } as const;
    const withDraft = openChatTab(openChatTab(initial, b, "pinned"), draft, "pinned");
    const before = openPaneWindow({ layout: withDraft, windows: [] }, draft, null);
    const sent = {
      ...before,
      windows: before.windows.map((entry) => ({
        ...entry,
        layout: replaceChatTab(entry.layout, chatTabKey(draft), b),
      })),
    };
    expect(show(sent)).toEqual([[["a", "b"]], [["b"]]]);
    expect(show(keepPaneTabsUnique(sent, before))).toEqual([[["a", "b"]]]);
  });

  it("opens a chat once in the main window's space and once in each workspace", () => {
    const opened = openWorkspaceWindows(mainOnly, "w1");
    const [home] = opened.windows as [PaneLayouts["windows"][number]];
    expect(show(opened)).toEqual([[["a", "b", "diff", "d"]], [[]]]);
    const inHome = (layouts: PaneLayouts, tab: ThreadRouteTarget) =>
      setWindowPaneLayout(
        layouts,
        home.id,
        openChatTab(windowPaneLayout(layouts, home.id), tab, "pinned"),
      );
    const both = keepPaneTabsUnique(inHome(inHome(opened, a), b), opened);
    expect(show(both)).toEqual([[["a", "b", "diff", "d"]], [["a", "b"]]]);
    expect(findPaneTabWindow(both, a, home.id)).toBe(home.id);
    expect(findPaneTabWindow(both, a, 0)).toBe(0);
    expect(findPaneTabWindow(both, d, home.id)).toBeUndefined();
    // A tool is in one window at all.
    expect(findPaneTabWindow(both, diff, home.id)).toBe(0);

    // Dragged out of the workspace, it leaves only that one, and the new window belongs to it.
    const out = openPaneWindow(both, a, null, home.id);
    expect(show(out)).toEqual([[["a", "b", "diff", "d"]], [["b"]], [["a"]]]);
    expect(paneWindowSpace(out, 2)).toBe("w1");
    expect(show(closePaneWindow(out, 2))).toEqual([[["a", "b", "diff", "d"]], [["b", "a"]]]);
    // Dragged from the main window into the workspace, it leaves the main one.
    const paneId = focusedChatPane(windowPaneLayout(both, home.id))!.id;
    expect(show(dropPaneTab(both, a, { paneId }, size, 0))).toEqual([
      [["b", "diff", "d"]],
      [["a", "b"]],
    ]);
    // The workspace's own window stays without a tab; a thread that is gone leaves every window.
    expect(show(closePaneTabs(both, [a, b]))).toEqual([[["diff", "d"]], [[]]]);
  });

  it("brings a workspace back as it closed, and older versions read only the other windows", () => {
    const detached = openPaneWindow(mainOnly, d, null);
    const opened = openWorkspaceWindows(detached, "w1");
    const homeId = opened.windows[1]!.id;
    const filled = setWindowPaneLayout(
      opened,
      homeId,
      openChatTab(openChatTab(windowPaneLayout(opened, homeId), a, "pinned"), b, "pinned"),
    );
    const out = openPaneWindow(filled, b, { x: 1, y: 2 }, homeId);
    const closed = closeWorkspaceWindows(out, "w1");
    expect(show(closed)).toEqual([[["a", "b", "diff"]], [["d"]]]);
    const reload = (layouts: PaneLayouts) =>
      normalizePaneLayouts(JSON.parse(JSON.stringify(savedPaneLayouts(layouts))));
    const again = openWorkspaceWindows(reload(closed), "w1");
    expect(show(again)).toEqual([[["a", "b", "diff"]], [["d"]], [["a"]], [["b"]]]);
    expect(again.windows.at(-1)).toMatchObject({ workspaceId: "w1", bounds: { x: 1, y: 2 } });
    expect(show(reload(again))).toEqual(show(again));

    expect(savedPaneLayouts(out).windows).toHaveLength(1);
    expect(savedPaneLayouts(detached)).toEqual({
      layout: detached.layout,
      windows: detached.windows,
    });
    // A thread hidden in the workspace leaves only that one, also while its window is closed.
    const hidden = new Set([chatTabKey(a)]);
    expect(show(closeWorkspaceChats(out, "w1", hidden))).toEqual([
      [["a", "b", "diff"]],
      [["d"]],
      [[]],
      [["b"]],
    ]);
    expect(show(openWorkspaceWindows(closeWorkspaceChats(closed, "w1", hidden), "w1"))).toEqual([
      [["a", "b", "diff"]],
      [["d"]],
      [[]],
      [["b"]],
    ]);
    const forgotten = closeWorkspaceWindows(closed, "w1", true);
    expect(show(openWorkspaceWindows(forgotten, "w1")).at(-1)).toEqual([[]]);
  });

  it("keeps a chat's pages with its tab in each space, over a restart, and drops them with it", () => {
    const opened = openWorkspaceWindows(mainOnly, "w1");
    const homeId = opened.windows[0]!.id;
    const chats = setWindowPaneLayout(
      opened,
      homeId,
      openChatTab(windowPaneLayout(opened, homeId), a, "pinned"),
    );
    const pages = (...names: string[]) =>
      names.reduce<PageColumn | null>(
        (column, name) => openColumnPage(column, { id: SessionUpdateId.make(name), name }),
        null,
      );
    const held = (layouts: PaneLayouts, windowId: number) =>
      readChatPages(layouts, windowId, a.threadRef)?.pages.map(columnTabId) ?? null;
    const both = setChatPages(
      setChatPages(chats, 0, a.threadRef, pages("one", "two")),
      homeId,
      a.threadRef,
      pages("one"),
    );
    expect(keepChatPages(both)).toBe(both);
    const reload = (layouts: PaneLayouts) =>
      normalizePaneLayouts(JSON.parse(JSON.stringify(savedPaneLayouts(layouts))));
    expect(readChatPages(reload(both), 0, a.threadRef)).toEqual(pages("one", "two"));

    // A page with a tab of its own leaves the column of that space only.
    const own = tool("update-page:one");
    const moved = keepChatPages(
      setWindowPaneLayout(both, 0, openChatTab(both.layout, own, "pinned")),
    );
    expect([held(moved, 0), held(moved, homeId)]).toEqual([["two"], ["one"]]);

    // A window dragged out belongs to the same space, and a closed workspace keeps its pages.
    const out = keepChatPages(openPaneWindow(both, a, null));
    expect(held(out, out.windows.at(-1)!.id)).toEqual(["one", "two"]);
    const closed = keepChatPages(closeWorkspaceWindows(both, "w1"));
    const again = keepChatPages(openWorkspaceWindows(reload(closed), "w1"));
    expect(held(again, again.windows[0]!.id)).toEqual(["one"]);

    const without = keepChatPages(closePaneTabs(both, [a]));
    expect(without.pageColumns).toEqual({});
    const paneId = focusedChatPane(windowPaneLayout(opened, homeId))!.id;
    const dragged = dropPaneTab(
      setChatPages(opened, 0, a.threadRef, pages("two")),
      a,
      { paneId },
      size,
      0,
    );
    expect(held(keepChatPages(dragged), homeId)).toEqual(["two"]);
    expect(held(keepChatPages(dragged), 0)).toBeNull();
    // Where the chat has pages already, those it comes with join them.
    expect(held(keepChatPages(dropPaneTab(both, a, { paneId }, size, 0)), homeId)).toEqual([
      "one",
      "two",
    ]);
  });

  it("keeps a side chat beside its chat or in a tab, once in each space, also over a restart", () => {
    const side = b.threadRef.threadId;
    const chatA = { chat: a, threadRef: a.threadRef };
    const reload = (layouts: PaneLayouts) =>
      normalizePaneLayouts(JSON.parse(JSON.stringify(savedPaneLayouts(layouts))));
    const inUse = (layouts: PaneLayouts, windowId = 0) =>
      paneTabInUse(layouts, focusedChatPane(windowPaneLayout(layouts, windowId))!);
    const page = openColumnPage(null, { id: SessionUpdateId.make("one"), name: "One" });
    const apart: PaneLayouts = setChatPages(
      { layout: splitChatPane(initial, 1, b, "right", size), windows: [] },
      0,
      a.threadRef,
      page,
    );
    const beside = openBesideChat(apart, chatA, b, 0, { mode: "pinned" });
    expect(tabsOf(beside.layout)).toEqual([[a]]);
    expect(readChatPages(beside, 0, a.threadRef)?.pages.map(columnTabId)).toEqual([
      "one",
      `side-chat:${side}`,
    ]);
    expect([inUse(beside), findTabPlace(beside, b, 0)]).toEqual([b, 0]);
    expect(reload(beside).pageColumns).toEqual(beside.pageColumns);
    expect(inUse(putChatInFront(beside, 0, a.threadRef))).toEqual(a);

    const out = takeOutOfColumn(beside, b, 0);
    expect([tabsOf(out.layout), inUse(out)]).toEqual([[[a, b]], b]);
    expect(readChatPages(out, 0, a.threadRef)?.pages).toEqual(page.pages);
    const pulledOut = keepChatPages(openPaneWindow(beside, b, null));
    expect(findTabPlace(pulledOut, b, 0)).toBe(pulledOut.windows[0]!.id);
    expect(columnSideChats(pulledOut)).toEqual([]);

    // A window that shows the chat only as a preview keeps it for what is kept beside it.
    const previewed: PaneLayouts = {
      layout: openChatTab(openChatTab(EMPTY_CHAT_PANE_LAYOUT, c, "pinned"), a, "preview"),
      windows: [],
    };
    const previewOf = (layouts: PaneLayouts) =>
      focusedChatPane(keepChatPages(layouts).layout)?.previewTabKey;
    const preview = { preview: true };
    expect(previewOf(previewed)).toBe(chatTabKey(a));
    const one = { id: SessionUpdateId.make("one"), name: "One" };
    for (const tab of [one, { sideChat: side }]) {
      const looked = openColumnPage(null, tab, preview);
      expect(previewOf(setChatPages(previewed, 0, a.threadRef, looked))).toBe(chatTabKey(a));
      const kept = openColumnPage(null, tab);
      expect(previewOf(setChatPages(previewed, 0, a.threadRef, kept))).toBeNull();
    }

    // A workspace has a place of its own for it, and opens the chat to show it there.
    const opened = openWorkspaceWindows(beside, "w1");
    const homeId = opened.windows[0]!.id;
    expect(findTabPlace(opened, b, homeId)).toBeUndefined();
    const both = openBesideChat(opened, chatA, b, homeId, { mode: "pinned" });
    expect([inUse(both, homeId), findTabPlace(both, b, homeId)]).toEqual([b, homeId]);
    expect(columnSideChats(reload(both)).map(({ windowId }) => windowId)).toEqual([0, homeId]);
  });

  it("has a tool in one place at all: a group, or beside one chat in one space", () => {
    const chatA = { chat: a, threadRef: a.threadRef };
    const pinned = { mode: "pinned" } as const;
    const held = (layouts: PaneLayouts, windowId: number) =>
      readChatPages(layouts, windowId, a.threadRef)?.pages.map(columnTabId) ?? [];
    const opened = openWorkspaceWindows(
      { layout: openPaneTab(initial, file, { paneId: 1 }), windows: [] },
      "w1",
    );
    const homeId = opened.windows[0]!.id;

    const beside = keepChatPages(openBesideChat(opened, chatA, file, 0, pinned));
    expect(tabsOf(beside.layout)).toEqual([[a]]);
    expect([held(beside, 0), findTabPlace(beside, file, homeId)]).toEqual([
      ["tool::file:src/a.ts "],
      0,
    ]);
    const moved = keepChatPages(openBesideChat(beside, chatA, file, homeId, pinned));
    expect([held(moved, 0), held(moved, homeId)]).toEqual([[], ["tool::file:src/a.ts "]]);
    const inGroup = setWindowPaneLayout(
      moved,
      0,
      openPaneTab(moved.layout, file, { paneId: moved.layout.focusedPaneId }),
    );
    expect(held(keepChatPages(inGroup), homeId)).toEqual([]);

    // A browser page cannot leave the main window with its chat.
    const page = tool("browser:1");
    const both = openBesideChat(
      openBesideChat(mainOnly, chatA, page, 0, pinned),
      chatA,
      file,
      0,
      pinned,
    );
    const pulledOut = keepChatPages(openPaneWindow(both, a, null));
    expect(held(pulledOut, pulledOut.windows[0]!.id)).toEqual(["tool::file:src/a.ts "]);
    expect(tabsOf(pulledOut.layout).flat()).toContainEqual(page);
  });

  it("keeps the tools of a side chat where the side chat is, whatever moves it", () => {
    const chatA = { chat: a, threadRef: a.threadRef };
    const pinned = { mode: "pinned" } as const;
    const sideFile = tool("file:s.ts", b);
    const held = (layouts: PaneLayouts, windowId: number, chat: typeof a) =>
      readChatPages(layouts, windowId, chat.threadRef)?.pages.map(columnTabId) ?? [];
    const settled = (layouts: PaneLayouts) => keepChatPages(layouts);
    const apart = settled(
      openBesideChat(
        settled(
          openBesideChat(
            { layout: splitChatPane(initial, 1, b, "right", size), windows: [] },
            { chat: b, threadRef: b.threadRef },
            sideFile,
            0,
            pinned,
          ),
        ),
        chatA,
        diff,
        0,
        pinned,
      ),
    );
    expect([held(apart, 0, a), held(apart, 0, b)]).toEqual([["tool::diff"], ["tool::file:s.ts"]]);

    const beside = settled(openBesideChat(apart, chatA, b, 0, pinned));
    const together = ["tool::diff", "side-chat:b", "tool:b:file:s.ts"];
    expect([held(beside, 0, a), held(beside, 0, b)]).toEqual([together, []]);
    expect(readChatPages(beside, 0, a.threadRef)?.shownId).toBe("side-chat:b");

    // Out again it has its file with it, and is itself in front of it.
    const out = settled(takeOutOfColumn(beside, b, 0));
    expect([held(out, 0, a), held(out, 0, b)]).toEqual([["tool::diff"], ["tool::file:s.ts"]]);
    expect(readChatPages(out, 0, b.threadRef)?.isBehind).toBe(true);
    const inWindow = settled(openPaneWindow(beside, b, null));
    const windowId = inWindow.windows[0]!.id;
    expect(held(inWindow, windowId, b)).toEqual(["tool::file:s.ts"]);

    // Dragged into another space it takes the file along too.
    const opened = openWorkspaceWindows(beside, "w1");
    const homeId = opened.windows[0]!.id;
    const paneId = focusedChatPane(windowPaneLayout(opened, homeId))!.id;
    const dragged = settled(dropPaneTab(opened, b, { paneId }, size, 0));
    expect(held(dragged, homeId, b)).toEqual(["tool::file:s.ts"]);
    expect(held(dragged, 0, a)).not.toContain("tool:b:file:s.ts");
    // A browser page cannot leave the main window, so there it becomes a tab of a group.
    const sidePage = tool("browser:1", b);
    const withPage = settled(openBesideChat(beside, chatA, sidePage, 0, { mode: "preview" }));
    const saved = JSON.parse(JSON.stringify(savedPaneLayouts(withPage)));
    expect(normalizePaneLayouts(saved).pageColumns).toEqual(withPage.pageColumns);
    const without = settled(openPaneWindow(withPage, b, null));
    expect(held(without, without.windows[0]!.id, b)).toEqual(["tool::file:s.ts"]);
    expect(tabsOf(without.layout).flat()).toContainEqual(sidePage);
    // One that only waits as an icon leaves its file where the user reads it.
    const waiting = settled(takeOutOfColumn(beside, b, 0, { small: true }));
    expect(held(waiting, 0, a)).toEqual(["tool::diff", "tool:b:file:s.ts"]);
  });

  describe("a move of a tab", () => {
    const draft = { kind: "draft", draftId: DraftId.make("new") } as const;
    const draftRef = server("draft-thread").threadRef;
    const chatA = { chat: a, threadRef: a.threadRef };
    const [x, y] = [server("x"), server("y")];
    const name = SessionUpdateId.make("one");
    const pageTab = tool("update-page:one");
    const [files, kept, preview] = [
      tool("files", { ...a, threadRef: draftRef }),
      tool("k"),
      tool("p"),
    ];
    const [sideFile, dFile] = [tool("s", b), tool("d", d)];
    const pinned = { mode: "pinned" } as const;
    const settle = (next: PaneLayouts, before: PaneLayouts) =>
      keepChatPages(keepPaneTabsUnique(next, before));
    const filled = (layouts: PaneLayouts, windowId: number, tabs: ReadonlyArray<typeof a>) =>
      setWindowPaneLayout(
        layouts,
        windowId,
        tabs.reduce(
          (all, tab) => openChatTab(all, tab, "pinned"),
          windowPaneLayout(layouts, windowId),
        ),
      );
    const besideA = (layouts: PaneLayouts, windowId: number) =>
      [
        (now: PaneLayouts) =>
          openPageBesideChat(now, a.threadRef, { id: name, name: "One" }, windowId),
        (now: PaneLayouts) => openBesideChat(now, chatA, b, windowId, pinned),
        (now: PaneLayouts) => openBesideChat(now, chatA, sideFile, windowId, pinned),
        (now: PaneLayouts) => openBesideChat(now, chatA, preview, windowId, { mode: "preview" }),
        (now: PaneLayouts) => openBesideChat(now, chatA, kept, windowId, pinned),
      ].reduce((now, open) => settle(open(now), now), layouts);

    // Main: [draft, a] and [c]; a window of it with x and the icon y; the workspace: [a, d].
    const plain = openWorkspaceWindows(
      openPaneWindow(
        {
          layout: splitChatPane(
            [draft, a].reduce(
              (all, tab) => openChatTab(all, tab, "pinned"),
              EMPTY_CHAT_PANE_LAYOUT,
            ),
            1,
            c,
            "right",
            size,
          ),
          windows: [],
        },
        x,
        null,
      ),
      "w1",
    );
    const other = plain.windows[0]!.id;
    const home = plain.windows[1]!.id;
    const withIcon = filled(plain, other, [y]);
    const icon = focusedChatPane(windowPaneLayout(withIcon, other))!.id;
    const based = [
      (now: PaneLayouts) =>
        setWindowPaneLayout(
          now,
          other,
          shrinkPaneTab(windowPaneLayout(now, other), icon, chatTabKey(y)),
        ),
      (now: PaneLayouts) => filled(now, home, [d, a]),
      (now: PaneLayouts) =>
        openBesideChat(now, { chat: draft, threadRef: draftRef }, files, 0, pinned),
      (now: PaneLayouts) =>
        openBesideChat(now, { chat: d, threadRef: d.threadRef }, dFile, home, pinned),
    ].reduce((now, change) => settle(change(now), now), withIcon);
    const inMain = besideA(based, 0);
    const inWorkspace = besideA(based, home);

    const paneOf = (layouts: PaneLayouts, windowId: number) =>
      chatPanes(windowPaneLayout(layouts, windowId).root)[0]!.id;
    const spaceOf = (layouts: PaneLayouts, windowId: number) =>
      paneWindowSpace(layouts, windowId) ?? "main";
    /** Each place of each tab, as `space key`. */
    const standing = (layouts: PaneLayouts) =>
      [
        ...[0, ...layouts.windows.map(({ id }) => id)].flatMap((windowId) =>
          chatPanes(windowPaneLayout(layouts, windowId).root).flatMap(({ tabs }) =>
            tabs.map((tab) => ({ windowId, tab })),
          ),
        ),
        ...columnPlaces(layouts),
      ].map(({ windowId, tab }) => `${spaceOf(layouts, windowId)} ${chatTabKey(tab)}`);
    const column = (layouts: PaneLayouts, windowId: number, ref: typeof draftRef) => {
      const found = readChatPages(layouts, windowId, ref);
      return (
        found && {
          tabs: found.pages.map(columnTabId),
          shown: found.shownId,
          previews: found.pages.filter((tab) => isPreviewTab(found, tab)).map(columnTabId),
        }
      );
    };
    /** Nothing is lost or doubled, and only `left` is gone from the space it was moved out of. */
    const expectAllThere = (after: PaneLayouts, before: PaneLayouts, left: string[] = []) => {
      const places = standing(after);
      expect(places.toSorted()).toEqual([...new Set(places)].toSorted());
      const bare = (all: string[]) => [...new Set(all.map((at) => at.slice(at.indexOf(" "))))];
      expect(bare(places).toSorted()).toEqual(bare(standing(before)).toSorted());
      const tools = places.filter((at) => at.includes(" tool:") && !at.includes("update-page"));
      expect(bare(tools)).toHaveLength(tools.length);
      const gone = standing(before).filter((at) => !places.includes(at));
      expect(gone.toSorted()).toEqual(left.toSorted());
    };
    const drop = (before: PaneLayouts, tab: PaneTab, to: ChatPaneDrop, from: number) =>
      settle(dropPaneTab(before, tab, to, size, from), before);
    const own = (space: string, ...tabs: PaneTab[]) =>
      tabs.map((tab) => `${space} ${chatTabKey(tab)}`);
    const wholeColumn = {
      tabs: ["one", "side-chat:b", "tool:b:s", "tool::p", "tool::k"],
      shown: "tool::k",
      previews: ["tool::p"],
    };

    it("leaves a chat or a draft its column, whatever group, window or space it goes to", () => {
      expect(column(inMain, 0, a.threadRef)).toEqual(wholeColumn);
      const cases = [
        { tab: a, ref: a.threadRef, left: [a, b, pageTab, kept, preview, sideFile] },
        { tab: draft, ref: draftRef, left: [draft, files] },
      ];
      // The workspace has no second tab of the parent here, so the whole column goes there.
      const before = settle(closePaneTabIn(inMain, a, [home]), inMain);
      for (const { tab, ref, left } of cases) {
        const was = column(before, 0, ref);
        for (const to of [
          { paneId: 1, index: 0 },
          { paneId: 1, index: 2 },
          { paneId: 2 },
          { paneId: 2, direction: "down" as const },
          { paneId: paneOf(before, other) },
        ]) {
          const after = drop(before, tab, to, 0);
          expectAllThere(after, before);
          expect(column(after, 0, ref)).toEqual(was);
        }
        const windowed = settle(openPaneWindow(before, tab, null, 0), before);
        expectAllThere(windowed, before);
        expect(column(windowed, 0, ref)).toEqual(was);

        const windowId = windowed.windows.at(-1)!.id;
        const closed = settle(closePaneWindow(windowed, windowId), windowed);
        expectAllThere(closed, before);
        expect(column(closed, 0, ref)).toEqual(was);
        // Into the workspace out of that window, which closes, and back out of it.
        const into = drop(windowed, tab, { paneId: paneOf(windowed, home) }, windowId);
        expectAllThere(into, before, own("main", ...left));
        expect(column(into, home, ref)).toEqual(was);
        expect(into.windows.map(({ id }) => id)).not.toContain(windowId);
        const out = drop(into, tab, { paneId: 2 }, home);
        expectAllThere(out, into, own("w1", ...left));
        expect(column(out, 0, ref)).toEqual(was);
      }
      // A parent that is there already takes what comes with the other, and shows what it did.
      const joined = drop(inMain, a, { paneId: paneOf(inMain, home) }, 0);
      expectAllThere(joined, inMain, own("main", a, b, pageTab, kept, preview, sideFile));
      expect(column(joined, home, a.threadRef)).toEqual(wholeColumn);
    });

    it("takes a side chat, a tool and a page out and back, in the space they came from", () => {
      for (const [before, space, at, foreign] of [
        [inMain, "main", 0, home],
        [inWorkspace, "w1", home, 0],
      ] as const) {
        for (const tab of [b, kept, sideFile, pageTab]) {
          const back = (now: PaneLayouts, windowId: number, from?: number) =>
            settle(
              tab === pageTab
                ? openPageBesideChat(now, a.threadRef, { id: name, name: "One" }, windowId, {
                    from,
                  })
                : openBesideChat(now, chatA, tab as typeof b | ToolTab, windowId, {
                    ...pinned,
                    from,
                  }),
              now,
            );
          const shown = tab === kept ? "tool::p" : "tool::k";
          const moved = tab === b ? [b, sideFile] : [tab];
          const outside = [
            drop(before, tab, { paneId: paneOf(before, at), index: 0 }, at),
            drop(before, tab, { paneId: paneOf(before, at), direction: "right" }, at),
            settle(openPaneWindow(before, tab, null, at), before),
          ];
          for (const [index, out] of outside.entries()) {
            expectAllThere(out, before);
            expect(column(out, at, a.threadRef)?.shown).toBe(shown);
            const window = index === 2 ? out.windows.at(-1)!.id : at;
            const again = back(out, window);
            expectAllThere(again, before);
            expect(findTabPlace(again, tab, at)).toBe(at);
            expect(again.windows.map(({ id }) => id)).toEqual(before.windows.map(({ id }) => id));
            // Into the other space's groups out of that window, or beside the parent there.
            const into = drop(out, tab, { paneId: paneOf(out, foreign) }, window);
            expectAllThere(into, before, own(space, ...moved));
            expect(column(into, at, a.threadRef)?.shown).toBe(shown);
            const beside = back(out, foreign, window);
            expectAllThere(beside, before, own(space, ...moved));
            expect(findColumnPlace(beside, tab, foreign)?.windowId).toBe(foreign);
          }
          // Straight out of the column, over the edge of the space.
          const into = drop(before, tab, { paneId: paneOf(before, foreign) }, at);
          expectAllThere(into, before, own(space, ...moved));
          const beside = back(before, foreign, at);
          expectAllThere(beside, before, own(space, ...moved));
          expect(column(beside, at, a.threadRef)?.shown).toBe(shown);
        }
      }
    });

    it("keeps the icons of a window that closes as its last tab leaves", () => {
      for (const paneId of [1, paneOf(inMain, home)]) {
        const after = drop(inMain, x, { paneId }, other);
        expect(after.windows.map(({ id }) => id)).toEqual([home]);
        expectAllThere(after, inMain, paneId === 1 ? [] : own("main", x));
      }
    });
  });

  it("opens a tool that a closed workspace still has, which then finds it taken", () => {
    const chatA = { chat: a, threadRef: a.threadRef };
    const pinned = { mode: "pinned" } as const;
    const held = (layouts: PaneLayouts, windowId: number) =>
      readChatPages(layouts, windowId, a.threadRef)?.pages.map(columnTabId) ?? [];
    const plain = openWorkspaceWindows({ layout: initial, windows: [] }, "w1");
    const homeId = plain.windows[0]!.id;
    const home = openChatTab(windowPaneLayout(plain, homeId), a, "pinned");
    const inRow = setWindowPaneLayout(
      plain,
      homeId,
      openPaneTab(home, file, { paneId: home.focusedPaneId }),
    );
    const inColumn = openBesideChat(
      setWindowPaneLayout(plain, homeId, home),
      chatA,
      file,
      homeId,
      pinned,
    );
    for (const workspace of [inRow, inColumn]) {
      const closed = keepChatPages(closeWorkspaceWindows(workspace, "w1"));
      const here = keepChatPages(openBesideChat(closed, chatA, file, 0, pinned));
      expect(held(here, 0)).toEqual(["tool::file:src/a.ts "]);
      const again = keepChatPages(openWorkspaceWindows(here, "w1"));
      const back = again.windows[0]!;
      expect([held(again, 0), held(again, back.id)]).toEqual([["tool::file:src/a.ts "], []]);
      expect(tabsOf(back.layout)).toEqual([[a]]);
      // Nothing opened it elsewhere: it comes back with the workspace.
      const same = keepChatPages(openWorkspaceWindows(closed, "w1"));
      expect(findTabPlace(same, file, 0)).toBe(same.windows[0]!.id);
    }
  });

  it("keeps what stands beside a draft as its first message makes it a session", () => {
    const draftTab = { kind: "draft", draftId: DraftId.make("new") } as const;
    const files = tool("files");
    const draft = { chat: draftTab, threadRef: a.threadRef };
    const layouts = openBesideChat(
      { layout: openChatTab(EMPTY_CHAT_PANE_LAYOUT, draftTab, "pinned"), windows: [] },
      draft,
      files,
      0,
      { mode: "pinned" },
    );
    const places = (now: PaneLayouts) =>
      columnPlaces(keepChatPages(now)).map(({ chat, tab }) => [chat, tab]);
    expect(places(layouts)).toEqual([[draftTab, files]]);
    const sent = (now: PaneLayouts, threadRef: typeof a.threadRef) => ({
      ...now,
      layout: reconcilePromotedChatPanes(now.layout, () => threadRef),
    });
    expect(places(sent(layouts, a.threadRef))).toEqual([[a, files]]);
    // Its thread can have been made elsewhere.
    expect(places(sent(moveDraftColumn(layouts, a.threadRef, b.threadRef), b.threadRef))).toEqual([
      [b, { ...files, threadRef: b.threadRef }],
    ]);
  });

  it("leaves a waiting chat as a small tab until it is opened, also after a restart", () => {
    const smallOf = (layout: ChatPaneLayout) =>
      chatPanes(layout.root).map((pane) => pane.smallTabKeys ?? []);
    const activeOf = (layout: ChatPaneLayout) => activeChatTab(focusedChatPane(layout)!);
    const reload = (layouts: PaneLayouts) =>
      normalizePaneLayouts(JSON.parse(JSON.stringify(savedPaneLayouts(layouts))));
    const both = openChatTab(openChatTab(initial, b, "pinned"), a, "route");

    const small = shrinkPaneTab(both, 1, chatTabKey(a));
    expect([tabsOf(small), smallOf(small), activeOf(small)]).toEqual([
      [[a, b]],
      [[chatTabKey(a)]],
      b,
    ]);
    const alone = removeChatTab(small, 1, chatTabKey(b));
    expect([tabsOf(alone), activeOf(alone)]).toEqual([[[a]], null]);
    expect(reload({ layout: alone, windows: [] }).layout).toEqual(alone);
    expect(
      normalizeChatPaneLayout(savedPaneLayouts({ layout: alone, windows: [] }).layout),
    ).toEqual({ ...initial, lastChatTabKey: alone.lastChatTabKey });
    const opened = openChatTab(alone, a, "route");
    expect([smallOf(opened), activeOf(opened)]).toEqual([[[]], a]);

    // Neither a group nor a window stays for small tabs alone.
    const split = splitChatPane(initial, 1, b, "right", size);
    const joined = shrinkPaneTab(split, split.focusedPaneId!, chatTabKey(b));
    expect([tabsOf(joined), smallOf(joined), activeOf(joined)]).toEqual([
      [[a, b]],
      [[chatTabKey(b)]],
      a,
    ]);
    const window = openPaneWindow({ layout: both, windows: [] }, b, null);
    const { id, layout } = window.windows[0]!;
    const returned = setWindowPaneLayout(
      window,
      id,
      shrinkPaneTab(layout, layout.focusedPaneId!, chatTabKey(b)),
    );
    expect(returned.windows).toEqual([]);
    expect([tabsOf(returned.layout), smallOf(returned.layout), activeOf(returned.layout)]).toEqual([
      [[a, b]],
      [[chatTabKey(b)]],
      a,
    ]);
  });

  it("lets a window of tools work for the thread of the tool used last, else the main chat", () => {
    const withTools = openChatTab(openChatTab(initial, file, "pinned"), terminal, "pinned");
    const opened = openPaneWindow({ layout: withTools, windows: [] }, file, null);
    const id = opened.windows[0]!.id;
    const paneId = opened.windows[0]!.layout.focusedPaneId!;
    const both = rememberFocusedTools(dropPaneTab(opened, terminal, { paneId }, size));
    const emptied = rememberFocusedTools({
      ...both,
      windows: both.windows.map((entry) => ({
        ...entry,
        layout: splitChatPane(entry.layout, paneId, null, "right", size),
      })),
    });
    expect(paneWindowOwnerTab(emptied, id)).toEqual(terminal);
    expect(paneWindowOwnerTab(closePaneTabs(emptied, [terminal]), id)).toEqual(file);
    expect(paneWindowOwnerTab(closePaneTabs(emptied, [terminal, file]), id)).toEqual(a);
  });

  it("gives a double-clicked group the most room, then shares the room evenly", () => {
    const beside = splitChatPane(initial, 1, b, "right", size);
    const layout = splitChatPane(beside, beside.focusedPaneId, c, "down", size);
    const [, top, bottom] = chatPanes(layout.root);
    const rects = (next: ChatPaneLayout) =>
      new Map(
        chatPaneGeometry(next.root!, size).groups.map(({ pane, rect }) => [
          pane.id,
          [Math.round(rect.width), Math.round(rect.height)],
        ]),
      );
    const expanded = toggleExpandedChatPane(layout, bottom!.id, size);
    expect(rects(expanded).get(bottom!.id)).toEqual([1634, 954]);
    expect(rects(expanded).get(top!.id)).toEqual([1634, 240]);
    expect(rects(toggleExpandedChatPane(expanded, top!.id, size)).get(top!.id)).toEqual([
      1634, 954,
    ]);
    const even = toggleExpandedChatPane(expanded, bottom!.id, size);
    expect(rects(even).get(1)).toEqual([997, 1200]);
    expect(toggleExpandedChatPane(initial, 1, size)).toBe(initial);
  });
});
