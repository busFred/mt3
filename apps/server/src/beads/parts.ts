/** What the parts of this feature share. */
import { BeadsError, type BeadsStep } from "@t3tools/contracts/beads";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type * as BdCli from "./BdCli.ts";

/** How a long action says what it does right now. */
export type Report = (step: BeadsStep) => Effect.Effect<void>;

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

const Routing = Schema.Struct({
  "routing.mode": Schema.optional(Schema.String),
  "routing.contributor": Schema.optional(Schema.String),
});

/** With a remote named `upstream`, `bd` may put new notes into another list than the one it reads. */
export const writesHere = Effect.fn("beads.writesHere")(function* (
  bd: BdCli.BdCli["Service"],
  folder: string,
) {
  const routing = yield* bd.read({ folder, args: ["config", "list"] }, Routing);
  if (routing["routing.mode"] === undefined) return;
  return yield* new BeadsError({
    failure: "failed",
    message: `bd puts new notes of ${folder} into another list: ${routing["routing.contributor"] ?? "one it does not name"}.`,
  });
});
