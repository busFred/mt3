import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { isRunningThread } from "~/hostedServers";
import { serverEnvironment } from "~/state/server";
import { environmentShell } from "~/state/shell";
import type { MachineWork } from "./updateEverything.logic";

/** The running threads of each machine, hidden ones too, and the agent programs they use. */
export const machineWorkAtom = Atom.family((environmentIds: string) =>
  Atom.make(
    (get): ReadonlyMap<EnvironmentId, MachineWork> =>
      new Map(
        (environmentIds === "" ? [] : (environmentIds.split("\n") as EnvironmentId[])).map(
          (environmentId) => {
            const { snapshot } = get(environmentShell.stateValueAtom(environmentId));
            if (Option.isNone(snapshot)) return [environmentId, null];
            const running = snapshot.value.threads.filter(isRunningThread);
            const providers =
              get(serverEnvironment.configValueAtom(environmentId))?.providers ?? [];
            const drivers = running.flatMap(
              (thread) =>
                providers.find(({ instanceId }) => instanceId === thread.modelSelection.instanceId)
                  ?.driver ?? [],
            );
            return [environmentId, { running: running.length, drivers: new Set<string>(drivers) }];
          },
        ),
      ),
  ).pipe(Atom.withLabel(`update-window-work:${environmentIds}`)),
);
