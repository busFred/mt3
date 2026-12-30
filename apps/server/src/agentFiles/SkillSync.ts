/**
 * Gives every agent on this machine links into one clone of the linked repository. A link is all
 * T3 Code ever puts in an agent's folder. What is there and is not its link, what was changed in the
 * clone, and a plugin that left the repository wait for an answer.
 */
// oxlint-disable effecttsgo/node-builtin-import -- links must be told from what they lead to, which Effect's FileSystem cannot do
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { AgentFilesError } from "@t3tools/contracts/agentFiles";
import {
  type SkillPack,
  type SkillSyncAnswered,
  type SkillSyncAnswerInput,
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
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as AntigravityInstallation from "../provider/AntigravityInstallation.ts";
import * as CodexInstallation from "../provider/CodexInstallation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import { agentEnvironment, runCommand, shownOutput } from "./runCommand.ts";
import {
  type InstalledPlugin,
  linksOf,
  type SkillAccount,
  skillAccounts,
} from "./skillAccounts.ts";
import { attempt, type Clone, makeSkillClone, orNull, SkillCloneError } from "./skillClone.ts";
import * as SkillSend from "./SkillSend.ts";
import { packSkillSource, readSkillSource } from "./skillSource.ts";

const ASKS_REMOTE_EVERY = Duration.minutes(5);
const KEEPS_MOST = 500;
const LEFT = "left-";

const Kept = Schema.fromJsonString(Schema.Struct({ kept: Schema.Array(Schema.String) }));
const decodeKept = Schema.decodeUnknownOption(Kept);
const encodeKept = Schema.encodeSync(Kept);

const failed = (message: string, cause?: unknown) =>
  new AgentFilesError({
    failure: "operation_failed",
    message,
    ...(cause === undefined ? {} : { cause }),
  });

const digestOf = (...parts: ReadonlyArray<string>) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");

/** Where a path leads, whether or not the last part of it is there. */
async function realPlace(target: string): Promise<string> {
  const real = await orNull(NodeFSP.realpath(target));
  const parent = NodePath.dirname(target);
  if (real !== null || parent === target) return real ?? target;
  return NodePath.join(await realPlace(parent), NodePath.basename(target));
}
const leadsTo = async (link: string) =>
  realPlace(NodePath.resolve(NodePath.dirname(link), await NodeFSP.readlink(link)));

const isLinkAt = async (target: string) =>
  (await orNull(NodeFSP.lstat(target)))?.isSymbolicLink() ?? null;

/** Replaces a link in one step, so an agent never finds nothing there. */
async function putLink(target: string, link: string) {
  await NodeFSP.mkdir(NodePath.dirname(link), { recursive: true });
  if ((await isLinkAt(link)) === null) return NodeFSP.symlink(target, link, "dir");
  const next = `${link}.t3-code-new`;
  await NodeFSP.rm(next, { force: true });
  await NodeFSP.symlink(target, next, "dir");
  await NodeFSP.rename(next, link);
}

/** What an agent has under the name of a link. */
interface Spot {
  readonly path: string;
  /** Where the link has to lead. */
  readonly to: string;
  readonly has: "nothing" | "right link" | "our link" | "own link" | "own folder";
}
interface Judged {
  readonly account: SkillAccount;
  readonly plugin: SkillSyncPlugin;
  readonly spots: ReadonlyArray<Spot>;
  readonly installed: ReadonlyArray<InstalledPlugin>;
  readonly state: SkillSyncCopyState;
}
interface LeftPlugin {
  readonly plugin: string;
  readonly folder: string;
  readonly links: ReadonlyArray<string>;
}
interface Question {
  readonly ask: SkillSyncAsk;
  readonly judged?: Judged;
  readonly left?: LeftPlugin;
}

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
    /** Moves the clone on and makes missing links. Goes on when the caller leaves. */
    readonly apply: (
      input: SkillSyncApplyInput,
    ) => Effect.Effect<SkillSyncApplied, AgentFilesError>;
    readonly answer: (
      input: SkillSyncAnswerInput,
    ) => Effect.Effect<SkillSyncAnswered, AgentFilesError>;
  }
>()("t3/agentFiles/SkillSync") {}

const make = Effect.gen(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const config = yield* ServerConfig.ServerConfig;
  const skillSend = yield* SkillSend.SkillSend;
  const codexInstallation = yield* CodexInstallation.CodexInstallation;
  const antigravityInstallation = yield* AntigravityInstallation.AntigravityInstallation;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const serverScope = yield* Effect.scope;
  const oneAtATime = yield* Semaphore.make(1);
  const sources = new Map<string, { readonly askedAt: number; readonly wanted: SkillSyncWanted }>();
  const keptPath = path.join(config.stateDir, "skill-sync.json");

  const readKept = attempt("The answers given before can't be read.", async () => {
    const text = await orNull(NodeFSP.readFile(keptPath, "utf8"));
    return text === null ? [] : Option.getOrThrow(decodeKept(text)).kept;
  });

  const open = Effect.fn("SkillSync.open")(
    function* (wanted: SkillSyncWanted) {
      if ((yield* HostProcess.Platform) === "win32") {
        return yield* failed("This does not work on Windows yet.");
      }
      const settings = yield* serverSettings.getSettings.pipe(
        Effect.mapError((cause) => failed("Could not read the settings.", cause)),
      );
      const home = yield* HostProcess.HomeDirectory;
      const { accounts, hasAntigravity } = yield* skillAccounts(settings);
      const places = {
        clone: path.join(home, ".agents", wanted.marketplace),
        kept: path.join(home, ".agents", `${wanted.marketplace}-kept`),
      };
      const real = {
        clone: yield* Effect.promise(() => realPlace(places.clone)),
        kept: yield* Effect.promise(() => realPlace(places.kept)),
      };
      const clone = yield* makeSkillClone(runner, places, wanted);
      return { wanted, home, accounts, hasAntigravity, places, real, clone };
    },
    Effect.provideService(Path.Path, path),
    Effect.provideService(FileSystem.FileSystem, fileSystem),
    Effect.provideService(CodexInstallation.CodexInstallation, codexInstallation),
    Effect.provideService(AntigravityInstallation.AntigravityInstallation, antigravityInstallation),
  );
  type Opened = Effect.Success<ReturnType<typeof open>>;

  const spotAt = async ({ places, real }: Opened, folder: string, name: string, to: string) => {
    const link = path.join(folder, name);
    const target = path.join(places.clone, ...to.split("/"));
    const spot = (has: Spot["has"]): Spot => ({ path: link, to: target, has });
    const isLink = await isLinkAt(link);
    if (isLink === null) return spot("nothing");
    if (!isLink) return spot("own folder");
    const leads = await leadsTo(link);
    if (leads === path.join(real.clone, ...to.split("/"))) return spot("right link");
    const isOurs = isWithinRoot(path, leads, real.clone) || isWithinRoot(path, leads, real.kept);
    return spot(isOurs ? "our link" : "own link");
  };

  /** How each plugin is in each account. */
  const judge = Effect.fn("SkillSync.judge")(function* (opened: Opened, clone: Clone | null) {
    const { wanted, accounts } = opened;
    const trees = clone === null ? new Map() : yield* opened.clone.trees();
    const judged: Array<Judged> = [];
    for (const account of accounts) {
      const taken = new Set<string>();
      for (const plugin of wanted.plugins) {
        const links = linksOf(account, plugin);
        const base = { account, plugin, spots: [], installed: [] };
        // Muse knows a skill by its name alone, so two plugins can't both have one of that name.
        if (!plugin.agents.includes(account.agent) || links.some(({ name }) => taken.has(name))) {
          judged.push({ ...base, state: "unsupported" });
          continue;
        }
        for (const { name } of links) taken.add(name);
        const seen = yield* attempt("This agent's files can't be read.", async () => {
          const spots: Array<Spot> = [];
          for (const { name, to } of links) {
            spots.push(await spotAt(opened, account.folder, name, to));
          }
          return { spots, installed: await account.installed(plugin.name) };
        }).pipe(Effect.orElseSucceed(() => null));
        if (seen === null) {
          judged.push({ ...base, state: "unknown" });
          continue;
        }
        const has = (...kinds: ReadonlyArray<Spot["has"]>) =>
          seen.spots.some((spot) => kinds.includes(spot.has));
        const state = (): SkillSyncCopyState => {
          if (seen.installed.length > 0 || has("own folder")) return "own";
          if (has("own link")) return "own-link";
          if (clone === null || has("nothing", "our link")) return "missing";
          if (clone.edits.has(plugin.name)) return "edited";
          return trees.get(plugin.name) === plugin.tree ? "current" : "behind";
        };
        judged.push({ account, plugin, ...seen, state: state() });
      }
    }
    return judged;
  });

  /** Every link in the agents' folders with where it leads. */
  const allLinks = Effect.fn("SkillSync.allLinks")(function* ({ accounts }: Opened) {
    return yield* attempt("The agents' folders can't be read.", async () => {
      const links: Array<{ readonly path: string; readonly leads: string }> = [];
      for (const folder of new Set(accounts.map((account) => account.folder))) {
        const entries = (await orNull(NodeFSP.readdir(folder, { withFileTypes: true }))) ?? [];
        for (const entry of entries) {
          if (!entry.isSymbolicLink()) continue;
          const link = path.join(folder, entry.name);
          links.push({ path: link, leads: await leadsTo(link) });
        }
      }
      return links;
    });
  });

  /** Plugins that left the repository and that agents here still have, each from a folder like `left-<commit>/<plugin>`. */
  const leftPlugins = Effect.fn("SkillSync.leftPlugins")(function* (opened: Opened) {
    const found = new Map<string, LeftPlugin>();
    for (const link of yield* allLinks(opened)) {
      const [top = "", plugin] = path.relative(opened.real.kept, link.leads).split(path.sep);
      if (!top.startsWith(LEFT) || plugin === undefined) continue;
      const folder = path.join(opened.real.kept, top, plugin);
      const links = [...(found.get(folder)?.links ?? []), link.path];
      found.set(folder, { plugin, folder, links });
    }
    return [...found.values()];
  });

  const questionsOf = Effect.fn("SkillSync.questions")(function* (
    opened: Opened,
    clone: Clone | null,
    judged: ReadonlyArray<Judged>,
  ) {
    const { wanted, accounts, home } = opened;
    const treeOf = (name: string) =>
      wanted.plugins.find((plugin) => plugin.name === name)?.tree ?? wanted.commit;
    const about = (...parts: ReadonlyArray<string>) => digestOf(wanted.repository, ...parts);
    const questions: Array<Question> = [];
    for (const plugin of clone?.edits.keys() ?? []) {
      if (plugin === null) continue;
      const question = about("edited", plugin, treeOf(plugin));
      questions.push({ ask: { question, kind: "edited", plugin } });
    }
    for (const one of judged) {
      const { account, plugin, spots, installed } = one;
      // The user's own link is theirs to change; it is only shown.
      if (installed.length === 0 && !spots.some(({ has }) => has === "own folder")) continue;
      const { agent } = account;
      const isOnlyOne = accounts.filter((other) => other.agent === agent).length === 1;
      questions.push({
        ask: {
          question: about("own", agent, account.home, plugin.name, plugin.tree),
          kind: "own",
          plugin: plugin.name,
          agent,
          ...(isOnlyOne ? {} : { account: account.home.replace(home, "~") }),
        },
        judged: one,
      });
    }
    for (const left of yield* leftPlugins(opened)) {
      const question = about("left", path.relative(opened.real.kept, left.folder));
      questions.push({ ask: { question, kind: "left", plugin: left.plugin }, left });
    }
    return questions;
  });

  const report = Effect.fn("SkillSync.report")(function* (opened: Opened, problem: string | null) {
    const { wanted, hasAntigravity, home } = opened;
    const looked = yield* Effect.result(opened.clone.look());
    const clone = looked._tag === "Success" ? looked.success : null;
    const judged = yield* judge(opened, clone);
    const kept = yield* readKept;
    const questions = yield* questionsOf(opened, clone, judged);
    const asks = questions.map(({ ask }) => ask).filter(({ question }) => !kept.includes(question));
    const isBlockedByEdit = asks.some(({ kind }) => kind === "edited");
    const error =
      looked._tag === "Failure" ? looked.failure.message : isBlockedByEdit ? null : problem;
    const copies: Array<SkillSyncCopy> = judged.map(({ account, plugin, state }) => ({
      agent: account.agent,
      plugin: plugin.name,
      state,
    }));
    if (hasAntigravity) {
      for (const { name } of wanted.plugins) {
        copies.push({ agent: "antigravity", plugin: name, state: "unsupported" });
      }
    }
    return {
      about: syncAbout(wanted),
      head: clone?.head ?? null,
      isHeld: clone !== null && (yield* opened.clone.hasCommit),
      error: error?.replaceAll(home, "~") ?? null,
      copies,
      asks,
    } satisfies SkillSyncState;
  });

  /** Agents keep a plugin that leaves the repository until the user says otherwise. */
  const keepLeaving = Effect.fn("SkillSync.keepLeaving")(function* (opened: Opened, clone: Clone) {
    const { wanted, places, real } = opened;
    const links = yield* allLinks(opened);
    for (const { name, folder } of clone.plugins) {
      if (wanted.plugins.some((plugin) => plugin.name === name)) continue;
      const inside = path.join(real.clone, ...folder.split("/"));
      if (!links.some(({ leads }) => isWithinRoot(path, leads, inside))) continue;
      const holder = path.join(places.kept, `${LEFT}${wanted.commit.slice(0, 12)}`, name);
      yield* attempt(`${name} could not be kept.`, async () => {
        if ((await orNull(NodeFSP.lstat(holder))) !== null) return;
        const next = path.join(places.kept, "new");
        await NodeFSP.rm(next, { recursive: true, force: true });
        await NodeFSP.cp(inside, path.join(next, ...folder.split("/")), {
          recursive: true,
          verbatimSymlinks: true,
          filter: (file) => path.basename(file) !== ".git",
        });
        await NodeFSP.mkdir(path.dirname(holder), { recursive: true });
        await NodeFSP.rename(next, holder);
      });
    }
  });

  /** Makes the links that are missing, and mends T3 Code's own that lead nowhere. */
  const link = Effect.fn("SkillSync.link")(function* (opened: Opened, clone: Clone) {
    const { places, real } = opened;
    let made = 0;
    for (const { spots, state } of yield* judge(opened, clone)) {
      if (state !== "missing" && state !== "own-link") continue;
      yield* attempt("A link could not be made.", async () => {
        for (const { has, to, path: at } of spots) {
          if (has !== "nothing" && has !== "our link") continue;
          if ((await orNull(NodeFSP.stat(to))) === null) continue;
          await putLink(to, at);
          made += 1;
        }
      });
    }
    for (const { path: at, leads } of yield* allLinks(opened)) {
      if (!isWithinRoot(path, leads, real.clone)) continue;
      yield* attempt("A link could not be changed.", async () => {
        if ((await orNull(NodeFSP.lstat(leads))) !== null) return;
        const below = path.relative(real.clone, leads);
        for (const left of (await orNull(NodeFSP.readdir(places.kept))) ?? []) {
          if (!left.startsWith(LEFT)) continue;
          for (const plugin of await NodeFSP.readdir(path.join(places.kept, left))) {
            const copy = path.join(places.kept, left, plugin, below);
            if ((await orNull(NodeFSP.lstat(copy))) !== null) return putLink(copy, at);
          }
        }
        // One skill that its plugin no longer has.
        await NodeFSP.unlink(at);
      });
    }
    return made > 0;
  });

  const bring = Effect.fn("SkillSync.bring")(function* (opened: Opened, data: string | null) {
    const { wanted } = opened;
    const before = yield* opened.clone.look();
    let problem: string | null = null;
    if (before === null) {
      if (data === null) return { problem, hasChanged: false };
      yield* opened.clone.create(data);
    } else if (before.head !== wanted.commit) {
      if (!(yield* opened.clone.hasCommit)) {
        if (data === null) return { problem, hasChanged: false };
        yield* opened.clone.putPack(opened.places.clone, data);
      }
      yield* keepLeaving(opened, before);
      const kept = yield* readKept;
      const keeps = (yield* questionsOf(opened, before, [])).flatMap(({ ask }) =>
        ask.kind === "edited" && kept.includes(ask.question) ? [ask.plugin] : [],
      );
      problem = yield* opened.clone.advance(before, keeps, yield* Clock.currentTimeMillis);
    }
    const after = yield* opened.clone.look();
    const hasLinked = after !== null && (yield* link(opened, after));
    return { problem, hasChanged: hasLinked || after?.head !== before?.head };
  });

  const applyNow = Effect.fn("SkillSync.applyNow")(function* (opened: Opened, data: string | null) {
    const { problem, hasChanged } = yield* bring(opened, data).pipe(
      Effect.catchTags({
        SkillCloneError: ({ message }) => Effect.succeed({ problem: message, hasChanged: false }),
      }),
    );
    return { state: yield* report(opened, problem), hasChanged };
  });

  /** Moves what an agent has out of the way of the links, and says where it is now. */
  const replaceOwn = Effect.fn("SkillSync.replaceOwn")(function* (
    opened: Opened,
    { account, plugin, spots, installed }: Judged,
    aside: string,
  ) {
    const holder = path.join(aside, account.agent);
    for (const [index, { folder, uninstall }] of installed.entries()) {
      // Its command deletes what the user may have changed in there.
      yield* attempt("Your copy could not be saved, so nothing was changed.", () =>
        NodeFSP.cp(folder, path.join(holder, `installed-${index + 1}`, plugin.name), {
          recursive: true,
          verbatimSymlinks: true,
        }),
      );
      const output = yield* runCommand(runner, {
        command: account.command,
        args: uninstall,
        cwd: config.stateDir,
        env: yield* agentEnvironment(account.environment),
        timeout: "2 minutes",
      });
      const rest = yield* attempt("The agent's plugins can't be read.", () =>
        account.installed(plugin.name),
      );
      if (rest.some((other) => other.folder === folder)) {
        return yield* new SkillCloneError({
          message: `The agent did not remove its own copy. ${shownOutput(output.stderr)}`.trim(),
        });
      }
    }
    yield* attempt("Your copy could not be moved aside.", async () => {
      for (const { has, path: at } of spots) {
        if (has !== "own folder") continue;
        await NodeFSP.mkdir(holder, { recursive: true });
        await NodeFSP.rename(at, path.join(holder, path.basename(at)));
      }
    });
  });

  const answerNow = Effect.fn("SkillSync.answerNow")(function* ({
    wanted,
    question,
    answer,
  }: SkillSyncAnswerInput) {
    const opened = yield* open(wanted);
    const clone = yield* opened.clone.look();
    const kept = yield* readKept;
    const asked = (yield* questionsOf(opened, clone, yield* judge(opened, clone))).find(
      ({ ask }) => ask.question === question,
    );
    const isFitting =
      asked !== undefined &&
      (answer === "keep" || (answer === "remove") === (asked.ask.kind === "left"));
    if (!isFitting) {
      return yield* new AgentFilesError({
        failure: "changed_on_disk",
        message: "This changed in the meantime. Look again.",
      });
    }
    if (answer === "keep") {
      yield* writeFileStringAtomically({
        filePath: keptPath,
        contents: encodeKept({ kept: [...kept, question].slice(-KEEPS_MOST) }),
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.mapError((cause) => failed("Your answer could not be saved.", cause)),
      );
      return { state: (yield* applyNow(opened, null)).state, keptAt: null };
    }
    const aside = yield* opened.clone.asideFolder(yield* Clock.currentTimeMillis);
    const { judged, left } = asked;
    if (judged !== undefined) yield* replaceOwn(opened, judged, aside);
    else if (left !== undefined) {
      yield* attempt(`${left.plugin} could not be removed.`, async () => {
        for (const link of left.links) await NodeFSP.unlink(link);
        await NodeFSP.rename(left.folder, path.join(aside, left.plugin));
      });
    } else yield* opened.clone.moveOut(clone?.edits.get(asked.ask.plugin) ?? [], aside);
    return { state: (yield* applyNow(opened, null)).state, keptAt: aside };
  });

  /** One at a time, and it goes on when the app that asked is closed. */
  const alone = <A>(running: Effect.Effect<A, AgentFilesError | SkillCloneError>) =>
    running.pipe(
      Effect.catchTags({ SkillCloneError: ({ message }) => Effect.fail(failed(message)) }),
      oneAtATime.withPermits(1),
      Effect.forkIn(serverScope),
      Effect.flatMap(Fiber.join),
    );

  return SkillSync.of({
    source: Effect.fn("SkillSync.source")(function* ({ folder, asksNow }) {
      const now = yield* Clock.currentTimeMillis;
      const known = sources.get(folder);
      if (
        known !== undefined &&
        asksNow !== true &&
        now - known.askedAt < Duration.toMillis(ASKS_REMOTE_EVERY)
      ) {
        return known.wanted;
      }
      const pushed = yield* skillSend
        .pushed(folder)
        .pipe(Effect.mapError(({ message }) => failed(message)));
      const wanted =
        known?.wanted.commit === pushed.commit && known.wanted.address === pushed.address
          ? known.wanted
          : yield* readSkillSource(runner, folder, pushed).pipe(
              Effect.mapError(({ message }) => failed(message)),
            );
      sources.set(folder, { askedAt: now, wanted });
      return wanted;
    }),
    pack: Effect.fn("SkillSync.pack")(function* ({ folder, commit, have }) {
      if (sources.get(folder)?.wanted.commit !== commit) {
        return yield* failed("The repo changed in the meantime. Look again.");
      }
      return yield* packSkillSource(runner, folder, commit, have).pipe(
        Effect.mapError(({ message }) => failed(message)),
      );
    }),
    state: Effect.fn("SkillSync.state")((wanted) =>
      alone(Effect.flatMap(open(wanted), (opened) => report(opened, null))),
    ),
    apply: Effect.fn("SkillSync.apply")(({ wanted, pack }) =>
      alone(Effect.flatMap(open(wanted), (opened) => applyNow(opened, pack?.data ?? null))),
    ),
    answer: Effect.fn("SkillSync.answer")((input) => alone(answerNow(input))),
  });
});

export const layer = Layer.effect(SkillSync, make);
