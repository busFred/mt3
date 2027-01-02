import type { BeadsBookId, BeadsVersions } from "@t3tools/contracts/beads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type BookRecord, takesPart } from "@t3tools/shared/beadsBooks";
import { compareSemverVersions } from "@t3tools/shared/semver";

import type { BeadsMachine } from "./beadsData";

export type VersionsByMachine = ReadonlyMap<EnvironmentId, BeadsVersions>;

/** What an update would do, by what each machine says right now. */
export interface UpdatePlan {
  /** The newest version any machine has or heard of; null while none did. */
  readonly version: string | null;
  /** They have an older one, which mt3 replaces. */
  readonly outdated: ReadonlyArray<BeadsMachine>;
  /** They have an older one that another installer owns. */
  readonly owned: ReadonlyArray<BeadsMachine>;
  /** They cannot be asked and share notes, which bd keeps from them until they are updated. */
  readonly away: ReadonlyArray<BeadsMachine>;
  readonly changesStorage: boolean;
  /** Books that the version on one of these machines refuses until they are changed. */
  readonly toChange: ReadonlySet<BeadsBookId>;
}

export function updatePlan(
  machines: ReadonlyArray<BeadsMachine>,
  versions: VersionsByMachine,
  books: ReadonlyArray<BookRecord>,
): UpdatePlan {
  const known = machines.flatMap(({ id, overview }) => [
    ...(overview?.bd ? [overview.bd.version] : []),
    ...(versions.get(id)?.newest ? [versions.get(id)!.newest!.version] : []),
  ]);
  const version = known.toSorted(compareSemverVersions).at(-1) ?? null;
  const older = machines.filter(
    ({ state, overview }) =>
      state === "on" &&
      overview?.bd &&
      version !== null &&
      compareSemverVersions(overview.bd.version, version) < 0,
  );
  // Its server names the version that is there as the newest it can have.
  const isOwned = ({ id, overview }: BeadsMachine) =>
    versions.get(id)?.newest?.version === overview?.bd?.version;
  const shared = books.filter(({ place, gone }) => place.kind !== "machine" && gone === null);
  return {
    version,
    outdated: older.filter((machine) => !isOwned(machine)),
    owned: older.filter(isOwned),
    away: machines.filter(
      ({ id, state }) => state !== "on" && shared.some((book) => takesPart(book, id)),
    ),
    changesStorage: older.some(({ id }) => versions.get(id)?.newest?.changesStorage === true),
    toChange: new Set([...versions.values()].flatMap(({ toChange }) => toChange)),
  };
}

/** Installs bd on one machine that has none, and touches no other machine and no notes. */
export const installPlan = (
  plan: UpdatePlan,
  machine: BeadsMachine,
  version: string,
): UpdatePlan => ({
  ...plan,
  version,
  outdated: [machine],
  owned: [],
  changesStorage: false,
  toChange: new Set(),
});

/** What `runUpdate` is told to carry out a plan. */
export function updateInput(
  plan: UpdatePlan,
  machines: ReadonlyArray<BeadsMachine>,
  versions: VersionsByMachine,
  only?: "books",
): Omit<UpdateInput, "books"> {
  const idsOf = (some: ReadonlyArray<BeadsMachine>) => some.map(({ id }) => id);
  const ready = machines.filter(
    ({ id, state }) => state === "on" && (versions.get(id)?.toChange.length ?? 0) > 0,
  );
  return {
    version: plan.version,
    outdated: only === "books" ? [] : idsOf(plan.outdated),
    owned: only === "books" ? [] : idsOf(plan.owned),
    ready: idsOf(ready.filter((machine) => !plan.outdated.includes(machine))),
    changesStorage: plan.changesStorage || plan.toChange.size > 0,
  };
}

/** Said when it did not work. */
export interface Trouble {
  readonly problem: string;
}

export interface UpdateCalls {
  readonly ask: (machine: EnvironmentId) => Promise<BeadsVersions | Trouble>;
  readonly install: (machine: EnvironmentId, version: string) => Promise<Trouble | null>;
  readonly change: (machine: EnvironmentId, book: BeadsBookId) => Promise<Trouble | null>;
  /** Lets some time go by. False once the user gave up. */
  readonly wait: () => Promise<boolean>;
}

interface UpdateInput {
  readonly version: string | null;
  readonly outdated: ReadonlyArray<EnvironmentId>;
  /** Asked first, as they only say what to run instead, before anything changed elsewhere. */
  readonly owned: ReadonlyArray<EnvironmentId>;
  /** Those with the new version already, whose books may still need the change. */
  readonly ready: ReadonlyArray<EnvironmentId>;
  readonly changesStorage: boolean;
  readonly books: ReadonlyArray<BookRecord>;
}

const isTrouble = (answer: BeadsVersions | Trouble): answer is Trouble => "problem" in answer;

/** True once no turn runs on any of them, false when the user gave up. */
async function untilIdle(
  calls: UpdateCalls,
  machines: ReadonlyArray<EnvironmentId>,
): Promise<boolean | Trouble> {
  for (;;) {
    const answers = await Promise.all(machines.map(calls.ask));
    const trouble = answers.find(isTrouble);
    if (trouble) return trouble;
    if (answers.every((answer) => isTrouble(answer) || answer.runningTurns === 0)) return true;
    if (!(await calls.wait())) return false;
  }
}

/** Null when it is done. */
async function installWhenIdle(
  calls: UpdateCalls,
  machine: EnvironmentId,
  version: string,
): Promise<Trouble | "gaveUp" | null> {
  for (;;) {
    const isIdle = await untilIdle(calls, [machine]);
    if (isIdle !== true) return isIdle || "gaveUp";
    const trouble = await calls.install(machine, version);
    if (trouble === null) return null;
    // A turn may have begun since, and then the machine refuses.
    const now = await calls.ask(machine);
    if (isTrouble(now) || now.runningTurns === 0) return trouble;
  }
}

/**
 * Brings bd to `version` on these machines and changes the storage of books that need it.
 *
 * With a change of storage one machine is finished before the next begins: the notes of a repository
 * are changed and sent by the first, and every other fetches them with its old bd, the only one that
 * can still add what it never sent. Books on a server come last, for all machines at once.
 */
export async function runUpdate(
  calls: UpdateCalls,
  input: UpdateInput,
): Promise<ReadonlyArray<Trouble>> {
  const { version, outdated, owned, ready, changesStorage } = input;
  const ownedTroubles =
    version === null
      ? []
      : (await Promise.all(owned.map((machine) => calls.install(machine, version)))).filter(
          (trouble) => trouble !== null,
        );
  if (!changesStorage) {
    const troubles = await Promise.all(
      outdated.map((machine) =>
        version === null ? null : installWhenIdle(calls, machine, version),
      ),
    );
    return [
      ...ownedTroubles,
      ...troubles.filter((trouble) => trouble !== null && trouble !== "gaveUp"),
    ];
  }
  if (ownedTroubles.length > 0) return ownedTroubles;

  const all = [...ready, ...outdated];
  const isIdle = await untilIdle(calls, all);
  if (isIdle !== true) return isIdle ? [isIdle] : [];
  const placeOf = new Map(input.books.map(({ id, place }) => [id, place.kind]));
  const onServers = new Map<BeadsBookId, EnvironmentId>();
  for (const machine of all) {
    if (version !== null && outdated.includes(machine)) {
      const trouble = await installWhenIdle(calls, machine, version);
      if (trouble === "gaveUp") return [];
      if (trouble !== null) return [trouble];
    }
    const now = await calls.ask(machine);
    if (isTrouble(now)) return [now];
    for (const book of now.toChange) {
      if (placeOf.get(book) === "server") {
        if (!onServers.has(book)) onServers.set(book, machine);
        continue;
      }
      const trouble = await calls.change(machine, book);
      if (trouble !== null) return [trouble];
    }
  }
  for (const [book, machine] of onServers) {
    const trouble = await calls.change(machine, book);
    if (trouble !== null) return [trouble];
  }
  return [];
}
