import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  SkillSyncAgent,
  type SkillSyncAsk,
  type SkillSyncCopy,
  SkillSyncState,
  SkillSyncWanted,
  syncAbout,
} from "@t3tools/contracts/skillSync";
import * as Schema from "effect/Schema";

/** Kept on this device: what is wanted, and what each machine said when it was last asked. */
export const SkillSyncMemory = Schema.Struct({
  /** The repository the user turned it on for; another one starts switched off. */
  onFor: Schema.NullOr(Schema.String),
  /** The linked repository the plugins come from. */
  source: Schema.NullOr(Schema.Struct({ environmentId: EnvironmentId, folder: Schema.String })),
  wanted: Schema.NullOr(SkillSyncWanted),
  /** Why the repository could not be read. */
  error: Schema.NullOr(Schema.String),
  /** Null before the first look. */
  checkedAt: Schema.NullOr(Schema.Number),
  machines: Schema.Record(
    Schema.String,
    Schema.Struct({
      checkedAt: Schema.Number,
      /** Null when it never answered. */
      state: Schema.NullOr(SkillSyncState),
      error: Schema.NullOr(Schema.String),
    }),
  ),
  /** What needs the user and was announced already. */
  told: Schema.Array(Schema.String),
});
export type SkillSyncMemory = typeof SkillSyncMemory.Type;

export const NOTHING_SYNCED: SkillSyncMemory = {
  onFor: null,
  source: null,
  wanted: null,
  error: null,
  checkedAt: null,
  machines: {},
  told: [],
};

export interface SyncMachine {
  readonly id: EnvironmentId;
  readonly label: string;
}

export const isOnNow = ({ onFor, wanted }: Pick<SkillSyncMemory, "onFor" | "wanted">) =>
  onFor !== null && onFor === wanted?.repository;

/** One line of what only the user can settle. */
export interface SyncNeed {
  readonly key: string;
  readonly kind: SkillSyncAsk["kind"];
  /** The plugin, or the folder with all of them. */
  readonly name: string;
  /** What each machine asks. An answer names it, so it reaches only what this line shows. */
  readonly asks: ReadonlyArray<{ readonly machine: SyncMachine; readonly question: string }>;
}

/** Null while a machine has not said how it is with the wanted version. */
const answerOf = ({ machines, wanted }: SkillSyncMemory, { id }: SyncMachine) => {
  const state = machines[id]?.state;
  return wanted !== null && state?.about === syncAbout(wanted) ? state : null;
};
/** What each agent has there. Once a machine can't be asked, what it said before is not known. */
const copiesOf = (
  memory: SkillSyncMemory,
  machine: SyncMachine,
): ReadonlyArray<SkillSyncCopy> | null => {
  const copies = answerOf(memory, machine)?.copies ?? null;
  if (memory.machines[machine.id]?.error == null) return copies;
  return (
    copies?.map((copy) => (copy.state === "unsupported" ? copy : { ...copy, state: "unknown" })) ??
    null
  );
};

const KINDS: ReadonlyArray<SyncNeed["kind"]> = ["changed", "rewritten", "left"];

export function needsOf(
  memory: SkillSyncMemory,
  machines: ReadonlyArray<SyncMachine>,
): ReadonlyArray<SyncNeed> {
  if (!isOnNow(memory)) return [];
  const needs = new Map<string, SyncNeed>();
  for (const machine of machines) {
    if (memory.machines[machine.id]?.error != null) continue;
    for (const { question, kind, name } of answerOf(memory, machine)?.asks ?? []) {
      // What someone changed is another thing on each machine.
      const key = kind === "changed" ? `${kind} ${machine.id}` : `${kind} ${name}`;
      const asks = [...(needs.get(key)?.asks ?? []), { machine, question }];
      needs.set(key, { key, kind, name, asks });
    }
  }
  return KINDS.flatMap((kind) => [...needs.values()].filter((need) => need.kind === kind));
}

/** What agents have from somewhere else, which T3 Code leaves alone. */
export const ownOf = (memory: SkillSyncMemory, machines: ReadonlyArray<SyncMachine>) =>
  machines.flatMap((machine) =>
    SkillSyncAgent.literals.flatMap((agent) => {
      const own = (copiesOf(memory, machine) ?? []).filter(
        (copy) => copy.agent === agent && copy.state === "own",
      );
      const plugins = [...new Set(own.map(({ plugin }) => plugin))];
      return plugins.length === 0 ? [] : [{ agent, machine, plugins }];
    }),
  );

const isRight = ({ state }: SkillSyncCopy) => state === "current";

export interface SyncCell {
  readonly agent: SkillSyncAgent;
  readonly right: number;
  readonly total: number;
  readonly isUnsupported: boolean;
}
export interface SyncRow {
  readonly plugin: string;
  readonly version: string | null;
  readonly cells: ReadonlyArray<SyncCell>;
  /** Null for a machine that has not been asked about this version yet. */
  readonly machines: ReadonlyArray<{
    readonly machine: SyncMachine;
    readonly copies: ReadonlyArray<SkillSyncCopy> | null;
  }>;
}

/** With several accounts of an agent, the one that is not right is the one to show. */
export const copyIn = (copies: ReadonlyArray<SkillSyncCopy>, agent: SkillSyncAgent) => {
  const own = copies.filter((copy) => copy.agent === agent);
  return (
    own.find((copy) => copy.state !== "unsupported" && !isRight(copy)) ??
    own.find(isRight) ??
    own[0]
  );
};

export function rowsOf(memory: SkillSyncMemory, machines: ReadonlyArray<SyncMachine>) {
  return (memory.wanted?.plugins ?? []).map(({ name, version }): SyncRow => {
    const found = machines.map((machine) => ({
      machine,
      copies: copiesOf(memory, machine)?.filter(({ plugin }) => plugin === name) ?? null,
    }));
    return {
      plugin: name,
      version,
      machines: found,
      cells: SkillSyncAgent.literals.map((agent) => {
        const shown = found.flatMap(({ copies }) => copyIn(copies ?? [], agent) ?? []);
        const counted = shown.filter(({ state }) => state !== "unsupported");
        return {
          agent,
          right: counted.filter(isRight).length,
          total: counted.length,
          isUnsupported: shown.length > 0 && shown.every(({ state }) => state === "unsupported"),
        };
      }),
    };
  });
}

/** Why a machine can't be updated now. */
export const errorOf = (memory: SkillSyncMemory, machine: SyncMachine) =>
  memory.machines[machine.id]?.error ?? answerOf(memory, machine)?.error ?? null;

/** How far one machine is. `stopped` until the user says something, `open` while it goes on by itself. */
export const progressOf = (memory: SkillSyncMemory, machine: SyncMachine) => {
  const state = answerOf(memory, machine);
  if (state === null || errorOf(memory, machine) !== null) return "open";
  // It holds up the whole machine.
  if (state.asks.some(({ kind }) => kind !== "left")) return "stopped";
  const isOpen = ({ state: copy }: SkillSyncCopy) =>
    ["behind", "missing", "unknown"].includes(copy);
  return state.copies.some(isOpen) ? "open" : "done";
};

/** Whether each agent that can have them has the wanted plugins there. */
export const isSameOn = (memory: SkillSyncMemory, machine: SyncMachine) =>
  progressOf(memory, machine) === "done" &&
  answerOf(memory, machine)?.copies.every(
    (copy) => copy.state === "current" || copy.state === "unsupported",
  ) === true;
