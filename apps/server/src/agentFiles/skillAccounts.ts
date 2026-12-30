/** The homes of the agents that are switched on and installed here, and what each loads skills from. */
// oxlint-disable effecttsgo/node-builtin-import -- links must be told from what they lead to, which Effect's FileSystem cannot do
import * as NodeFSP from "node:fs/promises";

import {
  AntigravitySettings,
  ClaudeSettings,
  CodexSettings,
  resolveProviderInstanceEnabled,
  type ServerSettings,
} from "@t3tools/contracts/settings";
import type { SkillSyncAgent, SkillSyncPlugin } from "@t3tools/contracts/skillSync";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import { MuseSettings } from "@t3tools/provider-muse/settings";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isCommandAvailable } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as AntigravityInstallation from "../provider/AntigravityInstallation.ts";
import * as CodexInstallation from "../provider/CodexInstallation.ts";
import { resolveClaudeSdkExecutablePath } from "../provider/Drivers/ClaudeExecutable.ts";
import {
  makeClaudeEnvironment,
  mergeClaudeProcessEnvironment,
  resolveClaudeHomePath,
} from "../provider/Drivers/ClaudeHome.ts";
import { resolveCodexHomeLayout } from "../provider/Drivers/CodexHomeLayout.ts";
import { deriveProviderInstanceConfigMap } from "../provider/ProviderInstanceRegistryHydration.ts";

const decodeClaude = Schema.decodeUnknownOption(ClaudeSettings);
const decodeCodex = Schema.decodeUnknownOption(CodexSettings);
const decodeMuse = Schema.decodeUnknownOption(MuseSettings);
const decodeAntigravity = Schema.decodeUnknownOption(AntigravitySettings);

/** A plugin the agent installed itself. With a link beside it Codex and Muse show each skill twice. */
export interface InstalledPlugin {
  readonly folder: string;
  readonly uninstall: ReadonlyArray<string>;
}

export interface SkillAccount {
  readonly agent: Exclude<SkillSyncAgent, "antigravity">;
  readonly home: string;
  /** Where links go. */
  readonly folder: string;
  /** Muse finds single skills there, the others whole plugins. */
  readonly linksSkills: boolean;
  /** Fails when the agent's list can't be read: not knowing must not pass for "none". */
  readonly installed: (plugin: string) => Promise<ReadonlyArray<InstalledPlugin>>;
  readonly command: string;
  readonly environment: NodeJS.ProcessEnv;
}

const decodeClaudeInstalls = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      plugins: Schema.Record(
        Schema.String,
        Schema.Array(Schema.Struct({ scope: Schema.String, installPath: Schema.String })),
      ),
    }),
  ),
);
const decodeMuseInstalls = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      plugins: Schema.Record(Schema.String, Schema.Struct({ cache_path: Schema.String })),
    }),
  ),
);

const orWhenMissing = <A>(promise: Promise<A>, missing: A): Promise<A> =>
  promise.catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT") return missing;
    throw cause;
  });
const readList = (file: string) =>
  orWhenMissing(NodeFSP.readFile(file, "utf8"), '{ "plugins": {} }');

export const skillAccounts = Effect.fn("skillAccounts")(function* (settings: ServerSettings) {
  const path = yield* Path.Path;
  const host = yield* HostProcess.Environment;
  const userHome = yield* HostProcess.HomeDirectory;
  const codexInstallation = yield* CodexInstallation.CodexInstallation;
  const antigravityInstallation = yield* AntigravityInstallation.AntigravityInstallation;

  const found = new Map<string, SkillAccount>();
  // Its sessions here see `~/.gemini/config/skills` and none of its plugins. Whether it follows a link
  // there needs a sign-in to try, so none is made.
  let hasAntigravity = false;
  const add = Effect.fn("skillAccounts.add")(function* (account: SkillAccount) {
    const key = `${account.agent}\n${account.home}`;
    if (found.has(key)) return;
    if (!(yield* isCommandAvailable(account.command, { env: account.environment }))) return;
    found.set(key, account);
  });

  for (const instance of Object.values(deriveProviderInstanceConfigMap(settings))) {
    if (!resolveProviderInstanceEnabled(instance)) continue;
    const own = instance.config ?? {};
    const environment = yield* mergeProviderInstanceEnvironment(instance.environment, host);
    const binary = (configured: string, name: string) =>
      expandHomePath(configured.trim() || name, userHome);
    if (instance.driver === "claudeAgent") {
      const claude = Option.getOrUndefined(decodeClaude(own));
      if (claude === undefined) continue;
      const env = yield* makeClaudeEnvironment(
        claude,
        yield* mergeClaudeProcessEnvironment(claude, instance.environment, host),
      );
      const home = yield* resolveClaudeHomePath(claude, env);
      yield* add({
        agent: "claude",
        home,
        folder: path.join(home, "skills"),
        linksSkills: false,
        installed: async (plugin) => {
          const list = await readList(path.join(home, "plugins", "installed_plugins.json"));
          return Object.entries(decodeClaudeInstalls(list).plugins).flatMap(([id, installs]) => {
            const install = installs.find(({ scope }) => scope === "user");
            return install === undefined || id.slice(0, id.lastIndexOf("@")) !== plugin
              ? []
              : [
                  {
                    folder: install.installPath,
                    uninstall: ["plugin", "uninstall", id, "--scope", "user", "--keep-data"],
                  },
                ];
          });
        },
        command: yield* resolveClaudeSdkExecutablePath(binary(claude.binaryPath, "claude"), env),
        environment: env,
      });
    } else if (instance.driver === "codex") {
      const codex = Option.getOrUndefined(decodeCodex(own));
      if (codex === undefined) continue;
      const isManaged = codex.setupMode === "managed";
      const codexHome = environment.CODEX_HOME?.trim() ?? "";
      const isMoved = !isManaged && codex.homePath.trim() === "" && codexHome !== "";
      const { sharedHomePath: home } = yield* resolveCodexHomeLayout(
        isMoved ? { ...codex, homePath: codexHome } : codex,
      );
      const command = isManaged
        ? yield* codexInstallation.resolve().pipe(
            Effect.map(({ executablePath }) => executablePath),
            Effect.orElseSucceed(() => null),
          )
        : binary(codex.binaryPath, "codex");
      if (command === null) continue;
      yield* add({
        agent: "codex",
        home,
        // Every account reads this one.
        folder: path.join(environment.HOME || userHome, ".agents", "skills"),
        linksSkills: false,
        installed: async (plugin) => {
          const cache = path.join(home, "plugins", "cache");
          const all: Array<InstalledPlugin> = [];
          for (const marketplace of await orWhenMissing(NodeFSP.readdir(cache), [])) {
            const folder = path.join(cache, marketplace, plugin);
            const versions = await NodeFSP.readdir(folder).catch((cause) => {
              if (cause.code === "ENOENT" || cause.code === "ENOTDIR") return [];
              throw cause;
            });
            if (versions.length === 0) continue;
            all.push({ folder, uninstall: ["plugin", "remove", `${plugin}@${marketplace}`] });
          }
          return all;
        },
        command,
        environment: { ...environment, CODEX_HOME: home },
      });
    } else if (instance.driver === "muse") {
      const muse = Option.getOrUndefined(decodeMuse(own));
      if (muse === undefined) continue;
      const base = environment.HOME || userHome;
      const home = path.join(
        environment.XDG_CONFIG_HOME?.trim() || path.join(base, ".config"),
        "muse",
      );
      const data = path.join(
        environment.XDG_DATA_HOME?.trim() || path.join(base, ".local", "share"),
        "muse",
      );
      yield* add({
        agent: "muse",
        home,
        folder: path.join(home, "skills"),
        linksSkills: true,
        installed: async (plugin) => {
          const { plugins } = decodeMuseInstalls(
            await readList(path.join(data, "plugins", "installed.json")),
          );
          const install = Object.hasOwn(plugins, plugin) ? plugins[plugin] : undefined;
          return install === undefined
            ? []
            : [
                {
                  folder: path.resolve(data, install.cache_path),
                  uninstall: ["plugins", "remove", plugin],
                },
              ];
        },
        command: binary(muse.binaryPath, "muse"),
        environment: { ...environment, MUSE_NO_AUTO_UPDATE: "1" },
      });
    } else if (instance.driver === "antigravity") {
      const antigravity = Option.getOrUndefined(decodeAntigravity(own));
      if (antigravity === undefined) continue;
      const command = yield* antigravityInstallation
        .resolve(antigravity.binaryPath, environment)
        .pipe(
          Effect.map(({ executablePath }) => executablePath),
          Effect.orElseSucceed(() => null),
        );
      hasAntigravity ||=
        command !== null && (yield* isCommandAvailable(command, { env: environment }));
    }
  }
  return { accounts: [...found.values()], hasAntigravity };
});

/** What a plugin needs in an agent's folder: the name there, and the place in the repository. */
export const linksOf = (account: SkillAccount, { name, folder, skills }: SkillSyncPlugin) =>
  account.linksSkills
    ? skills.map((skill) => ({
        name: skill,
        to: [folder, "skills", skill].filter(Boolean).join("/"),
      }))
    : [{ name, to: folder }];
