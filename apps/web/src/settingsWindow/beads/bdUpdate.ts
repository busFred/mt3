import {
  atomCommandFailureMessage,
  createEnvironmentRpcQueryAtomFamily,
  runAtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import type { BeadsBookId, BeadsStep, BeadsVersions } from "@t3tools/contracts/beads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import type { useMessages } from "gt-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "~/connection/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { beadsEnvironment } from "~/state/beads";

import {
  runUpdate,
  type Trouble,
  type UpdateCalls,
  type UpdatePlan,
  type VersionsByMachine,
} from "./bdUpdate.logic";
import type { BeadsMachine } from "./beadsData";

type Messages = ReturnType<typeof useMessages>;
const ASK_AGAIN_MS = 10_000;

const installedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const overview = get(beadsEnvironment.overview({ environmentId, input: {} }));
    return AsyncResult.getOrElse(overview, () => null)?.bd?.version ?? null;
  }).pipe(Atom.withLabel(`beads:installed:${environmentId}`)),
);
const versionsQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:beads:versions",
  tag: WS_METHODS.beadsVersions,
  refreshTrigger: ({ environmentId }) => installedAtom(environmentId),
  idleTtlMs: 5_000,
});
const versionsOf = (environmentId: EnvironmentId) =>
  versionsQuery({ environmentId, input: { look: false } });

/** What these machines say of their `bd`, by their ids in lines. */
export const bdAnswersAtom = Atom.family((ids: string) =>
  Atom.make(
    (get) =>
      new Map(
        (ids === "" ? [] : (ids.split("\n") as EnvironmentId[])).map(
          (id) => [id, get(versionsOf(id))] as const,
        ),
      ),
  ).pipe(Atom.withLabel(`beads:bd-answers:${ids}`)),
);
export const answered = (answers: Atom.Type<ReturnType<typeof bdAnswersAtom>>): VersionsByMachine =>
  new Map(
    [...answers].flatMap(([id, answer]) =>
      AsyncResult.isSuccess(answer) ? [[id, answer.value] as const] : [],
    ),
  );

interface BdUpdate {
  readonly steps: ReadonlyMap<EnvironmentId, BeadsStep>;
  /** That run on each machine it waits for. */
  readonly turns: ReadonlyMap<EnvironmentId, number>;
  readonly isWaiting: boolean;
}
/** Goes on while the user looks at another page. Null when nothing runs. */
export const bdUpdateAtom = Atom.make<BdUpdate | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("beads:bd-update"),
);

const QUIET = { reportFailure: false } as const;
/** One for each machine that is waited for. */
const waiting = new Set<() => void>();
let isGivenUp = false;
export const giveUpWaiting = () => {
  isGivenUp = true;
  for (const wake of waiting) wake();
};

/** Asks a machine now, never for what it said before; `look` has it ask for the newest version. */
async function askVersions(
  { id, label }: BeadsMachine,
  look: boolean,
  m: Messages,
): Promise<BeadsVersions | Trouble> {
  const command = beadsEnvironment.versions;
  const input = { environmentId: id, input: { look } };
  const result = await runAtomCommand(appAtomRegistry, command, input, QUIET);
  return result._tag === "Success"
    ? result.value
    : { problem: `${label}: ${atomCommandFailureMessage(result, m)}` };
}

export function showAnew(machines: ReadonlyArray<BeadsMachine>): void {
  for (const { id, state } of machines) {
    if (state === "on") appAtomRegistry.refresh(versionsOf(id));
  }
}

/** Has every machine ask for the newest version now. */
export async function lookNow(machines: ReadonlyArray<BeadsMachine>, m: Messages) {
  const answers = await Promise.all(machines.map((machine) => askVersions(machine, true, m)));
  showAnew(machines);
  return answers;
}

/** Updates what the plan names, or changes only the books that need it. */
export async function startUpdate(
  {
    machines,
    plan,
    versions,
    books,
    copy,
    only,
  }: {
    readonly machines: ReadonlyArray<BeadsMachine>;
    readonly plan: UpdatePlan;
    readonly versions: VersionsByMachine;
    readonly books: ReadonlyArray<BookRecord>;
    readonly copy: boolean;
    readonly only?: "books";
  },
  m: Messages,
): Promise<ReadonlyArray<string>> {
  if (appAtomRegistry.get(bdUpdateAtom) !== null) return [];
  const byId = new Map(machines.map((machine) => [machine.id, machine]));
  const onDisk = new Set(books.flatMap(({ id, place }) => (place.kind === "server" ? [] : [id])));
  isGivenUp = false;
  let run: BdUpdate = { steps: new Map(), turns: new Map(), isWaiting: false };
  const tell = (change: Partial<BdUpdate>) => {
    run = { ...run, ...change };
    appAtomRegistry.set(bdUpdateAtom, run);
  };
  const note = (id: EnvironmentId, step: BeadsStep | null) => {
    const steps = new Map(run.steps);
    if (step === null) steps.delete(id);
    else steps.set(id, step);
    tell({ steps });
  };
  const troubleAt = (
    id: EnvironmentId,
    result: Parameters<typeof atomCommandFailureMessage>[0],
  ) => ({ problem: `${byId.get(id)?.label ?? id}: ${atomCommandFailureMessage(result, m)}` });

  const calls: UpdateCalls = {
    ask: async (id) => {
      const answer = await askVersions(byId.get(id)!, false, m);
      if (!("problem" in answer)) tell({ turns: new Map(run.turns).set(id, answer.runningTurns) });
      return answer;
    },
    install: async (id, version) => {
      const input = { request: { version }, onStep: (step: BeadsStep) => note(id, step) };
      const command = beadsEnvironment.install;
      const result = await runAtomCommand(
        appAtomRegistry,
        command,
        { environmentId: id, input },
        QUIET,
      );
      note(id, null);
      return result._tag === "Success" ? null : troubleAt(id, result);
    },
    change: async (id, bookId: BeadsBookId) => {
      const request = { bookId, copy: copy && onDisk.has(bookId) };
      const input = { request, onStep: (step: BeadsStep) => note(id, step) };
      const command = beadsEnvironment.changeStorage;
      const result = await runAtomCommand(
        appAtomRegistry,
        command,
        { environmentId: id, input },
        QUIET,
      );
      note(id, null);
      return result._tag === "Success" ? null : troubleAt(id, result);
    },
    wait: async () => {
      if (!isGivenUp) {
        await new Promise<void>((done) => {
          const wake = () => {
            clearTimeout(timer);
            waiting.delete(wake);
            tell({ isWaiting: waiting.size > 0 });
            done();
          };
          const timer = setTimeout(wake, ASK_AGAIN_MS);
          waiting.add(wake);
          tell({ isWaiting: true });
        });
      }
      return !isGivenUp;
    },
  };

  tell({});
  try {
    const idsOf = (some: ReadonlyArray<BeadsMachine>) => some.map(({ id }) => id);
    const ready = machines.filter(
      ({ id, state }) => state === "on" && (versions.get(id)?.toChange.length ?? 0) > 0,
    );
    const troubles = await runUpdate(calls, {
      version: plan.version,
      outdated: only === "books" ? [] : idsOf(plan.outdated),
      owned: only === "books" ? [] : idsOf(plan.owned),
      ready: idsOf(ready.filter((machine) => !plan.outdated.includes(machine))),
      changesStorage: plan.changesStorage || plan.toChange.size > 0,
      books,
    });
    return troubles.map(({ problem }) => problem);
  } finally {
    appAtomRegistry.set(bdUpdateAtom, null);
    showAnew(machines);
  }
}
