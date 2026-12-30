import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The id an update page has as a tab of its own. */
export const updatePageSurfaceId = (pageId: string) => `update-page:${pageId}` as const;

const PageTab = Schema.Struct({ id: SessionUpdateId, name: Schema.String });
type PageTab = typeof PageTab.Type;

const SideChatTab = Schema.Struct({ sideChat: ThreadId });
type ColumnTab = PageTab | typeof SideChatTab.Type;

export const isPageTab = (tab: ColumnTab): tab is PageTab => "id" in tab;

/** The id of a side chat among the tabs of its chat's column. */
export const sideChatTabId = (threadId: ThreadId) => `side-chat:${threadId}`;

export const columnTabId = (tab: ColumnTab): string =>
  isPageTab(tab) ? tab.id : sideChatTabId(tab.sideChat);

/** The update pages and side chats a chat's tab holds at its right. It is never without a tab. */
const PageColumn = Schema.Struct({
  pages: Schema.NonEmptyArray(Schema.Union([PageTab, SideChatTab])),
  shownId: Schema.String,
  /** The tab the next preview of its kind takes the place of. */
  previewId: Schema.NullOr(Schema.String),
  /**
   * The chat is in front of its column. Without room for both, only the chat shows. Beside a side
   * chat it says which of the two is in use, which is then also the one that stays in a narrow chat.
   */
  isBehind: Schema.optionalKey(Schema.Literal(true)),
});
export type PageColumn = typeof PageColumn.Type;

const decodeColumn = Schema.decodeUnknownOption(PageColumn);
const decodeWithSideChats = Schema.decodeUnknownOption(
  Schema.Struct({ withSideChats: Schema.Unknown }),
);

/**
 * A column as it is stored. Versions before side chats drop a column that holds one, so its pages
 * stand alone where those versions read, with the whole column in a field they pass over.
 */
export function savedPageColumn(column: PageColumn) {
  const pages = column.pages.reduce<PageColumn | null>(
    (left, tab) =>
      left === null || isPageTab(tab) ? left : closeColumnPage(left, columnTabId(tab)),
    column,
  );
  return pages === null || pages === column ? column : { ...pages, withSideChats: column };
}

/** A saved column, or null for one that cannot be read. */
export function readPageColumn(saved: unknown): PageColumn | null {
  const whole = Option.getOrNull(decodeWithSideChats(saved));
  return (whole && readColumn(whole.withSideChats)) ?? readColumn(saved);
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

/** Shows a tab, at `index` or where it is; a new one comes last, or takes the preview's place. */
export function openColumnPage(
  column: PageColumn | null,
  opened: { readonly id: SessionUpdateId; readonly name: string | undefined } | ColumnTab,
  { preview = false, index }: { readonly preview?: boolean; readonly index?: number } = {},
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
  };
}

export const showColumnTab = (
  { isBehind: _behind, ...column }: PageColumn,
  shownId: string,
): PageColumn => ({ ...column, shownId });

export const keepColumnPage = (column: PageColumn, id: string): PageColumn =>
  column.previewId === id ? { ...column, previewId: null } : column;

/** The column of a chat that comes where it has one already, whose shown tab stays in front. */
export function joinColumns(column: PageColumn | null, joining: PageColumn): PageColumn {
  if (column === null) return joining;
  const ids = new Set(column.pages.map(columnTabId));
  const added = joining.pages.filter((tab) => !ids.has(columnTabId(tab)));
  return added.length === 0 ? column : { ...column, pages: [...column.pages, ...added] };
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

/** The side chat the column shows, whether or not the user is in it. */
export function shownSideChat(column: PageColumn | null): ThreadId | null {
  const shown = column?.pages.find((tab) => columnTabId(tab) === column.shownId);
  return shown && !isPageTab(shown) ? shown.sideChat : null;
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
