import type { BeadsOverview } from "@t3tools/contracts/beads";

/** Null of a machine that cannot say so now: it is off, still loads or is too old. */
export type GroupsOfMachine = NonNullable<BeadsOverview["groups"]> | null;

/**
 * A group ends without a word when its last session leaves it. That is known only once every machine
 * of the user says that none of its sessions, archived and settled ones too, is in the group.
 */
export const isGroupGone = (
  groupId: string,
  /** In the app's own list, which hears of a new session first. */
  shown: ReadonlySet<string>,
  machines: ReadonlyArray<GroupsOfMachine>,
): boolean =>
  !shown.has(groupId) &&
  machines.length > 0 &&
  machines.every((groups) => groups !== null && !groups.some(({ id }) => id === groupId));
