/**
 * Gives every agent on this machine the pushed plugins of the linked repository. An agent's folder
 * only ever gets links that are missing; nothing in it is replaced or removed. A plugin that was
 * changed here keeps its version until the user says otherwise, and the others go on.
 */
// oxlint-disable effecttsgo/node-builtin-import -- a link must fail where something is already, which Effect's FileSystem does not promise
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";

import { AgentFilesError } from "@t3tools/contracts/agentFiles";
import {
  type SkillPack,
  type SkillSyncApplyInput,
  type SkillSyncAsk,
  type SkillSyncCopy,
  type SkillSyncCopyState,
  type SkillSyncPackInput,
  type SkillSyncPlugin,
  type SkillSyncSourceInput,
  type SkillSyncState,
  type SkillSyncWanted,
  syncAbout,
} from "@t3tools/contracts/skillSync";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ProcessRunner from "../processRunner.ts";
import * as AgentFiles from "./AgentFiles.ts";
import { realPlace, type SkillFolder, skillFolders } from "./skillAccounts.ts";
import * as SkillSend from "./SkillSend.ts";
import { packSkillSource, readSkillSource } from "./skillSource.ts";
import {
  isChanged,
  isLink,
  linkAt,
  refused,
  SkillSyncProblem,
  type SkillVersion,
  type SkillVersions,
  skillVersions,
  withMachineLock,
} from "./skillVersions.ts";

const failed = ({ message }: { readonly message: string }) =>
  new AgentFilesError({ failure: "operation_failed", message });

/** Nobody waits for it, and the others wait until it ends. */
const BACKGROUND_LIMIT = Duration.seconds(15);

const isProblem = Schema.is(SkillSyncProblem);
const problemOf = (cause: unknown) =>
  isProblem(cause)
    ? cause
    : refused(
        cause instanceof Error
          ? `The skills here could not be read or changed. ${cause.message.split(",")[0]}.`
          : "The skills here could not be read or changed.",
      );
const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: problemOf });

interface Opened {
  /** Without those in `clashing`. */
  readonly wanted: SkillSyncWanted;
  readonly clashing: ReadonlyArray<SkillSyncPlugin>;
  /** What can't be done here and why, for the user. */
  readonly notes: ReadonlyArray<string>;
  /** Of those, what the user has to repair. */
  readonly faults: ReadonlyArray<string>;
  readonly folders: ReadonlyArray<SkillFolder>;
  readonly versions: SkillVersions;
  readonly now: number;
}

/** Of names that Windows takes for one, only the first is kept. */
const withoutClashes = (
  plugins: ReadonlyArray<SkillSyncPlugin>,
  { sameName }: Pick<SkillVersions, "sameName">,
) => {
  const kept: Array<SkillSyncPlugin> = [];
  const clashing: Array<SkillSyncPlugin> = [];
  const skills: Array<{ readonly skill: string; readonly plugin: string }> = [];
  const faults: Array<string> = [];
  const notes: Array<string> = [];
  const isClash = (left: string, right: string) => left !== right && sameName(left, right);
  for (const plugin of plugins) {
    const first = kept.find(({ name }) => isClash(name, plugin.name));
    if (first !== undefined) {
      clashing.push(plugin);
      faults.push(
        `Windows can't tell the plugin ${plugin.name} from ${first.name}, so only ${first.name} is here. Rename one in the repo.`,
      );
      continue;
    }
    kept.push(plugin);
    for (const skill of plugin.skills) {
      const other = skills.find((one) => isClash(one.skill, skill));
      if (other === undefined) skills.push({ skill, plugin: plugin.name });
      else {
        notes.push(
          `Windows can't tell the skill ${skill} of ${plugin.name} from ${other.skill} of ${other.plugin}. So Muse gets only one of these plugins. Rename a skill in the repo.`,
        );
      }
    }
  }
  return { kept, clashing, faults, notes };
};

/** What is in use of each plugin, null for nothing. One that could not be read is not in it. */
const lookAll = async ({ wanted, versions }: Opened) => {
  const found = new Map<string, SkillVersion | null>();
  const problems: Array<string> = [];
  const wantedNames = wanted.plugins.map(({ name }) => name);
  const others = (await versions.livePlugins()).filter(
    (name) => !wantedNames.some((wanted) => versions.sameName(wanted, name)),
  );
  for (const name of new Set([...wantedNames, ...others])) {
    try {
      found.set(name, await versions.inUse(name));
    } catch (cause) {
      problems.push(problemOf(cause).message);
    }
  }
  return { found, problems };
};
type Looked = Awaited<ReturnType<typeof lookAll>>;

/** What one plugin is in a folder, and the links that are missing there. */
const judgeOne = async (
  { versions }: Opened,
  { folder, linksSkills, hasInstalled }: SkillFolder,
  plugin: SkillSyncPlugin,
  version: SkillVersion | null,
): Promise<{ readonly state: SkillSyncCopyState; readonly links: ReadonlyArray<string> }> => {
  const none = (state: SkillSyncCopyState) => ({ state, links: [] });
  if (await hasInstalled(plugin.name)) return none("own");
  const links = linksSkills
    ? plugin.skills.map((skill) => versions.liveSkill(skill))
    : [versions.livePlugin(plugin.name)];
  // Beside a link to the plugin, a copy of one of its skills would show twice.
  const names = linksSkills ? plugin.skills : [plugin.name, ...plugin.skills];
  for (const name of names) {
    const leads = await linkAt(NodePath.join(folder, name));
    if (leads !== null && !(leads && versions.isOurs(leads, name))) return none("own");
  }
  let isWhole = true;
  for (const skill of linksSkills ? plugin.skills : []) {
    const holder = await versions.holderOf(skill);
    // Muse knows a skill by its name alone, so two plugins can't both have one of that name.
    if (holder !== null && !versions.sameName(holder.plugin, plugin.name)) {
      return none("unsupported");
    }
    // An update that was stopped switched the plugin, and not each of its skills yet.
    isWhole &&= versions.sameName(holder?.place ?? "", version?.place ?? "");
  }
  if (version === null) return none("missing");
  const missing: Array<string> = [];
  for (const link of links) {
    if ((await linkAt(NodePath.join(folder, NodePath.basename(link)))) === null) missing.push(link);
  }
  if (missing.length > 0) return { state: "missing", links: missing };
  if (isChanged(version)) return none("edited");
  return none(isWhole && version.tree === plugin.tree ? "current" : "behind");
};

/** What each account has of each plugin. */
const judge = async (opened: Opened, { found, problems: before }: Looked) => {
  const copies: Array<SkillSyncCopy> = [];
  const links: Array<{ readonly folder: string; readonly target: string }> = [];
  const problems = [...before];
  for (const place of opened.folders) {
    const isAbleTo = (plugin: SkillSyncPlugin) => (agent: SkillSyncCopy["agent"]) =>
      place.noLinks === null &&
      plugin.agents.includes(agent) &&
      (agent === "muse") === place.linksSkills;
    for (const plugin of opened.clashing) {
      const isAble = isAbleTo(plugin);
      for (const agent of place.agents) {
        const state = isAble(agent) ? "missing" : "unsupported";
        copies.push({ agent, plugin: plugin.name, state });
      }
    }
    for (const plugin of opened.wanted.plugins) {
      const isAble = isAbleTo(plugin);
      const version = found.get(plugin.name);
      let state: SkillSyncCopyState = "unknown";
      if (version !== undefined && place.agents.some(isAble)) {
        try {
          const judged = await judgeOne(opened, place, plugin, version);
          state = judged.state;
          for (const target of judged.links) links.push({ folder: place.folder, target });
        } catch (cause) {
          problems.push(problemOf(cause).message);
        }
      }
      for (const agent of place.agents) {
        copies.push({ agent, plugin: plugin.name, state: isAble(agent) ? state : "unsupported" });
      }
    }
  }
  return { copies, links, problems };
};

const asksOf = async ({ wanted, versions, now }: Opened, { found }: Looked) => {
  const asks: Array<{ readonly ask: SkillSyncAsk; readonly version: SkillVersion }> = [];
  const add = (kind: SkillSyncAsk["kind"], version: SkillVersion) => {
    const { plugin: name, place, now: files } = version;
    const plugin = kind === "changed" && wanted.plugins.find((one) => one.name === name);
    // With what "Use the new one" would bring: a yes to one version is none to the next.
    const next = plugin ? plugin.tree : null;
    const seen = JSON.stringify([wanted.repository, kind, name, place, files, next]);
    const question = NodeCrypto.createHash("sha256").update(seen).digest("hex");
    asks.push({ ask: { kind, name, question }, version });
  };
  for (const [name, version] of found) {
    if (version === null) continue;
    if (!wanted.plugins.some((plugin) => versions.sameName(plugin.name, name))) {
      add("left", version);
    } else if (isChanged(version)) add("changed", version);
  }
  for (const version of await versions.changedOld(now)) add("changedOld", version);
  return asks;
};

/** The files of a version are here already, or come with `pack`. */
const bring = ({ versions }: Opened, { name, tree }: SkillSyncPlugin, pack?: SkillPack) =>
  versions.bring(name, tree, pack?.plugins.find((plugin) => plugin.tree === tree)?.files);

/** Brings what needs no word of the user. One plugin that fails does not hold up the others. */
const update = async (opened: Opened, pack: SkillPack | undefined) => {
  const { wanted, versions, now } = opened;
  const needs = new Set<string>();
  const problems: Array<string> = [];
  const tries = (run: () => Promise<unknown>) =>
    run().catch((cause: unknown) => problems.push(problemOf(cause).message));
  for (const plugin of wanted.plugins) {
    await tries(async () => {
      const version = await versions.inUse(plugin.name);
      if (version !== null && (isChanged(version) || version.tree === plugin.tree)) return;
      const place = await bring(opened, plugin, pack);
      if (place === null) needs.add(plugin.tree);
      else await versions.use(plugin.name, place, now);
    });
  }
  await tries(() => versions.placeSkills(wanted.plugins));
  await tries(async () => {
    for (const { folder, target } of (await judge(opened, await lookAll(opened))).links) {
      if ((await linkAt(target)) === null) continue;
      const problem = await versions.offer(target, folder);
      if (problem !== null) problems.push(problem);
    }
  });
  return { needs: [...needs], problems };
};

/** Does what the user said yes to, unless something is different from what they saw. */
const settle = async (opened: Opened, input: SkillSyncApplyInput) => {
  const { wanted, versions, now } = opened;
  const asked = (await asksOf(opened, await lookAll(opened))).find(
    ({ ask }) => ask.question === input.question,
  );
  if (asked === undefined) throw refused("This changed in the meantime. Look again.");
  const { ask, version } = asked;
  if (ask.kind === "changed") {
    const plugin = wanted.plugins.find(({ name }) => name === version.plugin);
    const place = plugin === undefined ? null : await bring(opened, plugin, input.pack);
    if (place === null) throw refused("The new version did not arrive.");
    await versions.use(version.plugin, place, now);
  } else if (ask.kind === "left") await versions.use(version.plugin, null, now);
  await versions.placeSkills(wanted.plugins);
  return isChanged(version) ? versions.keep(version, now) : null;
};

export class SkillSync extends Context.Service<
  SkillSync,
  {
    /** What is pushed in a repository linked here, after asking its remote. */
    readonly source: (
      input: SkillSyncSourceInput,
    ) => Effect.Effect<SkillSyncWanted, AgentFilesError>;
    /** Files of what `source` offered last, and of nothing else in the repository. */
    readonly pack: (input: SkillSyncPackInput) => Effect.Effect<SkillPack, AgentFilesError>;
    /** Only looks. */
    readonly state: (wanted: SkillSyncWanted) => Effect.Effect<SkillSyncState, AgentFilesError>;
    /**
     * Brings the wanted versions and makes missing links, after it did what the user said yes to.
     * Goes on when the caller leaves.
     */
    readonly apply: (input: SkillSyncApplyInput) => Effect.Effect<SkillSyncState, AgentFilesError>;
  }
>()("t3/agentFiles/SkillSync") {}

const make = Effect.gen(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const agentFiles = yield* AgentFiles.AgentFiles;
  const skillSend = yield* SkillSend.SkillSend;
  const serverScope = yield* Effect.scope;
  const oneAtATime = yield* Semaphore.make(1);
  const offered = new Map<string, SkillSyncWanted>();

  const open = Effect.fn("SkillSync.open")(function* (wanted: SkillSyncWanted) {
    const platform = yield* HostProcess.Platform;
    const homes = yield* agentFiles.agentHomes;
    const now = yield* Clock.currentTimeMillis;
    return yield* attempt(async () => {
      const agentsFolder = await realPlace(NodePath.join(homes.home, ".agents"));
      if (platform === "win32" && isNetworkPath(agentsFolder)) {
        throw refused(
          `${agentsFolder} is on another computer. Windows can't make links to skills there.`,
        );
      }
      const versions = skillVersions(agentsFolder, platform);
      for (const place of [versions.own, versions.unfinished]) {
        if (await isLink(place)) {
          const shown = `~/.agents/${NodePath.relative(agentsFolder, place)}`;
          throw refused(`${shown} is a link, so nothing is done there. Remove it.`);
        }
      }
      const folders = await skillFolders(homes, platform);
      const { kept, clashing, faults, notes } = withoutClashes(wanted.plugins, versions);
      return {
        wanted: { ...wanted, plugins: kept },
        clashing,
        faults,
        notes: [...folders.flatMap(({ noLinks }) => noLinks ?? []), ...notes],
        now,
        folders,
        versions,
      };
    });
  });

  const report = Effect.fn("SkillSync.report")(function* (
    opened: Opened,
    { needs, problems }: Awaited<ReturnType<typeof update>>,
    keptAt: string | null = null,
  ) {
    const home = yield* HostProcess.HomeDirectory;
    return yield* attempt(async (): Promise<SkillSyncState> => {
      const looked = await lookAll(opened);
      const judged = await judge(opened, looked);
      const [error = null] = [...problems, ...judged.problems, ...opened.faults];
      return {
        about: syncAbout(opened.wanted),
        needs,
        error: error?.replaceAll(home, "~") ?? null,
        copies: judged.copies,
        asks: (await asksOf(opened, looked)).map(({ ask }) => ask),
        keptAt,
        ...(opened.notes.length === 0
          ? {}
          : { notes: opened.notes.map((note) => note.replaceAll(home, "~")) }),
      };
    });
  });

  /** One at a time, and it goes on when the app that asked is closed. */
  const alone = <A>(running: Effect.Effect<A, AgentFilesError | SkillSyncProblem>) =>
    running.pipe(
      Effect.catchTags({ SkillSyncProblem: (problem) => Effect.fail(failed(problem)) }),
      oneAtATime.withPermits(1),
      Effect.forkIn(serverScope),
      Effect.flatMap(Fiber.join),
    );

  const mustBeLinked = Effect.fn("SkillSync.mustBeLinked")(function* (folder: string) {
    if (!(yield* agentFiles.linkedFolders).includes(folder)) {
      return yield* failed({ message: "This repo is not linked here." });
    }
  });

  return SkillSync.of({
    source: Effect.fn("SkillSync.source")(function* ({ folder, isBackground }) {
      yield* mustBeLinked(folder);
      const pushed = yield* skillSend
        .pushed(folder, isBackground ? BACKGROUND_LIMIT : undefined)
        .pipe(Effect.mapError(failed));
      const wanted = yield* readSkillSource(runner, folder, pushed).pipe(Effect.mapError(failed));
      offered.set(folder, wanted);
      return wanted;
    }),
    pack: Effect.fn("SkillSync.pack")(function* ({ folder, commit, trees }) {
      yield* mustBeLinked(folder);
      const known = offered.get(folder);
      const isOffered = trees.every((tree) => known?.plugins.some((one) => one.tree === tree));
      if (known?.commit !== commit || !isOffered) {
        return yield* failed({ message: "The repo changed in the meantime. Look again." });
      }
      return yield* packSkillSource(runner, folder, trees).pipe(Effect.mapError(failed));
    }),
    state: Effect.fn("SkillSync.state")(function* (wanted) {
      return yield* report(yield* open(wanted), { needs: [], problems: [] });
    }, alone),
    apply: Effect.fn("SkillSync.apply")(function* (input) {
      const opened = yield* open(input.wanted);
      const run = Effect.gen(function* () {
        const folders = opened.folders.flatMap(({ folder, noLinks }) =>
          noLinks === null ? [folder] : [],
        );
        yield* attempt(() => opened.versions.tidy(folders));
        const keptAt =
          input.question === undefined ? null : yield* attempt(() => settle(opened, input));
        return yield* report(opened, yield* attempt(() => update(opened, input.pack)), keptAt);
      });
      return yield* withMachineLock(opened.versions.own, run);
    }, alone),
  });
});

export const layer = Layer.effect(SkillSync, make);
