/** Connects the user's machines to the books they take part in, without being asked. */
import { atomCommandFailureMessage, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { BeadsStep } from "@t3tools/contracts/beads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type BookRecord,
  readBeadsBooks,
  readBeadsServers,
  takesPart,
} from "@t3tools/shared/beadsBooks";
import * as Schema from "effect/Schema";
import { mSource as m } from "gt-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { beadsEnvironment } from "~/state/beads";
import { environmentProjects } from "~/state/projects";
import { serverEnvironment } from "~/state/server";

import { everywhereEntriesAtom } from "../everywhere/copyAtoms";
import { everywhereMachinesAtom } from "../everywhere/everywhereStore";

const QUIET = { reportFailure: false } as const;

/** Why a machine could not be connected. In storage, for the settings window is a page of its own. */
const STORAGE_KEY = "t3code:beads-connect:v1";
const Problems = Schema.Record(Schema.String, Schema.String);
const NONE: typeof Problems.Type = {};
const keyOf = (machine: string, book: string) => `${machine}|${book}`;

const readBooks = () => readBeadsBooks(appAtomRegistry.get(everywhereEntriesAtom));

function keepProblem(machine: string, bookId: string, problem: string | null) {
  const key = keyOf(machine, bookId);
  const { [key]: before, ...others } = readLocalStorageValue(STORAGE_KEY, NONE, Problems);
  if (problem === (before ?? null)) return;
  const known = new Set(readBooks().map(({ id }) => id));
  const kept = Object.entries(others).filter(([one]) => known.has(one.slice(one.indexOf("|") + 1)));
  writeLocalStorageValue(
    STORAGE_KEY,
    { ...Object.fromEntries(kept), ...(problem === null ? {} : { [key]: problem }) },
    NONE,
    Problems,
  );
}

/** Why the last try failed, by machine. */
export function useConnectProblems(bookId: string): (machine: string) => string | undefined {
  const [problems] = useLocalStorage(STORAGE_KEY, NONE, Problems);
  return (machine) => problems[keyOf(machine, bookId)];
}

type Get = <A>(atom: Atom.Atom<A>) => A;
const read: Get = (atom) => appAtomRegistry.get(atom);
/** The keeper of the book's server, if it is another machine and on. */
function keeperToAsk(book: BookRecord, machine: EnvironmentId, get: Get): EnvironmentId | null {
  if (book.place.kind !== "server") return null;
  const keeper = readBeadsServers(get(everywhereEntriesAtom)).get(book.place.serverId)?.keeper;
  return keeper !== undefined &&
    keeper !== machine &&
    get(everywhereMachinesAtom).some(({ id, settings }) => id === keeper && settings !== null)
    ? keeper
    : null;
}

export async function connectMachine(
  machine: EnvironmentId,
  book: BookRecord,
  onStep?: (step: BeadsStep) => void,
): Promise<void> {
  const keeper = keeperToAsk(book, machine, read);
  if (keeper !== null) {
    // The machine asks for the key itself when this did not work, and then knows the reason too.
    await runAtomCommand(
      appAtomRegistry,
      beadsEnvironment.giveKey,
      { environmentId: keeper, input: { bookId: book.id, machine } },
      QUIET,
    );
  }
  const result = await runAtomCommand(
    appAtomRegistry,
    beadsEnvironment.connect,
    { environmentId: machine, input: { request: { bookId: book.id }, onStep } },
    QUIET,
  );
  keepProblem(
    machine,
    book.id,
    result._tag === "Success" ? null : atomCommandFailureMessage(result, m),
  );
}

interface Due {
  readonly machine: EnvironmentId;
  /** Each with what a try depends on: a server's keeper that is off may be the only one with the key. */
  readonly books: ReadonlyArray<{ readonly book: BookRecord; readonly way: string }>;
  /** Another one is worth another look. */
  readonly sign: string;
}

/** The machines that are on, with the books they should have. */
const dueAtom = Atom.make((get): ReadonlyArray<Due> => {
  const shared = readBeadsBooks(get(everywhereEntriesAtom)).filter(
    ({ place }) => place.kind !== "machine",
  );
  if (shared.length === 0) return [];
  const projects = get(environmentProjects.projectsAtom);
  return get(everywhereMachinesAtom).flatMap(({ id, settings }) => {
    const capabilities = get(serverEnvironment.configValueAtom(id))?.environment.capabilities;
    if (settings === null || capabilities?.beads !== true) return [];
    const books = shared
      .filter((book) => takesPart(book, id))
      .map((book) => ({ book, way: JSON.stringify([book.place, keeperToAsk(book, id, get)]) }));
    if (books.length === 0) return [];
    const sign = JSON.stringify([
      books.map(({ book, way }) => [book.id, way]),
      projects.filter(({ environmentId }) => environmentId === id).map((project) => project.id),
    ]);
    return [{ machine: id, books, sign }];
  });
}).pipe(Atom.withLabel("beads:due"));

/**
 * Looks at a machine when it comes on and when its books or projects change, and connects what is
 * missing there. Once for each: a failure stands on the book's page, where the user can try again.
 */
export function startConnectingMissing(): void {
  const looks = new Map<EnvironmentId, { readonly sign: string; readonly end: () => void }>();
  const tried = new Map<string, Set<string>>();
  let last = Promise.resolve();

  const look = ({ machine, books, sign }: Due) => {
    let isDone = false;
    const unsubscribe = appAtomRegistry.subscribe(
      beadsEnvironment.overview({ environmentId: machine, input: {} }),
      (answer) => {
        const here = AsyncResult.getOrElse(answer, () => null)?.books;
        if (here === undefined || isDone) return;
        const all = books.map((one) => ({
          ...one,
          state: here.find(({ bookId }) => bookId === one.book.id)?.state,
        }));
        // The entry of a new book can still be on its way there.
        if (all.some(({ state }) => state === undefined)) return;
        end();
        for (const { book, way, state } of all) {
          const key = keyOf(machine, book.id);
          const ways = tried.get(key) ?? new Set();
          if (state !== "missing" || ways.has(way)) continue;
          tried.set(key, ways.add(way));
          last = last.then(() => connectMachine(machine, book));
        }
      },
      { immediate: true },
    );
    function end() {
      isDone = true;
      // It may end within the call that subscribes.
      queueMicrotask(() => unsubscribe());
    }
    looks.set(machine, { sign, end });
  };

  appAtomRegistry.subscribe(
    dueAtom,
    (due) => {
      for (const [machine, { end }] of looks) {
        if (due.some((one) => one.machine === machine)) continue;
        end();
        looks.delete(machine);
      }
      // Taken out and put back is a new wish.
      const wanted = new Set(
        readBooks().flatMap((book) =>
          [...tried.keys()].filter((key) => {
            const [machine, bookId] = key.split("|");
            return bookId === book.id && takesPart(book, machine!);
          }),
        ),
      );
      for (const key of tried.keys()) if (!wanted.has(key)) tried.delete(key);
      for (const one of due) {
        const before = looks.get(one.machine);
        if (before?.sign === one.sign) continue;
        before?.end();
        look(one);
      }
    },
    { immediate: true },
  );
}
