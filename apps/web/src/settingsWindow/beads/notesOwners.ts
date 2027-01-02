import { useAtomValue } from "@effect/atom-react";
import type { BeadsOwner } from "@t3tools/contracts/beads";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import * as Atom from "effect/reactivity/Atom";

import { isRemoved } from "~/state/ownMachines";
import { serverEnvironment } from "~/state/server";
import { environmentThreadShells } from "~/state/threads";
import { useWorkspaces } from "~/workspaces/data";

import type { SettingsWindowTarget } from "../link";
import { mineStore } from "../machines/machinesStore";
import { beadsMachinesAtom } from "./beadsData";
import { type GroupsOfMachine, isGroupGone } from "./notesOwners.logic";

type Shared = Extract<BeadsOwner, { kind: "workspace" | "group" }>;

/** The place of a group's or workspace's notes in Settings: its page, or the form to set them up. */
export const notesOfPlace = ({ kind, id }: Pick<Shared, "kind" | "id">): SettingsWindowTarget => ({
  page: "beads-groups",
  screens: [{ name: kind, item: id }],
});

/** The groups of the sessions in the app's list, which lacks archived and older settled ones. */
const shownGroupsAtom = Atom.make((get) => {
  const groups = new Map<string, { readonly name: string; readonly sessions: number | null }>();
  for (const { group } of get(environmentThreadShells.threadShellsAtom)) {
    if (!group) continue;
    groups.set(group.id, {
      name: group.name,
      sessions: (groups.get(group.id)?.sessions ?? 0) + 1,
    });
  }
  return groups;
}).pipe(Atom.withLabel("beads:shown-groups"));

/** With those whose sessions are all archived or settled long ago. */
const groupsAtom = Atom.make((get) => {
  const groups = new Map(get(shownGroupsAtom));
  for (const { id: machine, overview } of get(beadsMachinesAtom)) {
    // Where groups are switched off nobody sees them, though the sessions keep theirs.
    if (!get(serverEnvironment.threadGroupsEnabledAtom(machine))) continue;
    for (const { id, name } of overview?.groups ?? []) {
      if (!groups.has(id)) groups.set(id, { name, sessions: null });
    }
  }
  return groups;
}).pipe(Atom.withLabel("beads:groups"));

/** What each machine of the user says, also of those this app has not loaded yet. */
const groupsOfMachinesAtom = Atom.make((get): ReadonlyArray<GroupsOfMachine> => {
  const machines = get(beadsMachinesAtom);
  const isMissing = (get(mineStore.atom) ?? []).some(
    (id) => !machines.some((machine) => machine.id === id) && !isRemoved(id, get),
  );
  return [
    ...machines.map(({ overview }) => overview?.groups ?? null),
    ...(isMissing ? [null] : []),
  ];
}).pipe(Atom.withLabel("beads:groups-of-machines"));

export interface NotesOwner {
  readonly owner: Shared;
  /** In the app's list. Null for a workspace, and a group without one there. */
  readonly sessions: number | null;
}

/** The groups and workspaces there are now. */
export function useNotesOwners(): ReadonlyArray<NotesOwner> {
  const groups = useAtomValue(groupsAtom);
  const workspaces = useWorkspaces();
  return [
    ...[...groups].map(([id, { name, sessions }]) => ({
      owner: { kind: "group" as const, id, name },
      sessions,
    })),
    ...workspaces.map(({ id, name }) => ({
      owner: { kind: "workspace" as const, id, name },
      sessions: null,
    })),
  ].sort((left, right) => left.owner.name.localeCompare(right.owner.name));
}

/** Whether a book's group or workspace is gone. */
export function useIsGone(): (book: BookRecord) => boolean {
  const shown = new Set(useAtomValue(shownGroupsAtom).keys());
  const machines = useAtomValue(groupsOfMachinesAtom);
  return ({ gone, owner }) =>
    gone !== null || (owner.kind === "group" && isGroupGone(owner.id, shown, machines));
}
