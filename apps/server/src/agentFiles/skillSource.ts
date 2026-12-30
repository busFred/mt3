/** Reads what is pushed in a repository from its commit, without touching what is checked out. */
import { PluginName } from "@t3tools/contracts/agentFiles";
import {
  SKILL_PACK_MAX_BYTES,
  type SkillFile,
  type SkillPack,
  type SkillSyncAgent,
  type SkillSyncPlugin,
  type SkillSyncWanted,
} from "@t3tools/contracts/skillSync";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type * as ProcessRunner from "../processRunner.ts";
import {
  MARKETPLACE_FILE,
  parseMarketplace,
  pluginFile,
  readVersion,
  repositoryId,
} from "./pluginManifests.ts";
import { gitEnvironment, runCommand } from "./runCommand.ts";
import type { Pushed } from "./SkillSend.ts";
import { isLeftByUse, refused, type SkillSyncProblem } from "./skillVersions.ts";

const isPluginName = Schema.is(PluginName);

/** What a repository can hold, by Git's number for it, and no other machine gets from it. */
const NOT_A_FILE: Record<string, string> = { "120000": "a link", "160000": "a repo of its own" };

type Runner = ProcessRunner.ProcessRunner["Service"];

const makeGit = Effect.fn("skillSource.git")(function* (runner: Runner, folder: string) {
  const env = yield* gitEnvironment();
  return (...args: ReadonlyArray<string>) =>
    runCommand(runner, { command: "git", args, cwd: folder, env });
});

const listFiles = Effect.fn("skillSource.listFiles")(function* (
  git: Effect.Success<ReturnType<typeof makeGit>>,
  tree: string,
) {
  const listed = yield* git("ls-tree", "-r", "-l", "-z", "--full-tree", tree);
  if (listed.code !== 0) return yield* refused("Git could not read the repo's files.");
  return listed.stdout.split("\0").flatMap((line) => {
    const [, mode, id, size, path] = /^(\d+) \w+ ([\da-f]+) +([\d-]+)\t([^]+)$/.exec(line) ?? [];
    if (mode === undefined || id === undefined || path === undefined) return [];
    return [{ mode, id, size: Number(size), path }];
  });
});

const namesHooks = (manifest: string) => {
  try {
    return Object.hasOwn(JSON.parse(manifest), "hooks");
  } catch {
    return false;
  }
};

export const readSkillSource = Effect.fn("readSkillSource")(function* (
  runner: Runner,
  folder: string,
  { commit, address }: Pushed,
): Effect.fn.Return<SkillSyncWanted, SkillSyncProblem> {
  const git = yield* makeGit(runner, folder);
  const textAt = (file: string) =>
    Effect.map(git("cat-file", "blob", `${commit}:${file}`), ({ code, stdout }) =>
      code === 0 ? stdout : "",
    );
  const manifest = yield* textAt(MARKETPLACE_FILE);
  const marketplace = parseMarketplace(manifest);
  if (marketplace === null) {
    return yield* refused("The pushed version of this repo lists no plugins.");
  }
  const files = yield* listFiles(git, commit);

  const plugins: Array<SkillSyncPlugin> = [];
  for (const { name, folder: place } of marketplace.plugins) {
    const prefix = place === "" ? "" : `${place}/`;
    const inside = files.filter(({ path }) => path.startsWith(prefix));
    const tree = yield* git("rev-parse", "--quiet", "--verify", `${commit}:${place}`);
    if (inside.length === 0 || tree.code !== 0) {
      return yield* refused(`The pushed version of this repo has no files for ${name}.`);
    }
    for (const { mode, path } of inside) {
      const names = path.split("/");
      const isLeft = names.some((one, index) => isLeftByUse(one, index < names.length - 1));
      const kind = isLeft ? "left there by a program" : NOT_A_FILE[mode];
      if (kind !== undefined) {
        return yield* refused(`${path} is ${kind}, which can't go to every machine.`);
      }
    }
    const has = (file: string) => inside.some(({ path }) => path === prefix + file);
    const skills = inside.flatMap(({ path }) => {
      const [, skill] = /^skills\/([^/]+)\/SKILL\.md$/.exec(path.slice(prefix.length)) ?? [];
      return isPluginName(skill) ? [skill] : [];
    });
    const own = yield* textAt(pluginFile(place));
    // Claude loads a linked folder only with a manifest of its own.
    const agents: Array<SkillSyncAgent> = own === "" ? [] : ["claude"];
    if (skills.length > 0) agents.push("codex", "muse");
    plugins.push({
      name: PluginName.make(name),
      version: readVersion(own, null) ?? readVersion(manifest, name) ?? null,
      tree: tree.stdout.trim(),
      skills,
      agents,
      hasScripts: has("hooks/hooks.json") || namesHooks(own),
    });
  }
  return { repository: repositoryId(address), commit, plugins };
});

/** All files of plugins, as they were pushed. */
export const packSkillSource = Effect.fn("packSkillSource")(function* (
  runner: Runner,
  folder: string,
  trees: ReadonlyArray<string>,
): Effect.fn.Return<SkillPack, SkillSyncProblem> {
  const git = yield* makeGit(runner, folder);
  const env = yield* gitEnvironment();
  const listed = yield* Effect.forEach(trees, (tree) => listFiles(git, tree));
  const all = listed.flat();
  if (all.reduce((sum, { size }) => sum + size, 0) > SKILL_PACK_MAX_BYTES) {
    return yield* refused("The repo is too large to send to every machine.");
  }
  const chunks: Array<Uint8Array> = [];
  // The runner keeps text only, and these are bytes.
  const ended = yield* runner
    .run({
      command: "git",
      args: ["cat-file", "--batch=%(objectsize)"],
      cwd: folder,
      env,
      stdin: all.map(({ id }) => `${id}\n`).join(""),
      timeout: "2 minutes",
      maxOutputBytes: 1024,
      outputMode: "truncate",
      onStdoutChunk: (chunk) => {
        chunks.push(chunk);
      },
    })
    .pipe(Effect.orElseSucceed(() => null));
  if (ended === null || Number(ended.code) !== 0) {
    return yield* refused("Git could not read the repo's files.");
  }
  const bytes = Buffer.concat(chunks);
  let at = 0;
  const read = ({ mode, path, size }: (typeof all)[number]): SkillFile => {
    // Each file comes after a line with its size, and ends with a line break.
    const start = at + `${size}\n`.length;
    at = start + size + 1;
    const data = bytes.subarray(start, start + size).toString("base64");
    return { path, isProgram: mode === "100755", data };
  };
  return {
    plugins: trees.map((tree, index) => ({ tree, files: (listed[index] ?? []).map(read) })),
  };
});
