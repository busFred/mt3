/** What the parts of this feature share. */
import { BeadsError, type BeadsStep } from "@t3tools/contracts/beads";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

import type * as BdCli from "./BdCli.ts";
import type { Repairs } from "./notesMerge.ts";

const failed = (message: string) => () => new BeadsError({ failure: "failed", message });

/** A copy beside the notes from before their storage changed. A second one of that storage has a number. */
export const COPY_NAME = /^before-v\d+(?:-\d+)?$/;

/** How a long action says what it does right now. */
export type Report = (step: BeadsStep) => Effect.Effect<void>;

/** For `bd init`, which `makeList` runs. */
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

/**
 * Without bd's own copies. It would make the first one as soon as the folder's repository has a remote,
 * before a setting of the list could say no.
 */
export const makeList = Effect.fn("beads.makeList")(function* (
  bd: BdCli.BdCli["Service"],
  {
    folder,
    args,
    env,
  }: {
    readonly folder: string;
    readonly args: ReadonlyArray<string>;
    readonly env?: Readonly<Record<string, string>>;
  },
) {
  const own = { ...env, BD_BACKUP_ENABLED: "false" };
  yield* bd.write({ folder, args: ["init", ...INIT_FLAGS, ...args], env: own });
  yield* bd.write({ folder, args: ["config", "set", "backup.enabled", "false"], env: own });
});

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

/**
 * Entries to delete go first and alone: that also changes what links to them, so the rest has to be
 * worked out again. Without `allowStale`, `bd` leaves alone what somebody changed meanwhile.
 */
export const applyRepairs = Effect.fn("beads.applyRepairs")(function* (
  bd: BdCli.BdCli["Service"],
  {
    folder,
    repairs,
    file,
    allowStale,
  }: {
    readonly folder: string;
    readonly repairs: Repairs;
    /** For the lines that `bd` reads. */
    readonly file: string;
    readonly allowStale: boolean;
  },
) {
  const run = (...args: ReadonlyArray<string>) => bd.write({ folder, args, timeout: "10 minutes" });
  if (repairs.deleteEntries.length > 0) {
    // Many in one call, so what somebody changes since the look at them has little time to get lost.
    for (const ids of Arr.chunksOf(repairs.deleteEntries, 100)) {
      yield* run("delete", "--force", "--", ...ids);
    }
    return;
  }
  for (const key of repairs.forgetFacts) yield* run("forget", "--", key);
  for (const [id, label] of repairs.removeLabels) yield* run("label", "remove", "--", id, label);
  for (const [id, target] of repairs.removeLinks) yield* run("dep", "remove", "--", id, target);
  if (repairs.lines.length === 0) return;
  const fs = yield* FileSystem.FileSystem;
  yield* fs
    .writeFileString(file, `${repairs.lines.join("\n")}\n`)
    .pipe(Effect.mapError(failed(`${file} could not be written.`)));
  yield* run("import", ...(allowStale ? ["--allow-stale"] : []), file);
});
