/**
 * Gives every agent on this machine the pushed plugins of the linked repository. An agent's folder
 * only ever gets links that are missing; nothing in it is replaced or removed. A plugin that was
 * changed here keeps its version until the user says otherwise, and the others go on.
 */
// oxlint-disable effecttsgo/node-builtin-import -- a link must fail where something is already, which Effect's FileSystem does not promise
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";

import { AgentFilesError } from "@t3tools/contracts/agentFiles";
import {
  type SkillPack,
  type SkillSyncApplied,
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
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ProcessRunner from "../processRunner.ts";
import * as AgentFiles from "./AgentFiles.ts";
import { realPlace, type SkillFolder, skillFolders } from "./skillAccounts.ts";
import * as SkillSend from "./SkillSend.ts";
import { packSkillSource, readSkillSource } from "./skillSource.ts";
import {
  isChanged,
  linkAt,
  refused,
  SkillSyncProblem,
  type SkillVersion,
  type SkillVersions,
  skillVersions,
  withMachineLock,
} from "./skillVersions.ts";

const ASKS_REMOTE_EVERY = Duration.toMillis(Duration.minutes(5));

const failed = ({ message }: { readonly message: string }) =>
  new AgentFilesError({ failure: "operation_failed", message });
const changedMeanwhile = refused("This changed in the meantime. Look again.");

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
  readonly wanted: SkillSyncWanted;
  readonly folders: ReadonlyArray<SkillFolder>;
  readonly versions: SkillVersions;
  readonly path: Path.Path;
  readonly now: number;
}
/** What is in use of a plugin. Where the look failed there is no version to go by. */
type Looked = { readonly version: SkillVersion | null } | { readonly problem: string };

const looked = (run: () => Promise<SkillVersion | null>): Promise<Looked> =>
  run().then(
    (version) => ({ version }),
    (cause: unknown) => ({ problem: problemOf(cause).message }),
  );
const lookAll = async ({ wanted, versions }: Opened) => {
  const names = new Set([
    ...wanted.plugins.map(({ name }) => name),
    ...(await versions.livePlugins()),
  ]);
  const found = new Map<string, Looked>();
  for (const name of names) found.set(name, await looked(() => versions.inUse(name)));
  return found;
};

/** What one plugin is in a folder, and the links that are missing there. */
const judgeOne = async (
  { versions, path }: Opened,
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
    const leads = await linkAt(path.join(folder, name));
    if (
      leads !== null &&
      leads !== versions.liveSkill(name) &&
      leads !== versions.livePlugin(name)
    ) {
      return none("own");
    }
  }
  for (const skill of linksSkills ? plugin.skills : []) {
    // Muse knows a skill by its name alone, so two plugins can't both have one of that name.
    if (![null, plugin.name].includes(await versions.holderOf(skill))) return none("unsupported");
  }
  if (version === null) return none("missing");
  const missing: Array<string> = [];
  for (const link of links) {
    if ((await linkAt(path.join(folder, path.basename(link)))) === null) missing.push(link);
  }
  const state =
    missing.length > 0
      ? "missing"
      : isChanged(version)
        ? "edited"
        : version.tree === plugin.tree
          ? "current"
          : "behind";
  return { state, links: missing };
};

/** What each account has of each plugin. */
const judge = async (opened: Opened, found: ReadonlyMap<string, Looked>) => {
  const copies: Array<SkillSyncCopy> = [];
  const links: Array<{ readonly folder: string; readonly target: string }> = [];
  const problems = new Set<string>();
  for (const place of opened.folders) {
    for (const plugin of opened.wanted.plugins) {
      const isAble = (agent: SkillSyncCopy["agent"]) =>
        plugin.agents.includes(agent) && (agent === "muse") === place.linksSkills;
      let state: SkillSyncCopyState = "unknown";
      if (place.agents.some(isAble)) {
        try {
          const now = found.get(plugin.name);
          if (now === undefined || "problem" in now) throw refused(now?.problem ?? "");
          const judged = await judgeOne(opened, place, plugin, now.version);
          state = judged.state;
          for (const target of judged.links) links.push({ folder: place.folder, target });
        } catch (cause) {
          problems.add(problemOf(cause).message);
        }
      }
      for (const agent of place.agents) {
        copies.push({ agent, plugin: plugin.name, state: isAble(agent) ? state : "unsupported" });
      }
    }
  }
  return { copies, links, problems };
};

interface Ask extends SkillSyncAsk {
  readonly version: SkillVersion;
}
const asksOf = async ({ wanted, versions, now }: Opened, found: ReadonlyMap<string, Looked>) => {
  const asks: Array<Ask> = [];
  const ask = (kind: SkillSyncAsk["kind"], version: SkillVersion) => {
    const { plugin: name, place, now: files } = version;
    const seen = JSON.stringify([wanted.repository, kind, name, place, files]);
    const question = NodeCrypto.createHash("sha256").update(seen).digest("hex");
    asks.push({ kind, name, question, version });
  };
  for (const [name, one] of found) {
    if ("problem" in one || one.version === null) continue;
    if (!wanted.plugins.some((plugin) => plugin.name === name)) ask("left", one.version);
    else if (isChanged(one.version)) ask("changed", one.version);
  }
  for (const version of await versions.changedOld(now)) ask("changedOld", version);
  return asks;
};

/** The files of a version are here already, or come with `pack`. */
const bring = ({ versions }: Opened, { name, tree }: SkillSyncPlugin, pack?: SkillPack) =>
  versions.bring(name, tree, pack?.plugins.find((plugin) => plugin.tree === tree)?.files);

/** Brings what needs no word of the user. One plugin that fails does not hold up the others. */
const update = async (opened: Opened, pack: SkillPack | undefined) => {
  const { wanted, versions, path, now } = opened;
  const needs = new Set<string>();
  const problems = new Set<string>();
  const tries = (run: () => Promise<unknown>) =>
    run().catch((cause: unknown) => problems.add(problemOf(cause).message));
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
      await NodeFSP.mkdir(folder, { recursive: true });
      await NodeFSP.symlink(target, path.join(folder, path.basename(target)), "dir").catch(
        (cause: NodeJS.ErrnoException) => {
          // Someone else was faster, so it is theirs.
          if (cause.code !== "EEXIST") throw cause;
        },
      );
    }
  });
  return { needs: [...needs], problems };
};

/** Does what the user said yes to, unless something is different from what they saw. */
const settle = async (opened: Opened, input: SkillSyncApplyInput) => {
  const { wanted, versions, now } = opened;
  const asked = (await asksOf(opened, await lookAll(opened))).find(
    ({ question }) => question === input.question,
  );
  if (asked === undefined) throw changedMeanwhile;
  const { kind, version } = asked;
  if (kind === "changed") {
    const plugin = wanted.plugins.find(({ name }) => name === version.plugin);
    const place = plugin === undefined ? null : await bring(opened, plugin, input.pack);
    if (place === null) throw refused("The new version did not arrive.");
    await versions.use(version.plugin, place, now);
  } else if (kind === "left") await versions.drop(version.plugin, now);
  await versions.placeSkills(wanted.plugins);
  return isChanged(version) ? versions.keep(version, now) : null;
};

export class SkillSync extends Context.Service<
  SkillSync,
  {
    /** What is pushed in a repository linked here. Asks its remote at most every few minutes. */
    readonly source: (
      input: SkillSyncSourceInput,
    ) => Effect.Effect<SkillSyncWanted, AgentFilesError>;
    readonly pack: (input: SkillSyncPackInput) => Effect.Effect<SkillPack, AgentFilesError>;
    /** Only looks. */
    readonly state: (wanted: SkillSyncWanted) => Effect.Effect<SkillSyncState, AgentFilesError>;
    /**
     * Brings the wanted versions and makes missing links, after it did what the user said yes to.
     * Goes on when the caller leaves.
     */
    readonly apply: (
      input: SkillSyncApplyInput,
    ) => Effect.Effect<SkillSyncApplied, AgentFilesError>;
  }
>()("t3/agentFiles/SkillSync") {}

const make = Effect.gen(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const agentFiles = yield* AgentFiles.AgentFiles;
  const skillSend = yield* SkillSend.SkillSend;
  const path = yield* Path.Path;
  const serverScope = yield* Effect.scope;
  const oneAtATime = yield* Semaphore.make(1);
  const sources = new Map<string, { readonly askedAt: number; readonly wanted: SkillSyncWanted }>();

  const open = Effect.fn("SkillSync.open")(function* (wanted: SkillSyncWanted) {
    if ((yield* HostProcess.Platform) === "win32") {
      return yield* refused("This does not work on Windows yet.");
    }
    const homes = yield* agentFiles.agentHomes;
    const now = yield* Clock.currentTimeMillis;
    return yield* attempt(async () => ({
      wanted,
      path,
      now,
      folders: await skillFolders(homes),
      versions: skillVersions(await realPlace(path.join(homes.home, ".agents"))),
    }));
  });

  const report = Effect.fn("SkillSync.report")(function* (
    opened: Opened,
    done: { readonly needs: ReadonlyArray<string>; readonly problems: ReadonlySet<string> },
  ) {
    const home = yield* HostProcess.HomeDirectory;
    return yield* attempt(async (): Promise<SkillSyncState> => {
      const found = await lookAll(opened);
      const { copies, problems } = await judge(opened, found);
      const [error = null] = [...done.problems, ...problems];
      return {
        about: syncAbout(opened.wanted),
        needs: done.needs,
        error: error?.replaceAll(home, "~") ?? null,
        copies,
        asks: (await asksOf(opened, found)).map(({ kind, name, question }) => ({
          kind,
          name,
          question,
        })),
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
    if ((yield* agentFiles.linkedFolders).includes(folder)) return;
    sources.delete(folder);
    return yield* failed({ message: "This repo is not linked here." });
  });

  return SkillSync.of({
    source: Effect.fn("SkillSync.source")(function* ({ folder, asksNow = false }) {
      yield* mustBeLinked(folder);
      const now = yield* Clock.currentTimeMillis;
      const known = sources.get(folder);
      if (known !== undefined && !asksNow && now - known.askedAt < ASKS_REMOTE_EVERY) {
        return known.wanted;
      }
      const pushed = yield* skillSend.pushed(folder).pipe(Effect.mapError(failed));
      const wanted = yield* readSkillSource(runner, folder, pushed).pipe(Effect.mapError(failed));
      sources.set(folder, { askedAt: now, wanted });
      return wanted;
    }),
    pack: Effect.fn("SkillSync.pack")(function* ({ folder, commit, trees }) {
      yield* mustBeLinked(folder);
      const wanted = sources.get(folder)?.wanted;
      const isOfIt = trees.every((tree) => wanted?.plugins.some((plugin) => plugin.tree === tree));
      if (wanted?.commit !== commit || !isOfIt) return yield* failed(changedMeanwhile);
      return yield* packSkillSource(runner, folder, trees).pipe(Effect.mapError(failed));
    }),
    state: Effect.fn("SkillSync.state")(function* (wanted) {
      return yield* report(yield* open(wanted), { needs: [], problems: new Set() });
    }, alone),
    apply: Effect.fn("SkillSync.apply")(function* (input) {
      const opened = yield* open(input.wanted);
      const run = Effect.gen(function* () {
        const { keptAt, done } = yield* attempt(async () => {
          await opened.versions.tidy();
          const kept = input.question === undefined ? null : await settle(opened, input);
          return { keptAt: kept, done: await update(opened, input.pack) };
        });
        return { state: yield* report(opened, done), keptAt };
      });
      return yield* withMachineLock(opened.versions.own, run);
    }, alone),
  });
});

export const layer = Layer.effect(SkillSync, make);
