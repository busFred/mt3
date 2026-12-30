import {
  atomCommandFailureMessage,
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  PluginName,
  type SkillSendCheck,
  SkillSendError,
  type SkillSendInput,
} from "@t3tools/contracts/agentFiles";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { getMessages, msg } from "gt-react";

import { randomUUID } from "~/lib/utils";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import type { EnvironmentPresentation as MachinePresentation } from "@t3tools/client-runtime/connection";
import { agentFilesEnvironment } from "~/state/agentFiles";
import { isOwnMachine, isRemoved } from "~/state/ownMachines";
import { environmentPresentations } from "~/state/presentation";

import { everywhereMachinesAtom } from "../../everywhere/everywhereStore";
import { exclusively } from "../../machines/machinesState";
import { errorOf, ownOf, progressOf } from "../sync/skillSync.logic";
import { skillSyncStore, syncMachinesAtom } from "../sync/skillSyncStore";
import { isSyncedRepository, syncSkills } from "../sync/syncRunner";
import {
  answeredSend,
  changedMachine,
  isStillUnsent,
  findSend,
  leftSend,
  type OpenSend,
  openSendsStore,
  pushedSend,
  refusedSend,
  type SendMachine,
  startedSend,
  unclearSend,
  waitingMachines,
  withoutMachines,
} from "./openSends";

const QUIET = { reportFailure: false, reportDefect: false } as const;
// The main window and the settings window take turns. A push waits for no slow machine.
const PUSH_LOCK = "t3code:skill-send";
const UPDATE_LOCK = "t3code:skill-send-machines";

const isSkillSendError = Schema.is(SkillSendError);
const isPluginName = Schema.is(PluginName);

export type SendReach = "ready" | "off" | "outdated";

/** Whether a machine can be asked to update now. */
export function reachOf(machine: MachinePresentation | undefined): SendReach {
  if (machine?.connection.phase !== "connected" || machine.serverConfig === null) return "off";
  return machine.serverConfig.environment.capabilities.skillSend === true ? "ready" : "outdated";
}
const reachNow = (environmentId: EnvironmentId) =>
  reachOf(appAtomRegistry.get(environmentPresentations.presentationsAtom).get(environmentId));

/** Machines this window is asking right now, as `marketplace\nmachine`. */
export const updatingAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("skill-sends:updating"),
);
export const updatingKey = (marketplace: string, environmentId: EnvironmentId) =>
  `${marketplace}\n${environmentId}`;

const setUpdating = (key: string, isUpdating: boolean) =>
  appAtomRegistry.update(updatingAtom, (now) => {
    const next = new Set(now);
    if (isUpdating) next.add(key);
    else next.delete(key);
    return next;
  });

const changeSend = (marketplace: string, change: (send: OpenSend) => OpenSend | null) =>
  openSendsStore.update((sends) =>
    sends.flatMap((send) => {
      if (send.marketplace !== marketplace) return [send];
      const next = change(send);
      return next === null ? [] : [next];
    }),
  );

/** Forgets a send that is over once its screen is left. */
export const leaveSend = (marketplace: string) => changeSend(marketplace, leftSend);

/** Pushes what was ticked. Returns once that is noted, so its screen can open; the rest goes on. */
export function startSend(input: {
  readonly environmentId: EnvironmentId;
  readonly check: SkillSendCheck;
  readonly send: SkillSendInput;
  readonly plugins: OpenSend["plugins"];
}): Promise<void> {
  const { environmentId, check, send, plugins } = input;
  const { marketplace } = check;
  return new Promise((onNoted) => {
    void exclusively(async () => {
      const machines = appAtomRegistry
        .get(everywhereMachinesAtom)
        .map(({ id, label }) => ({ environmentId: id, label }));
      const { folder, files } = send;
      const next = {
        id: randomUUID(),
        marketplace,
        source: environmentId,
        folder,
        host: check.host,
        files,
        plugins,
      };
      openSendsStore.update((sends) => startedSend(sends, next, machines));
      onNoted();
      const result = await runAtomCommand(
        appAtomRegistry,
        agentFilesEnvironment.send,
        { environmentId, input: send },
        QUIET,
      );
      if (result._tag === "Success") {
        changeSend(marketplace, (now) => pushedSend(now, result.value));
      } else if (!isAtomCommandOutcomeUnknown(result) && !isAtomCommandInterrupted(result)) {
        const error = atomCommandFailureMessage(result, await getMessages());
        const cause = squashAtomCommandFailure(result);
        // A commit that stays may have reached the remote all the same.
        const isUnclear = isSkillSendError(cause) && cause.failure === "commit_kept";
        changeSend(marketplace, (now) =>
          isUnclear ? unclearSend(now, error) : refusedSend(now, error),
        );
      }
    }, PUSH_LOCK).then(finishSends);
  });
}

/** Asks the repository itself how a push ended whose answer never came. */
async function findOut(marketplace: string): Promise<void> {
  const send = findSend(openSendsStore.read(), marketplace);
  if (send?.phase !== "sending" || reachNow(send.source) !== "ready") return;
  const result = await runAtomCommand(
    appAtomRegistry,
    agentFilesEnvironment.checkSend,
    { environmentId: send.source, input: { folder: send.folder } },
    QUIET,
  );
  if (result._tag === "Failure") {
    if (!isSkillSendError(squashAtomCommandFailure(result))) return;
    const error = atomCommandFailureMessage(result, await getMessages());
    changeSend(marketplace, (now) => ({ ...now, error }));
    return;
  }
  const m = await getMessages();
  changeSend(marketplace, (now) =>
    isStillUnsent(now, result.value)
      ? unclearSend(
          now,
          m(msg`T3 Code closed while it was sending. Your files are still there. Send again.`),
        )
      : pushedSend(now, { host: now.host, plugins: now.plugins }),
  );
}

async function updateOn(send: OpenSend, environmentId: EnvironmentId): Promise<void> {
  const { marketplace } = send;
  const [first, ...others] =
    send.machines.find((machine) => machine.environmentId === environmentId)?.plugins ?? [];
  if (first === undefined || !isPluginName(marketplace)) return;
  const key = updatingKey(marketplace, environmentId);
  setUpdating(key, true);
  const result = await runAtomCommand(
    appAtomRegistry,
    agentFilesEnvironment.updatePlugins,
    { environmentId, input: { marketplace, plugins: [first, ...others] } },
    QUIET,
  );
  if (result._tag === "Success") {
    changeSend(marketplace, (now) => answeredSend(now, send, environmentId, result.value));
  } else if (
    !isAtomCommandOutcomeUnknown(result) &&
    !isAtomCommandInterrupted(result) &&
    reachNow(environmentId) === "ready"
  ) {
    const detail = atomCommandFailureMessage(result, await getMessages());
    changeSend(marketplace, (now) => answeredSend(now, send, environmentId, detail));
  }
  setUpdating(key, false);
}

/**
 * Machines whose agents have links get everything through these. Notes how that went on each, and
 * returns those where an agent has a plugin of its own, which is still to be updated.
 */
async function syncOn(
  marketplace: string,
  machines: ReadonlyArray<SendMachine>,
): Promise<ReadonlyArray<SendMachine>> {
  await syncSkills({ asksNow: true });
  const memory = skillSyncStore.read();
  const m = await getMessages();
  return machines.filter(({ environmentId, label }) => {
    const machine = { id: environmentId, label };
    const progress = progressOf(memory, machine);
    const detail =
      memory.error ??
      errorOf(memory, machine) ??
      (progress === "stopped" ? m(msg`Something there needs you. See the Skills page.`) : null);
    if (detail === null && progress === "open") return false;
    if (detail === null && ownOf(memory, [machine]).length > 0) return true;
    const state = detail === null ? "done" : "failed";
    changeSend(marketplace, (now) => changedMachine(now, environmentId, { state, detail }));
    return false;
  });
}

let nextPass: Promise<void> | null = null;

/** Goes on with every open send as far as the connected machines allow. One pass waits at most. */
export function finishSends(): Promise<void> {
  nextPass ??= exclusively(async () => {
    nextPass = null;
    for (const { marketplace } of openSendsStore.read()) {
      changeSend(marketplace, (send) => withoutMachines(send, (id) => isRemoved(id)));
      if (findSend(openSendsStore.read(), marketplace)?.phase === "sending") {
        await exclusively(() => findOut(marketplace), PUSH_LOCK);
      }
      const send = findSend(openSendsStore.read(), marketplace);
      if (send === undefined) continue;
      const ready = waitingMachines(send)
        .filter(({ environmentId }) => isOwnMachine(environmentId))
        .filter(({ environmentId }) => reachNow(environmentId) === "ready");
      const isSynced =
        ready.length > 0 &&
        (await isSyncedRepository({ environmentId: send.source, folder: send.folder }));
      const inSync = appAtomRegistry.get(syncMachinesAtom).ready.map(({ id }) => id);
      const synced = isSynced
        ? ready.filter(({ environmentId }) => inSync.includes(environmentId))
        : [];
      const others = ready.filter((machine) => !synced.includes(machine));
      if (synced.length > 0) others.push(...(await syncOn(marketplace, synced)));
      await Promise.all(others.map(({ environmentId }) => updateOn(send, environmentId)));
    }
  }, UPDATE_LOCK);
  return nextPass;
}

export function tryAgain(marketplace: string, environmentId: EnvironmentId): void {
  changeSend(marketplace, (send) => changedMachine(send, environmentId, { state: "waiting" }));
  void finishSends();
}

/** Leaves the machines as they are that were not reached. */
export function stopWaiting(marketplace: string): void {
  changeSend(marketplace, () => null);
}
