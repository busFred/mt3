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

import { KEY_VARIABLE } from "./bookKeys.ts";

/** bd's own: with this file in a list it refuses each write, says why, and goes on reading. */
const MARKER = "MIGRATION-FREEZE";
const METADATA = "metadata.json";
const OURS = "mt3\t";
/** Holds what moves left behind, beside `.beads`. Lists are not looked for in hidden folders. */
const OLD = ".beads-old";

export const MOVING = "mt3 is moving these notes. Try again in a few minutes, or start mt3.";
export const ONLY_TO_READ = "These notes are only to read now. Leave this file where it is.";
/** A folder is known by this text too, so another wording would leave those from before held for good. */
const ELSEWHERE =
  "The notes that were here are not used here any more, so nothing can be written in this folder. To have notes here, set them up or connect them in the settings of mt3. To use bd here without mt3, delete MIGRATION-FREEZE and metadata.json in .beads first.";

/** What `bd` has of one list in one place, as its own `.gitignore` names it: data, keys, locks, state. */
const OF_A_LIST =
  /^(?:MIGRATION-FREEZE|metadata\.json|config\.yaml|redirect|last-touched|last_pull|\.local_version|\.env|\.beads-credential-key|backup|embeddeddolt|proxieddb|dolt|dolt-(?:pprof|backup\.json|backup-state\.json|mode-migration\.json|config\.log|server-config\.yaml|server\..+)|daemon\..+|bd\.sock(?:\.startlock)?|\.exclusive-lock|(?:sync|push|export)-state\.json|export-state|ephemeral\.sqlite3(?:-\w+)?|.+\.corrupt\.backup|.*\.lock(?:\.info)?|\.auto-import-issues\.jsonl|proxied_server_client_info\.json|http_(?:target|local_metadata)\.json|.*root_password.*|.*\.bd_.+_noticed.*|.+\.db(?:-journal|-wal|-shm)?|db\.sqlite)$/;
/** `bd init` writes them too, but those of the folder can be the user's by now. */
const GENERATED = /^(?:\.gitignore|README\.md)$/;
/** What `bd` and mt3 write into `config.yaml`, and mt3 into `.env`. */
const OF_BD = /^(?:\s*$|\s*#|\s+|(?:sync|no-git-ops|backup|dolt|issue[-_]prefix)\b)/;
const KEY_LINE = new RegExp(`^(?:\\s*$|\\s*#|${KEY_VARIABLE}=)`);

export const isOfList = (name: string) => OF_A_LIST.test(name);

/** Whether the settings of a list hold lines of the user's own, which only this folder has. */
export const hasUserSettings = Effect.fn("beads.hasUserSettings")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const [name, known] of [
    ["config.yaml", OF_BD],
    [".env", KEY_LINE],
  ] as const) {
    const text = yield* fs
      .readFileString(path.join(folder, ".beads", name))
      .pipe(Effect.orElseSucceed(() => ""));
    if (text.split(/\r?\n/).some((line) => !known.test(line))) return true;
  }
  return false;
});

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
    const ignore = path.join(root, ".gitignore");
    // Somebody may have put a list aside there by hand.
    if (!(yield* fs.exists(ignore))) yield* fs.writeFileString(ignore, "*\n");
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

/** What belongs to the folder itself, such as the user's `PRIME.md`, is never moved. */
const moveList = Effect.fnUntraced(function* (
  from: string,
  to: string,
  isIt: (name: string) => boolean = isOfList,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.join(to, ".beads"), { recursive: true });
  for (const name of yield* fs.readDirectory(path.join(from, ".beads"))) {
    if (name === MARKER || name === METADATA || !isIt(name)) continue;
    yield* rename(path.join(from, ".beads", name), path.join(to, ".beads", name));
  }
});
/** A later `bd` may have files that are not known here. What a whole new list has of them is the list's. */
const likeIn = Effect.fnUntraced(function* (whole: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const names = new Set(yield* fs.readDirectory(path.join(whole, ".beads")));
  return (name: string) => isOfList(name) || (names.has(name) && !GENERATED.test(name));
});

/** Whole or not at all: after a stop it would be put back in the place of the good one. */
const copyMetadata = Effect.fnUntraced(function* (from: string, to: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* writeFileStringAtomically({ filePath: to, contents: yield* fs.readFileString(from) });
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
    const isIt = yield* likeIn(fresh);
    yield* note("away");
    yield* fs.makeDirectory(path.join(old, ".beads"), { recursive: true });
    yield* copyMetadata(metadata(folder), metadata(old));
    yield* moveList(folder, old, isIt);
    yield* note("in");
    yield* moveList(fresh, folder, isIt);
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
      yield* moveList(folder, fresh, yield* likeIn(old));
      // From here on everything in the folder is of the old list again.
      yield* note("away");
    }
    if (!(yield* fs.exists(path.join(old, ".beads")))) return;
    yield* moveList(old, folder, () => true);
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

/** Without the settings of its server, `bd` would start an empty one of its own in the folder. */
const writeWaiting = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = path.join(folder, ".beads", METADATA);
  const before = yield* fs.readFileString(filePath).pipe(Effect.flatMap(decodeMetadata));
  if ((before.dolt_mode ?? "embedded") === "embedded") return;
  const contents = yield* encodeMetadata({ ...before, dolt_mode: "embedded" });
  yield* writeFileStringAtomically({ filePath, contents });
});

/**
 * Takes the notes out of a held list. What stays has `bd` neither read nor write here, nor in the folders
 * above, until `inPlace` puts other notes in. Called again after a stop, it goes on.
 */
export const putAside = Effect.fn("beads.putAside")(
  function* (folder: string, old: string) {
    if (yield* isWaiting(folder)) return;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const kept = path.join(old, ".beads", METADATA);
    yield* fs.makeDirectory(path.dirname(kept), { recursive: true });
    if (!(yield* fs.exists(kept))) {
      yield* copyMetadata(path.join(folder, ".beads", METADATA), kept);
    }
    yield* writeWaiting(folder);
    yield* moveList(folder, old);
    yield* hold(folder, ELSEWHERE);
  },
  Effect.mapError(failed("The old notes could not be put aside.")),
);

/** The same for a connection to a server, of which nothing has to be kept. */
export const dropConnection = Effect.fn("beads.dropConnection")(
  function* (folder: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* hold(folder, ELSEWHERE);
    yield* writeWaiting(folder);
    for (const name of yield* fs.readDirectory(path.join(folder, ".beads"))) {
      if (name === MARKER || name === METADATA || !isOfList(name)) continue;
      yield* fs.remove(path.join(folder, ".beads", name), { recursive: true, force: true });
    }
  },
  Effect.mapError(failed("The connection could not be taken out of its folder.")),
);

/**
 * Has `make` put a list into a folder. Where one was put aside, `make` gets a folder beside it, and the
 * list goes in only once it is whole. Until the last step the folder waits, so a failure can be tried again.
 */
export const inPlace = Effect.fn("beads.inPlace")(function* <A, E, R>(
  folder: string,
  make: (at: string) => Effect.Effect<A, E, R>,
) {
  if (!(yield* isWaiting(folder))) return yield* make(folder);
  const fresh = yield* folderBeside(folder, "new");
  return yield* Effect.gen(function* () {
    const made = yield* make(fresh);
    yield* fillIn(folder, fresh);
    return made;
  }).pipe(Effect.ensuring(Effect.ignore(removeBeside(fresh), { log: true })));
});
const fillIn = Effect.fn("beads.fillIn")(
  function* (folder: string, fresh: string) {
    const path = yield* Path.Path;
    // Locks of an agent's `bd`, or of a try that broke off. Notes are never in a folder that waits.
    yield* moveList(folder, path.join(fresh, "before"));
    yield* moveList(fresh, folder, yield* likeIn(fresh));
    yield* rename(path.join(fresh, ".beads", METADATA), path.join(folder, ".beads", METADATA));
    yield* release(folder);
  },
  Effect.uninterruptible,
  Effect.mapError(failed("The notes could not be put into their folder.")),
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
