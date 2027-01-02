import type { BeadsBookHere } from "@t3tools/contracts/beads";
import { type BookRecord, bookSign } from "@t3tools/shared/beadsBooks";

/**
 * Which of its books a machine has to be connected to. Null while it has not heard of every entry as it
 * is now: until then it answers for the place that the notes had before.
 */
export function missingBooks<Due extends { readonly book: BookRecord }>(
  machineId: string,
  books: ReadonlyArray<Due>,
  here: ReadonlyArray<BeadsBookHere>,
): ReadonlyArray<Due> | null {
  const answers = books.map((due) => ({
    due,
    answer: here.find(
      ({ bookId, sign }) => bookId === due.book.id && sign === bookSign(due.book, machineId),
    ),
  }));
  if (answers.some(({ answer }) => answer === undefined)) return null;
  return answers.flatMap(({ due, answer }) => (answer?.state === "missing" ? [due] : []));
}
