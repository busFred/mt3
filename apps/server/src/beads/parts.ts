/** What the parts of this feature share. */
import { BeadsError, type BeadsStep } from "@t3tools/contracts/beads";
import * as Effect from "effect/Effect";

/** How a long action says what it does right now. */
export type Report = (step: BeadsStep) => Effect.Effect<void>;

/** Stands where a later part of the feature goes. */
export const notBuilt = Effect.fn("beads.notBuilt")(function* () {
  return yield* new BeadsError({ failure: "not_built", message: "This part is not built yet." });
});

/** For every `bd init`. */
export const INIT_FLAGS = [
  // Git sees none of it, and nothing of the project's own is changed.
  "--stealth",
  "--skip-agents",
  "--skip-hooks",
  "--non-interactive",
  "--no-adopt",
  // Without it, a remote named `upstream` has bd put new notes into another list.
  "--role",
  "maintainer",
] as const;

/** A database on disk has `_` where the name has `-`; on a server it is the other way round. */
export const diskName = (database: string) => database.replaceAll("-", "_");
