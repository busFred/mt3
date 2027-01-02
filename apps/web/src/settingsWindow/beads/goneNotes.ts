import { useAtomValue } from "@effect/atom-react";
import { atomCommandFailureMessage, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { BeadsBookId, BeadsGoneNotes } from "@t3tools/contracts/beads";
import { type BookRecord, changeBook, readBeadsBooks, takesPart } from "@t3tools/shared/beadsBooks";
import { type M, msg } from "gt-react";

import { toastManager } from "~/components/ui/toast";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { beadsEnvironment } from "~/state/beads";

import { everywhereEntriesAtom } from "../everywhere/copyAtoms";
import { changeEverywhereEntries, everywhereMachinesAtom } from "../everywhere/everywhereStore";
import { type BeadsMachine, bookOnMachines } from "./beadsData";

/** What becomes of the notes of a group or workspace that goes away. */
export type GoneAnswer = "give" | "keep";

/** What is chosen already when the user is asked. */
export function useGoneAnswer(): GoneAnswer {
  const machines = useAtomValue(everywhereMachinesAtom);
  const asked =
    machines.find(({ here, settings }) => here && settings !== null) ??
    machines.find(({ settings }) => settings !== null);
  return asked?.settings?.beadsGoneNotes === "keep" ? "keep" : "give";
}

const readBook = (bookId: BeadsBookId): BookRecord | null =>
  readBeadsBooks(appAtomRegistry.get(everywhereEntriesAtom)).find(({ id }) => id === bookId) ??
  null;

export interface GoneRead {
  readonly machine: BeadsMachine;
  readonly notes: BeadsGoneNotes;
}

/** Asks each machine that has the notes what its own sessions wrote in them. */
export async function readGoneNotes(
  book: BookRecord,
  machines: ReadonlyArray<BeadsMachine>,
  m: M,
): Promise<{ readonly read: ReadonlyArray<GoneRead>; readonly problem: string | null }> {
  const all = await Promise.all(
    readyMachines(book, machines).map(async (machine) => ({
      machine,
      result: await runAtomCommand(
        appAtomRegistry,
        beadsEnvironment.goneNotes,
        { environmentId: machine.id, input: { bookId: book.id } },
        { reportFailure: false },
      ),
    })),
  );
  const read = all.flatMap(({ machine, result }) =>
    result._tag === "Success" ? [{ machine, notes: result.value }] : [],
  );
  const failed = all.find(({ result }) => result._tag !== "Success");
  return {
    read,
    problem:
      failed === undefined || failed.result._tag === "Success"
        ? null
        : `${failed.machine.label}: ${atomCommandFailureMessage(failed.result, m)}`,
  };
}

const readyMachines = (book: BookRecord, machines: ReadonlyArray<BeadsMachine>) =>
  bookOnMachines(book, machines).flatMap(({ machine, here }) =>
    machine.state === "on" && here?.state === "ready" ? [machine] : [],
  );

/** Machines whose own sessions may have written notes that nobody can give now. */
export const silentMachines = (book: BookRecord, machines: ReadonlyArray<BeadsMachine>) => {
  const ready = new Set(readyMachines(book, machines).map(({ id }) => id));
  return machines.filter(
    ({ id, overview }) =>
      takesPart(book, id) &&
      !ready.has(id) &&
      overview?.books.find(({ bookId }) => bookId === book.id)?.state !== "elsewhere",
  );
};

export type Given =
  | { readonly state: "given" }
  /** Notes that can go to a project are still here, as those of a project without notes. */
  | { readonly state: "waits" }
  | { readonly state: "failed"; readonly problem: string };

/**
 * Each machine gives what its own sessions wrote. The entry says "given" only once nothing is left
 * that could go: until then the notes wait on the page, also when this window closes in between.
 */
export async function giveNotes(
  book: BookRecord,
  machines: ReadonlyArray<BeadsMachine>,
  m: M,
): Promise<Given> {
  for (const machine of readyMachines(book, machines)) {
    const result = await runAtomCommand(
      appAtomRegistry,
      beadsEnvironment.give,
      { environmentId: machine.id, input: { request: { bookId: book.id } } },
      { reportFailure: false },
    );
    if (result._tag !== "Success") {
      return {
        state: "failed",
        problem: `${machine.label}: ${atomCommandFailureMessage(result, m)}`,
      };
    }
  }
  const { read, problem } = await readGoneNotes(book, machines, m);
  if (problem !== null) return { state: "failed", problem };
  const isLeft =
    read.length === 0 ||
    read.some(({ notes }) => notes.projects.length > 0) ||
    silentMachines(book, machines).length > 0;
  if (isLeft) return { state: "waits" };
  changeEverywhereEntries((entries, now) =>
    changeBook(entries, book.id, { fact: "gone", value: "given" }, now),
  );
  return { state: "given" };
}

/** A group or workspace was just put away: notes that, and does what the user chose for its notes. */
export async function settleGoneNotes(
  bookId: BeadsBookId,
  answer: GoneAnswer,
  machines: ReadonlyArray<BeadsMachine>,
  m: M,
): Promise<void> {
  const note = (value: "ask" | "kept") =>
    changeEverywhereEntries((entries, now) =>
      changeBook(entries, bookId, { fact: "gone", value }, now),
    );
  if (answer === "keep") return void note("kept");
  note("ask");
  const book = readBook(bookId);
  if (book === null) return;
  const given = await giveNotes(book, machines, m);
  const { name } = book.owner;
  if (given.state === "given") {
    toastManager.add({
      type: "success",
      title: m(msg`The projects have the notes of ${{ name }}`),
      description: m(msg("Finished ones stay in the old notes, only to read.")),
    });
    return;
  }
  toastManager.add({
    type: given.state === "failed" ? "error" : "info",
    title: m(msg`Notes of ${{ name }} still wait`),
    description:
      given.state === "failed"
        ? given.problem
        : m(msg("See Settings, Beads, Groups and workspaces.")),
  });
}
