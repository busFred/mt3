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

const checkedAt = Schema.Number;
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
  /** One that did not answer says nothing about what it has. */
  machines: Schema.Record(
    Schema.String,
    Schema.Union([
      Schema.Struct({ checkedAt, state: SkillSyncState }),
      Schema.Struct({ checkedAt, error: Schema.String }),
    ]),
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
  /** The plugin. */
  readonly name: string;
  /** What each machine asks. An answer names it, so it reaches only what this line shows. */
  readonly asks: ReadonlyArray<{ readonly machine: SyncMachine; readonly question: string }>;
}

const isRight = ({ state }: SkillSyncCopy) => state === "current";

/** Null while a machine has not said how it is with the wanted version. */
const answerOf = ({ machines, wanted, error }: SkillSyncMemory, { id }: SyncMachine) => {
  const said = machines[id];
  const state = said !== undefined && "state" in said ? said.state : null;
  if (state === null || wanted === null || state.about !== syncAbout(wanted)) return null;
  if (error === null) return state;
  // Up to date is only what is known to be the newest, and the repository could not be asked.
  const copies = state.copies.map((copy) =>
    isRight(copy) ? { ...copy, state: "unknown" as const } : copy,
  );
  return { ...state, copies };
};

const KINDS: ReadonlyArray<SyncNeed["kind"]> = ["changed", "changedOld", "left"];

export function needsOf(
  memory: SkillSyncMemory,
  machines: ReadonlyArray<SyncMachine>,
): ReadonlyArray<SyncNeed> {
  if (!isOnNow(memory)) return [];
  const needs = new Map<string, SyncNeed>();
  for (const machine of machines) {
    for (const { question, kind, name } of answerOf(memory, machine)?.asks ?? []) {
      // What someone changed is another thing on each machine.
      const key = kind === "left" ? `${kind} ${name}` : `${kind} ${name} ${machine.id}`;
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
      const own = (answerOf(memory, machine)?.copies ?? []).filter(
        (copy) => copy.agent === agent && copy.state === "own",
      );
      const plugins = [...new Set(own.map(({ plugin }) => plugin))];
      return plugins.length === 0 ? [] : [{ agent, machine, plugins }];
    }),
  );

export interface SyncCell {
  readonly agent: SkillSyncAgent;
  readonly right: number;
  /** With the machines that could not be asked, which may have the agent. */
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
      copies: answerOf(memory, machine)?.copies.filter(({ plugin }) => plugin === name) ?? null,
    }));
    const unknown = found.filter(({ copies }) => copies === null).length;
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
          total: counted.length === 0 ? 0 : counted.length + unknown,
          isUnsupported: shown.length > 0 && shown.every(({ state }) => state === "unsupported"),
        };
      }),
    };
  });
}

export const hasAgent = (memory: SkillSyncMemory, machine: SyncMachine, agent: SkillSyncAgent) =>
  answerOf(memory, machine)?.copies.some((copy) => copy.agent === agent) === true;

/** Why a machine can't be updated now. */
export const errorOf = (memory: SkillSyncMemory, machine: SyncMachine) => {
  const said = memory.machines[machine.id];
  if (said !== undefined && "error" in said) return said.error;
  return answerOf(memory, machine)?.error ?? null;
};

/** Whether T3 Code still has something to do there, which needs no word of the user. */
export const isOpenOn = (memory: SkillSyncMemory, machine: SyncMachine) =>
  errorOf(memory, machine) !== null ||
  answerOf(memory, machine)?.copies.some(({ state }) =>
    ["behind", "missing", "unknown"].includes(state),
  ) !== false;

/** Whether each agent that can have them has the wanted plugins there. */
export const isSameOn = (memory: SkillSyncMemory, machine: SyncMachine) => {
  const { copies = [], asks = [] } = answerOf(memory, machine) ?? {};
  return (
    !isOpenOn(memory, machine) &&
    copies.every((copy) => isRight(copy) || copy.state === "unsupported") &&
    !asks.some(({ kind }) => kind === "changed")
  );
};
