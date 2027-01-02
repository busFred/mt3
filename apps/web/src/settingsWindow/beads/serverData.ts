import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  atomCommandFailureMessage,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import type { BeadsServer, BeadsServerState } from "@t3tools/contracts/beads";
import { beadsEntryKey } from "@t3tools/contracts/everywhereSettings";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { useMessages } from "gt-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "~/connection/runtime";
import { serverEnvironment } from "~/state/server";

import type { BeadsMachine } from "./beadsData";

/** What the keeper says of a server, asked while it is on show. */
const serverStateQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:beads:server",
  tag: WS_METHODS.beadsServerState,
  // The keeper cannot answer before the entry of a new server reached it.
  refreshTrigger: ({ environmentId, input }) =>
    Atom.map(
      serverEnvironment.configValueAtom(environmentId),
      (config) => config?.settings.everywhere[beadsEntryKey(input)]?.setAt ?? null,
    ),
  refreshIntervalMs: 30_000,
  idleTtlMs: 5_000,
});
const notAskedAtom = Atom.make(AsyncResult.initial()).pipe(Atom.withLabel("beads:not-asked"));

export type ServerSays =
  | { readonly kind: "running"; readonly state: BeadsServerState }
  | { readonly kind: "asking" }
  /** mt3 has no main key of it. */
  | { readonly kind: "byHand"; readonly problem: string; readonly state: BeadsServerState }
  /** Without a state when the keeper itself did not answer. */
  | {
      readonly kind: "trouble";
      readonly problem: string;
      readonly state: BeadsServerState | null;
    }
  | { readonly kind: "keeperOff" }
  | { readonly kind: "keeperTooOld" }
  /** The machine with its main key is none of the user's any more. */
  | { readonly kind: "keeperGone" };

/** How a server is, by the word of its keeper. */
export function useServerSays(
  serverId: string,
  server: BeadsServer,
  machines: ReadonlyArray<BeadsMachine>,
  /** Without, only its keeper is looked at: counting and sizes are work for the keeper. */
  isAsked = true,
) {
  const m = useMessages();
  const keeper = machines.find(({ id }) => id === server.keeper) ?? null;
  const query = serverStateQuery({ environmentId: server.keeper, input: { serverId } });
  const answer = useAtomValue(isAsked && keeper?.state === "on" ? query : notAskedAtom);
  const refresh = useAtomRefresh(query);
  const says = ((): ServerSays => {
    if (keeper === null) return { kind: "keeperGone" };
    if (keeper.state !== "on") {
      return { kind: keeper.state === "off" ? "keeperOff" : "keeperTooOld" };
    }
    if (AsyncResult.isInitial(answer)) return { kind: "asking" };
    if (AsyncResult.isFailure(answer)) {
      return { kind: "trouble", problem: atomCommandFailureMessage(answer, m), state: null };
    }
    const state: BeadsServerState = answer.value;
    if (state.problem === null) return { kind: "running", state };
    const { kind, message } = state.problem;
    return { kind: kind === "noMainKey" ? "byHand" : "trouble", problem: message, state };
  })();
  return { says, keeper, refresh };
}
