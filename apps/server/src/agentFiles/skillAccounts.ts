/** The agents that are used here, and what each loads skills from. */
// oxlint-disable effecttsgo/node-builtin-import -- the agents' own lists are read in plain async code
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type { SkillSyncAgent } from "@t3tools/contracts/skillSync";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Schema from "effect/Schema";

import type { AgentHomes } from "./AgentFiles.ts";
import { orNull } from "./skillVersions.ts";

/** A folder agents load skills from, by its real path. Several accounts can read one. */
export interface SkillFolder {
  readonly folder: string;
  /** One for each account that reads it. */
  readonly agents: ReadonlyArray<SkillSyncAgent>;
  /** Muse finds single skills there, the others whole plugins. */
  readonly linksSkills: boolean;
  /** Why nothing can be linked there, in words for the user. */
  readonly noLinks: string | null;
  /**
   * Whether one of these agents installed a plugin of that name itself. Fails when a list can't be
   * read: not knowing must not pass for "no".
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

// Whether Muse follows the links of Windows is not documented. Set this once it was tried there.
const MUSE_FOLLOWS_WINDOWS_LINKS: boolean = false;

const whyNoLinks = (folder: string, isForMuse: boolean, platform: NodeJS.Platform) => {
  if (platform !== "win32") return null;
  if (isNetworkPath(folder)) {
    return `${folder} is on another computer. Windows can't make links there, so agents that use it don't get the skills.`;
  }
  return isForMuse && !MUSE_FOLLOWS_WINDOWS_LINKS
    ? "Muse does not get the skills on Windows yet."
    : null;
};

/** An agent without a home was never used here. */
export async function skillFolders(
  homes: AgentHomes,
  platform: NodeJS.Platform,
): Promise<ReadonlyArray<SkillFolder>> {
  const usedOf = async (folders: ReadonlyArray<string>) => {
    const found = await Promise.all(folders.map((folder) => orNull(NodeFSP.stat(folder))));
    return folders.filter((_, index) => found[index]?.isDirectory() === true);
  };
  type HasInstalled = SkillFolder["hasInstalled"];
  const readers = new Map<string, Array<{ agent: SkillSyncAgent; hasInstalled: HasInstalled }>>();
  const add = async (agent: SkillSyncAgent, place: string, hasInstalled: HasInstalled) => {
    const folder = await realPlace(place);
    readers.set(folder, [...(readers.get(folder) ?? []), { agent, hasInstalled }]);
  };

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
  return [...readers].map(([folder, all]) => {
    const linksSkills = all.every(({ agent }) => agent === "muse");
    return {
      folder,
      agents: all.map(({ agent }) => agent),
      linksSkills,
      noLinks: whyNoLinks(folder, linksSkills, platform),
      hasInstalled: async (plugin) =>
        (await Promise.all(all.map((one) => one.hasInstalled(plugin)))).includes(true),
    };
  });
}
