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
  readonly plugin: string;
  readonly agent?: SkillSyncAgent | undefined;
  readonly account?: string | undefined;
  /** What each machine asks. An answer names it, so it reaches only what this line shows. */
  readonly asks: ReadonlyArray<{ readonly machine: SyncMachine; readonly question: string }>;
}

/** Null while a machine has not said how it is with the wanted version. */
const answerOf = ({ machines, wanted }: SkillSyncMemory, { id }: SyncMachine) => {
  const state = machines[id]?.state;
  return wanted !== null && state?.about === syncAbout(wanted) ? state : null;
};

const KINDS: ReadonlyArray<SyncNeed["kind"]> = ["edited", "own", "left"];

export function needsOf(
  memory: SkillSyncMemory,
  machines: ReadonlyArray<SyncMachine>,
): ReadonlyArray<SyncNeed> {
  if (!isOnNow(memory)) return [];
  const needs = new Map<string, SyncNeed>();
  for (const machine of machines) {
    for (const ask of answerOf(memory, machine)?.asks ?? []) {
      const { question, kind, plugin, agent, account } = ask;
      // What someone changed or has there is another thing on each machine.
      const key = kind === "left" ? `${kind} ${question}` : `${kind} ${machine.id} ${question}`;
      const asks = [...(needs.get(key)?.asks ?? []), { machine, question }];
      needs.set(key, { key, kind, plugin, agent, account, asks });
    }
  }
  return KINDS.flatMap((kind) => [...needs.values()].filter((need) => need.kind === kind));
}

const isRight = ({ state }: SkillSyncCopy) => state === "current";
/** What says nothing about whether a machine is up to date. */
const isLeftOut = ({ state }: SkillSyncCopy) =>
  state === "own-link" || state === "unknown" || state === "unsupported";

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
  return own.find((copy) => !isLeftOut(copy) && !isRight(copy)) ?? own.find(isRight) ?? own[0];
};

export function rowsOf(memory: SkillSyncMemory, machines: ReadonlyArray<SyncMachine>) {
  return (memory.wanted?.plugins ?? []).map(({ name, version }): SyncRow => {
    const found = machines.map((machine) => ({
      machine,
      copies: answerOf(memory, machine)?.copies.filter(({ plugin }) => plugin === name) ?? null,
    }));
    return {
      plugin: name,
      version,
      machines: found,
      cells: SkillSyncAgent.literals.map((agent) => {
        const shown = found.flatMap(({ copies }) => copyIn(copies ?? [], agent) ?? []);
        const counted = shown.filter((copy) => !isLeftOut(copy));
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

/** Whether updates are still open that need no word of the user. */
export const isUnfinished = (memory: SkillSyncMemory, machines: ReadonlyArray<SyncMachine>) =>
  machines.some((machine) => {
    const state = answerOf(memory, machine);
    if (state === null || errorOf(memory, machine) !== null) return true;
    // An edited file holds up the whole machine.
    if (state.asks.some(({ kind }) => kind === "edited")) return false;
    return state.copies.some(({ state: copy }) => ["behind", "missing", "unknown"].includes(copy));
  });
