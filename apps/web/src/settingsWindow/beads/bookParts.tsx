import type { BookRecord } from "@t3tools/shared/beadsBooks";

/** What the parts of a book's page get. Each stands in a file of its own. */
export interface BookPartProps {
  readonly book: BookRecord;
}
