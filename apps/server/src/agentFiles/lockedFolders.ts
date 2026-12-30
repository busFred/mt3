// oxlint-disable effecttsgo/node-builtin-import -- waits inside plain async code
import * as NodeTimersPromises from "node:timers/promises";

const LOCKED = new Set(["EBUSY", "EPERM", "EACCES"]);
const LOCKED_TRIES = 20;

export const isLocked = (cause: unknown) =>
  LOCKED.has((cause as NodeJS.ErrnoException | undefined)?.code ?? "");

/** Windows refuses to move a folder while a program has a file of it open. */
export async function whenUnlocked<A>(run: () => Promise<A>): Promise<A> {
  for (let tries = 1; ; tries += 1) {
    try {
      return await run();
    } catch (cause) {
      if (tries >= LOCKED_TRIES || !isLocked(cause)) throw cause;
      await NodeTimersPromises.setTimeout(100);
    }
  }
}
