import { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The id an update page has as a tab of its own. */
export const updatePageSurfaceId = (pageId: string) => `update-page:${pageId}` as const;

const PageTab = Schema.Struct({ id: SessionUpdateId, name: Schema.String });
export type PageTab = typeof PageTab.Type;

/** The update pages a chat's tab holds at its right. It is never without a page. */
const PageColumn = Schema.Struct({
  pages: Schema.NonEmptyArray(PageTab),
  shownId: SessionUpdateId,
  /** The page the next preview takes the place of. */
  previewId: Schema.NullOr(SessionUpdateId),
  /** Without room for both, the chat is in front of the page. */
  isBehind: Schema.optionalKey(Schema.Literal(true)),
});
export type PageColumn = typeof PageColumn.Type;

const decodeColumn = Schema.decodeUnknownOption(PageColumn);

/** A saved column, or null for one that cannot be read. */
export function readPageColumn(saved: unknown): PageColumn | null {
  const column = Option.getOrNull(decodeColumn(saved));
  if (column === null) return null;
  const ids = new Set(column.pages.map(({ id }) => id));
  return ids.size === column.pages.length &&
    ids.has(column.shownId) &&
    (column.previewId === null || ids.has(column.previewId))
    ? column
    : null;
}

/** Shows a page, at `index` or where it is; a new one comes last, or takes the preview's place. */
export function openColumnPage(
  column: PageColumn | null,
  { id, name }: { readonly id: SessionUpdateId; readonly name: string | undefined },
  { preview = false, index }: { readonly preview?: boolean; readonly index?: number } = {},
): PageColumn {
  const pages: readonly PageTab[] = column?.pages ?? [];
  const from = pages.findIndex((page) => page.id === id);
  const page = { id, name: name ?? pages[from]?.name ?? "" };
  const previewAt = pages.findIndex((other) => other.id === column?.previewId);
  const isPreview = from === -1 ? preview : preview && column?.previewId === id;
  let next: PageTab[];
  if (from !== -1) {
    const slot = index ?? from;
    next = pages.toSpliced(from, 1).toSpliced(from < slot ? slot - 1 : slot, 0, page);
  } else if (preview && index === undefined && previewAt !== -1) {
    next = pages.with(previewAt, page);
  } else {
    next = pages.toSpliced(index ?? pages.length, 0, page);
  }
  const previewId = isPreview ? id : column?.previewId === id ? null : (column?.previewId ?? null);
  return {
    pages: next as [PageTab, ...PageTab[]],
    shownId: id,
    previewId,
  };
}

export const keepColumnPage = (column: PageColumn, id: string): PageColumn =>
  column.previewId === id ? { ...column, previewId: null } : column;

/** Null once its last page is gone, which closes the column. */
export function closeColumnPage(column: PageColumn, id: string): PageColumn | null {
  const index = column.pages.findIndex((page) => page.id === id);
  if (index === -1) return column;
  const [first, ...rest] = column.pages.toSpliced(index, 1);
  if (first === undefined) return null;
  const pages = [first, ...rest] as const;
  return {
    ...column,
    pages,
    shownId: column.shownId === id ? (pages[index] ?? pages[index - 1]!).id : column.shownId,
    previewId: column.previewId === id ? null : column.previewId,
  };
}
