import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

const OFFLINE_NOTICE_DELAY_MS = 120_000;
/** Machines lost this close to one another went at once, so the cause is here and not there. */
const AT_ONCE_MS = 60_000;

export interface WatchedMachine {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly isConnected: boolean;
}

interface Absence {
  readonly machine: WatchedMachine;
  readonly since: number;
  /** Later than `since` when this computer lost its network or slept in between. */
  readonly waitFrom: number;
  readonly wasShown: boolean;
}

export interface OfflineWatch {
  /** Machines that were connected at some time in this run. */
  readonly known: ReadonlySet<EnvironmentId>;
  readonly absences: ReadonlyMap<EnvironmentId, Absence>;
  readonly hasNetwork: boolean;
}

/** One machine that is away, or all of them at once. */
export interface OfflineNotice {
  readonly machines: ReadonlyArray<WatchedMachine>;
  readonly since: number;
}

export const NOTHING_WATCHED: OfflineWatch = {
  known: new Set(),
  absences: new Map(),
  hasNetwork: true,
};

/**
 * The offline notices of this moment. A machine that is missing from `machines` was removed or
 * disconnected by the user, so it is forgotten.
 */
export function stepOfflineWatch(
  watch: OfflineWatch,
  input: {
    readonly machines: ReadonlyArray<WatchedMachine>;
    readonly hasNetwork: boolean;
    readonly justWoke: boolean;
    readonly now: number;
  },
) {
  const { hasNetwork, now } = input;
  const waitsAgain = input.justWoke || (hasNetwork && !watch.hasNetwork);
  const known = new Set<EnvironmentId>();
  const away: Array<Absence> = [];
  const back: Array<WatchedMachine> = [];
  for (const machine of input.machines) {
    const { environmentId } = machine;
    const absence = watch.absences.get(environmentId);
    if (!machine.isConnected && !watch.known.has(environmentId)) continue;
    known.add(environmentId);
    if (!machine.isConnected) {
      away.push({
        machine,
        since: absence?.since ?? now,
        waitFrom: absence === undefined || waitsAgain ? now : absence.waitFrom,
        wasShown: absence?.wasShown ?? false,
      });
    } else if (absence?.wasShown) back.push(machine);
  }

  const lostAt = away.map(({ since }) => since);
  const areAllAway =
    away.length > 1 &&
    away.length === known.size &&
    (!hasNetwork || Math.max(...lostAt) - Math.min(...lostAt) <= AT_ONCE_MS);
  const isDue = ({ waitFrom }: Absence) => now - waitFrom >= OFFLINE_NOTICE_DELAY_MS;
  const shown = areAllAway ? (away.every(isDue) ? away : []) : hasNetwork ? away.filter(isDue) : [];
  const notices: ReadonlyArray<OfflineNotice> =
    areAllAway && shown.length > 0
      ? [{ machines: shown.map(({ machine }) => machine), since: Math.max(...lostAt) }]
      : shown.map(({ machine, since }) => ({ machines: [machine], since }));
  const waits = away.filter((absence) => !isDue(absence)).map(({ waitFrom }) => waitFrom);

  return {
    watch: {
      known,
      absences: new Map(
        away.map((absence) => [
          absence.machine.environmentId,
          { ...absence, wasShown: absence.wasShown || shown.includes(absence) },
        ]),
      ),
      hasNetwork,
    } satisfies OfflineWatch,
    notices,
    back,
    nextAt: waits.length === 0 ? null : Math.min(...waits) + OFFLINE_NOTICE_DELAY_MS,
  };
}
