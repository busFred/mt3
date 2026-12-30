/**
 * This machine's clone of the linked repository, which agents have links into. Git moves it to a new
 * commit and refuses when that would touch a changed file. Only an answer moves changed files, and
 * they are moved aside, never deleted.
 */
// oxlint-disable effecttsgo/node-builtin-import -- files are moved by renaming, and links must be told from what they lead to, which Effect's FileSystem cannot do
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { SkillSyncWanted } from "@t3tools/contracts/skillSync";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type * as ProcessRunner from "../processRunner.ts";
import { MARKETPLACE_FILE, parseMarketplace, repositoryId } from "./pluginManifests.ts";
import { type CommandOutput, gitEnvironment, runCommand, shownOutput } from "./runCommand.ts";

/** The commit T3 Code left it at. Moving on from there loses nothing, wherever the remote went. */
const GIVEN = "refs/t3-code/given";
/** What agents and systems leave in a folder by using it. */
const LEFT_BY_USE = /(?:^|\/)(?:__pycache__|\.DS_Store|\.in_use)(?:\/|$)/;

/** In the time of this machine, like `2026-01-31 09:05:00`. */
const TIME = new Intl.DateTimeFormat("sv", { dateStyle: "short", timeStyle: "medium" });

export class SkillCloneError extends Schema.TaggedError<SkillCloneError>()("SkillCloneError", {
  message: Schema.String,
}) {}
const refused = (message: string) => new SkillCloneError({ message });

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

export interface ClonePlugin {
  readonly name: string;
  readonly folder: string;
}

export interface Clone {
  readonly head: string;
  /** The plugins of the commit it is at. */
  readonly plugins: ReadonlyArray<ClonePlugin>;
  /** The changed files of each plugin that has some, and under null those outside all plugins. */
  readonly edits: ReadonlyMap<string | null, ReadonlyArray<string>>;
}

export interface ClonePlaces {
  readonly clone: string;
  /** Beside it: what was moved aside, and plugins that left the repository. */
  readonly kept: string;
}

const holds = ({ folder }: ClonePlugin, file: string) =>
  folder === "" || file.startsWith(`${folder}/`);

export const makeSkillClone = Effect.fn("makeSkillClone")(function* (
  runner: ProcessRunner.ProcessRunner["Service"],
  { clone, kept }: ClonePlaces,
  wanted: SkillSyncWanted,
) {
  const env = {
    ...(yield* gitEnvironment([
      // Nobody's scripts run because of an update, nor a watcher.
      ["core.hooksPath", "/dev/null"],
      ["core.fsmonitor", "false"],
    ])),
    GIT_LITERAL_PATHSPECS: "1",
  };
  const gitIn =
    (cwd: string) =>
    (args: ReadonlyArray<string>, stdin?: string): Effect.Effect<CommandOutput> =>
      runCommand(runner, {
        command: "git",
        args,
        cwd,
        env,
        timeout: "2 minutes",
        ...(stdin === undefined ? {} : { stdin }),
      });
  const git = gitIn(clone);
  const must = Effect.fn("skillClone.must")(function* (running: Effect.Effect<CommandOutput>) {
    const output = yield* running;
    if (output.code === 0) return output.stdout;
    return yield* refused(shownOutput(output.stderr) || "Git took too long.");
  });
  const inClone = (file: string) => NodePath.join(clone, ...file.split("/"));

  /** Null when there is none yet. Fails when something else is in its place. */
  const look = Effect.fn("skillClone.look")(function* () {
    const real = yield* attempt("The skills folder can't be read.", () =>
      orNull(NodeFSP.realpath(clone)),
    );
    if (real === null) {
      const isLink = yield* attempt("The skills folder can't be read.", () =>
        orNull(NodeFSP.lstat(clone)),
      );
      return isLink === null ? null : yield* refused(`${clone} is a link that leads nowhere.`);
    }
    const other = refused(
      `${clone} is not a clone of the linked repo, so T3 Code leaves it alone. Move it away to go on.`,
    );
    const top = yield* git(["rev-parse", "--show-toplevel"]);
    if (top.code === null) return yield* refused("Git could not be asked.");
    if (top.code !== 0 || top.stdout.trimEnd() !== real) return yield* other;
    const remotes = yield* git(["config", "--null", "--get-regexp", "^remote\\..*\\.url$"]);
    const isOurs = remotes.stdout
      .split("\0")
      .some((line) => repositoryId(line.slice(line.indexOf("\n") + 1)) === wanted.repository);
    if (!isOurs) return yield* other;

    const head = (yield* must(git(["rev-parse", "--verify", "HEAD^{commit}"]))).trim();
    const manifest = yield* git(["cat-file", "blob", `HEAD:${MARKETPLACE_FILE}`]);
    const plugins = parseMarketplace(manifest.stdout)?.plugins ?? [];
    const status = yield* must(
      git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames"]),
    );
    const edits = new Map<string | null, Array<string>>();
    for (const line of status.split("\0").filter(Boolean)) {
      const file = line.slice(3);
      if (line.startsWith("??") && LEFT_BY_USE.test(file)) continue;
      const owner = plugins
        .filter((plugin) => holds(plugin, file))
        .toSorted((left, right) => right.folder.length - left.folder.length)[0];
      const name = owner?.name ?? null;
      edits.set(name, [...(edits.get(name) ?? []), file]);
    }
    return { head, plugins, edits } satisfies Clone;
  });

  const hasCommit = Effect.map(
    git(["cat-file", "-e", `${wanted.commit}^{commit}`]),
    ({ code }) => code === 0,
  );

  /** The folder of each plugin at `HEAD`, as Git names it. */
  const trees = Effect.fn("skillClone.trees")(function* () {
    const names = wanted.plugins.map(({ folder }) => `HEAD:${folder}\n`).join("");
    const output = yield* must(git(["cat-file", "--batch-check=%(objectname)"], names));
    const lines = output.split("\n");
    return new Map(wanted.plugins.map(({ name }, index) => [name, lines[index]]));
  });

  const putPack = Effect.fn("skillClone.putPack")(function* (folder: string, data: string) {
    const run = gitIn(folder);
    const packs = (yield* must(run(["rev-parse", "--git-path", "objects/pack"]))).trimEnd();
    const file = NodePath.join(NodePath.resolve(folder, packs), `pack-${wanted.commit}.pack`);
    yield* attempt("The new version could not be saved.", async () => {
      await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
      await NodeFSP.writeFile(file, Buffer.from(data, "base64"));
    });
    // Git uses the pack only once this has read all of it.
    const indexed = yield* run(["index-pack", file]);
    if (indexed.code === 0) return;
    yield* Effect.promise(() => NodeFSP.rm(file, { force: true }));
    return yield* refused("The new version did not arrive whole.");
  });

  const checkOut = Effect.fn("skillClone.checkOut")(function* (folder: string) {
    const run = gitIn(folder);
    const branch = yield* run(["symbolic-ref", "--quiet", "--short", "HEAD"]);
    const output = yield* run([
      "checkout",
      "--quiet",
      // Git would otherwise write over a file it is told to ignore.
      "--no-overwrite-ignore",
      ...(branch.code === 0 ? ["-B", branch.stdout.trimEnd()] : ["--detach"]),
      wanted.commit,
      "--",
    ]);
    if (output.code !== 0) {
      const inTheWay = [...output.stderr.matchAll(/^\t(.+)$/gm)].map(([, file]) => file);
      return inTheWay.length > 0
        ? `Your own files in ${clone} are in the way of the update: ${inTheWay.slice(0, 5).join(", ")}.`
        : shownOutput(output.stderr) || "Git took too long.";
    }
    yield* must(run(["update-ref", GIVEN, wanted.commit]));
    return null;
  });

  const create = Effect.fn("skillClone.create")(function* (data: string) {
    const fresh = NodePath.join(kept, "new");
    yield* attempt("The skills folder could not be made.", async () => {
      await NodeFSP.rm(fresh, { recursive: true, force: true });
      await NodeFSP.mkdir(fresh, { recursive: true });
    });
    const run = gitIn(fresh);
    yield* must(run(["init", "--quiet", "--template=", "--initial-branch=main"]));
    yield* must(run(["remote", "add", "--", "origin", wanted.address]));
    yield* putPack(fresh, data);
    const problem = yield* checkOut(fresh);
    if (problem !== null) return yield* refused(problem);
    // Last, so that a stop on the way leaves no half clone in its place.
    yield* attempt("The skills folder could not be made.", () => NodeFSP.rename(fresh, clone));
  });

  /** A new folder for what is moved aside now, named by the time. */
  const asideFolder = (nowMillis: number) =>
    attempt("The folder for what is moved aside could not be made.", async () => {
      await NodeFSP.mkdir(kept, { recursive: true });
      const name = TIME.format(nowMillis).replaceAll(":", "-");
      for (let count = 1; ; count += 1) {
        const folder = NodePath.join(kept, count === 1 ? name : `${name} (${count})`);
        try {
          await NodeFSP.mkdir(folder);
          return folder;
        } catch (cause) {
          if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
        }
      }
    });

  /** Moves changed files out and gives the clone those of its commit again. */
  const moveOut = Effect.fn("skillClone.moveOut")(function* (
    files: ReadonlyArray<string>,
    aside: string,
  ) {
    const moved = yield* attempt("Your files could not be moved aside.", async () => {
      const done: Array<string> = [];
      try {
        for (const file of files) {
          if ((await orNull(NodeFSP.lstat(inClone(file)))) === null) continue;
          const target = NodePath.join(aside, ...file.split("/"));
          await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true });
          await NodeFSP.rename(inClone(file), target);
          done.push(file);
        }
      } catch (cause) {
        for (const file of done) {
          await NodeFSP.rename(NodePath.join(aside, ...file.split("/")), inClone(file));
        }
        throw cause;
      }
      return done;
    });
    yield* must(git(["reset", "--quiet", "--", ...files]));
    const gone = yield* must(git(["ls-files", "-z", "--deleted", "--", ...files]));
    // It writes only what is missing, so a file saved in this moment stays.
    if (gone !== "") yield* must(git(["checkout-index", "-z", "--stdin"], gone));
    return moved;
  });

  /**
   * Moves the clone to the wanted commit. `keeps` are plugins whose changed files stay as they are;
   * any other changed file in the way makes Git refuse. Answers why it did not move.
   */
  const advance = Effect.fn("skillClone.advance")(function* (
    { head, edits }: Clone,
    keeps: ReadonlyArray<string>,
    nowMillis: number,
  ) {
    const given = yield* git(["rev-parse", "--quiet", "--verify", GIVEN]);
    const isBehind = yield* git(["merge-base", "--is-ancestor", head, wanted.commit]);
    if (isBehind.code !== 0 && given.stdout.trim() !== head) {
      return `${clone} has commits that were not pushed. Push them there, then check again.`;
    }
    const problem = yield* checkOut(clone);
    const files = keeps.flatMap((name) => edits.get(name) ?? []);
    if (problem === null || files.length === 0) return problem;

    const aside = yield* asideFolder(nowMillis);
    const moved = yield* moveOut(files, aside);
    const again = yield* checkOut(clone);
    yield* attempt(`Your changed files are in ${aside}.`, async () => {
      for (const file of files) {
        if (moved.includes(file)) {
          await NodeFSP.mkdir(NodePath.dirname(inClone(file)), { recursive: true });
          await NodeFSP.rename(NodePath.join(aside, ...file.split("/")), inClone(file));
        } else await NodeFSP.rm(inClone(file), { force: true });
      }
      // Only empty folders are left in it.
      await NodeFSP.rm(aside, { recursive: true });
    });
    return again;
  });

  return { look, hasCommit, trees, putPack, create, asideFolder, moveOut, advance };
});
export type SkillClone = Effect.Success<ReturnType<typeof makeSkillClone>>;
