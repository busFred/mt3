import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { ScopedThreadRef } from "@t3tools/contracts/environment";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { DraftId } from "./composerDraftStore";
import {
  type ColumnTab,
  columnTabId,
  isPageTab,
  isPreviewTab,
  isSideChatTab,
  isToolTab,
  joinColumnTabs,
  keepColumnTabs,
  openColumnPage,
  type PageColumn,
  readPageColumn,
  savedPageColumn,
  setColumnBehind,
  showColumnTab,
  sideChatInUse,
  sideChatTools,
  sideTabInUse,
  type ToolColumnTab,
  updatePageSurfaceId,
} from "./pageColumn.logic";
import type { ThreadRouteTarget } from "./threadRoutes";

const MAX_CHAT_PANES = 4;
const CHAT_PANE_GAP = 6;
const MIN_WIDTH = 360;
const MIN_HEIGHT = 240;

export type ChatPaneDirection = "left" | "right" | "up" | "down";

const PersistedTarget = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("server"), threadRef: ScopedThreadRef }),
  Schema.Struct({
    kind: Schema.Literal("draft"),
    draftId: TrimmedNonEmptyString.pipe(Schema.brand("DraftId")),
  }),
]);
const PersistedTab = Schema.Union([
  ...PersistedTarget.members,
  Schema.Struct({
    kind: Schema.Literal("tool"),
    threadRef: ScopedThreadRef,
    // Surface ids can hold file paths, where outer whitespace counts.
    surfaceId: Schema.NonEmptyString,
  }),
]);
const GroupId = Schema.Int.check(Schema.isGreaterThan(0));
const Pane = Schema.Struct({
  id: GroupId,
  tabs: Schema.Array(PersistedTab),
  /** Null while the group shows none of its tabs: it is empty, or has only small ones. */
  activeTabKey: Schema.NullOr(Schema.String),
  previewTabKey: Schema.NullOr(Schema.String),
});

/** Points at a surface `rightPanelStore` owns for the thread; the layout holds none of its data. */
export interface ToolTab {
  readonly kind: "tool";
  readonly threadRef: ScopedThreadRef;
  readonly surfaceId: string;
}
export type PaneTab = ThreadRouteTarget | ToolTab;
export type ChatPane = typeof Pane.Type & {
  /**
   * The tabs closed while their chat waited for the user, which stay as icons. Never the active one.
   * Saved apart from the groups, as an older version drops a group with a field it does not know.
   */
  readonly smallTabKeys?: readonly string[];
};
export type ChatPaneNode = ChatPane | ChatPaneSplit;
export interface ChatPaneSplit {
  readonly direction: "horizontal" | "vertical";
  readonly children: readonly ChatPaneNode[];
  readonly sizes: readonly number[];
}

const LayoutFields = {
  focusedPaneId: Schema.NullOr(GroupId),
  maximized: Schema.Boolean,
};
const Sizes = Schema.Array(Schema.Finite);
function nodeSchema(depth: number): Schema.Codec<ChatPaneNode, unknown> {
  if (depth === 0) return Pane;
  return Schema.Union([
    Pane,
    Schema.Struct({
      direction: Schema.Literals(["horizontal", "vertical"]),
      children: Schema.Array(nodeSchema(depth - 1)),
      sizes: Sizes,
    }),
  ]);
}

const decodeLayout = Schema.decodeUnknownOption(
  Schema.Struct({
    ...LayoutFields,
    root: Schema.NullOr(nodeSchema(MAX_CHAT_PANES - 1)),
    lastChatTabKey: Schema.NullOr(Schema.String),
  }),
  { onExcessProperty: "error" },
);
const decodeLegacyLayout = Schema.decodeUnknownOption(
  Schema.Struct({
    ...LayoutFields,
    panes: Schema.Array(
      Schema.Struct({
        id: GroupId,
        tabs: Schema.NonEmptyArray(PersistedTarget),
        activeTabKey: Schema.String,
        session: PersistedTarget,
      }),
    ),
    sizes: Sizes,
  }),
  { onExcessProperty: "error" },
);

export interface ChatPaneLayout {
  root: ChatPaneNode | null;
  focusedPaneId: number | null;
  maximized: boolean;
  /** Read it through `lastFocusedChatTab`, which also covers a chat that has closed since. */
  lastChatTabKey: string | null;
}

export const EMPTY_CHAT_PANE_LAYOUT: ChatPaneLayout = {
  root: null,
  focusedPaneId: null,
  maximized: false,
  lastChatTabKey: null,
};

export function chatPanes(node: ChatPaneNode | null): ChatPane[] {
  return node === null ? [] : "children" in node ? node.children.flatMap(chatPanes) : [node];
}

function validSplits(node: ChatPaneNode): boolean {
  return (
    !("children" in node) ||
    (node.children.length >= 2 &&
      node.children.length === node.sizes.length &&
      node.sizes.every((size) => size > 0) &&
      Math.abs(node.sizes.reduce((sum, size) => sum + size, 0) - 1) <= 1e-6 &&
      node.children.every(validSplits))
  );
}

export function normalizeChatPaneLayout(value: unknown): ChatPaneLayout {
  const layout = Option.getOrNull(decodeLayout(value));
  if (!layout?.root || !validSplits(layout.root)) return EMPTY_CHAT_PANE_LAYOUT;
  const panes = chatPanes(layout.root);
  const ids = new Set(panes.map((pane) => pane.id));
  const keys = panes.flatMap((pane) => pane.tabs.map(chatTabKey));
  if (
    panes.length > MAX_CHAT_PANES ||
    ids.size !== panes.length ||
    layout.focusedPaneId === null ||
    !ids.has(layout.focusedPaneId) ||
    (panes.length === 1 && layout.maximized) ||
    new Set(keys).size !== keys.length ||
    panes.some(({ tabs, activeTabKey, previewTabKey }) => {
      const keys = tabs.map(chatTabKey);
      return (
        (activeTabKey === null ? keys.length > 0 : !keys.includes(activeTabKey)) ||
        (previewTabKey !== null && !keys.includes(previewTabKey))
      );
    })
  ) {
    return EMPTY_CHAT_PANE_LAYOUT;
  }
  return layout;
}

/** v2 is v3 without `lastChatTabKey`; it never held tool tabs or empty groups. */
export function migrateV2ChatPaneLayout(value: unknown): ChatPaneLayout {
  return value && typeof value === "object"
    ? normalizeChatPaneLayout({ ...value, lastChatTabKey: null })
    : EMPTY_CHAT_PANE_LAYOUT;
}

export function migrateV1ChatPaneLayout(value: unknown): ChatPaneLayout {
  const legacy = Option.getOrNull(decodeLegacyLayout(value));
  if (
    !legacy ||
    legacy.panes.length !== legacy.sizes.length ||
    legacy.panes.some(
      ({ session, tabs }) => !tabs.some((tab) => chatTabKey(tab) === chatTabKey(session)),
    )
  )
    return EMPTY_CHAT_PANE_LAYOUT;
  const children = legacy.panes.map(({ session: _session, ...pane }) => ({
    ...pane,
    previewTabKey: null,
  }));
  return normalizeChatPaneLayout({
    root:
      children.length === 1 && Math.abs(legacy.sizes[0]! - 1) <= 1e-6
        ? children[0]
        : { direction: "horizontal", children, sizes: legacy.sizes },
    focusedPaneId: legacy.focusedPaneId,
    maximized: children.length > 1 && legacy.maximized,
    lastChatTabKey: null,
  });
}

/** A desktop page is a webview of the main window, which would load anew in another one. */
const isBrowserTab = (tab: ToolTab) => tab.surfaceId.startsWith("browser:");

export function isChatTab(tab: PaneTab | null | undefined): tab is ThreadRouteTarget {
  return tab != null && tab.kind !== "tool";
}

export function chatTabKey(tab: PaneTab): string {
  switch (tab.kind) {
    case "draft":
      return `draft:${tab.draftId}`;
    case "server":
      return `server:${scopedThreadKey(tab.threadRef)}`;
    case "tool":
      // Surface ids contain colons, so joining the parts with one could give two tabs one key.
      return `tool:${JSON.stringify([tab.threadRef.environmentId, tab.threadRef.threadId, tab.surfaceId])}`;
  }
}

export const isSmallTab = (pane: ChatPane, key: string) =>
  pane.smallTabKeys?.includes(key) === true;

/** The tab a group shows, of any kind; null in a group with none open. */
export function activeChatTab(pane: ChatPane): PaneTab | null {
  if (pane.activeTabKey === null) return null;
  return pane.tabs.find((tab) => chatTabKey(tab) === pane.activeTabKey) ?? pane.tabs[0] ?? null;
}

export function focusedChatPane(layout: ChatPaneLayout): ChatPane | undefined {
  return chatPanes(layout.root).find((pane) => pane.id === layout.focusedPaneId);
}

export function findChatPane(layout: ChatPaneLayout, target: PaneTab) {
  const key = chatTabKey(target);
  return chatPanes(layout.root).find((pane) => pane.tabs.some((tab) => chatTabKey(tab) === key));
}

function mapNode(
  node: ChatPaneNode,
  update: (node: ChatPaneNode) => ChatPaneNode | null,
): ChatPaneNode | null {
  if (!("children" in node)) return update(node);
  const children: ChatPaneNode[] = [];
  const sizes: number[] = [];
  for (const [index, child] of node.children.entries()) {
    const mapped = mapNode(child, update);
    if (mapped !== null) {
      children.push(mapped);
      sizes.push(node.sizes[index]!);
    }
  }
  if (children.length === 1) return children[0]!;
  if (children.length === 0) return null;
  const total = sizes.reduce((sum, size) => sum + size, 0);
  return update(
    children.every((child, index) => child === node.children[index]) &&
      children.length === node.children.length
      ? node
      : {
          ...node,
          children,
          sizes:
            sizes.length === node.sizes.length ? node.sizes : sizes.map((size) => size / total),
        },
  );
}

function updateNode(
  layout: ChatPaneLayout,
  update: (node: ChatPaneNode) => ChatPaneNode | null,
): ChatPaneLayout {
  const root = layout.root && mapNode(layout.root, update);
  return root === layout.root ? layout : { ...layout, root };
}

function putPane(layout: ChatPaneLayout, { smallTabKeys = [], ...pane }: ChatPane): ChatPaneLayout {
  const keys = new Set(pane.tabs.map(chatTabKey));
  const small = smallTabKeys.filter((key) => key !== pane.activeTabKey && keys.has(key));
  const next = small.length === 0 ? pane : { ...pane, smallTabKeys: small };
  return updateNode(layout, (node) => ("id" in node && node.id === pane.id ? next : node));
}

function addSmallTab(layout: ChatPaneLayout, tab: PaneTab): ChatPaneLayout {
  const pane = focusedChatPane(layout);
  if (!pane || findChatPane(layout, tab)) return layout;
  return putPane(layout, {
    ...pane,
    tabs: [...pane.tabs, tab],
    smallTabKeys: [...(pane.smallTabKeys ?? []), chatTabKey(tab)],
  });
}

/** Puts a group that lost a tab. One left with only small tabs closes, and gives them to another. */
function putRestOfPane(layout: ChatPaneLayout, pane: ChatPane): ChatPaneLayout {
  const next = putPane(layout, pane);
  if (pane.activeTabKey !== null) return next;
  const others = removeChatPane(next, pane.id);
  return others.root === null ? next : pane.tabs.reduce(addSmallTab, others);
}

/** The tab to show once the one at `index` is gone or small: the next open one, else the last. */
function openTabNear(
  tabs: readonly PaneTab[],
  index: number,
  smallTabKeys: readonly string[] = [],
): string | null {
  const isOpen = (tab: PaneTab) => !smallTabKeys.includes(chatTabKey(tab));
  const tab = tabs.slice(index).find(isOpen) ?? tabs.slice(0, index).findLast(isOpen);
  return tab ? chatTabKey(tab) : null;
}

/** Leaves a tab as an icon in its group, and shows the next one if it was open. */
export function shrinkPaneTab(layout: ChatPaneLayout, id: number, key: string): ChatPaneLayout {
  const pane = chatPanes(layout.root).find((pane) => pane.id === id);
  const index = pane?.tabs.findIndex((tab) => chatTabKey(tab) === key) ?? -1;
  if (!pane || index === -1) return layout;
  const smallTabKeys = [...new Set([...(pane.smallTabKeys ?? []), key])];
  return putRestOfPane(layout, {
    ...pane,
    smallTabKeys,
    activeTabKey:
      pane.activeTabKey === key ? openTabNear(pane.tabs, index, smallTabKeys) : pane.activeTabKey,
    previewTabKey: pane.previewTabKey === key ? null : pane.previewTabKey,
  });
}

export function focusChatPane(layout: ChatPaneLayout, id: number): ChatPaneLayout {
  return layout.focusedPaneId === id || !chatPanes(layout.root).some((pane) => pane.id === id)
    ? layout
    : { ...layout, focusedPaneId: id, maximized: false };
}

/** The chat the user used last. After it closes: the chat now in view, else any open chat. */
export function lastFocusedChatTab(layout: ChatPaneLayout): ThreadRouteTarget | null {
  const focused = focusedChatPane(layout);
  const panes = chatPanes(layout.root);
  const ordered = focused ? [focused, ...panes.filter((pane) => pane !== focused)] : panes;
  const chats = ordered.flatMap((pane) => pane.tabs).filter(isChatTab);
  return (
    chats.find((tab) => chatTabKey(tab) === layout.lastChatTabKey) ??
    ordered.map(activeChatTab).find(isChatTab) ??
    chats[0] ??
    null
  );
}

/** Records the focused chat. The store runs it after every update, so no operation has to. */
export function rememberFocusedChat(layout: ChatPaneLayout): ChatPaneLayout {
  const pane = focusedChatPane(layout);
  const active = pane && activeChatTab(pane);
  const chat = isChatTab(active) ? active : lastFocusedChatTab(layout);
  const lastChatTabKey = chat && chatTabKey(chat);
  return layout.lastChatTabKey === lastChatTabKey ? layout : { ...layout, lastChatTabKey };
}

function makePane(id: number, tab: PaneTab | null, preview: boolean): ChatPane {
  const key = tab && chatTabKey(tab);
  return { id, tabs: tab ? [tab] : [], activeTabKey: key, previewTabKey: preview ? key : null };
}

export function pinChatTab(layout: ChatPaneLayout, target: PaneTab): ChatPaneLayout {
  const pane = findChatPane(layout, target);
  return pane && pane.previewTabKey === chatTabKey(target)
    ? putPane(layout, { ...pane, previewTabKey: null })
    : layout;
}

type OpenMode = "preview" | "pinned" | "route";
/** `focus` shows the tab and focuses its group, `activate` only shows it, `none` adds it behind. */
type Reveal = "focus" | "activate" | "none";

/** Opens a tab in a group, at `index` or the end. A tab that is already open stays where it is. */
export function openPaneTab(
  layout: ChatPaneLayout,
  tab: PaneTab,
  {
    paneId,
    index,
    mode = "pinned",
    reveal = "focus",
  }: { paneId: number | null; index?: number; mode?: OpenMode; reveal?: Reveal },
): ChatPaneLayout {
  const key = chatTabKey(tab);
  const preview = mode === "preview";
  if (layout.root === null) {
    return { ...layout, root: makePane(1, tab, preview), focusedPaneId: 1, maximized: false };
  }
  const owner = findChatPane(layout, tab);
  const pane = owner ?? chatPanes(layout.root).find((pane) => pane.id === paneId);
  if (!pane) return layout;
  const base = reveal === "focus" ? focusChatPane(layout, pane.id) : layout;
  if (owner) {
    const activeTabKey = reveal === "none" ? owner.activeTabKey : key;
    const previewTabKey =
      mode === "pinned" && owner.previewTabKey === key ? null : owner.previewTabKey;
    return owner.activeTabKey === activeTabKey && owner.previewTabKey === previewTabKey
      ? base
      : putPane(base, { ...owner, activeTabKey, previewTabKey });
  }
  // A tool opened from a previewed chat must not replace that chat, so only like replaces like.
  const replaced = preview
    ? pane.tabs.findIndex(
        (other) => chatTabKey(other) === pane.previewTabKey && isChatTab(other) === isChatTab(tab),
      )
    : -1;
  const tabs =
    replaced === -1
      ? pane.tabs.toSpliced(index ?? pane.tabs.length, 0, tab)
      : pane.tabs.with(replaced, tab);
  const activates =
    reveal !== "none" ||
    pane.activeTabKey === null ||
    (replaced !== -1 && pane.activeTabKey === pane.previewTabKey);
  return putPane(base, {
    ...pane,
    tabs,
    activeTabKey: activates ? key : pane.activeTabKey,
    previewTabKey: preview ? key : pane.previewTabKey,
  });
}

export function openChatTab(
  layout: ChatPaneLayout,
  target: PaneTab,
  mode: OpenMode,
): ChatPaneLayout {
  return openPaneTab(layout, target, { paneId: layout.focusedPaneId, mode });
}

/**
 * Puts `tab` where the tab `key` is. When `tab` is already open elsewhere, the old tab just closes,
 * and the open one is shown if the old one was in front of the user.
 */
export function replaceChatTab(layout: ChatPaneLayout, key: string, tab: PaneTab): ChatPaneLayout {
  const nextKey = chatTabKey(tab);
  const pane = chatPanes(layout.root).find((pane) =>
    pane.tabs.some((tab) => chatTabKey(tab) === key),
  );
  if (!pane || key === nextKey) return layout;
  const lastChatTabKey =
    layout.lastChatTabKey === key && isChatTab(tab) ? nextKey : layout.lastChatTabKey;
  const base = lastChatTabKey === layout.lastChatTabKey ? layout : { ...layout, lastChatTabKey };
  const owner = findChatPane(layout, tab);
  if (owner) {
    const closed = removeChatTab(base, pane.id, key);
    if (pane.activeTabKey !== key) return closed;
    if (pane.id === layout.focusedPaneId) return openChatTab(closed, tab, "route");
    return owner === pane
      ? openPaneTab(closed, tab, { paneId: pane.id, mode: "route", reveal: "activate" })
      : closed;
  }
  return putPane(base, {
    ...pane,
    tabs: pane.tabs.map((other) => (chatTabKey(other) === key ? tab : other)),
    activeTabKey: pane.activeTabKey === key ? nextKey : pane.activeTabKey,
    previewTabKey: pane.previewTabKey === key ? nextKey : pane.previewTabKey,
    ...(pane.smallTabKeys
      ? { smallTabKeys: pane.smallTabKeys.map((other) => (other === key ? nextKey : other)) }
      : {}),
  });
}

export function removeChatPane(layout: ChatPaneLayout, id: number): ChatPaneLayout {
  const before = chatPanes(layout.root);
  const index = before.findIndex((pane) => pane.id === id);
  if (index === -1) return layout;
  const next = updateNode(layout, (node) => ("id" in node && node.id === id ? null : node));
  if (next.root === null) return EMPTY_CHAT_PANE_LAYOUT;
  const remaining = before.filter((pane) => pane.id !== id);
  return {
    ...next,
    focusedPaneId: remaining[Math.min(index, remaining.length - 1)]!.id,
    maximized: false,
    ...(layout.focusedPaneId === id
      ? {}
      : {
          focusedPaneId: layout.focusedPaneId,
          maximized: remaining.length > 1 && layout.maximized,
        }),
  };
}

/** The window's last group stays, empty, when its last tab closes. */
export function keepLastChatPane(layout: ChatPaneLayout, paneId = 1): ChatPaneLayout {
  return layout.root === null
    ? { ...layout, root: makePane(paneId, null, false), focusedPaneId: paneId }
    : layout;
}

export function removeChatTab(layout: ChatPaneLayout, id: number, key: string): ChatPaneLayout {
  const pane = chatPanes(layout.root).find((pane) => pane.id === id);
  const index = pane?.tabs.findIndex((tab) => chatTabKey(tab) === key) ?? -1;
  if (!pane || index === -1) return layout;
  const tabs = pane.tabs.filter((tab) => chatTabKey(tab) !== key);
  if (tabs.length === 0) return removeChatPane(layout, id);
  return putRestOfPane(layout, {
    ...pane,
    tabs,
    activeTabKey:
      pane.activeTabKey === key ? openTabNear(tabs, index, pane.smallTabKeys) : pane.activeTabKey,
    previewTabKey: pane.previewTabKey === key ? null : pane.previewTabKey,
  });
}

export interface ClosedPaneTab {
  readonly tab: PaneTab;
  readonly paneId: number;
  readonly index: number;
  /** Set when the group closed with its last tab: the groups it sat beside, and its share there. */
  readonly beside: {
    readonly paneIds: readonly number[];
    readonly direction: ChatPaneDirection;
    readonly share: number;
  } | null;
  /** What stood beside a chat, which goes with its tab. */
  readonly column?: PageColumn | null;
}

function paneNeighbor(node: ChatPaneNode | null, id: number): ClosedPaneTab["beside"] {
  if (node === null || "id" in node) return null;
  const index = node.children.findIndex((child) => "id" in child && child.id === id);
  if (index === -1) {
    for (const child of node.children) {
      const found = paneNeighbor(child, id);
      if (found) return found;
    }
    return null;
  }
  const before = index > 0;
  const sibling = before ? index - 1 : index + 1;
  const horizontal = node.direction === "horizontal";
  return {
    paneIds: chatPanes(node.children[sibling]!).map((pane) => pane.id),
    direction: before ? (horizontal ? "right" : "down") : horizontal ? "left" : "up",
    share: node.sizes[index]! / (node.sizes[index]! + node.sizes[sibling]!),
  };
}

/** Closes a tab and returns what `reopenPaneTab` needs to put it back. */
export function closePaneTab(
  layout: ChatPaneLayout,
  id: number,
  key: string,
): { layout: ChatPaneLayout; closed: ClosedPaneTab | null } {
  const pane = chatPanes(layout.root).find((pane) => pane.id === id);
  const index = pane?.tabs.findIndex((tab) => chatTabKey(tab) === key) ?? -1;
  if (!pane || index === -1) return { layout, closed: null };
  const next = removeChatTab(layout, id, key);
  const isPaneLeft = chatPanes(next.root).some((pane) => pane.id === id);
  return {
    layout: next,
    closed: {
      tab: pane.tabs[index]!,
      paneId: id,
      index,
      beside: isPaneLeft ? null : paneNeighbor(layout.root, id),
    },
  };
}

/** Restores a closed tab to its old place, or to the focused group when that place is gone. */
export function reopenPaneTab(
  layout: ChatPaneLayout,
  { tab, paneId, index, beside }: ClosedPaneTab,
  size: ChatPaneSize,
): ChatPaneLayout {
  if (layout.root === null || findChatPane(layout, tab)) return openChatTab(layout, tab, "pinned");
  const panes = chatPanes(layout.root);
  if (beside === null) {
    const pane = panes.find((pane) => pane.id === paneId);
    return pane ? openPaneTab(layout, tab, { paneId, index }) : openChatTab(layout, tab, "pinned");
  }
  const anchors = panes.filter((pane) => beside.paneIds.includes(pane.id));
  if (anchors.length > 0 && panes.length < MAX_CHAT_PANES) {
    const id = panes.some((pane) => pane.id === paneId) ? nextPaneId(layout) : paneId;
    let placed = false;
    // Children are visited first, so this wraps the smallest part holding every old neighbor.
    const split = updateNode(layout, (node) => {
      if (placed || !anchors.every((anchor) => chatPanes(node).includes(anchor))) return node;
      placed = true;
      return splitNode(node, makePane(id, tab, false), beside.direction, beside.share);
    });
    const minimum = chatPaneMinimum(split.root!);
    if (size.width >= minimum.width && size.height >= minimum.height) {
      return focusChatPane(split, id);
    }
  }
  return openChatTab(layout, tab, "pinned");
}

/** Points a thread's chat tab and tool tabs at another ref, as when its draft is promoted. */
export function rewriteChatThreadRef(
  layout: ChatPaneLayout,
  from: ScopedThreadRef,
  to: ScopedThreadRef,
): ChatPaneLayout {
  const fromKey = scopedThreadKey(from);
  return chatPanes(layout.root)
    .flatMap((pane) => pane.tabs)
    .reduce(
      (next, tab) =>
        tab.kind !== "draft" && scopedThreadKey(tab.threadRef) === fromKey
          ? replaceChatTab(next, chatTabKey(tab), { ...tab, threadRef: to })
          : next,
      layout,
    );
}

export function moveChatTab(
  layout: ChatPaneLayout,
  target: PaneTab,
  destinationId: number,
  index?: number,
): ChatPaneLayout {
  const owner = findChatPane(layout, target);
  const key = chatTabKey(target);
  if (owner?.id === destinationId && index === undefined)
    return openChatTab(layout, target, "pinned");
  const next = owner && owner.id !== destinationId ? removeChatTab(layout, owner.id, key) : layout;
  const pane = chatPanes(next.root).find((pane) => pane.id === destinationId);
  if (!pane) return layout;
  const tabs = [...pane.tabs];
  const previousIndex = tabs.findIndex((tab) => chatTabKey(tab) === key);
  if (previousIndex !== -1) tabs.splice(previousIndex, 1);
  const slot = index ?? tabs.length;
  tabs.splice(previousIndex !== -1 && previousIndex < slot ? slot - 1 : slot, 0, target);
  return putPane(focusChatPane(next, pane.id), {
    ...pane,
    tabs,
    activeTabKey: key,
    previewTabKey: pane.previewTabKey === key ? null : pane.previewTabKey,
  });
}

export function resolvePromotedChatTarget(
  target: ThreadRouteTarget,
  resolve: (draftId: DraftId) => ScopedThreadRef | null,
): ThreadRouteTarget {
  const threadRef = target.kind === "draft" ? resolve(target.draftId) : null;
  return threadRef ? { kind: "server", threadRef } : target;
}

export function reconcilePromotedChatPanes(
  layout: ChatPaneLayout,
  resolve: (draftId: DraftId) => ScopedThreadRef | null,
): ChatPaneLayout {
  return chatPanes(layout.root)
    .flatMap((pane) => pane.tabs)
    .filter(isChatTab)
    .reduce(
      (next, tab) => replaceChatTab(next, chatTabKey(tab), resolvePromotedChatTarget(tab, resolve)),
      layout,
    );
}

export type ChatPaneSize = { width: number; height: number };
type Rect = ChatPaneSize & { x: number; y: number };

function chatPaneMinimum(node: ChatPaneNode): ChatPaneSize {
  if (!("children" in node)) return { width: MIN_WIDTH, height: MIN_HEIGHT };
  const children = node.children.map(chatPaneMinimum);
  const gap = (children.length - 1) * CHAT_PANE_GAP;
  return node.direction === "horizontal"
    ? {
        width: children.reduce((sum, size) => sum + size.width, gap),
        height: Math.max(...children.map((size) => size.height)),
      }
    : {
        width: Math.max(...children.map((size) => size.width)),
        height: children.reduce((sum, size) => sum + size.height, gap),
      };
}

/** Whether only the focused group shows: it is maximized, or the groups do not fit. */
export function showsSingleChatPane(layout: ChatPaneLayout, size: ChatPaneSize): boolean {
  if (layout.root === null) return true;
  const minimum = chatPaneMinimum(layout.root);
  return layout.maximized || size.width < minimum.width || size.height < minimum.height;
}

/** How low the groups can get without one that shows losing its least height. */
export const leastChatPanesHeight = (layout: ChatPaneLayout, size: ChatPaneSize): number =>
  layout.root === null || showsSingleChatPane(layout, size)
    ? MIN_HEIGHT
    : chatPaneMinimum(layout.root).height;

export function chatPaneGeometry(root: ChatPaneNode, size: ChatPaneSize) {
  const groups: { pane: ChatPane; rect: Rect }[] = [];
  const dividers: {
    split: ChatPaneSplit;
    path: string;
    index: number;
    rect: Rect;
    space: number;
    lengths: number[];
    minima: number[];
  }[] = [];
  const visit = (node: ChatPaneNode, rect: Rect, path: string) => {
    if ("id" in node) {
      groups.push({ pane: node, rect });
      return;
    }
    const horizontal = node.direction === "horizontal";
    const axis = horizontal ? "width" : "height";
    const offset = horizontal ? "x" : "y";
    const space = Math.max(0, rect[axis] - CHAT_PANE_GAP * (node.children.length - 1));
    const minima = node.children.map((child) => chatPaneMinimum(child)[axis]);
    const minimumTotal = minima.reduce((sum, value) => sum + value, 0);
    const lengths: number[] = [];
    let cursor = rect[offset];
    let unused = space;
    let remainingMinimum = minimumTotal;
    let desiredEnd = 0;
    for (const [index, child] of node.children.entries()) {
      const minimum = minima[index]!;
      remainingMinimum -= minimum;
      desiredEnd += node.sizes[index]! * space;
      const length =
        index === node.children.length - 1
          ? unused
          : space < minimumTotal
            ? space * node.sizes[index]!
            : Math.max(minimum, Math.min(unused - remainingMinimum, desiredEnd - (space - unused)));
      lengths.push(length);
      visit(child, { ...rect, [axis]: length, [offset]: cursor }, `${path}.${index}`);
      cursor += length;
      unused -= length;
      if (index < node.children.length - 1) {
        dividers.push({
          split: node,
          path,
          index,
          rect: { ...rect, [axis]: CHAT_PANE_GAP, [offset]: cursor },
          space,
          lengths,
          minima,
        });
        cursor += CHAT_PANE_GAP;
      }
    }
  };
  visit(root, { x: 0, y: 0, ...size }, "root");
  groups.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  return { groups, dividers };
}

export function canAddChatPane(
  layout: ChatPaneLayout,
  id: number | null,
  direction: ChatPaneDirection,
  size: ChatPaneSize,
) {
  if (layout.root === null) return true;
  if (chatPanes(layout.root).length >= MAX_CHAT_PANES) return false;
  const minimum = chatPaneMinimum(layout.root);
  if (size.width < minimum.width || size.height < minimum.height) return false;
  const rect = chatPaneGeometry(layout.root, size).groups.find(({ pane }) => pane.id === id)?.rect;
  if (!rect) return false;
  const horizontal = direction === "left" || direction === "right";
  return (
    rect.width >= (horizontal ? MIN_WIDTH * 2 + CHAT_PANE_GAP : MIN_WIDTH) &&
    rect.height >= (horizontal ? MIN_HEIGHT : MIN_HEIGHT * 2 + CHAT_PANE_GAP)
  );
}

function nextPaneId(layout: ChatPaneLayout): number {
  const ids = chatPanes(layout.root).map((pane) => pane.id);
  let id = firstPaneId(paneWindowId(ids[0] ?? 1));
  while (ids.includes(id)) id++;
  return id;
}

function splitNode(
  node: ChatPaneNode,
  pane: ChatPane,
  direction: ChatPaneDirection,
  share: number,
): ChatPaneSplit {
  const first = direction === "left" || direction === "up";
  return {
    direction: direction === "left" || direction === "right" ? "horizontal" : "vertical",
    children: first ? [pane, node] : [node, pane],
    sizes: first ? [share, 1 - share] : [1 - share, share],
  };
}

/** Whether a group shows no tab but this one. Its small tabs do not count. */
export const isOnlyOpenTab = (pane: ChatPane, key: string) =>
  pane.tabs.map(chatTabKey).every((other) => other === key || isSmallTab(pane, other));

/** Splits a group and focuses the new one, which stays empty when `target` is null. */
export function splitChatPane(
  layout: ChatPaneLayout,
  id: number | null,
  target: PaneTab | null,
  direction: ChatPaneDirection,
  size: ChatPaneSize,
): ChatPaneLayout {
  if (layout.root === null) {
    return target
      ? openChatTab(layout, target, "pinned")
      : { ...layout, root: makePane(1, null, false), focusedPaneId: 1 };
  }
  const owner = target && findChatPane(layout, target);
  if (target && owner?.id === id && isOnlyOpenTab(owner, chatTabKey(target)))
    return openChatTab(layout, target, "pinned");
  const base = target && owner ? removeChatTab(layout, owner.id, chatTabKey(target)) : layout;
  if (!canAddChatPane(base, id, direction, size)) return layout;
  const pane = makePane(nextPaneId(layout), target, false);
  const split = updateNode(base, (node) =>
    "id" in node && node.id === id ? splitNode(node, pane, direction, 0.5) : node,
  );
  return focusChatPane(split, pane.id);
}

/** Groups that share an edge with `id`: right, then left, below and above. */
function neighborPanes(root: ChatPaneNode, id: number, size: ChatPaneSize): ChatPane[] {
  const { groups } = chatPaneGeometry(root, size);
  const rect = groups.find(({ pane }) => pane.id === id)?.rect;
  if (!rect) return [];
  const touches = (edge: number, other: number) => Math.abs(other - edge - CHAT_PANE_GAP) < 0.01;
  const side = ({ rect: other }: (typeof groups)[number]) => {
    if (other.y < rect.y + rect.height && other.y + other.height > rect.y) {
      if (touches(rect.x + rect.width, other.x)) return 0;
      if (touches(other.x + other.width, rect.x)) return 1;
    }
    if (other.x < rect.x + rect.width && other.x + other.width > rect.x) {
      if (touches(rect.y + rect.height, other.y)) return 2;
      if (touches(other.y + other.height, rect.y)) return 3;
    }
    return -1;
  };
  return groups
    .map((group) => ({ pane: group.pane, side: side(group) }))
    .filter(({ side }) => side !== -1)
    .sort((a, b) => a.side - b.side)
    .map(({ pane }) => pane);
}

/**
 * Opens a tool tab where the user expects it: where it already is, the group that asked, a
 * neighbor of `fromPaneId` holding files, any neighbor, a new split to the right, or the same group.
 */
export function placeToolTab(
  layout: ChatPaneLayout,
  tab: ToolTab,
  {
    askedPaneId = null,
    fromPaneId = layout.focusedPaneId,
    size,
    holdsFiles,
    split: maySplit = true,
    mode = "pinned",
    reveal = "focus",
  }: {
    askedPaneId?: number | null;
    fromPaneId?: number | null;
    size: ChatPaneSize;
    holdsFiles: (tab: ToolTab) => boolean;
    /** False keeps the grid as it is, for a tab nobody asked to see. */
    split?: boolean;
    mode?: OpenMode;
    reveal?: Reveal;
  },
): ChatPaneLayout {
  const open = (paneId: number | null) => openPaneTab(layout, tab, { paneId, mode, reveal });
  if (layout.root === null || findChatPane(layout, tab)) return open(null);
  const panes = chatPanes(layout.root);
  if (panes.some((pane) => pane.id === askedPaneId)) return open(askedPaneId);
  const from = panes.some((pane) => pane.id === fromPaneId) ? fromPaneId! : layout.focusedPaneId!;
  const neighbors = neighborPanes(layout.root, from, size);
  const neighbor =
    neighbors.find((pane) => pane.tabs.some((tab) => tab.kind === "tool" && holdsFiles(tab))) ??
    neighbors[0];
  if (neighbor) return open(neighbor.id);
  if (!maySplit) return open(from);
  const split = splitChatPane(layout, from, null, "right", size);
  if (split === layout) return open(from);
  const opened = openPaneTab(split, tab, { paneId: split.focusedPaneId, mode });
  return reveal === "focus"
    ? opened
    : { ...opened, focusedPaneId: layout.focusedPaneId, maximized: layout.maximized };
}

export function openSideChatTab(
  layout: ChatPaneLayout,
  parent: ThreadRouteTarget,
  target: ThreadRouteTarget,
  size: ChatPaneSize,
  mode: OpenMode,
): ChatPaneLayout {
  if (findChatPane(layout, target)) return openChatTab(layout, target, mode);
  const base = openChatTab(layout, parent, "route");
  const { groups } = chatPaneGeometry(base.root!, size);
  const { rect } = groups.find(({ pane }) => pane.id === base.focusedPaneId)!;
  const right = groups.find(
    ({ rect: other }) =>
      Math.abs(other.x - (rect.x + rect.width + CHAT_PANE_GAP)) < 0.01 &&
      other.y < rect.y + rect.height &&
      other.y + other.height > rect.y,
  );
  if (right) return openChatTab(focusChatPane(base, right.pane.id), target, mode);
  const split = splitChatPane(base, base.focusedPaneId, target, "right", size);
  if (split === base) return openChatTab(layout, target, mode);
  const pane = findChatPane(split, target)!;
  return mode === "preview"
    ? putPane(split, { ...pane, previewTabKey: chatTabKey(target) })
    : split;
}

export function resizeChatPanes(
  layout: ChatPaneLayout,
  split: ChatPaneSplit,
  sizes: readonly number[],
): ChatPaneLayout {
  return updateNode(layout, (node) => (node === split ? { ...split, sizes } : node));
}

/**
 * Gives a group all the room its neighbors can spare, as VS Code does on a double-click; a group
 * that already has it shares the room evenly again.
 */
export function toggleExpandedChatPane(
  layout: ChatPaneLayout,
  id: number,
  size: ChatPaneSize,
): ChatPaneLayout {
  const { root } = layout;
  if (
    root === null ||
    !("children" in root) ||
    showsSingleChatPane({ ...layout, maximized: false }, size)
  )
    return layout;
  let grew = false;
  const expand = (node: ChatPaneNode, space: ChatPaneSize): ChatPaneNode => {
    if (!("children" in node)) return node;
    const axis = node.direction === "horizontal" ? "width" : "height";
    const room = space[axis] - CHAT_PANE_GAP * (node.children.length - 1);
    const at = node.children.findIndex((child) => chatPanes(child).some((pane) => pane.id === id));
    const minima = node.children.map((child) => chatPaneMinimum(child)[axis]);
    const own = room - minima.reduce((sum, length, index) => sum + (index === at ? 0 : length), 0);
    const lengths = minima.map((length, index) => (index === at ? own : length));
    grew ||= node.sizes[at]! * room < own - 1;
    return {
      ...node,
      sizes: lengths.map((length) => length / room),
      children: node.children.map((child, index) =>
        index === at ? expand(child, { ...space, [axis]: own }) : child,
      ),
    };
  };
  const share = (node: ChatPaneNode): ChatPaneNode =>
    "children" in node
      ? {
          ...node,
          sizes: node.children.map(() => 1 / node.children.length),
          children: node.children.map(share),
        }
      : node;
  const expanded = expand(root, size);
  return { ...layout, focusedPaneId: id, maximized: false, root: grew ? expanded : share(root) };
}

/** The main window's id; every other window has a higher one. */
export const MAIN_PANE_WINDOW = 0;
const PANE_IDS_PER_WINDOW = 1000;

export const firstPaneId = (windowId: number) => windowId * PANE_IDS_PER_WINDOW + 1;

/** The window a group is in. Each window numbers its groups from its own range. */
export const paneWindowId = (paneId: number) => Math.floor((paneId - 1) / PANE_IDS_PER_WINDOW);

const PersistedBounds = Schema.Struct({
  /** Missing where the desktop hides window positions from apps, as Wayland does. */
  x: Schema.optionalKey(Schema.Finite),
  y: Schema.optionalKey(Schema.Finite),
  width: Schema.optionalKey(Schema.Finite),
  height: Schema.optionalKey(Schema.Finite),
});
export type PaneWindowBounds = typeof PersistedBounds.Type;

/** A window beside the main one, with its own groups. It closes with its last tab. */
export interface PaneWindow {
  readonly id: number;
  readonly layout: ChatPaneLayout;
  readonly bounds: PaneWindowBounds | null;
  /** Read it through `paneWindowOwnerTab`, which also covers a tool that has closed since. */
  readonly lastToolTabKey?: string;
  /** The workspace it belongs to. Without one it belongs to the main window. */
  readonly workspaceId?: string;
  /** The workspace's own window, which also stays without a tab, as the main one does. */
  readonly isHome?: boolean;
  /** Names the terminal bar of a window that is no home, as window ids are given anew at each start. */
  readonly barId?: string;
}

/** What a workspace's windows showed when they closed, its own window first. */
export type ClosedWorkspaceWindows = ReadonlyArray<Omit<PaneWindow, "id" | "workspaceId">>;

/**
 * Every window's groups. The main window and those dragged out of it are one space, and so are a
 * workspace's windows. A chat is in at most one group of a space, a tool in one group at all.
 */
export interface PaneLayouts {
  readonly layout: ChatPaneLayout;
  readonly windows: ReadonlyArray<PaneWindow>;
  readonly closedWorkspaces?: Readonly<Record<string, ClosedWorkspaceWindows>>;
  /** What stands beside a chat, by `pageColumnKey`: a chat has one tab in a space, and one column. */
  readonly pageColumns?: Readonly<Record<string, PageColumn>>;
}

const MAIN_BAR = "main";
const workspaceBar = (workspaceId: string) => `workspace:${workspaceId}`;
const draggedOutBar = (name: string) => `window:${name}`;

/** The name of a window's terminal bar, the same after a restart. */
export function paneWindowBar(layouts: PaneLayouts, windowId: number): string {
  const entry = layouts.windows.find(({ id }) => id === windowId);
  if (entry === undefined) return MAIN_BAR;
  return entry.isHome && entry.workspaceId !== undefined
    ? workspaceBar(entry.workspaceId)
    : draggedOutBar(entry.barId ?? String(windowId));
}

/** The window whose terminal bar has this name; undefined while it is closed. */
export const findBarWindow = (layouts: PaneLayouts, bar: string): number | undefined =>
  paneWindowIds(layouts).find((id) => paneWindowBar(layouts, id) === bar);

/** The workspace a closed window's terminal bar comes back with; null for one that does not. */
export const closedBarWorkspace = (layouts: PaneLayouts, bar: string): string | null =>
  Object.entries(layouts.closedWorkspaces ?? {}).find(
    ([workspaceId, windows]) =>
      bar === workspaceBar(workspaceId) ||
      windows.some(({ barId }) => barId !== undefined && bar === draggedOutBar(barId)),
  )?.[0] ?? null;

/** The bar that takes over the terminals of one whose window went, by what `before` had. */
export function barAfter(layouts: PaneLayouts, before: PaneLayouts, bar: string): string {
  const has = (name: string) =>
    findBarWindow(layouts, name) !== undefined || closedBarWorkspace(layouts, name) !== null;
  if (has(bar)) return bar;
  const windowId = findBarWindow(before, bar);
  const space =
    windowId === undefined ? closedBarWorkspace(before, bar) : paneWindowSpace(before, windowId);
  return space !== null && has(workspaceBar(space)) ? workspaceBar(space) : MAIN_BAR;
}

/** Names the terminal bars of the windows that have no name yet. */
export function namePaneWindowBars(layouts: PaneLayouts, newName: () => string): PaneLayouts {
  if (layouts.windows.every(({ isHome, barId }) => isHome || barId !== undefined)) return layouts;
  return {
    ...layouts,
    windows: layouts.windows.map((entry) =>
      entry.isHome || entry.barId !== undefined ? entry : { ...entry, barId: newName() },
    ),
  };
}

const paneTabs = (layout: ChatPaneLayout) => chatPanes(layout.root).flatMap((pane) => pane.tabs);

/** The workspace a window belongs to; null for the main window and those dragged out of it. */
export const paneWindowSpace = (layouts: PaneLayouts, windowId: number): string | null =>
  layouts.windows.find((entry) => entry.id === windowId)?.workspaceId ?? null;

/** Whether the window stays when its last tab closes. */
const keepsEmptyPane = (layouts: PaneLayouts, windowId: number) =>
  windowId === MAIN_PANE_WINDOW ||
  layouts.windows.find((entry) => entry.id === windowId)?.isHome === true;

/** The groups of a window after tabs left it; one that stays open keeps a group to show. */
export const keepWindowPane = (
  layouts: PaneLayouts,
  windowId: number,
  layout: ChatPaneLayout,
): ChatPaneLayout =>
  keepsEmptyPane(layouts, windowId) ? keepLastChatPane(layout, firstPaneId(windowId)) : layout;

/** The groups of one window, none when it has closed. */
export function windowPaneLayout(layouts: PaneLayouts, windowId: number): ChatPaneLayout {
  if (windowId === MAIN_PANE_WINDOW) return layouts.layout;
  return layouts.windows.find((entry) => entry.id === windowId)?.layout ?? EMPTY_CHAT_PANE_LAYOUT;
}

/** Records each window's focused tool. The store runs it after every update. */
export function rememberFocusedTools(layouts: PaneLayouts): PaneLayouts {
  const windows = layouts.windows.map((entry) => {
    const pane = focusedChatPane(entry.layout);
    const tab = pane && activeChatTab(pane);
    if (tab?.kind !== "tool" || entry.lastToolTabKey === chatTabKey(tab)) return entry;
    return { ...entry, lastToolTabKey: chatTabKey(tab) };
  });
  return windows.every((entry, index) => entry === layouts.windows[index])
    ? layouts
    : { ...layouts, windows };
}

/**
 * The tab whose thread an empty group of a window without a chat works for: the tool used last
 * there, else the main window's last chat.
 */
export function paneWindowOwnerTab(layouts: PaneLayouts, windowId: number): PaneTab | null {
  const entry = layouts.windows.find((window) => window.id === windowId);
  const tools = entry ? paneTabs(entry.layout).filter((tab) => tab.kind === "tool") : [];
  return (
    tools.find((tab) => chatTabKey(tab) === entry?.lastToolTabKey) ??
    tools[0] ??
    // A workspace's empty group must not work for a thread of the main window.
    (entry?.workspaceId === undefined ? lastFocusedChatTab(layouts.layout) : null)
  );
}

export function paneWindowIds(layouts: PaneLayouts): number[] {
  return [MAIN_PANE_WINDOW, ...layouts.windows.map((entry) => entry.id)];
}

export function allPaneTabs(layouts: PaneLayouts): PaneTab[] {
  return paneWindowIds(layouts).flatMap((id) => paneTabs(windowPaneLayout(layouts, id)));
}

/** The tabs that come back when a closed workspace opens. */
export const closedWorkspaceTabs = (layouts: PaneLayouts): PaneTab[] =>
  Object.values(layouts.closedWorkspaces ?? {}).flatMap((windows) =>
    windows.flatMap(({ layout }) => paneTabs(layout)),
  );

/** Every window that has the tab open: one for a tool, one of each space for a chat. */
export const paneTabWindows = (layouts: PaneLayouts, tab: PaneTab): number[] =>
  paneWindowIds(layouts).filter((id) => findChatPane(windowPaneLayout(layouts, id), tab));

/**
 * The window that has the tab open for someone in the window `from`. A chat that only another
 * space has open does not count, as it can open here too.
 */
export function findPaneTabWindow(
  layouts: PaneLayouts,
  tab: PaneTab,
  from: number,
): number | undefined {
  const windows = paneTabWindows(layouts, tab);
  if (!isChatTab(tab)) return windows[0];
  const space = paneWindowSpace(layouts, from);
  return windows.find((id) => paneWindowSpace(layouts, id) === space);
}

/** Replaces one window's groups, and closes a dragged-out window that is left without a tab. */
export function setWindowPaneLayout(
  layouts: PaneLayouts,
  windowId: number,
  layout: ChatPaneLayout,
): PaneLayouts {
  if (windowPaneLayout(layouts, windowId) === layout) return layouts;
  if (windowId === MAIN_PANE_WINDOW) return { ...layouts, layout };
  const next = {
    ...layouts,
    windows: layouts.windows.map((entry) =>
      entry.id === windowId
        ? { ...entry, layout: keepWindowPane(layouts, windowId, layout) }
        : entry,
    ),
  };
  // Small tabs alone hold no window either.
  return chatPanes(layout.root).every((pane) => activeChatTab(pane) === null) &&
    !keepsEmptyPane(layouts, windowId)
    ? closePaneWindow(next, windowId)
    : next;
}

/** Closes a tab in some windows. One that stays open keeps a group to show. */
export function closePaneTabIn(
  layouts: PaneLayouts,
  tab: PaneTab,
  windowIds: ReadonlyArray<number>,
): PaneLayouts {
  return windowIds.reduce((all, windowId) => {
    const layout = windowPaneLayout(all, windowId);
    const pane = findChatPane(layout, tab);
    if (!pane) return all;
    const next = removeChatTab(layout, pane.id, chatTabKey(tab));
    return setWindowPaneLayout(all, windowId, keepWindowPane(all, windowId, next));
  }, layouts);
}

/** Closes tabs in every window that has them. */
export const closePaneTabs = (layouts: PaneLayouts, tabs: ReadonlyArray<PaneTab>): PaneLayouts =>
  tabs.reduce((all, tab) => closePaneTabIn(all, tab, paneTabWindows(all, tab)), layouts);

export interface ChatPaneDrop {
  readonly paneId: number;
  readonly direction?: ChatPaneDirection;
  readonly index?: number;
}

/**
 * Leaves each tab in one window of its space. A draft can become a thread that the user opened in
 * another window meanwhile; the tab `before` had stays, as when both are in one window.
 */
export function keepPaneTabsUnique(layouts: PaneLayouts, before: PaneLayouts): PaneLayouts {
  if (layouts.windows.length === 0) return layouts;
  const windowOf = new Map<string, number>();
  let next = layouts;
  for (const id of paneWindowIds(layouts)) {
    for (const tab of paneTabs(windowPaneLayout(layouts, id))) {
      const key = isChatTab(tab)
        ? `${paneWindowSpace(layouts, id) ?? ""} ${chatTabKey(tab)}`
        : chatTabKey(tab);
      const other = windowOf.get(key);
      if (other === undefined) {
        windowOf.set(key, id);
        continue;
      }
      const loser = findPaneTabWindow(before, tab, id) === id ? other : id;
      if (loser === other) windowOf.set(key, id);
      next = closePaneTabIn(next, tab, [loser]);
    }
  }
  return next;
}

type ServerTab = Extract<ThreadRouteTarget, { readonly kind: "server" }>;
const serverTab = (threadRef: ScopedThreadRef): ServerTab => ({ kind: "server", threadRef });

const pageColumnKey = (layouts: PaneLayouts, windowId: number, threadRef: ScopedThreadRef) =>
  spaceTab(paneWindowSpace(layouts, windowId) ?? undefined, chatTabKey(serverTab(threadRef)));

const SERVER_KEY = " server:";

/** The space and the chat that a column's key names. */
function readPageColumnKey(key: string) {
  const at = key.lastIndexOf(SERVER_KEY);
  return {
    space: key.slice(0, at),
    threadRef: parseScopedThreadKey(key.slice(at + SERVER_KEY.length)),
  };
}

/** What a chat's tab holds at its right in the space of `windowId`. */
export const readChatPages = (
  layouts: PaneLayouts,
  windowId: number,
  threadRef: ScopedThreadRef,
): PageColumn | null => layouts.pageColumns?.[pageColumnKey(layouts, windowId, threadRef)] ?? null;

export function setChatPages(
  layouts: PaneLayouts,
  windowId: number,
  threadRef: ScopedThreadRef,
  column: PageColumn | null,
): PaneLayouts {
  const key = pageColumnKey(layouts, windowId, threadRef);
  if ((layouts.pageColumns?.[key] ?? null) === column) return layouts;
  const { [key]: _before, ...others } = layouts.pageColumns ?? {};
  return { ...layouts, pageColumns: column === null ? others : { ...others, [key]: column } };
}

/** The column of a chat's tab. Before its first message a chat is known by its draft. */
export function readTabPages(
  layouts: PaneLayouts,
  windowId: number,
  chat: ThreadRouteTarget,
): { readonly threadRef: ScopedThreadRef; readonly column: PageColumn } | null {
  if (chat.kind === "server") {
    const column = readChatPages(layouts, windowId, chat.threadRef);
    return column && { threadRef: chat.threadRef, column };
  }
  for (const column of Object.values(layouts.pageColumns ?? {})) {
    if (column.draft?.id !== chat.draftId) continue;
    const { threadRef } = column.draft;
    if (readChatPages(layouts, windowId, threadRef) === column) return { threadRef, column };
  }
  return null;
}

/** What a tab beside the chat `threadRef` is as a tab of a group. */
export function columnPaneTab(
  threadRef: ScopedThreadRef,
  tab: ColumnTab,
): ToolTab | Extract<ThreadRouteTarget, { readonly kind: "server" }> {
  if (isSideChatTab(tab)) return serverTab({ ...threadRef, threadId: tab.sideChat });
  if (isPageTab(tab)) return { kind: "tool", threadRef, surfaceId: updatePageSurfaceId(tab.id) };
  const owner =
    tab.sideChatId === undefined ? threadRef : { ...threadRef, threadId: tab.sideChatId };
  return { kind: "tool", threadRef: owner, surfaceId: tab.surfaceId };
}

/** A tool beside the chat `threadRef`: its own, or the one of a side chat there. */
export const toolColumnTab = (
  threadRef: ScopedThreadRef,
  { threadRef: owner, surfaceId }: ToolTab,
  isPreview = false,
): ToolColumnTab => ({
  surfaceId,
  ...(owner.threadId === threadRef.threadId ? {} : { sideChatId: owner.threadId }),
  ...(isPreview ? { preview: true } : {}),
});

/** Every tab that stands beside a chat in an open window. */
export function columnPlaces(layouts: PaneLayouts) {
  if (Object.keys(layouts.pageColumns ?? {}).length === 0) return [];
  return paneWindowIds(layouts).flatMap((windowId) =>
    paneTabs(windowPaneLayout(layouts, windowId)).flatMap((chat) => {
      const pages = isChatTab(chat) ? readTabPages(layouts, windowId, chat) : null;
      if (!pages || !isChatTab(chat)) return [];
      const { threadRef, column } = pages;
      return column.pages.map((entry) => {
        const id = columnTabId(entry);
        return {
          windowId,
          chat,
          chatRef: threadRef,
          entry,
          id,
          tab: columnPaneTab(threadRef, entry),
          isShown: id === column.shownId,
        };
      });
    }),
  );
}

/** The side chats that stand beside their chats in open windows. */
export const columnSideChats = (layouts: PaneLayouts) =>
  columnPlaces(layouts).flatMap(({ windowId, chat, chatRef, entry, tab, isShown }) =>
    isSideChatTab(entry) && chat.kind === "server"
      ? [
          {
            windowId,
            chat,
            threadRef: tab.threadRef,
            isShown,
            isInUse:
              sideChatInUse(readChatPages(layouts, windowId, chatRef)) === tab.threadRef.threadId,
          },
        ]
      : [],
  );

/** The tools that stand beside chats in open windows. */
export const columnTools = (layouts: PaneLayouts): ToolTab[] =>
  columnPlaces(layouts).flatMap(({ entry, tab }) =>
    isToolTab(entry) && tab.kind === "tool" ? [tab] : [],
  );

/** Where a tab stands beside a chat, for someone in the window `from`. A tool has one place at all. */
export function findColumnPlace(layouts: PaneLayouts, tab: PaneTab, from: number) {
  if (tab.kind === "draft") return undefined;
  const key = chatTabKey(tab);
  const space = paneWindowSpace(layouts, from);
  const places = columnPlaces(layouts).filter((place) => chatTabKey(place.tab) === key);
  return (
    places.find(({ windowId }) => paneWindowSpace(layouts, windowId) === space) ??
    places.find(({ entry }) => isToolTab(entry))
  );
}

/** Where a side chat stands beside its chat, for someone in the window `from`. */
export function findSideChatColumn(layouts: PaneLayouts, tab: PaneTab, from: number) {
  if (tab.kind !== "server") return undefined;
  const key = scopedThreadKey(tab.threadRef);
  const space = paneWindowSpace(layouts, from);
  return columnSideChats(layouts).find(
    ({ threadRef, windowId }) =>
      scopedThreadKey(threadRef) === key && paneWindowSpace(layouts, windowId) === space,
  );
}

/** As `findPaneTabWindow`, also for a tab that stands beside a chat. */
export const findTabPlace = (layouts: PaneLayouts, tab: PaneTab, from: number) =>
  findPaneTabWindow(layouts, tab, from) ?? findColumnPlace(layouts, tab, from)?.windowId;

/** What the user has in front in a group: its open tab, or a side chat in use beside it or its tool. */
export function paneTabInUse(layouts: PaneLayouts, pane: ChatPane): PaneTab | null {
  const tab = activeChatTab(pane);
  if (tab?.kind !== "server") return tab;
  const side = sideTabInUse(readChatPages(layouts, paneWindowId(pane.id), tab.threadRef));
  return side === null ? tab : columnPaneTab(tab.threadRef, side);
}

/** Takes a tool out of every column, also of one that a closed workspace comes back with. */
function closeColumnTool(layouts: PaneLayouts, tool: PaneTab): PaneLayouts {
  const columns = Object.entries(layouts.pageColumns ?? {});
  const key = chatTabKey(tool);
  const left = columns.flatMap(([at, column]) => {
    const { threadRef } = readPageColumnKey(at);
    const next =
      threadRef &&
      keepColumnTabs(
        column,
        (tab) => !isToolTab(tab) || chatTabKey(columnPaneTab(threadRef, tab)) !== key,
      );
    return next ? [[at, next] as const] : [];
  });
  return left.length === columns.length && left.every(([, next], at) => next === columns[at]![1])
    ? layouts
    : { ...layouts, pageColumns: Object.fromEntries(left) };
}

/** Closes tools wherever they are: in a group, or beside a chat. */
export const closeTools = (layouts: PaneLayouts, tools: ReadonlyArray<ToolTab>): PaneLayouts =>
  tools.reduce(closeColumnTool, closePaneTabs(layouts, tools));

/** Gives what stands beside a draft to the thread that sending it made. */
export function moveDraftColumn(
  layouts: PaneLayouts,
  from: ScopedThreadRef,
  to: ScopedThreadRef,
): PaneLayouts {
  const columns = Object.entries(layouts.pageColumns ?? {});
  const fromKey = scopedThreadKey(from);
  const isMoving = (key: string) => key.endsWith(`${SERVER_KEY}${fromKey}`);
  if (!columns.some(([key]) => isMoving(key))) return layouts;
  return {
    ...layouts,
    pageColumns: Object.fromEntries(
      columns.map(([key, column]) =>
        isMoving(key)
          ? [
              `${readPageColumnKey(key).space} ${chatTabKey(serverTab(to))}`,
              column.draft ? { ...column, draft: { ...column.draft, threadRef: to } } : column,
            ]
          : [key, column],
      ),
    ),
  };
}

/**
 * Shows a side chat or a tool beside a chat, where that chat is open or else in `windowId`. It
 * leaves the tab it has: a side chat in that space and in the one of `from`, a tool anywhere.
 */
export function openBesideChat(
  layouts: PaneLayouts,
  /** The tab of the chat, and its thread, which a draft's tab does not name. */
  { chat, threadRef }: { readonly chat: ThreadRouteTarget; readonly threadRef: ScopedThreadRef },
  tab: ToolTab | ServerTab,
  windowId: number,
  {
    mode,
    index,
    from = windowId,
  }: {
    readonly mode: OpenMode;
    readonly index?: number | undefined;
    readonly from?: number | undefined;
  },
): PaneLayouts {
  const isTool = tab.kind === "tool";
  const entry = isTool
    ? toolColumnTab(threadRef, tab, mode === "preview")
    : { sideChat: tab.threadRef.threadId };
  const id = columnTabId(entry);
  const place = findColumnPlace(layouts, tab, windowId);
  const isHere =
    place !== undefined &&
    chatTabKey(place.chat) === chatTabKey(chat) &&
    paneWindowSpace(layouts, place.windowId) === paneWindowSpace(layouts, windowId);
  const ownWindow = findPaneTabWindow(layouts, tab, windowId);
  // Asked before a window closes, as one that is gone belongs to no workspace.
  const chatWindow = findPaneTabWindow(layouts, chat, windowId);
  const carried = carryColumn(layouts, tab, from, windowId);
  const apart = closePaneTabIn(
    carried,
    tab,
    [ownWindow, findPaneTabWindow(layouts, tab, from)].filter((id) => id !== undefined),
  );
  const rest = isTool && !isHere ? closeColumnTool(apart, tab) : apart;
  const at = standingWindow(rest, layouts, chatWindow ?? windowId);
  const opened = setWindowPaneLayout(
    rest,
    at,
    openChatTab(
      windowPaneLayout(rest, at),
      chat,
      chatWindow === undefined && mode === "preview" ? "preview" : "route",
    ),
  );
  const column = readChatPages(opened, at, threadRef);
  const isThere = column?.pages.some((other) => columnTabId(other) === id);
  return setChatPages(
    opened,
    at,
    threadRef,
    withDraft(
      openColumnPage(column, entry, {
        // One that is there already stays a preview until it is kept.
        preview: isThere ? mode !== "pinned" : mode === "preview" && ownWindow === undefined,
        ...(index === undefined ? {} : { index }),
      }),
      chat,
      threadRef,
    ),
  );
}

/**
 * Shows an update page beside its chat, which `windowId` has open. It leaves the tab it has in that
 * space, and its place in the space of `from`.
 */
export function openPageBesideChat(
  layouts: PaneLayouts,
  threadRef: ScopedThreadRef,
  page: Parameters<typeof openColumnPage>[1] & { readonly id: string },
  windowId: number,
  {
    preview = false,
    index,
    from = windowId,
  }: {
    readonly preview?: boolean;
    readonly index?: number | undefined;
    readonly from?: number | undefined;
  } = {},
): PaneLayouts {
  const own: ToolTab = { kind: "tool", threadRef, surfaceId: updatePageSurfaceId(page.id) };
  const spaces = [windowId, from].map((id) => paneWindowSpace(layouts, id));
  const windowIds = paneTabWindows(layouts, own).filter((id) =>
    spaces.includes(paneWindowSpace(layouts, id)),
  );
  const carried = carryColumn(layouts, own, from, windowId);
  const opened = setChatPages(
    carried,
    windowId,
    threadRef,
    openColumnPage(readChatPages(carried, windowId, threadRef), page, {
      preview: preview && windowIds.length === 0,
      ...(index === undefined ? {} : { index }),
    }),
  );
  return closePaneTabIn(opened, own, windowIds);
}

/** Notes the draft a column belongs to, until its first message makes it a session. */
export const withDraft = (
  column: PageColumn,
  chat: ThreadRouteTarget,
  threadRef: ScopedThreadRef,
): PageColumn =>
  chat.kind === "draft" && column.draft?.id !== chat.draftId
    ? { ...column, draft: { id: chat.draftId, threadRef } }
    : column;

/** Shows a tab that stands beside a chat, and focuses the group of that chat. */
export function showBesideChat(
  layouts: PaneLayouts,
  tab: PaneTab,
  from: number,
): PaneLayouts | null {
  const place = findColumnPlace(layouts, tab, from);
  if (!place) return null;
  const { chat, chatRef, windowId, id } = place;
  return setChatPages(
    setWindowPaneLayout(
      layouts,
      windowId,
      openChatTab(windowPaneLayout(layouts, windowId), chat, "route"),
    ),
    windowId,
    chatRef,
    showColumnTab(readChatPages(layouts, windowId, chatRef)!, id),
  );
}

/** Puts a chat in front of the side chat that is in use beside it. */
export function putChatInFront(
  layouts: PaneLayouts,
  windowId: number,
  threadRef: ScopedThreadRef,
): PaneLayouts {
  const column = readChatPages(layouts, windowId, threadRef);
  return column === null || sideTabInUse(column) === null
    ? layouts
    : setChatPages(layouts, windowId, threadRef, setColumnBehind(column, true));
}

/**
 * Makes a tab beside a chat a tab of that chat's group, shown when it was in use. A `small` one is
 * left there only as an icon.
 */
export function takeOutOfColumn(
  layouts: PaneLayouts,
  tab: PaneTab,
  from: number,
  { small = false }: { readonly small?: boolean } = {},
): PaneLayouts {
  const place = findColumnPlace(layouts, tab, from);
  if (!place) return layouts;
  const { chat, chatRef, windowId } = place;
  const layout = windowPaneLayout(layouts, windowId);
  const pane = findChatPane(layout, chat)!;
  const isInUse = place.isShown && !readChatPages(layouts, windowId, chatRef)!.isBehind;
  const isShown = !small && isInUse && pane.activeTabKey === chatTabKey(chat);
  const opened = openPaneTab(layout, tab, {
    paneId: pane.id,
    reveal: isShown ? "activate" : "none",
  });
  return keepChatPages(
    setWindowPaneLayout(
      layouts,
      windowId,
      small ? shrinkPaneTab(opened, pane.id, chatTabKey(tab)) : opened,
    ),
  );
}

/**
 * Puts the tools of each side chat where that chat stands, whatever moved it: in its own column
 * while it has a tab, or in the column it is in. One that waits as an icon leaves them.
 */
function gatherSideChatTools(
  columns: Readonly<Record<string, PageColumn>>,
  hasTab: (key: string) => boolean,
  isOpen: (key: string) => boolean,
): Readonly<Record<string, PageColumn>> {
  let next = columns;
  for (const [key, column] of Object.entries(columns)) {
    const { space, threadRef } = readPageColumnKey(key);
    if (threadRef === null || column.draft || hasTab(key)) continue;
    const parent = Object.entries(next).find(
      ([other, { pages }]) =>
        readPageColumnKey(other).space === space &&
        readPageColumnKey(other).threadRef?.environmentId === threadRef.environmentId &&
        pages.some((tab) => isSideChatTab(tab) && tab.sideChat === threadRef.threadId),
    );
    if (!parent) continue;
    const tools = column.pages.flatMap((tab) =>
      isToolTab(tab) ? [{ ...tab, sideChatId: threadRef.threadId }] : [],
    );
    const { [key]: _own, ...others } = next;
    next = { ...others, [parent[0]]: joinColumnTabs(parent[1], tools) };
  }
  for (const [key, column] of Object.entries(next)) {
    const { space, threadRef } = readPageColumnKey(key);
    if (threadRef === null) continue;
    const owners = new Set(
      column.pages.flatMap((tab) => (isToolTab(tab) && tab.sideChatId ? [tab.sideChatId] : [])),
    );
    for (const threadId of owners) {
      const own = spaceTab(space, chatTabKey(serverTab({ ...threadRef, threadId })));
      if (!isOpen(own)) continue;
      const tools = sideChatTools(column, threadId)!;
      const left = keepColumnTabs(
        next[key]!,
        (tab) => !isToolTab(tab) || tab.sideChatId !== threadId,
      );
      const { [key]: _parent, [own]: before, ...others } = next;
      next = {
        ...others,
        ...(left ? { [key]: left } : {}),
        [own]: before ? joinColumnTabs(before, tools.pages) : tools,
      };
      if (left === null) break;
    }
  }
  return next;
}

/** Puts the browser pages beside a chat that left the main window, where they have to stay, in a group there. */
const withBrowsersInMain = (layouts: PaneLayouts): PaneLayouts => {
  const away = columnPlaces(layouts).flatMap(({ windowId, tab }) =>
    windowId !== MAIN_PANE_WINDOW && tab.kind === "tool" && isBrowserTab(tab) ? [tab] : [],
  );
  const openBehind = (layout: ChatPaneLayout, tab: ToolTab) =>
    openPaneTab(layout, tab, { paneId: layout.focusedPaneId, reveal: "none" });
  return setWindowPaneLayout(layouts, MAIN_PANE_WINDOW, away.reduce(openBehind, layouts.layout));
};

/**
 * Drops the tabs beside chats that have no tab any more, and those that have a tab of their own: a
 * page or side chat is in one place of a space, a tool in one at all. A chat with a tab beside it
 * that is no preview is none either, as the next preview would take both away.
 */
export function keepChatPages(current: PaneLayouts): PaneLayouts {
  if (Object.keys(current.pageColumns ?? {}).length === 0) return current;
  // Also the tabs a closed workspace comes back with.
  const groups = [
    { layout: current.layout, workspaceId: undefined },
    ...current.windows,
    ...Object.entries(current.closedWorkspaces ?? {}).flatMap(([workspaceId, windows]) =>
      windows.map(({ layout }) => ({ layout, workspaceId })),
    ),
  ].flatMap(({ layout, workspaceId }) =>
    chatPanes(layout.root).flatMap((pane) =>
      pane.tabs.map((tab) => ({
        inSpace: spaceTab(workspaceId, chatTabKey(tab)),
        isOpen: !isSmallTab(pane, chatTabKey(tab)),
      })),
    ),
  );
  const tabs = new Set(groups.map(({ inSpace }) => inSpace));
  const openTabs = new Set(groups.flatMap(({ inSpace, isOpen }) => (isOpen ? [inSpace] : [])));
  const gathered = gatherSideChatTools(
    current.pageColumns!,
    (key) => tabs.has(key),
    (key) => openTabs.has(key),
  );
  const layouts = withBrowsersInMain(
    gathered === current.pageColumns ? current : { ...current, pageColumns: gathered },
  );
  const columns = Object.entries(gathered);
  // A closed workspace holds no tool back: where one is open counts.
  const tools = new Set(
    allPaneTabs(layouts)
      .filter((tab) => tab.kind === "tool")
      .map(chatTabKey),
  );
  const kept = columns.flatMap(([key, before]) => {
    const { draft, ...rest } = before;
    const { space, threadRef } = readPageColumnKey(key);
    const isSession = tabs.has(key);
    const isDraft = draft !== undefined && tabs.has(`${space} draft:${draft.id}`);
    if (threadRef === null || (!isSession && !isDraft)) return [];
    const column: PageColumn = draft !== undefined && isSession ? rest : before;
    const next = keepColumnTabs(column, (entry) => {
      const own = chatTabKey(columnPaneTab(threadRef, entry));
      return !(isToolTab(entry) ? tools.has(own) : tabs.has(`${space} ${own}`));
    });
    return next === null ? [] : [[key, next] as const];
  });
  const held = new Set(
    kept.flatMap(([key, column]) =>
      column.pages.some((tab) => !isPreviewTab(column, tab)) ? [key] : [],
    ),
  );
  const pinned = paneWindowIds(layouts).reduce((all, windowId) => {
    const space = paneWindowSpace(all, windowId) ?? undefined;
    const layout = windowPaneLayout(all, windowId);
    return setWindowPaneLayout(
      all,
      windowId,
      paneTabs(layout)
        .filter((tab) => tab.kind === "server" && held.has(spaceTab(space, chatTabKey(tab))))
        .reduce(pinChatTab, layout),
    );
  }, layouts);
  return kept.length === columns.length && kept.every(([, next], at) => next === columns[at]![1])
    ? pinned
    : { ...pinned, pageColumns: Object.fromEntries(kept) };
}

/** Moves a tab into a group, or beside one, of any window. Unchanged when there is no room. */
export function dropPaneTab(
  layouts: PaneLayouts,
  tab: PaneTab,
  { paneId, direction, index }: ChatPaneDrop,
  /** The room in the window of `paneId`. */
  size: ChatPaneSize,
  /** The window the tab is dragged out of, which it leaves also when that is another space. */
  from?: number,
): PaneLayouts {
  const windowId = paneWindowId(paneId);
  const layout = windowPaneLayout(layouts, windowId);
  const next = direction
    ? splitChatPane(layout, paneId, tab, direction, size)
    : moveChatTab(layout, tab, paneId, index);
  const left = [findPaneTabWindow(layouts, tab, windowId), from].filter(
    (id): id is number => id !== undefined && id !== windowId,
  );
  // It can be there already, and still leaves the window it was dragged out of.
  if (next === layout && (direction !== undefined || left.length === 0)) return layouts;
  const placed = setWindowPaneLayout(layouts, windowId, next);
  // Last, as a window that closes puts its icons into the one the tab went to.
  return closePaneTabIn(carryColumn(placed, tab, from ?? windowId, windowId), tab, left);
}

/**
 * Takes a tab out of what stands beside the chats of one space, for its move to the space of `to`. A
 * chat takes along what stands beside it, or a side chat its tools in the column it is in: as it is,
 * or behind what the chat has there already. In one space nothing changes, as columns are by space.
 */
function carryColumn(layouts: PaneLayouts, tab: PaneTab, from: number, to: number): PaneLayouts {
  if (paneWindowSpace(layouts, from) === paneWindowSpace(layouts, to)) return layouts;
  const place = findColumnPlace(layouts, tab, from);
  const beside = place && readChatPages(layouts, place.windowId, place.chatRef);
  const sideChatId = tab.kind === "server" ? tab.threadRef.threadId : null;
  const own = isChatTab(tab) ? readTabPages(layouts, from, tab) : null;
  const taken = own?.column ?? (beside && sideChatId ? sideChatTools(beside, sideChatId) : null);
  const threadRef = own?.threadRef ?? (tab.kind === "server" ? tab.threadRef : null);
  const left = beside
    ? setChatPages(
        layouts,
        place.windowId,
        place.chatRef,
        keepColumnTabs(
          beside,
          (entry) =>
            columnTabId(entry) !== place.id &&
            (sideChatId === null || !isToolTab(entry) || entry.sideChatId !== sideChatId),
        ),
      )
    : layouts;
  if (!taken || !threadRef) return left;
  const column = readChatPages(left, to, threadRef);
  return setChatPages(
    setChatPages(left, from, threadRef, null),
    to,
    threadRef,
    column ? joinColumnTabs(column, taken.pages) : taken,
  );
}

const nextPaneWindowId = (layouts: PaneLayouts) => Math.max(...paneWindowIds(layouts)) + 1;

/** Opens a window with just this tab, which leaves the group it has in the space of `from`. */
export function openPaneWindow(
  layouts: PaneLayouts,
  tab: PaneTab,
  bounds: PaneWindowBounds | null,
  from = MAIN_PANE_WINDOW,
): PaneLayouts {
  const id = nextPaneWindowId(layouts);
  const root = makePane(firstPaneId(id), tab, false);
  const layout = { ...EMPTY_CHAT_PANE_LAYOUT, root, focusedPaneId: root.id };
  const space = paneWindowSpace(layouts, from);
  const own = findPaneTabWindow(layouts, tab, from);
  const rest = own === undefined ? layouts : closePaneTabIn(layouts, tab, [own]);
  const opened = { id, layout, bounds, ...(space === null ? {} : { workspaceId: space }) };
  return { ...rest, windows: [...rest.windows, opened] };
}

const homeWindowOf = (layouts: PaneLayouts, workspaceId: string) =>
  layouts.windows.find((entry) => entry.workspaceId === workspaceId && entry.isHome);

/** The window that takes over what a window leaves behind: its workspace's own, else the main one. */
export function paneWindowHome(layouts: PaneLayouts, windowId: number): number {
  const space = paneWindowSpace(layouts, windowId);
  return (space === null ? undefined : homeWindowOf(layouts, space)?.id) ?? MAIN_PANE_WINDOW;
}

/** What stands for a window after a change: itself, or the one its tabs went to as it closed. */
export const standingWindow = (after: PaneLayouts, before: PaneLayouts, windowId: number): number =>
  paneWindowIds(after).includes(windowId) ? windowId : paneWindowHome(before, windowId);

/** Closes a window. Its tabs join its space's own window, which shows its focused tab, if any. */
export function closePaneWindow(layouts: PaneLayouts, windowId: number): PaneLayouts {
  const closing = layouts.windows.find((entry) => entry.id === windowId);
  if (!closing) return layouts;
  const homeId = paneWindowHome(layouts, windowId);
  const focused = focusedChatPane(closing.layout);
  const isSmall = (tab: PaneTab) =>
    chatPanes(closing.layout.root).some((pane) => isSmallTab(pane, chatTabKey(tab)));
  const tabs = paneTabs(closing.layout);
  const rest = { ...layouts, windows: layouts.windows.filter((entry) => entry !== closing) };
  if (tabs.length === 0) return rest;
  const shown = (focused && activeChatTab(focused)) ?? tabs.find((tab) => !isSmall(tab));
  const layout = tabs.reduce(
    (next, tab) =>
      isSmall(tab)
        ? addSmallTab(next, tab)
        : openPaneTab(next, tab, { paneId: next.focusedPaneId, reveal: "none" }),
    keepLastChatPane(windowPaneLayout(layouts, homeId), firstPaneId(homeId)),
  );
  return setWindowPaneLayout(rest, homeId, shown ? openChatTab(layout, shown, "route") : layout);
}

/** Opens a workspace's windows as they were when they closed, or its own window with no tab. */
export function openWorkspaceWindows(layouts: PaneLayouts, workspaceId: string): PaneLayouts {
  if (homeWindowOf(layouts, workspaceId)) return layouts;
  const { [workspaceId]: saved, ...closedWorkspaces } = layouts.closedWorkspaces ?? {};
  const entries = saved?.some(({ isHome }) => isHome)
    ? saved
    : [{ layout: EMPTY_CHAT_PANE_LAYOUT, bounds: null, isHome: true as const }];
  const windows = [...layouts.windows];
  const beside = new Set(columnTools(layouts).map(chatTabKey));
  // A tool can have opened elsewhere meanwhile, where it stays.
  const isTaken = (tab: PaneTab) =>
    !isChatTab(tab) && (beside.has(chatTabKey(tab)) || paneTabWindows(layouts, tab).length > 0);
  const pageColumns = Object.entries(layouts.pageColumns ?? {}).flatMap(([key, column]) => {
    const { space, threadRef } = readPageColumnKey(key);
    const left =
      space !== workspaceId || threadRef === null
        ? column
        : keepColumnTabs(
            column,
            (tab) => !isToolTab(tab) || !isTaken(columnPaneTab(threadRef, tab)),
          );
    return left ? [[key, left] as const] : [];
  });
  const next: PaneLayouts = {
    ...layouts,
    windows,
    closedWorkspaces,
    ...(layouts.pageColumns ? { pageColumns: Object.fromEntries(pageColumns) } : {}),
  };
  for (const entry of entries) {
    const id = nextPaneWindowId(next);
    let layout = numberPanesFor(entry.layout, id);
    for (const tab of paneTabs(layout)) {
      if (isTaken(tab))
        layout = removeChatTab(layout, findChatPane(layout, tab)!.id, chatTabKey(tab));
    }
    if (entry.isHome) layout = keepLastChatPane(layout, firstPaneId(id));
    else if (paneTabs(layout).length === 0) continue;
    windows.push({ ...entry, id, layout, workspaceId });
  }
  return next;
}

/** Closes a workspace's windows and keeps what they showed, unless it is `forgotten`. */
export function closeWorkspaceWindows(
  layouts: PaneLayouts,
  workspaceId: string,
  forgotten = false,
): PaneLayouts {
  const own = layouts.windows.filter((entry) => entry.workspaceId === workspaceId);
  const { [workspaceId]: before, ...others } = layouts.closedWorkspaces ?? {};
  if (own.length === 0 && (!forgotten || before === undefined)) return layouts;
  return {
    ...layouts,
    windows: layouts.windows.filter((entry) => entry.workspaceId !== workspaceId),
    closedWorkspaces: forgotten
      ? others
      : {
          ...others,
          [workspaceId]: own
            .toSorted((a, b) => Number(b.isHome === true) - Number(a.isHome === true))
            .map(({ id: _id, workspaceId: _workspaceId, ...entry }) => entry),
        },
  };
}

/** Closes chats in one workspace, whether its windows are open or closed. */
export function closeWorkspaceChats(
  layouts: PaneLayouts,
  workspaceId: string,
  chatKeys: ReadonlySet<string>,
): PaneLayouts {
  const isLeaving = (tab: PaneTab) => isChatTab(tab) && chatKeys.has(chatTabKey(tab));
  let next = layouts;
  for (const { id, workspaceId: owner, layout } of layouts.windows) {
    if (owner !== workspaceId) continue;
    for (const tab of paneTabs(layout).filter(isLeaving)) next = closePaneTabIn(next, tab, [id]);
  }
  const closed = layouts.closedWorkspaces?.[workspaceId];
  if (!closed?.some(({ layout }) => paneTabs(layout).some(isLeaving))) return next;
  const windows = closed.map((entry) => ({
    ...entry,
    layout: paneTabs(entry.layout)
      .filter(isLeaving)
      .reduce(
        (layout, tab) => removeChatTab(layout, findChatPane(layout, tab)!.id, chatTabKey(tab)),
        entry.layout,
      ),
  }));
  return { ...next, closedWorkspaces: { ...next.closedWorkspaces, [workspaceId]: windows } };
}

/** Gives a saved layout's groups ids in their window's range, which old versions did not know. */
function numberPanesFor(layout: ChatPaneLayout, windowId: number): ChatPaneLayout {
  const panes = chatPanes(layout.root);
  if (panes.every((pane) => paneWindowId(pane.id) === windowId)) return layout;
  const ids = new Map(panes.map((pane, index) => [pane.id, firstPaneId(windowId) + index]));
  const next = updateNode(layout, (node) =>
    "id" in node ? { ...node, id: ids.get(node.id)! } : node,
  );
  return { ...next, focusedPaneId: ids.get(layout.focusedPaneId!)! };
}

const decodeWindow = Schema.decodeUnknownOption(
  Schema.Struct({
    layout: Schema.Unknown,
    bounds: Schema.optionalKey(Schema.Unknown),
    lastToolTabKey: Schema.optionalKey(Schema.Unknown),
    workspaceId: Schema.optionalKey(Schema.Unknown),
    isHome: Schema.optionalKey(Schema.Unknown),
    barId: Schema.optionalKey(Schema.Unknown),
  }),
);
const decodeBounds = Schema.decodeUnknownOption(PersistedBounds);

function readSavedWindow(entry: unknown): Omit<PaneWindow, "id"> | null {
  const saved = Option.getOrNull(decodeWindow(entry));
  if (saved === null) return null;
  const { lastToolTabKey, workspaceId, isHome, barId } = saved;
  return {
    layout: normalizeChatPaneLayout(saved.layout),
    bounds: Option.getOrNull(decodeBounds(saved.bounds)),
    ...(typeof lastToolTabKey === "string" ? { lastToolTabKey } : {}),
    ...(typeof workspaceId === "string" ? { workspaceId } : {}),
    ...(isHome === true ? { isHome } : {}),
    ...(typeof barId === "string" ? { barId } : {}),
  };
}

const readSavedWindows = (windows: unknown) =>
  (Array.isArray(windows) ? windows : []).flatMap((entry) => readSavedWindow(entry) ?? []);

/** As stored: older versions read `windows` and pass over the workspaces, which they do not know. */
export interface SavedPaneLayouts {
  readonly layout: unknown;
  readonly windows?: unknown;
  readonly workspaceWindows?: unknown;
  readonly closedWorkspaces?: unknown;
  readonly smallTabs?: unknown;
  readonly pageColumns?: unknown;
}

/** Names a chat's tab by its space, which has one at most. */
const spaceTab = (workspaceId: string | undefined, key: string) => `${workspaceId ?? ""} ${key}`;

/** A layout as every version reads it: a group with tabs always shows one of them. */
const withoutSmallTabs = (layout: ChatPaneLayout): ChatPaneLayout =>
  updateNode(layout, (node) => {
    if ("children" in node || node.smallTabKeys === undefined) return node;
    const { smallTabKeys: _small, ...pane } = node;
    return { ...pane, activeTabKey: pane.activeTabKey ?? chatTabKey(pane.tabs[0]!) };
  });

const withSmallTabs = (
  layout: ChatPaneLayout,
  workspaceId: string | undefined,
  smallTabs: ReadonlySet<unknown>,
): ChatPaneLayout =>
  updateNode(layout, (node) => {
    if ("children" in node) return node;
    const small = node.tabs
      .map(chatTabKey)
      .filter((key) => smallTabs.has(spaceTab(workspaceId, key)));
    if (small.length === 0) return node;
    const isActiveSmall = node.activeTabKey !== null && small.includes(node.activeTabKey);
    return {
      ...node,
      smallTabKeys: small,
      activeTabKey: isActiveSmall ? openTabNear(node.tabs, 0, small) : node.activeTabKey,
    };
  });

export function savedPaneLayouts({
  layout,
  windows,
  closedWorkspaces = {},
  pageColumns = {},
}: PaneLayouts) {
  const smallTabs: string[] = [];
  const save = (each: ChatPaneLayout, workspaceId?: string) => {
    for (const { smallTabKeys = [] } of chatPanes(each.root))
      smallTabs.push(...smallTabKeys.map((key) => spaceTab(workspaceId, key)));
    return withoutSmallTabs(each);
  };
  const saved = windows.map((entry) => ({
    ...entry,
    layout: save(entry.layout, entry.workspaceId),
  }));
  const inWorkspace = saved.filter(({ workspaceId }) => workspaceId !== undefined);
  const closed = Object.entries(closedWorkspaces).map(
    ([workspaceId, entries]) =>
      [
        workspaceId,
        entries.map((entry) => ({ ...entry, layout: save(entry.layout, workspaceId) })),
      ] as const,
  );
  return {
    layout: save(layout),
    windows: saved.filter(({ workspaceId }) => workspaceId === undefined),
    ...(inWorkspace.length > 0 ? { workspaceWindows: inWorkspace } : {}),
    ...(closed.length > 0 ? { closedWorkspaces: Object.fromEntries(closed) } : {}),
    ...(smallTabs.length > 0 ? { smallTabs } : {}),
    ...(Object.keys(pageColumns).length > 0
      ? {
          pageColumns: Object.fromEntries(
            Object.entries(pageColumns).map(([key, column]) => [key, savedPageColumn(column)]),
          ),
        }
      : {}),
  };
}

/** Reads saved windows. A broken one is left out, and so is a tab another window has already. */
export function normalizePaneLayouts(saved: SavedPaneLayouts): PaneLayouts {
  const smallTabs = new Set<unknown>(Array.isArray(saved.smallTabs) ? saved.smallTabs : []);
  const main = withSmallTabs(
    numberPanesFor(normalizeChatPaneLayout(saved.layout), MAIN_PANE_WINDOW),
    undefined,
    smallTabs,
  );
  const closed = Object.entries(
    saved.closedWorkspaces && typeof saved.closedWorkspaces === "object"
      ? saved.closedWorkspaces
      : {},
  ).map(
    ([workspaceId, windows]) =>
      [
        workspaceId,
        readSavedWindows(windows).map((entry) => ({
          ...entry,
          layout: withSmallTabs(entry.layout, workspaceId, smallTabs),
        })),
      ] as const,
  );
  let layouts: PaneLayouts = {
    layout: main,
    windows: [],
    ...(closed.length > 0 ? { closedWorkspaces: Object.fromEntries(closed) } : {}),
  };
  const workspaceWindows = readSavedWindows(saved.workspaceWindows);
  const homes = new Set(
    workspaceWindows.flatMap(({ workspaceId, isHome }) => (isHome ? [workspaceId] : [])),
  );
  for (const entry of [
    ...readSavedWindows(saved.windows),
    // A window dragged out of a workspace has nowhere to return to without the workspace's own.
    ...workspaceWindows.filter(({ workspaceId }) => homes.has(workspaceId)),
  ]) {
    const id = nextPaneWindowId(layouts);
    const added = { ...entry, id };
    const open = { ...layouts, windows: [...layouts.windows, added] };
    let own = withSmallTabs(numberPanesFor(entry.layout, id), entry.workspaceId, smallTabs);
    for (const tab of paneTabs(own)) {
      const elsewhere = paneTabWindows(layouts, tab).some(
        (other) => !isChatTab(tab) || paneWindowSpace(open, other) === paneWindowSpace(open, id),
      );
      if (elsewhere) own = removeChatTab(own, findChatPane(own, tab)!.id, chatTabKey(tab));
    }
    if (paneTabs(own).length === 0 && !entry.isHome) continue;
    layouts = {
      ...open,
      windows: [...layouts.windows, { ...added, layout: keepWindowPane(open, id, own) }],
    };
  }
  const pageColumns = Object.entries(
    saved.pageColumns && typeof saved.pageColumns === "object" ? saved.pageColumns : {},
  ).flatMap(([key, value]) => {
    const column = readPageColumn(value);
    return column === null ? [] : [[key, column] as const];
  });
  if (pageColumns.length === 0) return layouts;
  const withPages = { ...layouts, pageColumns: Object.fromEntries(pageColumns) };
  return keepChatPages(withPages);
}
