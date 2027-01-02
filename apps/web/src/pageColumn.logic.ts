import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ScopedThreadRef } from "@t3tools/contracts/environment";
import { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The id an update page has as a tab of its own. */
export const updatePageSurfaceId = (pageId: string) => `update-page:${pageId}` as const;

const PageTab = Schema.Struct({ id: SessionUpdateId, name: Schema.String });
type PageTab = typeof PageTab.Type;

const SideChatTab = Schema.Struct({ sideChat: ThreadId });
type SideChatTab = typeof SideChatTab.Type;

const ToolColumnTab = Schema.Struct({
  surfaceId: Schema.NonEmptyString,
  /** The side chat whose tool it is. Without one it is the tool of the chat itself. */
  sideChatId: Schema.optionalKey(ThreadId),
  /** As the tool's surface says, which alone decides it: the next preview takes that one's place. */
  preview: Schema.optionalKey(Schema.Literal(true)),
});
export type ToolColumnTab = typeof ToolColumnTab.Type;
export type ColumnTab = PageTab | SideChatTab | ToolColumnTab;

export const isPageTab = (tab: ColumnTab): tab is PageTab => "id" in tab;
export const isSideChatTab = (tab: ColumnTab): tab is SideChatTab => "sideChat" in tab;
export const isToolTab = (tab: ColumnTab): tab is ToolColumnTab => "surfaceId" in tab;

/** The id of a side chat among the tabs of its chat's column. */
export const sideChatTabId = (threadId: ThreadId) => `side-chat:${threadId}`;

export const columnTabId = (tab: ColumnTab): string =>
  isPageTab(tab)
    ? tab.id
    : isSideChatTab(tab)
      ? sideChatTabId(tab.sideChat)
      : `tool:${tab.sideChatId ?? ""}:${tab.surfaceId}`;

/** The tabs a chat's tab holds at its right. It is never without one. */
const PageColumn = Schema.Struct({
  pages: Schema.NonEmptyArray(Schema.Union([PageTab, SideChatTab, ToolColumnTab])),
  shownId: Schema.String,
  /** The page or side chat that the next preview of its kind takes the place of. */
  previewId: Schema.NullOr(Schema.String),
  /**
   * The chat is in front of its column. Without room for both, only the chat shows. Beside a side
   * chat it says which of the two is in use, which is then also the one that stays in a narrow chat.
   */
  isBehind: Schema.optionalKey(Schema.Literal(true)),
  /** Set until the first message makes the chat a session: the draft that has the tab. */
  draft: Schema.optionalKey(Schema.Struct({ id: Schema.String, threadRef: ScopedThreadRef })),
});
export type PageColumn = typeof PageColumn.Type;

const decodeColumn = Schema.decodeUnknownOption(PageColumn);
const decodeWhole = Schema.decodeUnknownOption(
  Schema.Struct({
    withTools: Schema.optionalKey(Schema.Unknown),
    withSideChats: Schema.optionalKey(Schema.Unknown),
  }),
);

/** The column with only the tabs that `keeps`. Null without one. */
export const keepColumnTabs = (
  column: PageColumn,
  keeps: (tab: ColumnTab) => boolean,
): PageColumn | null =>
  column.pages.reduce<PageColumn | null>(
    (left, tab) => (left === null || keeps(tab) ? left : closeColumnPage(left, columnTabId(tab))),
    column,
  );

/**
 * A column as it is stored. A version drops a column with a kind of tab it does not know, so each
 * kind added since stands in a field of its own, next to what the versions before it can read.
 */
export function savedPageColumn(column: PageColumn) {
  const pages = keepColumnTabs(column, isPageTab);
  if (pages === column) return column;
  const withSideChats = keepColumnTabs(column, (tab) => !isToolTab(tab));
  const readable = pages ?? withSideChats;
  return {
    ...readable,
    ...(withSideChats?.pages.length === readable?.pages.length ? {} : { withSideChats }),
    ...(withSideChats === column ? {} : { withTools: column }),
  };
}

/** A saved column, or null for one that cannot be read. */
export function readPageColumn(saved: unknown): PageColumn | null {
  const whole = Option.getOrNull(decodeWhole(saved));
  return readColumn(whole?.withTools) ?? readColumn(whole?.withSideChats) ?? readColumn(saved);
}

function readColumn(saved: unknown): PageColumn | null {
  const column = Option.getOrNull(decodeColumn(saved));
  if (column === null) return null;
  const ids = new Set(column.pages.map(columnTabId));
  return ids.size === column.pages.length &&
    ids.has(column.shownId) &&
    (column.previewId === null || ids.has(column.previewId))
    ? column
    : null;
}

/** Whether a tab gives its place to the next preview. */
export const isPreviewTab = (column: PageColumn, tab: ColumnTab): boolean =>
  isToolTab(tab) ? tab.preview === true : column.previewId === columnTabId(tab);

/**
 * Shows a tab, at `index` or where it is; a new one comes last, or takes the preview's place. A tool
 * brings its own mark, and its surface's successor takes its place.
 */
export function openColumnPage(
  column: PageColumn | null,
  opened: { readonly id: SessionUpdateId; readonly name: string | undefined } | ColumnTab,
  { preview: asked = false, index }: { readonly preview?: boolean; readonly index?: number } = {},
): PageColumn {
  const pages: readonly ColumnTab[] = column?.pages ?? [];
  const id = "id" in opened ? opened.id : columnTabId(opened);
  const from = pages.findIndex((other) => columnTabId(other) === id);
  const before = pages[from];
  const tab: ColumnTab =
    "id" in opened
      ? {
          id: opened.id,
          name: opened.name ?? (before && isPageTab(before) ? before.name : ""),
        }
      : opened;
  const preview = asked && !isToolTab(tab);
  // As in a group, only like replaces like: a side chat opens next to a page, not in its place.
  const previewAt = pages.findIndex(
    (other) => columnTabId(other) === column?.previewId && isPageTab(other) === isPageTab(tab),
  );
  const isPreview = from === -1 ? preview : preview && column?.previewId === id;
  let next: ColumnTab[];
  if (from !== -1) {
    const slot = index ?? from;
    next = pages.toSpliced(from, 1).toSpliced(from < slot ? slot - 1 : slot, 0, tab);
  } else if (preview && index === undefined && previewAt !== -1) {
    next = pages.with(previewAt, tab);
  } else {
    next = pages.toSpliced(index ?? pages.length, 0, tab);
  }
  const previewId = isPreview ? id : column?.previewId === id ? null : (column?.previewId ?? null);
  return {
    pages: next as [ColumnTab, ...ColumnTab[]],
    shownId: id,
    previewId,
    ...(column?.draft ? { draft: column.draft } : {}),
  };
}

/** Adds a tool, or shows the one that is there, and leaves in front what the user is in. */
export function addColumnTool(
  column: PageColumn | null,
  tool: ToolColumnTab,
  show: boolean,
): PageColumn {
  const next = openColumnPage(column, tool);
  if (column === null || show) return { ...next, isBehind: true };
  return { ...next, shownId: column.shownId, ...(column.isBehind ? { isBehind: true } : {}) };
}

/** Gives a tool in the column the mark that its surface has now. */
export const markColumnTool = (column: PageColumn, tool: ToolColumnTab): PageColumn =>
  replaceColumnTool(column, columnTabId(tool), tool);

/** Puts a tool where the tab `id` is, or only closes that one if the column has the tool already. */
export function replaceColumnTool(column: PageColumn, id: string, tab: ToolColumnTab): PageColumn {
  const nextId = columnTabId(tab);
  const isThere = nextId !== id && column.pages.some((other) => columnTabId(other) === nextId);
  const pages = column.pages.flatMap((other) =>
    columnTabId(other) !== id ? [other] : isThere ? [] : [tab],
  );
  return {
    ...column,
    pages: pages as [ColumnTab, ...ColumnTab[]],
    shownId: column.shownId === id ? nextId : column.shownId,
  };
}

export const showColumnTab = (
  { isBehind: _behind, ...column }: PageColumn,
  shownId: string,
): PageColumn => ({ ...column, shownId });

/** Keeps a page or a side chat. A tool is kept through its surface. */
export const keepColumnPage = (column: PageColumn, id: string): PageColumn =>
  column.previewId === id ? { ...column, previewId: null } : column;

/** Adds tabs behind those a column has, whose shown one stays in front. */
export function joinColumnTabs(column: PageColumn, joining: ReadonlyArray<ColumnTab>): PageColumn {
  const ids = new Set(column.pages.map(columnTabId));
  const added = joining.filter((tab) => !ids.has(columnTabId(tab)));
  return added.length === 0 ? column : { ...column, pages: [...column.pages, ...added] };
}

/** The tools of a side chat in its chat's column, as they stand in a column of its own. */
export function sideChatTools(column: PageColumn, sideChatId: ThreadId): PageColumn | null {
  const isOwn = (tab: ColumnTab) => isToolTab(tab) && tab.sideChatId === sideChatId;
  const own = keepColumnTabs(column, isOwn);
  if (own === null) return null;
  const pages = own.pages.map((tab): ColumnTab => {
    if (!isToolTab(tab)) return tab;
    const { sideChatId: _owner, ...tool } = tab;
    return tool;
  });
  return {
    pages: pages as [ColumnTab, ...ColumnTab[]],
    shownId: columnTabId(pages[own.pages.findIndex((tab) => columnTabId(tab) === own.shownId)]!),
    previewId: null,
    // The chat came out to be seen, also where there is no room for both.
    isBehind: true,
  };
}

/** Null once its last tab is gone, which closes the column. */
export function closeColumnPage(column: PageColumn, id: string): PageColumn | null {
  const index = column.pages.findIndex((tab) => columnTabId(tab) === id);
  if (index === -1) return column;
  const [first, ...rest] = column.pages.toSpliced(index, 1);
  if (first === undefined) return null;
  const pages = [first, ...rest] as const;
  return {
    ...column,
    pages,
    shownId:
      column.shownId === id ? columnTabId(pages[index] ?? pages[index - 1]!) : column.shownId,
    previewId: column.previewId === id ? null : column.previewId,
  };
}

/** The shown tab if the keys act on a side chat there: that chat itself, or a tool of it. */
export function shownSideTab(column: PageColumn | null): SideChatTab | ToolColumnTab | null {
  const shown = column?.pages.find((tab) => columnTabId(tab) === column.shownId);
  if (!shown || isPageTab(shown)) return null;
  return isSideChatTab(shown) || shown.sideChatId !== undefined ? shown : null;
}

/** The same while the user is in it, and not in the chat beside it. */
export const sideTabInUse = (column: PageColumn | null) =>
  column?.isBehind ? null : shownSideTab(column);

/** The side chat the column shows, whether or not the user is in it. */
export function shownSideChat(column: PageColumn | null): ThreadId | null {
  const shown = shownSideTab(column);
  return shown && isSideChatTab(shown) ? shown.sideChat : null;
}

/** The side chat that is in use in place of its chat. */
export const sideChatInUse = (column: PageColumn | null): ThreadId | null =>
  column?.isBehind ? null : shownSideChat(column);

/** Of a chat and the side chat shown beside it, the one to darken. A page beside a chat darkens none. */
export const unusedHalf = (column: PageColumn | null): "chat" | "side" | null =>
  shownSideChat(column) === null ? null : column?.isBehind ? "side" : "chat";

/** Puts the chat or its column in front. */
export function setColumnBehind(column: PageColumn, isBehind: boolean): PageColumn {
  if ((column.isBehind === true) === isBehind) return column;
  const { isBehind: _before, ...rest } = column;
  return isBehind ? { ...rest, isBehind } : rest;
}
