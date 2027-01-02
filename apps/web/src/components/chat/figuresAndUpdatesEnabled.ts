import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { serverEnvironment } from "../../state/server";

// Its own atom, so that a push of provider status does not draw every reply again.
export const figuresAndUpdatesEnabledAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make(
    (get) =>
      get(serverEnvironment.configValueAtom(environmentId))?.settings.figuresAndUpdatesEnabled ===
      true,
  ).pipe(Atom.withLabel("figures-and-updates-enabled")),
);

/** Whether this machine's settings have figures drawn and pages kept; its agents are told by the same one. */
export const useFiguresAndUpdatesEnabled = (environmentId: EnvironmentId | null) =>
  useAtomValue(figuresAndUpdatesEnabledAtom(environmentId));
