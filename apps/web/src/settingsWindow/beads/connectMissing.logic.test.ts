import type { BeadsBookHere } from "@t3tools/contracts/beads";
import { type BookRecord, bookSign } from "@t3tools/shared/beadsBooks";
import { expect, it } from "vite-plus/test";

import { missingBooks } from "./connectMissing.logic";

const book = (url: string, without: ReadonlyArray<string> = []) =>
  ({
    id: "garden",
    database: "garden",
    place: { kind: "git", url },
    without: new Set(without),
  }) as unknown as BookRecord;
const says = (of: BookRecord, state: BeadsBookHere["state"]) =>
  [{ bookId: of.id, sign: bookSign(of, "laptop"), state }] as unknown as Array<BeadsBookHere>;

it("waits until a machine has heard of a change before it believes what it says", () => {
  const due = { book: book("two") };
  // It is still connected to the place that the notes were moved from.
  expect(missingBooks("laptop", [due], says(book("one"), "ready"))).toBeNull();
  // It took no part a moment ago.
  expect(missingBooks("laptop", [due], says(book("two", ["laptop"]), "elsewhere"))).toBeNull();
  expect(missingBooks("laptop", [due], [])).toBeNull();
  expect(missingBooks("laptop", [due], says(due.book, "missing"))).toEqual([due]);
  expect(missingBooks("laptop", [due], says(due.book, "ready"))).toEqual([]);
});
