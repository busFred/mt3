/**
 * This machine's clone of the linked repository, which agents have links into. It is moved on only
 * while it is exactly as T3 Code left it.
 */
// oxlint-disable effecttsgo/node-builtin-import -- a changed file is known by its time and size, which Effect's FileSystem does not say for links
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { SkillSyncWanted } from "@t3tools/contracts/skillSync";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type * as ProcessRunner from "../processRunner.ts";
import { type CommandOutput, gitEnvironment, runCommand, shownOutput } from "./runCommand.ts";
import { attempt, orNull, refused, type SkillRecord } from "./skillRecord.ts";

const BRANCH = "refs/heads/main";
/** What agents and systems leave in a folder by using it. */
const LEFT_BY_USE = /(?:^|\/)(?:__pycache__|\.DS_Store|\.in_use)(?:\/|$)/;
const LOCKS = ["index.lock", "HEAD.lock", `${BRANCH}.lock`];
const MINUTE = 60_000;

type Recorded = SkillRecord["clones"][string];

export interface Clone {
  /** Null when it is no repository. */
  readonly head: string | null;
  readonly isAsLeft: boolean;
  /** Files that are not as in its commit, or that the wanted commit would write over. */
  readonly changed: ReadonlyArray<string>;
  /** Another text once anything of this is different. */
  readonly seen: string;
}

/** Git ends a repository inside this one with a slash. */
const lines = (text: string) =>
  text
    .split("\0")
    .filter(Boolean)
    .map((line) => line.replace(/\/$/, ""));

const withFoldersOf = (files: ReadonlyArray<string>) =>
  new Set(
    files.flatMap((file) => {
      const names = file.split("/");
      return names.map((_, index) => names.slice(0, index + 1).join("/"));
    }),
  );
/** Those of `files` that are in the place of one of `others`, in a folder there, or the reverse. */
const inTheWay = (files: ReadonlyArray<string>, others: ReadonlyArray<string>) => {
  const places = new Set(others);
  const folders = withFoldersOf(others);
  return files.filter(
    (file) => folders.has(file) || [...withFoldersOf([file])].some((part) => places.has(part)),
  );
};

export const makeSkillClones = Effect.fn("makeSkillClones")(function* (
  runner: ProcessRunner.ProcessRunner["Service"],
) {
  const env = yield* gitEnvironment([
    // Nobody's scripts run because of an update, nor a watcher.
    ["core.hooksPath", "/dev/null"],
    ["core.fsmonitor", "false"],
    ["gc.auto", "0"],
    ["maintenance.auto", "false"],
  ]);
  /** Of this folder only: Git never looks for a repository above it. */
  const gitIn =
    (folder: string, index?: string) =>
    (args: ReadonlyArray<string>, stdin?: string): Effect.Effect<CommandOutput> =>
      runCommand(runner, {
        command: "git",
        args: ["--git-dir=.git", "--work-tree=.", ...args],
        cwd: folder,
        env: index === undefined ? env : { ...env, GIT_INDEX_FILE: index },
        timeout: "2 minutes",
        ...(stdin === undefined ? {} : { stdin }),
      });
  const must = Effect.fn("skillClone.must")(function* (running: Effect.Effect<CommandOutput>) {
    const output = yield* running;
    if (output.code === 0) return output.stdout;
    return yield* refused(shownOutput(output.stderr) || "Git took too long.");
  });
  const holds = (output: Effect.Effect<CommandOutput>) =>
    Effect.flatMap(output, ({ code }) =>
      code === null ? refused("Git could not be asked.") : Effect.succeed(code === 0),
    );

  const hasCommit = (folder: string, commit: string) =>
    holds(gitIn(folder)(["cat-file", "-e", `${commit}^{commit}`]));
  /** Whether nothing of `older` is lost by going on to `newer`. */
  const leadsTo = (folder: string, older: string, newer: string) =>
    holds(gitIn(folder)(["merge-base", "--is-ancestor", older, newer]));
  const headOf = (folder: string) =>
    Effect.map(gitIn(folder)(["rev-parse", "--quiet", "--verify", "HEAD^{commit}"]), (output) =>
      output.code === 0 ? output.stdout.trim() : null,
    );
  const isOnBranch = (folder: string) =>
    Effect.map(
      gitIn(folder)(["symbolic-ref", "--quiet", "HEAD"]),
      ({ stdout }) => stdout.trim() === BRANCH,
    );
  const stagedSince = (folder: string, commit: string) =>
    Effect.map(
      must(gitIn(folder)(["diff-index", "--cached", "--name-only", "-z", commit, "--"])),
      lines,
    );

  /** Files that are not as in a commit. By a list of its own, since the clone's can hide some. */
  const unlike = (folder: string, commit: string, { withIgnored = false } = {}) =>
    Effect.acquireUseRelease(
      attempt("No temporary folder could be made.", () =>
        NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-skills-")),
      ),
      Effect.fnUntraced(function* (temporary) {
        const run = gitIn(folder, NodePath.join(temporary, "index"));
        yield* must(run(["read-tree", commit]));
        const modified = yield* must(run(["ls-files", "-z", "--modified"]));
        const untracked = yield* must(
          run(["ls-files", "-z", "--others", ...(withIgnored ? [] : ["--exclude-standard"])]),
        );
        return [
          ...lines(modified),
          ...lines(untracked).filter((file) => withIgnored || !LEFT_BY_USE.test(file)),
        ];
      }),
      (temporary) => Effect.promise(() => NodeFSP.rm(temporary, { recursive: true, force: true })),
    );

  /** Null when nothing is there. Only looks. */
  const look = Effect.fn("skillClone.look")(function* (
    folder: string,
    recorded: Recorded | undefined,
    wanted: SkillSyncWanted,
  ) {
    const printOf = (files: ReadonlyArray<string>) =>
      attempt("The skills folder can't be read.", () =>
        Promise.all(
          files.map(async (file) => {
            const found = await orNull(NodeFSP.lstat(NodePath.join(folder, file)));
            return `${file}\0${found?.ino} ${found?.size} ${found?.mtimeMs}`;
          }),
        ).then((prints) => prints.join("\n")),
      );
    const [top, inside] = yield* attempt("The skills folder can't be read.", async () => [
      await orNull(NodeFSP.lstat(folder)),
      await orNull(NodeFSP.lstat(NodePath.join(folder, ".git"))),
    ]);
    if (top === null) return null;
    const head = top?.isDirectory() && inside?.isDirectory() ? yield* headOf(folder) : null;
    if (head === null) {
      const seen = yield* printOf([""]);
      return { head, isAsLeft: false, changed: [], seen } satisfies Clone;
    }
    const isOn = yield* isOnBranch(folder);
    const changed = new Set([
      ...(yield* unlike(folder, head)),
      ...(yield* stagedSince(folder, head)),
    ]);
    if (head !== wanted.commit && (yield* hasCommit(folder, wanted.commit))) {
      const added = yield* must(
        gitIn(folder)([
          "diff-tree",
          "-r",
          "-z",
          "--name-only",
          "--no-renames",
          "--diff-filter=A",
          head,
          wanted.commit,
        ]),
      );
      // An ignored file counts only here.
      for (const file of inTheWay(yield* unlike(folder, head, { withIgnored: true }), lines(added)))
        changed.add(file);
    }
    return {
      head,
      isAsLeft:
        isOn &&
        changed.size === 0 &&
        recorded?.repository === wanted.repository &&
        // The user may have pushed from here, or fetched what was pushed.
        (head === recorded.commit || head === wanted.commit),
      changed: [...changed],
      seen: `${head} ${isOn}\n${yield* printOf([...changed])}`,
    } satisfies Clone;
  });

  /** The folder of each plugin in its commit, as Git names it. */
  const trees = Effect.fn("skillClone.trees")(function* (
    folder: string,
    { plugins }: SkillSyncWanted,
  ) {
    const names = plugins.map((plugin) => `HEAD:${plugin.folder}\n`).join("");
    const output = yield* must(gitIn(folder)(["cat-file", "--batch-check=%(objectname)"], names));
    const found = output.split("\n");
    return new Map(plugins.map(({ name }, index) => [name, found[index]]));
  });

  const putPack = Effect.fn("skillClone.putPack")(function* (
    folder: string,
    commit: string,
    data: string,
  ) {
    const file = NodePath.join(folder, ".git", "objects", "pack", `pack-${commit}.pack`);
    yield* attempt("The new version could not be saved.", async () => {
      await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
      await NodeFSP.writeFile(file, Buffer.from(data, "base64"));
    });
    // Git uses the pack only once this has read all of it.
    yield* gitIn(folder)(["index-pack", file]);
    if (yield* hasCommit(folder, commit)) return;
    yield* Effect.promise(() => NodeFSP.rm(file, { force: true }));
    return yield* refused("The new version did not arrive whole.");
  });

  /** A whole new one in a folder that is not there yet. */
  const make = Effect.fn("skillClone.make")(function* (
    folder: string,
    { address, commit }: SkillSyncWanted,
    data: string,
  ) {
    yield* attempt("The skills folder could not be made.", () => NodeFSP.mkdir(folder));
    yield* must(
      runCommand(runner, {
        command: "git",
        args: ["init", "--quiet", "--template=", "--initial-branch=main"],
        cwd: folder,
        env,
      }),
    );
    const git = gitIn(folder);
    yield* must(git(["remote", "add", "--", "origin", address]));
    yield* putPack(folder, commit, data);
    yield* must(git(["reset", "--quiet", "--hard", commit]));
  });

  /**
   * Git looks once more, and changes nothing when a file it has to write is not as it knows it.
   * Answers why, or null. Fails when it was stopped on the way.
   */
  const moveOn = Effect.fn("skillClone.moveOn")(function* (folder: string, commit: string) {
    const output = yield* gitIn(folder)([
      "merge",
      "--quiet",
      "--ff-only",
      "--no-overwrite-ignore",
      "--no-autostash",
      "--no-verify-signatures",
      commit,
    ]);
    if (output.code === null) return yield* refused("Git took too long.");
    return output.code === 0 ? null : shownOutput(output.stderr) || "Git refused the update.";
  });

  /**
   * Finishes a move that was stopped, if every file is still as in one of the two commits. Answers
   * whether it did.
   */
  const finish = Effect.fn("skillClone.finish")(function* (
    folder: string,
    from: string,
    to: string,
  ) {
    const head = yield* headOf(folder);
    if ((head !== from && head !== to) || !(yield* isOnBranch(folder))) return false;
    if (!(yield* hasCommit(folder, to))) return false;
    const isAllOurs =
      inTheWay(yield* unlike(folder, from, { withIgnored: true }), yield* unlike(folder, to))
        .length === 0;
    if (!isAllOurs) return false;
    const staged = yield* stagedSince(folder, from);
    if (staged.length > 0 && (yield* stagedSince(folder, to)).length > 0) return false;
    const now = yield* Clock.currentTimeMillis;
    yield* attempt("Git is still busy with the skills.", async () => {
      for (const name of LOCKS) {
        const file = NodePath.join(folder, ".git", name);
        const found = await orNull(NodeFSP.lstat(file));
        if (found === null) continue;
        // The Git of the stopped update may still run.
        if (now - found.mtimeMs < MINUTE) throw new Error("Check again in a minute");
        await NodeFSP.unlink(file);
      }
    });
    yield* must(gitIn(folder)(["reset", "--quiet", "--hard", to]));
    return true;
  });

  return { look, hasCommit, leadsTo, trees, putPack, make, moveOn, finish };
});
export type SkillClones = Effect.Success<ReturnType<typeof makeSkillClones>>;
