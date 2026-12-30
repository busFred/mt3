/**
 * What T3 Code put on this machine for the shared skills: the clone of each repository and the links
 * to it. Only what is written down here, and still is exactly that, is ever changed.
 */
// oxlint-disable effecttsgo/node-builtin-import -- links must be told from what they lead to, which Effect's FileSystem cannot do
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

export class SkillSyncProblem extends Schema.TaggedError<SkillSyncProblem>()("SkillSyncProblem", {
  message: Schema.String,
}) {}
export const refused = (message: string) => new SkillSyncProblem({ message });

export const orNull = <A>(promise: Promise<A>) =>
  promise.catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT" || cause.code === "ENOTDIR") return null;
    throw cause;
  });
export const attempt = <A>(message: string, run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      refused(cause instanceof Error ? `${message} ${cause.message.split(",")[0]}.` : message),
  });

const RecordedClone = Schema.Struct({
  repository: Schema.String,
  /** The commit it was left at. Null while the first one is being made. */
  commit: Schema.NullOr(Schema.String),
  /** Written before it is changed, so that a stop on the way can be finished. */
  next: Schema.optionalKey(
    Schema.Struct({
      repository: Schema.String,
      commit: Schema.String,
      /** The folder that takes its place. Without one, Git moves it on. */
      fresh: Schema.optionalKey(Schema.String),
    }),
  ),
});
const RecordedLink = Schema.Struct({
  path: Schema.String,
  target: Schema.String,
  plugin: Schema.String,
});
export type RecordedLink = typeof RecordedLink.Type;
const SkillRecord = Schema.Struct({
  /** By the path of the clone. */
  clones: Schema.Record(Schema.String, RecordedClone),
  links: Schema.Array(RecordedLink),
});
export type SkillRecord = typeof SkillRecord.Type;

const RecordText = Schema.fromJsonString(SkillRecord);
const decodeRecord = Schema.decodeUnknownSync(RecordText);
const encodeRecord = Schema.encodeSync(RecordText);

/** T3 Code's own folder beside the clones. */
export const recordFolder = (agentsFolder: string) =>
  NodePath.join(agentsFolder, ".t3-code-skills");
const recordFile = (folder: string) => NodePath.join(folder, "record.json");

/** `folder` is T3 Code's own. */
export const readRecord = async (folder: string): Promise<SkillRecord> => {
  const text = await orNull(NodeFSP.readFile(recordFile(folder), "utf8"));
  return text === null ? { clones: {}, links: [] } : decodeRecord(text);
};

export const writeRecord = async (folder: string, record: SkillRecord) => {
  const next = `${recordFile(folder)}.new`;
  const file = await NodeFSP.open(next, "w");
  try {
    await file.writeFile(encodeRecord(record));
    await file.sync();
  } finally {
    await file.close();
  }
  await NodeFSP.rename(next, recordFile(folder));
};

/** What a link says, or false for anything else in its place. Null when nothing is there. */
export const linkAt = async (path: string): Promise<string | false | null> => {
  const found = await orNull(NodeFSP.lstat(path));
  if (found === null) return null;
  return found.isSymbolicLink() ? NodeFSP.readlink(path) : false;
};
export const isOurLink = (record: SkillRecord, path: string, leads: string | false | null) =>
  record.links.some((link) => link.path === path && link.target === leads);

const FRESH = /^new-[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
/** A name for a folder that is still being made. */
export const freshFolder = (folder: string) =>
  NodePath.join(folder, `new-${NodeCrypto.randomUUID()}`);
/** Only under the lock: what a stopped update was making. */
export const clearFresh = async (folder: string) => {
  for (const name of await NodeFSP.readdir(folder)) {
    if (FRESH.test(name)) {
      await NodeFSP.rm(NodePath.join(folder, name), { recursive: true, force: true });
    }
  }
};

/** One T3 Code at a time on this machine. The system lets go of the lock when its process ends. */
export const withMachineLock = <A, E, R>(folder: string, run: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    attempt("The folder for the skills could not be made.", () =>
      NodeFSP.mkdir(folder, { recursive: true }),
    ).pipe(
      Effect.andThen(
        Effect.try({
          try: () => {
            const lock = new NodeSqlite.DatabaseSync(NodePath.join(folder, "lock"));
            try {
              lock.exec("BEGIN EXCLUSIVE");
              return lock;
            } catch (cause) {
              lock.close();
              throw cause;
            }
          },
          catch: () => refused("Another T3 Code is updating the skills here. Check again."),
        }).pipe(Effect.retry({ times: 20, schedule: Schedule.spaced("250 millis") })),
      ),
    ),
    () => run,
    (lock) => Effect.sync(() => lock.close()),
  );
