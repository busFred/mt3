import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProjectReadFileError, type ProjectReadFileResult } from "@t3tools/contracts/project";
import type { FigureFile } from "@t3tools/shared/figure";
import { isAbsolutePath } from "@t3tools/shared/path";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { useFilesystemReadAccess } from "../../state/filesystem";
import { projectEnvironment } from "../../state/projects";

/** Where the files of a figure are: the session's machine, and the folder its paths start in. */
export interface FigurePlace {
  readonly environmentId: EnvironmentId | null;
  readonly folder: string | undefined;
}

const isReadError = Schema.is(ProjectReadFileError);
const NO_FILES = Atom.make<ReadonlyArray<AsyncResult.AsyncResult<ProjectReadFileResult, unknown>>>(
  [],
);

const readFiles = Atom.family((key: string) => {
  const [environmentId, cwd, paths] = JSON.parse(key) as [EnvironmentId, string, string[]];
  return Atom.make((get) =>
    paths.map((relativePath) =>
      get(
        projectEnvironment.readFile({
          environmentId,
          input: { cwd, relativePath, allowMissing: true },
        }),
      ),
    ),
  );
});

function toFile(
  path: string,
  result: AsyncResult.AsyncResult<ProjectReadFileResult, unknown>,
): FigureFile | undefined {
  const name = `"${path.split(/[\\/]/).at(-1)}"`;
  if (AsyncResult.isSuccess(result)) {
    const { exists, truncated, contents } = result.value;
    if (exists === false) return { problem: `The file ${name} is not there.` };
    return truncated ? { problem: `The file ${name} is larger than 1 MB.` } : { text: contents };
  }
  if (!AsyncResult.isFailure(result)) return undefined;
  const cause = Cause.squash(result.cause);
  const failure = isReadError(cause) ? cause.failure : undefined;
  if (failure === "binary_file") return { problem: `The file ${name} is not a text file.` };
  if (failure === "path_not_file") return { problem: `${name} is a folder, not a file.` };
  return { problem: `The file ${name} could not be read.` };
}

/**
 * Reads the files a figure names the way the file viewer does: on the session's machine, and only
 * where this connection may read its files.
 */
export function useFigureFiles(
  { environmentId, folder }: FigurePlace,
  paths: ReadonlyArray<string>,
): (path: string) => FigureFile | undefined {
  const access = useFilesystemReadAccess(paths.length === 0 ? null : environmentId);
  const canRead = environmentId !== null && access.canReadFiles;
  const results = useAtomValue(
    canRead && paths.length > 0
      ? readFiles(JSON.stringify([environmentId, folder ?? "/", paths]))
      : NO_FILES,
  );
  return (path) => {
    if (environmentId === null) return { problem: "A figure cannot read files here." };
    if (!canRead)
      return access.isPending
        ? undefined
        : { problem: "This connection cannot read files of that computer." };
    if (folder === undefined && !isAbsolutePath(path) && !path.startsWith("~"))
      return { problem: `The file "${path.slice(0, 80)}" needs its full path.` };
    const result = results[paths.indexOf(path)];
    return result === undefined ? undefined : toFile(path, result);
  };
}
