import { useAtomValue } from "@effect/atom-react";
import type { BeadsOverview, BeadsOwner } from "@t3tools/contracts/beads";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { parseBeadsEntryKey } from "@t3tools/contracts/everywhereSettings";
import {
  bookOfProject,
  type BookRecord,
  readBeadsBooks,
  readBeadsServers,
  takesPart,
} from "@t3tools/shared/beadsBooks";
import { everywhereProjectKey } from "@t3tools/shared/everywhereSettings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { useSettingsProjectGroups } from "~/components/settings/useSettingsProjectGroups";
import { beadsEnvironment } from "~/state/beads";
import { serverEnvironment } from "~/state/server";

import { everywhereEntriesAtom } from "../everywhere/copyAtoms";
import { everywhereMachinesAtom } from "../everywhere/everywhereStore";

/** Changes only when a book or server does, though the entries also carry every setting. */
const beadsVersionAtom = Atom.make((get) =>
  Object.entries(get(everywhereEntriesAtom))
    // A book of a workspace is gone once the workspace is.
    .filter(([key]) => parseBeadsEntryKey(key) !== null || /^workspace\..*\.deleted$/.test(key))
    .map(([key, entry]) => `${key}\n${JSON.stringify(entry)}`)
    .sort()
    .join("\n"),
).pipe(Atom.withLabel("beads:version"));

const beadsBooksAtom = Atom.make((get) => {
  get(beadsVersionAtom);
  return readBeadsBooks(get.once(everywhereEntriesAtom));
}).pipe(Atom.withLabel("beads:books"));

const beadsServersAtom = Atom.make((get) => {
  get(beadsVersionAtom);
  return readBeadsServers(get.once(everywhereEntriesAtom));
}).pipe(Atom.withLabel("beads:servers"));

export const useBeadsBooks = () => useAtomValue(beadsBooksAtom);
export const useBeadsServers = () => useAtomValue(beadsServersAtom);

export interface BeadsMachine {
  readonly id: EnvironmentId;
  readonly label: string;
  readonly state: "on" | "off" | "tooOld";
  /** Null until it answered. */
  readonly overview: BeadsOverview | null;
}

/** The user's own machines, also those that are off. */
export const beadsMachinesAtom = Atom.make((get): ReadonlyArray<BeadsMachine> =>
  get(everywhereMachinesAtom).map(({ id, label, settings }) => {
    if (settings === null) return { id, label, state: "off", overview: null };
    const config = get(serverEnvironment.configValueAtom(id));
    if (config?.environment.capabilities.beads !== true) {
      return { id, label, state: "tooOld", overview: null };
    }
    const overview = get(beadsEnvironment.overview({ environmentId: id, input: {} }));
    return { id, label, state: "on", overview: AsyncResult.getOrElse(overview, () => null) };
  }),
).pipe(Atom.withLabel("beads:machines"));

export const useBeadsMachines = () => useAtomValue(beadsMachinesAtom);

export interface NotesProject {
  /** Of the project in the window's own lists. */
  readonly id: string;
  readonly name: string;
  readonly copies: ReadonlyArray<{
    readonly machine: EnvironmentId;
    readonly projectId: ProjectId;
    readonly key: string;
  }>;
  readonly book: BookRecord | null;
}

/** Every project, as one on all machines. */
export function useNotesProjects(): ReadonlyArray<NotesProject> {
  const books = useBeadsBooks();
  return useSettingsProjectGroups().flatMap(({ projectKey, displayName, memberProjects }) => {
    const copies = memberProjects
      .filter((project) => project.isScratch !== true)
      .map((project) => ({
        machine: project.environmentId,
        projectId: project.id,
        key: everywhereProjectKey({ ...project, projectId: project.id }),
      }));
    if (copies.length === 0) return [];
    const book =
      copies
        .map(({ machine, ...copy }) => bookOfProject(books, { ...copy, machineId: machine }))
        .find((found) => found !== null) ?? null;
    return [{ id: projectKey, name: displayName, copies, book }];
  });
}

/** The project as a book names it, with the key it has on that machine. */
export function ownerOf(project: NotesProject, machine: EnvironmentId): BeadsOwner {
  const copy = project.copies.find((one) => one.machine === machine) ?? project.copies[0]!;
  return {
    kind: "project",
    key: copy.key,
    name: project.name,
    copies: project.copies.slice(0, 24).map(({ machine, projectId }) => ({ machine, projectId })),
  };
}

/** What each machine says about a book, without those it does not concern. */
export const bookOnMachines = (book: BookRecord, machines: ReadonlyArray<BeadsMachine>) =>
  machines.flatMap((machine) => {
    const here = machine.overview?.books.find(({ bookId }) => bookId === book.id) ?? null;
    return takesPart(book, machine.id) && here?.state !== "elsewhere" ? [{ machine, here }] : [];
  });
