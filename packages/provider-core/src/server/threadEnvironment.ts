import type { ThreadId } from "@t3tools/contracts/baseSchemas";

/**
 * What every process an agent starts gets from its thread. `bd` signs notes with `BEADS_ACTOR`. The
 * id, as a session's name changes and two can have the same.
 */
export const threadEnvironment = (threadId: ThreadId) => ({
  /** `PortScanner.AGENT_THREAD_ENV`, which this package cannot reach. */
  T3CODE_THREAD_ID: threadId,
  BEADS_ACTOR: threadId,
});

/** Their commands run in a process that is not the thread's own, so its text has to name it. */
export const lacksThreadEnvironment = (driver: string): boolean =>
  driver === "cursor" || driver === "opencode";
