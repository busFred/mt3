/**
 * Holds a list of notes still, and puts another one in its place. `.beads` and its `metadata.json` are
 * there at every moment: without them bd takes the next list in the folders above, and a note written
 * just then would land in it.
 */
import { BeadsError } from "@t3tools/contracts/beads";
import { isWindowsRenameLock, writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

/** bd's own: with this file in a list it refuses each write, says why, and goes on reading. */
const MARKER = "MIGRATION-FREEZE";
const METADATA = "metadata.json";
const OURS = "mt3\t";
/** Holds what moves left behind, beside `.beads`. Lists are not looked for in hidden folders. */
const OLD = ".beads-old";

export const MOVING = "mt3 is moving these notes. Try again in a few minutes, or start mt3.";
export const ONLY_TO_READ = "These notes are only to read now. Leave this file where it is.";
const ELSEWHERE =
  "These notes are in another place now, which mt3 does not have here yet. Open them in its settings.";

const failed = (message: string) => () => new BeadsError({ failure: "failed", message });

const markerOf = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(folder, ".beads", MARKER);
  const text = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => null));
  return { file, text };
});

/** Null when nobody holds it. */
export const heldFor = Effect.fn("beads.heldFor")(function* (folder: string) {
  const { text } = yield* markerOf(folder);
  if (text === null) return null;
  return text.startsWith(OURS) ? (text.trimEnd().split("\t")[2] ?? "") : "another program";
});

export const hold = Effect.fn("beads.hold")(function* (folder: string, reason: string) {
  const { file, text } = yield* markerOf(folder);
  if (text !== null && !text.startsWith(OURS)) {
    return yield* failed(`Another program holds the notes in ${folder}.`)();
  }
  const now = DateTime.formatIso(yield* DateTime.now);
  yield* writeFileStringAtomically({ filePath: file, contents: `${OURS}${now}\t${reason}\n` }).pipe(
    Effect.mapError(failed(`The notes in ${folder} could not be held.`)),
  );
});

export const release = Effect.fn("beads.release")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const { file, text } = yield* markerOf(folder);
  if (text === null || !text.startsWith(OURS)) return;
  yield* fs
    .remove(file, { force: true })
    .pipe(Effect.mapError(failed(`The notes in ${folder} are still held.`)));
});

/** A new folder for a list beside `.beads`, on the same disk, which Git does not see. */
export const folderBeside = Effect.fn("beads.folderBeside")(
  function* (folder: string, prefix: "new" | "old") {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = path.join(folder, OLD);
    yield* fs.makeDirectory(root, { recursive: true });
    yield* fs.writeFileString(path.join(root, ".gitignore"), "*\n");
    const day = DateTime.formatIso(yield* DateTime.now).slice(0, 10);
    return yield* fs.makeTempDirectory({ directory: root, prefix: `${prefix}-${day}-` });
  },
  (effect, folder) =>
    Effect.mapError(effect, failed(`A folder beside the notes in ${folder} could not be made.`)),
);

/** Only a folder that `folderBeside` made, and what holds them once it is empty. */
export const removeBeside = Effect.fn("beads.removeBeside")(
  function* (beside: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = path.dirname(beside);
    if (path.basename(root) !== OLD) return yield* failed(`${beside} is no folder of old notes.`)();
    yield* fs.remove(beside, { recursive: true, force: true });
    const left = yield* fs.readDirectory(root).pipe(Effect.orElseSucceed(() => [""]));
    if (left.every((name) => name === ".gitignore")) {
      yield* fs.remove(root, { recursive: true, force: true });
    }
  },
  (effect, beside) => Effect.mapError(effect, failed(`${beside} could not be deleted.`)),
);

/** Windows refuses to rename what another program reads right now, such as a `bd list`. */
const rename = Effect.fnUntraced(function* (from: string, to: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.rename(from, to).pipe(
    Effect.retry({
      while: isWindowsRenameLock,
      times: 50,
      schedule: Schedule.spaced("100 millis"),
    }),
  );
});

const moveAll = Effect.fnUntraced(function* (from: string, to: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.join(to, ".beads"), { recursive: true });
  for (const name of yield* fs.readDirectory(path.join(from, ".beads"))) {
    if (name === MARKER || name === METADATA) continue;
    yield* rename(path.join(from, ".beads", name), path.join(to, ".beads", name));
  }
});

/** How far a swap got. Noted before the files move, so one that broke off can go back. */
export type SwapStage = "away" | "in" | "done";
export interface Swap {
  /** Has the list that is held. */
  readonly folder: string;
  readonly old: string;
  readonly fresh: string;
}

/** The held list goes to `old`, the one in `fresh` takes its place and is held like it. */
export const swapLists = Effect.fn("beads.swapLists")(
  function* (
    { folder, old, fresh }: Swap,
    note: (stage: SwapStage) => Effect.Effect<void, BeadsError>,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const metadata = (of: string) => path.join(of, ".beads", METADATA);
    yield* note("away");
    yield* fs.makeDirectory(path.join(old, ".beads"), { recursive: true });
    yield* fs.copyFile(metadata(folder), metadata(old));
    yield* moveAll(folder, old);
    yield* note("in");
    yield* moveAll(fresh, folder);
    yield* rename(metadata(fresh), metadata(folder));
    yield* note("done");
  },
  Effect.mapError(failed("The new notes could not be put in the place of the old ones.")),
);

/** Takes a swap back from wherever it stopped. The list stays held. */
export const swapBack = Effect.fn("beads.swapBack")(
  function* (
    { folder, old, fresh }: Swap,
    stage: SwapStage,
    note: (stage: SwapStage) => Effect.Effect<void, BeadsError>,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const metadata = path.join(old, ".beads", METADATA);
    if (stage !== "away") {
      yield* moveAll(folder, fresh);
      // From here on everything in the folder is of the old list again.
      yield* note("away");
    }
    if (!(yield* fs.exists(path.join(old, ".beads")))) return;
    yield* moveAll(old, folder);
    if (yield* fs.exists(metadata)) {
      yield* rename(metadata, path.join(folder, ".beads", METADATA));
    }
  },
  Effect.mapError(failed("The old notes could not be put back. Start mt3 again to try it again.")),
);

const Metadata = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));
const decodeMetadata = Schema.decodeEffect(Metadata);
const encodeMetadata = Schema.encodeEffect(Metadata);

/** Whether the notes of a folder were put aside, and those of their new place are not in it yet. */
export const isWaiting = (folder: string) =>
  Effect.map(heldFor(folder), (reason) => reason === ELSEWHERE);

/**
 * Takes the notes out of a held list. What stays has `bd` neither read nor write here, nor in the folders
 * above, until `inPlace` puts other notes in. Called again after a stop, it goes on.
 */
export const putAside = Effect.fn("beads.putAside")(
  function* (folder: string, old: string) {
    if (yield* isWaiting(folder)) return;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const [from, to] = [path.join(folder, ".beads"), path.join(old, ".beads")];
    const metadata = path.join(from, METADATA);
    yield* fs.makeDirectory(to, { recursive: true });
    if (!(yield* fs.exists(path.join(to, METADATA)))) {
      yield* fs.copyFile(metadata, path.join(to, METADATA));
    }
    const { dolt_mode: mode, ...settings } = yield* fs
      .readFileString(path.join(to, METADATA))
      .pipe(Effect.flatMap(decodeMetadata));
    const isOnDisk = (mode ?? "embedded") === "embedded";
    for (const name of yield* fs.readDirectory(from)) {
      if (name === MARKER || name === METADATA) continue;
      if (NOT_TAKEN.test(name)) yield* rename(path.join(from, name), path.join(to, name));
      else if (isOnDisk) yield* fs.copy(path.join(from, name), path.join(to, name));
    }
    if (!isOnDisk) {
      // Without the settings of its server, bd would start an empty one of its own here.
      const contents = yield* encodeMetadata({ ...settings, dolt_mode: "embedded" });
      yield* writeFileStringAtomically({ filePath: metadata, contents });
    }
    yield* hold(folder, ELSEWHERE);
  },
  Effect.mapError(failed("The old notes could not be put aside.")),
);

/**
 * Has `make` put a list into a folder. Where one was put aside, `make` gets a folder beside it, and the
 * list goes in only once it is whole.
 */
export const inPlace = Effect.fn("beads.inPlace")(function* <A, E, R>(
  folder: string,
  make: (at: string) => Effect.Effect<A, E, R>,
) {
  if (!(yield* isWaiting(folder))) return yield* make(folder);
  const fresh = yield* folderBeside(folder, "new");
  return yield* Effect.gen(function* () {
    const made = yield* make(fresh);
    yield* bringOwnFiles(folder, fresh);
    yield* fillIn(folder, fresh);
    return made;
  }).pipe(Effect.ensuring(Effect.ignore(removeBeside(fresh), { log: true })));
});
const fillIn = Effect.fn("beads.fillIn")(
  function* (folder: string, fresh: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const [from, to] = [path.join(fresh, ".beads"), path.join(folder, ".beads")];
    for (const name of yield* fs.readDirectory(from)) {
      if (name === MARKER || name === METADATA) continue;
      yield* fs.remove(path.join(to, name), { recursive: true, force: true });
    }
    yield* moveAll(fresh, folder);
    yield* rename(path.join(from, METADATA), path.join(to, METADATA));
    yield* release(folder);
  },
  Effect.uninterruptible,
  Effect.mapError(failed("The notes could not be put into their folder.")),
);

const OF_NOBODY =
  /^(?:MIGRATION-FREEZE|metadata\.json|\.gitignore|README\.md|.*\.lock(?:\.info)?)$/;
/** Nothing comes here any more, so `bd` may use the folder as if it never had notes. */
export const stopWaiting = Effect.fn("beads.stopWaiting")(
  function* (folder: string) {
    if (!(yield* isWaiting(folder))) return;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const beads = path.join(folder, ".beads");
    const left = yield* fs.readDirectory(beads);
    if (left.every((name) => OF_NOBODY.test(name)))
      return yield* fs.remove(beads, { recursive: true });
    yield* fs.remove(path.join(beads, METADATA), { force: true });
    yield* release(folder);
  },
  Effect.mapError(failed("The folder of these notes could not be written.")),
);

/** The list with everything in it, for work that the held one must see nothing of. It is not held. */
export const copyList = Effect.fn("beads.copyList")(
  function* (from: string, to: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(path.join(to, ".beads"), { recursive: true });
    for (const name of yield* fs.readDirectory(path.join(from, ".beads"))) {
      if (name === MARKER) continue;
      yield* fs.copy(path.join(from, ".beads", name), path.join(to, ".beads", name));
    }
  },
  Effect.mapError(failed("The notes could not be copied.")),
);

/** Of a list's folder, what the user or an agent put there and bd needs in the new one too. */
export const bringOwnFiles = Effect.fn("beads.bringOwnFiles")(
  function* (from: string, to: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const there = new Set(yield* fs.readDirectory(path.join(to, ".beads")));
    for (const name of yield* fs.readDirectory(path.join(from, ".beads"))) {
      if (there.has(name) || NOT_TAKEN.test(name)) continue;
      yield* fs.copy(path.join(from, ".beads", name), path.join(to, ".beads", name));
    }
  },
  Effect.mapError(failed("The files beside the notes could not be copied.")),
);
/** Belongs to one list in one place: its data, keys, locks and where it is sent. */
const NOT_TAKEN =
  /^(?:MIGRATION-FREEZE|metadata\.json|config\.yaml|backup|embeddeddolt|proxieddb|dolt.*|\.env|.*credential.*|.*key.*|.*lock.*|.*\.(?:pid|log|port|db)|\.local_version|last-touched|.*-state\.json|redirect)$/i;
