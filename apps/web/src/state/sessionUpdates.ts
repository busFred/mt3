import { createSessionUpdateEnvironmentAtoms } from "@t3tools/client-runtime/state/session-updates";

import { connectionAtomRuntime } from "../connection/runtime";

export const sessionUpdateEnvironment = createSessionUpdateEnvironmentAtoms(connectionAtomRuntime);
