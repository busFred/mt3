import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { MACHINE_TERMINALS_THREAD_ID } from "@t3tools/contracts/terminal";

import { isListTabs } from "./listTabs";

/** Where a machine keeps the terminals that belong to no chat. */
export const machineTerminalsRef = (environmentId: EnvironmentId): ScopedThreadRef =>
  scopeThreadRef(environmentId, MACHINE_TERMINALS_THREAD_ID);

/** Whether this names a machine's own terminals. No thread is there to load, open or wait for. */
export const isMachineTerminals = (ref: ScopedThreadRef | null | undefined): boolean =>
  ref?.threadId === MACHINE_TERMINALS_THREAD_ID;

/** Whether a tool with this ref belongs to no thread. */
export const hasNoThread = (ref: ScopedThreadRef | null | undefined): boolean =>
  isMachineTerminals(ref) || isListTabs(ref);
