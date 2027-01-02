/** Finds lists of notes by looking at folders only, without `bd`. */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { isWaiting } from "./listSwap.ts";

/** What `bd` notes about a list in `.beads/metadata.json`. */
const decodeMetadata = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      dolt_mode: Schema.optional(Schema.String),
      dolt_database: Schema.optional(Schema.String),
    }),
  ),
);

export interface NoteList {
  /** Holds `.beads`. */
  readonly folder: string;
  readonly database: string | null;
  /** False for one whose notes are on a server. */
  readonly isOnDisk: boolean;
}

/** Null also for one that waits for the notes of its new place. */
export const readList = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const metadata = yield* fs
    .readFileString(path.join(folder, ".beads", "metadata.json"))
    .pipe(Effect.flatMap(decodeMetadata), Effect.option);
  return Option.isNone(metadata) || (yield* isWaiting(folder))
    ? null
    : ({
        folder,
        database: metadata.value.dolt_database ?? null,
        isOnDisk: (metadata.value.dolt_mode ?? "embedded") === "embedded",
      } satisfies NoteList);
});

/** The main checkout of a worktree, which its `.git` file names; null for any other folder. */
const mainCheckout = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs
    .readFileString(path.join(folder, ".git"))
    .pipe(Effect.orElseSucceed(() => ""));
  const gitDir = /^gitdir: (.+)$/m.exec(text)?.[1]?.trim();
  const main = gitDir && /^(.+)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(gitDir)?.[1];
  return main ? path.resolve(folder, main) : null;
});

const repositoryOf = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (let above = folder; ; above = path.dirname(above)) {
    if (yield* fs.exists(path.join(above, ".git")).pipe(Effect.orElseSucceed(() => false))) {
      return above;
    }
    if (path.dirname(above) === above) return null;
  }
});

/**
 * The list `bd` uses in a project's folder: one there, or above it up to the repository's own folder,
 * or the one of the main checkout.
 */
export const listOf = Effect.fn("beads.listOf")(function* (projectFolder: string) {
  const path = yield* Path.Path;
  const start = path.resolve(projectFolder);
  const repository = yield* repositoryOf(start);
  for (let folder = start; ; folder = path.dirname(folder)) {
    const list = yield* readList(folder);
    if (list !== null) return list;
    // Here `bd` ends its search too.
    if (repository === null || (yield* isWaiting(folder))) return null;
    if (folder === repository) break;
  }
  const main = yield* mainCheckout(repository);
  return main === null ? null : yield* readList(main);
});

/** So many folders are looked into below one project, the nearest first. */
const MAX_FOLDERS = 400;
const SKIPPED = /^(?:\.|node_modules$|dist$|build$|target$|vendor$)/;

/** Lists in a folder and in the two levels of folders below it. */
export const listsBelow = Effect.fn("beads.listsBelow")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const namesIn = (folder: string) =>
    fs.readDirectory(folder).pipe(
      Effect.map((names) => names.filter((name) => !SKIPPED.test(name)).sort()),
      Effect.orElseSucceed((): Array<string> => []),
    );
  const first = (yield* namesIn(root)).map((name) => path.join(root, name)).slice(0, MAX_FOLDERS);
  const second = (yield* Effect.forEach(
    first,
    (folder) =>
      Effect.map(namesIn(folder), (names) => names.map((name) => path.join(folder, name))),
    { concurrency: 8 },
  )).flat();
  const lists = yield* Effect.forEach([root, ...first, ...second].slice(0, MAX_FOLDERS), readList, {
    concurrency: 8,
  });
  return lists.filter((list) => list !== null);
});

/** What a list takes on this disk. */
export const listBytes = Effect.fn("beads.listBytes")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.join(folder, ".beads");
  const names = yield* fs
    .readDirectory(root, { recursive: true })
    .pipe(Effect.orElseSucceed(() => []));
  const sizes = yield* Effect.forEach(
    names,
    (name) =>
      fs.stat(path.join(root, name)).pipe(
        Effect.map((info) => (info.type === "File" ? Number(info.size) : 0)),
        Effect.orElseSucceed(() => 0),
      ),
    { concurrency: 16 },
  );
  return sizes.reduce((sum, size) => sum + size, 0);
});
