import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { serverEnvironment } from "../../state/server";

// Its own atom, so that a push of provider status does not draw every reply again.
const pseudocodeEnabledAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make(
    (get) =>
      get(serverEnvironment.configValueAtom(environmentId))?.settings.pseudocodeEnabled === true,
  ).pipe(Atom.withLabel("pseudocode-enabled")),
);

/** Whether this machine's settings have pseudocode drawn; its agents are told by the same one. */
export const usePseudocodeEnabled = (environmentId: EnvironmentId | null) =>
  useAtomValue(pseudocodeEnabledAtom(environmentId));
