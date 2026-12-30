import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

type Thread = Pick<EnvironmentThreadShell, "environmentId" | "id" | "group">;

/** What counts as one in a section: a session, or a thread group with its sessions. */
export interface SessionEntry<T> {
  readonly group: boolean;
  /** With the ones that wait for the user, so a group keeps its place and its count. */
  readonly threads: readonly T[];
  /** The ones that stand here. A session that waits stands at the top of the list. */
  readonly shown: readonly T[];
}

const keyOf = (thread: Thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

/** A group stands where its first session does. */
export function sessionEntries<T extends Thread>(
  threads: readonly T[],
  waitingKeys: ReadonlySet<string>,
): SessionEntry<T>[] {
  const isHere = (thread: T) => !waitingKeys.has(keyOf(thread));
  const placed = new Set<string>();
  return threads.flatMap((thread): SessionEntry<T>[] => {
    const { group } = thread;
    if (!group) {
      return isHere(thread) ? [{ group: false, threads: [thread], shown: [thread] }] : [];
    }
    if (placed.has(group.id)) return [];
    placed.add(group.id);
    const members = threads.filter((other) => other.group?.id === group.id);
    return [{ group: true, threads: members, shown: members.filter(isHere) }];
  });
}

/** What a folded section still lists: the open session, below its group if it is in one. */
export function openEntryOnly<T extends Thread>(
  entries: readonly SessionEntry<T>[],
  openKey: string | null,
): SessionEntry<T>[] {
  return entries.flatMap((entry) => {
    const shown = entry.shown.filter((thread) => keyOf(thread) === openKey);
    return shown.length === 0 ? [] : [{ ...entry, shown }];
  });
}
