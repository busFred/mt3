import type { SessionUpdateId, SessionUpdateRow } from "@t3tools/contracts/sessionUpdates";

/** An order the owner just made, until the server's own list comes or it refuses. */
export interface MovedPages {
  /** The rows it was made on: later ones are the server's word and win. */
  readonly from: readonly SessionUpdateRow[];
  readonly open: readonly SessionUpdateRow[];
}

/** A session's pages as the list shows them. */
export function groupUpdateRows(rows: readonly SessionUpdateRow[], moved: MovedPages | null) {
  const open =
    moved !== null && moved.from === rows ? moved.open : rows.filter((row) => !row.isSettled);
  return {
    open,
    settled: rows.filter((row) => row.isSettled && !row.isArchived),
    /** Only the list of a chat's own pages has them. */
    archived: rows.filter((row) => row.isArchived),
    /** How many the owner has not seen as they are. */
    unseen: open.filter((row) => row.mark !== null).length,
  };
}

/**
 * Moves an open page to the place another one has, or one step up or down. Null when that changes
 * nothing.
 */
export function moveUpdateRow(
  open: readonly SessionUpdateRow[],
  id: SessionUpdateId,
  to: string | -1 | 1,
): {
  readonly open: readonly SessionUpdateRow[];
  readonly beforeId: SessionUpdateId | null;
} | null {
  const from = open.findIndex((row) => row.id === id);
  const at = typeof to === "number" ? from + to : open.findIndex((row) => row.id === to);
  if (from === -1 || at < 0 || at >= open.length || at === from) return null;
  const next = open.toSpliced(from, 1).toSpliced(at, 0, open[from]!);
  return { open: next, beforeId: next[at + 1]?.id ?? null };
}
