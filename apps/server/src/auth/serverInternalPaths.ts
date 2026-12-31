// oxlint-disable effecttsgo/node-builtin-import -- Effect's realPath keeps the requested letter case.
import * as NodeFSP from "node:fs/promises";

import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";

export interface ServerInternalRoots {
  readonly stateDir: string;
  readonly secretsDir: string;
}

/** All paths are real ones. The name may be of a file that is not there yet, in any letter case. */
export const isServerInternalFile = (path: Path.Path, file: string, roots: ServerInternalRoots) =>
  isWithinRoot(path, file, roots.secretsDir) ||
  (path.relative(roots.stateDir, path.dirname(file)) === "" &&
    path.basename(file).toLowerCase().includes(".sqlite")) ||
  // macOS does not resolve `/dev/fd/N` to the open file's path.
  isWithinRoot(path, file, "/dev/fd");

/** The folders as they are on disk now, with their real letter case. */
export const makeServerInternalRoots = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  // Native realpath returns the on-disk letter case.
  const realPath = (value: string) =>
    Effect.promise(() => NodeFSP.realpath(value).catch(() => path.resolve(value)));
  return {
    realPath,
    roots: Effect.all(
      { stateDir: realPath(config.stateDir), secretsDir: realPath(config.secretsDir) },
      { concurrency: "unbounded" },
    ),
  };
});

/** Builds a check for the server's own state files, which client file reads do not serve. */
export const makeIsServerInternalPath = Effect.gen(function* () {
  const path = yield* Path.Path;
  const { realPath, roots } = yield* makeServerInternalRoots;
  return Effect.fn("ServerInternalPaths.isServerInternalPath")(function* (filePath: string) {
    const [file, internal] = yield* Effect.all([realPath(filePath), roots], {
      concurrency: "unbounded",
    });
    return isServerInternalFile(path, file, internal);
  });
});
