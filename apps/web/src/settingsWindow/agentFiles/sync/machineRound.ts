import type { SkillPack, SkillSyncApplied, SkillSyncState } from "@t3tools/contracts/skillSync";

/** `error` is null when the machine went away meanwhile, which says nothing about it. */
export type Answered<A> = { readonly value: A } | { readonly error: string | null };

/** What a round asks one machine. */
export interface MachineCalls {
  readonly state: () => Promise<Answered<SkillSyncState>>;
  readonly apply: (pack?: SkillPack) => Promise<Answered<SkillSyncApplied>>;
}

export interface MachineRound {
  /** Missing when it did not say how it is. */
  readonly state?: SkillSyncState;
  readonly error: string | null;
  readonly hasChanged: boolean;
}

/** Brings one machine up to date; without `applies` it only looks. */
export async function runMachineRound(input: {
  readonly calls: MachineCalls;
  readonly applies: boolean;
  readonly readPack: (have: string | null) => Promise<Answered<SkillPack>>;
}): Promise<MachineRound> {
  const { calls, applies, readPack } = input;
  if (!applies) {
    const looked = await calls.state();
    return "value" in looked
      ? { state: looked.value, error: null, hasChanged: false }
      : { error: looked.error, hasChanged: false };
  }
  let applied = await calls.apply();
  if ("value" in applied && !applied.value.state.isHeld && applied.value.state.error === null) {
    const pack = await readPack(applied.value.state.head);
    applied = "value" in pack ? await calls.apply(pack.value) : pack;
  }
  return "value" in applied
    ? { ...applied.value, error: null }
    : { error: applied.error, hasChanged: false };
}
