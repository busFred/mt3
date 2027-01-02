import type { BeadsOwner } from "@t3tools/contracts/beads";
import { beadsEntryKey, type EverywhereSettings } from "@t3tools/contracts/everywhereSettings";
import { areNotesDeclined, beadsBookId, declineNotes } from "@t3tools/shared/beadsBooks";
import { EVERYWHERE, setEverywhereEntry } from "@t3tools/shared/everywhereSettings";

import { changeEverywhereEntries } from "../everywhere/everywhereStore";
import { type NotesProject, ownerOf } from "./beadsData";

/** One for each key: a folder without a repository has another one on each machine. */
const ownersOf = (project: NotesProject): ReadonlyArray<BeadsOwner> => [
  ...new Map(
    project.copies.map(({ machine, key }) => [key, ownerOf(project, machine)] as const),
  ).values(),
];

export const isDeclined = (entries: EverywhereSettings, project: NotesProject): boolean =>
  ownersOf(project).some((owner) => areNotesDeclined(entries, owner));

/** What the user says to "Shall agents keep notes for it?", on every machine. */
export const setDeclined = (project: NotesProject, declined: boolean): boolean =>
  changeEverywhereEntries((entries, now) =>
    ownersOf(project).reduce(
      (current, owner) =>
        declined
          ? declineNotes(current, owner, now)
          : setEverywhereEntry(
              current,
              beadsEntryKey({ bookId: beadsBookId(owner), fact: "declined" }),
              EVERYWHERE,
              undefined,
              { now },
            ),
      entries,
    ),
  );
