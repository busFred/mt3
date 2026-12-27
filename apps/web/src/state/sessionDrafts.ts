import { createSessionDraftEnvironmentAtoms } from "@t3tools/client-runtime/state/session-drafts";

import { connectionAtomRuntime } from "../connection/runtime";

export const sessionDraftEnvironment = createSessionDraftEnvironmentAtoms(connectionAtomRuntime);
