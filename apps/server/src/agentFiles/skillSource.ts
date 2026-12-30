/** Reads what is pushed in a repository from its commit, without touching what is checked out. */
import { PluginName } from "@t3tools/contracts/agentFiles";
import {
  SKILL_PACK_MAX_BYTES,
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

const isPluginName = Schema.is(PluginName);

export class SkillSourceError extends Schema.TaggedError<SkillSourceError>()("SkillSourceError", {
  message: Schema.String,
}) {}
const refused = (message: string) => new SkillSourceError({ message });

type Runner = ProcessRunner.ProcessRunner["Service"];

const makeGit = Effect.fn("skillSource.git")(function* (runner: Runner, folder: string) {
  const env = yield* gitEnvironment();
  return (...args: ReadonlyArray<string>) =>
    runCommand(runner, { command: "git", args, cwd: folder, env });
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
): Effect.fn.Return<SkillSyncWanted, SkillSourceError> {
  const git = yield* makeGit(runner, folder);
  const textAt = (file: string) =>
    Effect.map(git("cat-file", "blob", `${commit}:${file}`), ({ code, stdout }) =>
      code === 0 ? stdout : "",
    );
  const manifest = yield* textAt(MARKETPLACE_FILE);
  const marketplace = parseMarketplace(manifest);
  if (marketplace === null || marketplace.plugins.length === 0) {
    return yield* refused("The pushed version of this repo lists no plugins.");
  }
  // Agents load skills from `~/.agents/skills`; the clone would be in its place.
  if (marketplace.name.toLowerCase() === "skills") {
    return yield* refused('This repo is named "skills", like the folder agents read. Rename it.');
  }
  const listed = yield* git("ls-tree", "-r", "-z", "--full-tree", commit);
  if (listed.code !== 0) return yield* refused("Git could not read the repo's files.");
  const files = listed.stdout.split("\0").flatMap((line) => {
    const [, mode, path] = /^(\d+) \w+ [\da-f]+\t([^]+)$/.exec(line) ?? [];
    return mode === undefined || path === undefined ? [] : [{ mode, path }];
  });

  const plugins: Array<SkillSyncPlugin> = [];
  for (const { name, folder: place } of marketplace.plugins) {
    const prefix = place === "" ? "" : `${place}/`;
    const inside = files.filter(({ path }) => path.startsWith(prefix));
    const tree = yield* git("rev-parse", "--quiet", "--verify", `${commit}:${place}`);
    if (inside.length === 0 || tree.code !== 0) {
      return yield* refused(`The pushed version of this repo has no files for ${name}.`);
    }
    const strange = inside.find(({ mode }) => mode === "160000" || mode === "120000");
    if (strange !== undefined) {
      return yield* refused(
        strange.mode === "160000"
          ? `${strange.path} is a repo of its own, which can't go to every machine.`
          : `${strange.path} is a link, which can't go to every machine.`,
      );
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
      folder: place,
      tree: tree.stdout.trim(),
      skills,
      agents,
      hasScripts: has("hooks/hooks.json") || namesHooks(own),
    });
  }
  return {
    marketplace: PluginName.make(marketplace.name),
    repository: repositoryId(address),
    address,
    commit,
    plugins,
  };
});

/** Everything of `commit` that a machine with `have` lacks. */
export const packSkillSource = Effect.fn("packSkillSource")(function* (
  runner: Runner,
  folder: string,
  commit: string,
  have: string | null,
): Effect.fn.Return<SkillPack, SkillSourceError> {
  const git = yield* makeGit(runner, folder);
  if ((yield* git("rev-parse", "--is-shallow-repository")).stdout.trim() !== "false") {
    return yield* refused("This repo was cloned without its history. Clone it whole.");
  }
  const isKnown = have !== null && (yield* git("cat-file", "-e", `${have}^{commit}`)).code === 0;
  const chunks: Array<Uint8Array> = [];
  let bytes = 0;
  // The runner keeps text only, and these are bytes.
  const ended = yield* runner
    .run({
      command: "git",
      args: ["pack-objects", "--revs", "--stdout", "--quiet"],
      cwd: folder,
      env: yield* gitEnvironment(),
      stdin: `${commit}\n${isKnown ? `^${have}\n` : ""}`,
      timeout: "2 minutes",
      maxOutputBytes: 1024,
      outputMode: "truncate",
      onStdoutChunk: (chunk) => {
        bytes += chunk.length;
        if (bytes <= SKILL_PACK_MAX_BYTES) chunks.push(chunk);
      },
    })
    .pipe(Effect.orElseSucceed(() => null));
  if (ended === null || Number(ended.code) !== 0) {
    return yield* refused("Git could not pack the repo.");
  }
  if (bytes > SKILL_PACK_MAX_BYTES) {
    return yield* refused("The repo is too large to send to every machine.");
  }
  return { data: Buffer.concat(chunks).toString("base64") };
});
