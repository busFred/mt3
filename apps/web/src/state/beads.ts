import { createBeadsEnvironmentAtoms } from "@t3tools/client-runtime/state/beads";

import { connectionAtomRuntime } from "../connection/runtime";

/** The notes of agents on one machine; needs the `beads` capability. */
export const beadsEnvironment = createBeadsEnvironmentAtoms(connectionAtomRuntime);
