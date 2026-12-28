import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { isDesktopLocalConnectionTarget } from "../../connection/desktopLocal";
import { isElectron } from "../../env";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { desktopUpdateStateAtom } from "../../state/desktopUpdate";
import { environmentPresentations, mcpFailuresByEnvironmentAtom } from "../../state/presentation";
import { providerUpdateCheckFailedAtom } from "../ProviderUpdatesAction";
import { endMatter, endOffline } from "./noticeStore";
import { NOTHING_WATCHED, type OfflineNotice, stepOfflineWatch } from "./offlineMachines.logic";

/** A timer this late means that the computer slept. In a hidden window one can be a minute late. */
const SLEPT_MS = 90_000;

const NO_NOTICES: ReadonlyArray<OfflineNotice> = [];
export const offlineNoticesAtom = Atom.make(NO_NOTICES).pipe(
  Atom.keepAlive,
  Atom.withLabel("offline-machine-notices"),
);

/** The machines the user wants connected, unless they wait for the user to let this one in. */
const watchedMachinesAtom = Atom.make((get) =>
  [...get(environmentPresentations.presentationsAtom)].flatMap(
    ([environmentId, { entry, connection }]) => {
      const waitsForUser =
        connection.awaitingApproval === true ||
        connection.signInMissing === true ||
        connection.phase === "unsupported";
      return entry.enabled === false || waitsForUser
        ? []
        : [
            {
              environmentId,
              label: entry.target.label,
              isConnected: connection.phase === "connected",
              isThisComputer:
                isDesktopLocalConnectionTarget(entry.target) ||
                (isElectron && entry.target._tag === "PrimaryConnectionTarget"),
            },
          ];
    },
  ),
).pipe(Atom.withLabel("offline-watched-machines"));

function watchOfflineMachines() {
  let watch = NOTHING_WATCHED;
  let connected: ReadonlySet<EnvironmentId> = new Set();
  let timer = 0;
  let nextAt: number | null = null;
  const step = (hasWoken: boolean) => {
    const now = Date.now();
    const machines = appAtomRegistry.get(watchedMachinesAtom);
    const next = stepOfflineWatch(watch, {
      machines: machines.filter(({ isThisComputer }) => !isThisComputer),
      hasNetwork: navigator.onLine,
      justWoke: hasWoken || (nextAt !== null && now - nextAt > SLEPT_MS),
      now,
    });
    watch = next.watch;
    const wereConnected = connected;
    connected = new Set(
      machines.flatMap(({ environmentId, isConnected }) => (isConnected ? [environmentId] : [])),
    );
    for (const { environmentId, label } of machines)
      if (connected.has(environmentId) && !wereConnected.has(environmentId))
        endOffline(
          environmentId,
          label,
          next.back.some((machine) => machine.environmentId === environmentId),
        );
    appAtomRegistry.set(offlineNoticesAtom, next.notices.length === 0 ? NO_NOTICES : next.notices);
    nextAt = next.nextAt;
    window.clearTimeout(timer);
    if (nextAt !== null)
      timer = window.setTimeout(() => step(false), Math.max(0, nextAt - Date.now()));
  };
  const look = () => step(false);
  appAtomRegistry.subscribe(watchedMachinesAtom, look, { immediate: true });
  window.addEventListener("online", look);
  window.addEventListener("offline", look);
  window.desktopBridge?.onSystemResume?.(() => step(true));
}

/** Lets a dismissed notice return once its matter was over in between. */
export function startNoticeWatch() {
  watchOfflineMachines();
  let failing = appAtomRegistry.get(mcpFailuresByEnvironmentAtom);
  appAtomRegistry.subscribe(mcpFailuresByEnvironmentAtom, (next) => {
    const presentations = appAtomRegistry.get(environmentPresentations.presentationsAtom);
    for (const { environmentId } of failing)
      if (
        !next.some((entry) => entry.environmentId === environmentId) &&
        presentations.get(environmentId)?.connection.phase === "connected"
      )
        endMatter(`tools:${environmentId}`);
    failing = next;
  });
  appAtomRegistry.subscribe(desktopUpdateStateAtom, (result) => {
    const status = AsyncResult.getOrElse(result, () => null)?.status;
    if (status === "up-to-date" || status === "available") endMatter("check:app");
  });
  appAtomRegistry.subscribe(providerUpdateCheckFailedAtom, (hasFailed) => {
    if (!hasFailed) endMatter("check:agents");
  });
}
