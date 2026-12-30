import * as Atom from "effect/reactivity/Atom";

import { isOwnMachine } from "~/state/ownMachines";
import { environmentPresentations } from "~/state/presentation";

import { everywhereMachinesAtom } from "../../everywhere/everywhereStore";
import { stored } from "../../machines/machinesStore";
import { needsOf, NOTHING_SYNCED, SkillSyncMemory, type SyncMachine } from "./skillSync.logic";

export const skillSyncStore = stored("skill-sync", NOTHING_SYNCED, SkillSyncMemory);

/**
 * The user's machines that are connected: those that can take part, those too old for it, and those
 * with Windows, where links to folders were never tried.
 */
export const syncMachinesAtom = Atom.make((get) => {
  const presentations = get(environmentPresentations.presentationsAtom);
  const ready: Array<SyncMachine> = [];
  const outdated: Array<SyncMachine> = [];
  const windows: Array<SyncMachine> = [];
  for (const { id, label } of get(everywhereMachinesAtom)) {
    const machine = presentations.get(id);
    if (machine?.connection.phase !== "connected" || machine.serverConfig === null) continue;
    if (!isOwnMachine(id, get)) continue;
    const { capabilities, platform } = machine.serverConfig.environment;
    const list = platform.os === "windows" ? windows : capabilities.skillSync ? ready : outdated;
    list.push({ id, label });
  }
  return { ready, outdated, windows };
}).pipe(Atom.withLabel("skill-sync:machines"));

export const syncNeedsAtom = Atom.make((get) =>
  needsOf(get(skillSyncStore.atom), get(syncMachinesAtom).ready),
).pipe(Atom.withLabel("skill-sync:needs"));

/** Whether this window looks or updates right now. */
export const isSyncingAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("skill-sync:running"),
);
