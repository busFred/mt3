import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";

import { environmentCatalog } from "../../connection/catalog";
import { restoreTakenTimes } from "./draftTakenTimes";

/** Changes with every new connection, also when a cut was too short to show. */
const connectionsAtom = Atom.make((get) =>
  JSON.stringify(
    [...get(environmentCatalog.catalogValueAtom).entries.keys()].flatMap((environmentId) => {
      const state = Option.getOrNull(
        AsyncResult.value(get(environmentCatalog.stateAtom(environmentId))),
      );
      return state?.phase === "connected" ? [[environmentId, state.generation] as const] : [];
    }),
  ),
).pipe(Atom.withLabel("web-draft-times-connections"));

/** Gives timed drafts their time back when opening them was cut off. */
export function DraftTimesCoordinator() {
  const connections = useAtomValue(connectionsAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- machines connect on their own, also for sessions that are not on screen
  useEffect(() => {
    const connected = JSON.parse(connections) as ReadonlyArray<readonly [string, number]>;
    void restoreTakenTimes(new Set(connected.map(([environmentId]) => environmentId)));
  }, [connections]);
  return null;
}
