/** The agents that are used here, and what each loads skills from. */
// oxlint-disable effecttsgo/node-builtin-import -- the agents' own lists are read in plain async code
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { SkillSyncAgent, SkillSyncPlugin } from "@t3tools/contracts/skillSync";
import * as Schema from "effect/Schema";

import type { AgentHomes } from "./AgentFiles.ts";
import { orNull } from "./skillRecord.ts";

export interface SkillAccount {
  readonly agent: SkillSyncAgent;
  /** Where links go, by its real path. */
  readonly folder: string;
  /** Muse finds single skills there, the others whole plugins. */
  readonly linksSkills: boolean;
  /**
   * Whether the agent installed a plugin of that name itself. Fails when its list can't be read: not
   * knowing must not pass for "no".
   */
  readonly hasInstalled: (plugin: string) => Promise<boolean>;
}

const decodeInstalls = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ plugins: Schema.Record(Schema.String, Schema.Unknown) })),
);
const installsIn = async (file: string) =>
  decodeInstalls((await orNull(NodeFSP.readFile(file, "utf8"))) ?? '{ "plugins": {} }').plugins;
/** Not only for one project. */
const isForUser = Schema.is(Schema.Struct({ scope: Schema.Literal("user") }));

/** Where a path leads, whether or not the last part of it is there. */
export async function realPlace(target: string): Promise<string> {
  const real = await orNull(NodeFSP.realpath(target));
  const parent = NodePath.dirname(target);
  if (real !== null || parent === target) return real ?? target;
  return NodePath.join(await realPlace(parent), NodePath.basename(target));
}

/** An agent without a home was never used here. */
export async function skillAccounts(homes: AgentHomes): Promise<ReadonlyArray<SkillAccount>> {
  const usedOf = async (folders: ReadonlyArray<string>) => {
    const found = await Promise.all(folders.map((folder) => orNull(NodeFSP.stat(folder))));
    return folders.filter((_, index) => found[index]?.isDirectory() === true);
  };
  const accounts: Array<SkillAccount> = [];
  const add = async (
    agent: SkillSyncAgent,
    folder: string,
    hasInstalled: SkillAccount["hasInstalled"],
  ) =>
    accounts.push({
      agent,
      folder: await realPlace(folder),
      linksSkills: agent === "muse",
      hasInstalled,
    });

  for (const home of await usedOf(homes.claudeHomes)) {
    await add("claude", NodePath.join(home, "skills"), async (plugin) => {
      const all = await installsIn(NodePath.join(home, "plugins", "installed_plugins.json"));
      return Object.entries(all).some(
        ([id, installs]) =>
          id.slice(0, id.lastIndexOf("@")) === plugin &&
          Array.isArray(installs) &&
          installs.some((install) => isForUser(install)),
      );
    });
  }
  const codexHomes = await usedOf(homes.codexHomes);
  if (codexHomes.length > 0) {
    // Every account reads this one.
    await add("codex", NodePath.join(homes.home, ".agents", "skills"), async (plugin) => {
      for (const home of codexHomes) {
        const cache = NodePath.join(home, "plugins", "cache");
        for (const marketplace of (await orNull(NodeFSP.readdir(cache))) ?? []) {
          const versions = await orNull(NodeFSP.readdir(NodePath.join(cache, marketplace, plugin)));
          if (versions !== null && versions.length > 0) return true;
        }
      }
      return false;
    });
  }
  for (const home of await usedOf(homes.museHomes)) {
    await add("muse", NodePath.join(home, "skills"), async (plugin) => {
      for (const data of homes.museData) {
        const all = await installsIn(NodePath.join(data, "plugins", "installed.json"));
        if (Object.hasOwn(all, plugin)) return true;
      }
      return false;
    });
  }
  // Its sessions here take over none of its plugins, and whether it follows a link to a single skill
  // needs a sign-in to try.
  if ((await usedOf(homes.geminiHomes)).length > 0) {
    await add("antigravity", NodePath.join(homes.home, ".gemini"), async () => false);
  }
  return accounts;
}

/** What a plugin needs in an agent's folder: the name there, and the place in the repository. */
export const linksOf = (account: SkillAccount, { name, folder, skills }: SkillSyncPlugin) =>
  account.linksSkills
    ? skills.map((skill) => ({
        name: skill,
        to: [folder, "skills", skill].filter(Boolean).join("/"),
      }))
    : [{ name, to: folder }];
