import {
  type AtomCommand,
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type SkillPack, type SkillSyncState, syncAbout } from "@t3tools/contracts/skillSync";
import { getMessages, msg } from "gt-react";

import { toastManager } from "~/components/ui/toast";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { skillSyncEnvironment } from "~/state/skillSync";

import { exclusively } from "../../machines/machinesState";
import { openSettingsWindow } from "../../openSettings";
import {
  isOnNow,
  needsOf,
  NOTHING_SYNCED,
  type SkillSyncMemory,
  type SyncMachine,
  type SyncNeed,
} from "./skillSync.logic";
import { isSyncingAtom, skillSyncStore, syncMachinesAtom } from "./skillSyncStore";

const QUIET = { reportFailure: false, reportDefect: false } as const;
/** The main window and the settings window take turns. */
const LOCK = "t3code:skill-sync";
const PAGE = "/settings-window/agents-skills";

/** The page says it itself. */
const isPageShown = () =>
  document.visibilityState === "visible" && window.location.href.includes(PAGE);

const readyMachines = () => appAtomRegistry.get(syncMachinesAtom).ready;

/** Asks one machine. `error` is null when it went away meanwhile, which says nothing about it. */
async function ask<I, A, E>(
  command: AtomCommand<{ readonly environmentId: EnvironmentId; readonly input: I }, A, E>,
  environmentId: EnvironmentId,
  input: I,
): Promise<{ readonly value: A } | { readonly error: string | null }> {
  const result = await runAtomCommand(appAtomRegistry, command, { environmentId, input }, QUIET);
  if (result._tag === "Success") return { value: result.value };
  if (isAtomCommandInterrupted(result)) return { error: null };
  return { error: atomCommandFailureMessage(result, await getMessages()) };
}

const noteMachine = (
  id: EnvironmentId,
  said: { readonly state: SkillSyncState } | { readonly error: string },
): void =>
  skillSyncStore.update((memory) => ({
    ...memory,
    machines: { ...memory.machines, [id]: { ...said, checkedAt: Date.now() } },
  }));

type Source = NonNullable<SkillSyncMemory["source"]>;
const readSource = ({ environmentId, folder }: Source) =>
  ask(skillSyncEnvironment.source, environmentId, { folder });
/** The files of plugins a machine lacks. */
const readPack = ({ environmentId, folder }: Source, trees: ReadonlyArray<string>) =>
  ask(skillSyncEnvironment.pack, environmentId, { folder, trees });

/** The linked repositories of the user's machines, the one in use first. */
async function linkedRepositories(machines: ReadonlyArray<SyncMachine>) {
  const found = await Promise.all(
    machines.map(async ({ id }) => {
      const answer = await ask(skillSyncEnvironment.skills, id, {});
      if (!("value" in answer)) return null;
      return answer.value.repositories
        .filter(({ linked }) => linked)
        .map(({ path }): Source => ({ environmentId: id, folder: path }));
    }),
  );
  return { sources: found.flatMap((one) => one ?? []), isWhole: !found.includes(null) };
}

/** Finds out what every machine should have. False when it is not known now, only from before. */
async function lookAtSource(machines: ReadonlyArray<SyncMachine>): Promise<boolean> {
  const { source } = skillSyncStore.read();
  let error: string | null = null;
  const reads = async (one: Source) => {
    const answer = await readSource(one);
    if (!("value" in answer)) {
      error ??= answer.error;
      return false;
    }
    const wanted = answer.value;
    skillSyncStore.update((memory) => ({
      // What was known of another repository says nothing about this one.
      ...(memory.wanted?.repository === wanted.repository ? memory : NOTHING_SYNCED),
      source: one,
      wanted,
      error: null,
    }));
    return true;
  };
  if (source !== null) {
    if (!machines.some(({ id }) => id === source.environmentId)) return false;
    if (await reads(source)) return true;
    if (error === null) return false;
  }
  // It may have been unlinked, and another one linked.
  const { sources, isWhole } = await linkedRepositories(machines);
  const isStillLinked = sources.some(
    (one) => one.environmentId === source?.environmentId && one.folder === source.folder,
  );
  for (const next of isStillLinked ? [] : sources) if (await reads(next)) return true;
  const isGone = source !== null && !isStillLinked && isWhole;
  skillSyncStore.update((memory) =>
    // The user's yes was to that repository.
    isGone ? NOTHING_SYNCED : { ...memory, error: sources.length === 0 ? null : error },
  );
  return false;
}

/** Tells once of what needs the user. */
async function announce() {
  const m = await getMessages();
  const memory = skillSyncStore.read();
  const needs = needsOf(memory, readyMachines());
  const isNew = needs.some(({ key }) => !memory.told.includes(key));
  const told = needs.map(({ key }) => key);
  if (told.join("\n") !== memory.told.join("\n")) {
    skillSyncStore.update((now) => ({ ...now, told }));
  }
  if (!isNew || isPageShown()) return;
  toastManager.add({
    type: "warning",
    title:
      needs.length === 1
        ? m(msg`Skills: 1 thing needs you`)
        : m(msg`Skills: ${{ count: needs.length }} things need you`),
    actionProps: {
      children: m(msg`Show`),
      onClick: () => {
        openSettingsWindow(PAGE);
      },
    },
  });
}

/**
 * One round over the connected machines that were not asked for `olderThan` milliseconds. Asking the
 * repository goes with it.
 */
export function syncSkills(olderThan = 0): Promise<void> {
  return exclusively(async () => {
    const all = readyMachines();
    const isDue = ({ id }: SyncMachine) =>
      Date.now() - (skillSyncStore.read().machines[id]?.checkedAt ?? 0) >= olderThan;
    const machines = all.filter(isDue);
    if (machines.length === 0) return;
    appAtomRegistry.set(isSyncingAtom, true);
    try {
      const before = skillSyncStore.read().wanted?.commit;
      const isRead = await lookAtSource(all);
      const memory = skillSyncStore.read();
      const { wanted, source } = memory;
      // What the others said was about the version before.
      const asked = wanted?.commit === before ? machines : all;
      if (wanted !== null && source !== null) {
        // Never what was only known from before.
        const applies = isOnNow(memory) && isRead;
        const packs = new Map<string, ReturnType<typeof readPack>>();
        const packFor = (trees: ReadonlyArray<string>) => {
          const key = trees.join();
          const pack = packs.get(key) ?? readPack(source, trees);
          packs.set(key, pack);
          return pack;
        };
        const update = async (id: EnvironmentId) => {
          const first = await ask(skillSyncEnvironment.apply, id, { wanted });
          if (!("value" in first) || first.value.needs.length === 0) return first;
          const pack = await packFor(first.value.needs);
          if (!("value" in pack)) return { value: { ...first.value, error: pack.error } };
          return ask(skillSyncEnvironment.apply, id, { wanted, pack: pack.value });
        };
        await Promise.all(
          asked.map(async ({ id }) => {
            const said = applies
              ? await update(id)
              : await ask(skillSyncEnvironment.state, id, wanted);
            // A machine that went away meanwhile said nothing.
            if ("value" in said) noteMachine(id, { state: said.value });
            else if (said.error !== null) noteMachine(id, { error: said.error });
          }),
        );
      }
      skillSyncStore.update((memory) => ({ ...memory, checkedAt: Date.now() }));
      await announce();
    } finally {
      appAtomRegistry.set(isSyncingAtom, false);
    }
  }, LOCK);
}

export function setSkillSync(isOn: boolean): void {
  skillSyncStore.update((memory) => ({
    ...memory,
    onFor: isOn ? (memory.wanted?.repository ?? null) : null,
  }));
  if (isOn) void syncSkills();
}

/**
 * Done now, once, on the machines of this line, unless the switch, the link or what was pushed is
 * different by now. Tells where the changed versions are.
 */
export const answerNeed = ({ kind, name, asks }: SyncNeed): Promise<void> =>
  exclusively(async () => {
    const m = await getMessages();
    const kept: Array<string> = [];
    const failures = new Set<string>();
    const settle = async () => {
      const memory = skillSyncStore.read();
      const { wanted, source } = memory;
      const changed = () => failures.add(m(msg`This changed in the meantime. Look again.`));
      if (!isOnNow(memory) || wanted === null || source === null) return changed();
      const isAway = m(msg`The computer with your repo is not connected.`);
      const now = await readSource(source);
      if (!("value" in now)) return failures.add(now.error ?? isAway);
      if (syncAbout(now.value) !== syncAbout(wanted)) return changed();
      let pack: SkillPack | undefined;
      const plugin = wanted.plugins.find((one) => one.name === name);
      if (kind === "changed" && plugin !== undefined) {
        const read = await readPack(source, [plugin.tree]);
        if (!("value" in read)) return failures.add(read.error ?? isAway);
        pack = read.value;
      }
      for (const { machine, question } of asks) {
        const input = { wanted, question, ...(pack === undefined ? {} : { pack }) };
        const result = await ask(skillSyncEnvironment.apply, machine.id, input);
        if ("value" in result) {
          noteMachine(machine.id, { state: result.value });
          if (result.value.keptAt !== null) kept.push(`${machine.label}: ${result.value.keptAt}`);
        } else if (result.error !== null) failures.add(`${machine.label}: ${result.error}`);
      }
    };
    await settle();
    if (failures.size > 0) {
      const description = [...failures].join("\n");
      toastManager.add({ type: "error", title: m(msg`That did not work`), description });
    }
    if (kept.length > 0) {
      const title = m(msg`What was there is moved, not deleted`);
      toastManager.add({ type: "success", title, description: kept.join("\n") });
    }
  }, LOCK);
