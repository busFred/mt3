import { useAtomValue } from "@effect/atom-react";
import type { BeadsOwner } from "@t3tools/contracts/beads";
import { beadsBookId, type BookRecord } from "@t3tools/shared/beadsBooks";
import * as Atom from "effect/reactivity/Atom";

import { environmentThreadShells } from "~/state/threads";
import { useWorkspaces } from "~/workspaces/data";

import { everywhereMachinesAtom } from "../everywhere/everywhereStore";
import type { SettingsWindowTarget } from "../link";

type Shared = Extract<BeadsOwner, { kind: "workspace" | "group" }>;

/** The place of a group's or workspace's notes in Settings: its page, or the form to set them up. */
export const notesOfPlace = ({ kind, id }: Pick<Shared, "kind" | "id">): SettingsWindowTarget => ({
  page: "beads-groups",
  screens: [{ name: kind, item: id }],
});

/** Every group a session is in, with its newest name, also groups of archived sessions only. */
const groupsAtom = Atom.make((get) => {
  const groups = new Map<string, { readonly name: string; readonly sessions: number }>();
  for (const { group } of get(environmentThreadShells.threadShellsAtom)) {
    if (!group) continue;
    groups.set(group.id, {
      name: group.name,
      sessions: (groups.get(group.id)?.sessions ?? 0) + 1,
    });
  }
  return groups;
}).pipe(Atom.withLabel("beads:groups"));

export interface NotesOwner {
  readonly owner: Shared;
  /** Null for a workspace. */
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

/**
 * Whether a book's owner is gone. A group ends without a word when its last session leaves it, so one
 * in which no machine has a session counts as gone, once every machine could say so.
 */
export function useIsGone(): (book: BookRecord) => boolean {
  const owners = new Set(useNotesOwners().map(({ owner }) => beadsBookId(owner)));
  const isEveryMachineOn = useAtomValue(everywhereMachinesAtom).every(
    ({ settings }) => settings !== null,
  );
  return (book) =>
    book.gone !== null || (book.owner.kind === "group" && isEveryMachineOn && !owners.has(book.id));
}
