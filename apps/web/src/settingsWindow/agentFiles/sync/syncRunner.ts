import {
  type AtomCommandResult,
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SkillPack, SkillSyncState, SkillSyncWanted } from "@t3tools/contracts/skillSync";
import { getMessages, msg } from "gt-react";

import { toastManager } from "~/components/ui/toast";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { skillSyncEnvironment } from "~/state/skillSync";

import { exclusively } from "../../machines/machinesState";
import { type Answered, type MachineCalls, runMachineRound } from "./machineRound";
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

async function ask<A, E>(running: Promise<AtomCommandResult<A, E>>): Promise<Answered<A>> {
  const result = await running;
  if (result._tag === "Success") return { value: result.value };
  if (isAtomCommandInterrupted(result)) return { error: null };
  return { error: atomCommandFailureMessage(result, await getMessages()) };
}

const noteMachine = (
  id: EnvironmentId,
  said: { readonly state?: SkillSyncState; readonly error: string | null },
): void =>
  skillSyncStore.update((memory) => {
    const { state = memory.machines[id]?.state ?? null, error } = said;
    const next = { state, error, checkedAt: Date.now() };
    return { ...memory, machines: { ...memory.machines, [id]: next } };
  });

type Source = NonNullable<SkillSyncMemory["source"]>;
const readSource = ({ environmentId, folder }: Source, asksNow: boolean) =>
  ask(
    runAtomCommand(
      appAtomRegistry,
      skillSyncEnvironment.source,
      { environmentId, input: { folder, asksNow } },
      QUIET,
    ),
  );

/** What brings `commit` to a machine that has `have`. */
const readPack = ({ environmentId, folder }: Source, commit: string, have: string | null) =>
  ask(
    runAtomCommand(
      appAtomRegistry,
      skillSyncEnvironment.pack,
      { environmentId, input: { folder, commit, have } },
      QUIET,
    ),
  );

/** Whether the switch is on for this repository, wherever it is linked. */
export async function isSyncedRepository(source: Source): Promise<boolean> {
  const memory = skillSyncStore.read();
  if (!isOnNow(memory) || !readyMachines().some(({ id }) => id === source.environmentId)) {
    return false;
  }
  const answer = await readSource(source, false);
  return "value" in answer && answer.value.repository === memory.onFor;
}

/** The linked repositories of the user's machines, the one in use first. */
async function linkedRepositories(machines: ReadonlyArray<SyncMachine>) {
  const found = await Promise.all(
    machines.map(async ({ id }) => {
      const answer = await ask(
        runAtomCommand(
          appAtomRegistry,
          skillSyncEnvironment.skills,
          { environmentId: id, input: {} },
          QUIET,
        ),
      );
      if (!("value" in answer)) return null;
      return answer.value.repositories
        .filter(({ linked }) => linked)
        .map(({ path }): Source => ({ environmentId: id, folder: path }));
    }),
  );
  return { sources: found.flatMap((one) => one ?? []), isWhole: !found.includes(null) };
}

/** Finds out what every machine should have. False when it is not known now, only from before. */
async function lookAtSource(
  machines: ReadonlyArray<SyncMachine>,
  asksNow: boolean,
): Promise<boolean> {
  const { source } = skillSyncStore.read();
  const isHere = (one: Source) => machines.some(({ id }) => id === one.environmentId);
  if (source !== null && !isHere(source)) return false;
  let error: string | null = null;
  if (source !== null) {
    const answer = await readSource(source, asksNow);
    if ("value" in answer) {
      noteSource(source, answer.value);
      return true;
    }
    if (answer.error === null) return false;
    error = answer.error;
  }
  // It may have been unlinked, and another one linked.
  const { sources, isWhole } = await linkedRepositories(machines);
  const isSame = (one: Source) =>
    one.environmentId === source?.environmentId && one.folder === source.folder;
  const isStillLinked = sources.some(isSame);
  for (const next of isStillLinked ? [] : sources) {
    const answer = await readSource(next, asksNow);
    if ("value" in answer) {
      noteSource(next, answer.value);
      return true;
    }
    error ??= answer.error;
  }
  const isGone = source !== null && !isStillLinked && isWhole;
  skillSyncStore.update((memory) =>
    // The user's yes was to that repository.
    isGone ? NOTHING_SYNCED : { ...memory, error: sources.length === 0 ? null : error },
  );
  return false;
}

const noteSource = (source: Source, wanted: SkillSyncWanted) =>
  skillSyncStore.update((memory) => ({
    // What was known of another repository says nothing about this one.
    ...(memory.wanted?.repository === wanted.repository ? memory : NOTHING_SYNCED),
    source,
    wanted,
    error: null,
  }));

const callsOf = (environmentId: EnvironmentId, wanted: SkillSyncWanted): MachineCalls => {
  return {
    state: () =>
      ask(
        runAtomCommand(
          appAtomRegistry,
          skillSyncEnvironment.state,
          { environmentId, input: wanted },
          QUIET,
        ),
      ),
    apply: (pack) =>
      ask(
        runAtomCommand(
          appAtomRegistry,
          skillSyncEnvironment.apply,
          { environmentId, input: { wanted, ...(pack === undefined ? {} : { pack }) } },
          QUIET,
        ),
      ),
  };
};

async function announce(updated: number) {
  const m = await getMessages();
  if (updated > 0) {
    toastManager.add({
      type: "success",
      title:
        updated === 1
          ? m(msg`Skills updated on 1 machine`)
          : m(msg`Skills updated on ${{ count: updated }} machines`),
    });
  }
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
export function syncSkills({
  olderThan = 0,
  asksNow = false,
}: {
  readonly olderThan?: number;
  readonly asksNow?: boolean;
} = {}): Promise<void> {
  return exclusively(async () => {
    const all = readyMachines();
    const isDue = ({ id }: SyncMachine) =>
      Date.now() - (skillSyncStore.read().machines[id]?.checkedAt ?? 0) >= olderThan;
    const machines = all.filter(isDue);
    if (machines.length === 0) return;
    appAtomRegistry.set(isSyncingAtom, true);
    try {
      const before = skillSyncStore.read().wanted?.commit;
      const isRead = await lookAtSource(all, asksNow);
      const memory = skillSyncStore.read();
      const { wanted, source } = memory;
      // What the others said was about the version before.
      const asked = wanted?.commit === before ? machines : all;
      let updated = 0;
      if (wanted !== null && source !== null) {
        const packs = new Map<string | null, Promise<Answered<SkillPack>>>();
        const packFor = (have: string | null) => {
          const pack = packs.get(have) ?? readPack(source, wanted.commit, have);
          packs.set(have, pack);
          return pack;
        };
        const changed = await Promise.all(
          asked.map(async ({ id }) => {
            const { hasChanged, ...said } = await runMachineRound({
              calls: callsOf(id, wanted),
              // Never what was only known from before.
              applies: isOnNow(memory) && isRead,
              readPack: packFor,
            });
            // A machine that went away meanwhile said nothing.
            if (said.state !== undefined || said.error !== null) noteMachine(id, said);
            return hasChanged;
          }),
        );
        updated = changed.filter(Boolean).length;
      }
      skillSyncStore.update((memory) => ({ ...memory, checkedAt: Date.now() }));
      await announce(updated);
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
  if (isOn) void syncSkills({ asksNow: true });
}

/** Done now, once, on the machines of this line. Returns where the clones that were replaced are. */
export async function answerNeed({
  kind,
  asks,
}: SyncNeed): Promise<ReadonlyArray<{ readonly machine: string; readonly keptAt: string }>> {
  const kept: Array<{ readonly machine: string; readonly keptAt: string }> = [];
  await exclusively(async () => {
    const { wanted, source } = skillSyncStore.read();
    if (wanted === null || source === null) return;
    const m = await getMessages();
    const failures = new Set<string>();
    const settle = async (pack?: SkillPack) => {
      for (const { machine, question } of asks) {
        const input = { wanted, question, ...(pack === undefined ? {} : { pack }) };
        const result = await ask(
          runAtomCommand(
            appAtomRegistry,
            skillSyncEnvironment.answer,
            { environmentId: machine.id, input },
            QUIET,
          ),
        );
        if ("value" in result) {
          const { state, keptAt } = result.value;
          noteMachine(machine.id, { state, error: null });
          if (keptAt !== null) kept.push({ machine: machine.label, keptAt });
        } else if (result.error !== null) failures.add(`${machine.label}: ${result.error}`);
      }
    };
    if (kind === "left") await settle();
    else {
      const pack = await readPack(source, wanted.commit, null);
      if ("value" in pack) await settle(pack.value);
      else failures.add(pack.error ?? m(msg`The computer with your repo is not connected.`));
    }
    if (failures.size === 0) return;
    toastManager.add({
      type: "error",
      title: m(msg`That did not work`),
      description: [...failures].join("\n"),
    });
  }, LOCK);
  return kept;
}
