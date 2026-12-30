import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts/rpc";

import { connectionAtomRuntime } from "../connection/runtime";

/** The same plugins for every agent on every machine; needs the `skillSync` capability. */
export const skillSyncEnvironment = {
  skills: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:skill-sync:skills",
    tag: WS_METHODS.agentFilesSkills,
  }),
  source: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:skill-sync:source",
    tag: WS_METHODS.skillSyncSource,
  }),
  pack: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:skill-sync:pack",
    tag: WS_METHODS.skillSyncPack,
  }),
  state: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:skill-sync:state",
    tag: WS_METHODS.skillSyncState,
  }),
  apply: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:skill-sync:apply",
    tag: WS_METHODS.skillSyncApply,
  }),
  answer: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:skill-sync:answer",
    tag: WS_METHODS.skillSyncAnswer,
  }),
};
