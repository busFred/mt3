/**
 * Gives every agent on this machine links into one clone of the linked repository. The clone is
 * moved on only while it is exactly as T3 Code left it, and a link is changed only while it is
 * exactly the one T3 Code made. Everything else stays as it is and is reported.
 */
// oxlint-disable effecttsgo/node-builtin-import -- folders are swapped by renaming, and links must be told from what they lead to, which Effect's FileSystem cannot do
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
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as ProcessRunner from "../processRunner.ts";
import * as AntigravityInstallation from "../provider/AntigravityInstallation.ts";
import * as CodexInstallation from "../provider/CodexInstallation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import * as AgentFiles from "./AgentFiles.ts";
import { linksOf, type SkillAccount, skillAccounts } from "./skillAccounts.ts";
import { type Clone, makeSkillClones } from "./skillClone.ts";
import {
  attempt,
  clearFresh,
  freshFolder,
  isOurLink,
  linkAt,
  orNull,
  readRecord,
  recordFolder,
  type RecordedLink,
  refused,
  type SkillRecord,
  SkillSyncProblem,
  withMachineLock,
  writeRecord,
} from "./skillRecord.ts";
import * as SkillSend from "./SkillSend.ts";
import { packSkillSource, readSkillSource } from "./skillSource.ts";

const ASKS_REMOTE_EVERY = Duration.minutes(5);
/** In the time of this machine, like `2026-01-31 09:05:00`. */
const TIME = new Intl.DateTimeFormat("sv", { dateStyle: "short", timeStyle: "medium" });

const failed = (message: string, cause?: unknown) =>
  new AgentFilesError({
    failure: "operation_failed",
    message,
    ...(cause === undefined ? {} : { cause }),
  });
const changedMeanwhile = new AgentFilesError({
  failure: "changed_on_disk",
  message: "This changed in the meantime. Look again.",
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

/** What one account of an agent has of one plugin. */
interface Judged {
  readonly account: SkillAccount;
  readonly plugin: SkillSyncPlugin;
  /** What it should have. */
  readonly links: ReadonlyArray<RecordedLink>;
  readonly state: SkillSyncCopyState;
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
  const agentFiles = yield* AgentFiles.AgentFiles;
  const skillSend = yield* SkillSend.SkillSend;
  const codexInstallation = yield* CodexInstallation.CodexInstallation;
  const antigravityInstallation = yield* AntigravityInstallation.AntigravityInstallation;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const serverScope = yield* Effect.scope;
  const oneAtATime = yield* Semaphore.make(1);
  const sources = new Map<string, { readonly askedAt: number; readonly wanted: SkillSyncWanted }>();

  const open = Effect.fn("SkillSync.open")(
    function* (wanted: SkillSyncWanted) {
      if ((yield* HostProcess.Platform) === "win32") {
        return yield* refused("This does not work on Windows yet.");
      }
      const settings = yield* serverSettings.getSettings.pipe(
        Effect.mapError(() => refused("Could not read the settings.")),
      );
      const home = yield* HostProcess.HomeDirectory;
      const found = yield* skillAccounts(settings);
      const { agents, accounts } = yield* attempt(
        "The agents' folders can't be read.",
        async () => {
          const places: Array<SkillAccount> = [];
          for (const account of found.accounts) {
            places.push({ ...account, folder: await realPlace(account.folder) });
          }
          return { agents: await realPlace(path.join(home, ".agents")), accounts: places };
        },
      );
      return {
        wanted,
        home,
        accounts,
        hasAntigravity: found.hasAntigravity,
        /** T3 Code's own folder. */
        own: recordFolder(agents),
        folder: path.join(agents, wanted.marketplace),
        clones: yield* makeSkillClones(runner),
      };
    },
    Effect.provideService(Path.Path, path),
    Effect.provideService(FileSystem.FileSystem, fileSystem),
    Effect.provideService(CodexInstallation.CodexInstallation, codexInstallation),
    Effect.provideService(AntigravityInstallation.AntigravityInstallation, antigravityInstallation),
  );
  type Opened = Effect.Success<ReturnType<typeof open>>;

  const record = ({ own }: Opened) =>
    attempt("What T3 Code noted about the skills can't be read.", () => readRecord(own));
  const note = ({ own }: Opened, change: (now: SkillRecord) => SkillRecord) =>
    attempt("What T3 Code did could not be noted, so nothing was changed.", async () =>
      writeRecord(own, change(await readRecord(own))),
    );
  const noteClone = (opened: Opened, clone: SkillRecord["clones"][string]) =>
    note(opened, (now) => ({ ...now, clones: { ...now.clones, [opened.folder]: clone } }));

  const look = Effect.fn("SkillSync.look")(function* (opened: Opened) {
    const { clones } = yield* record(opened);
    return yield* opened.clones.look(opened.folder, clones[opened.folder], opened.wanted);
  });

  /** How each plugin is in each account. */
  const judge = Effect.fn("SkillSync.judge")(function* (opened: Opened, clone: Clone | null) {
    const { wanted, accounts, folder } = opened;
    const now = yield* record(opened);
    const trees =
      clone?.head == null ? new Map() : yield* opened.clones.trees(folder, opened.wanted);
    const isChanged = (plugin: SkillSyncPlugin) =>
      clone?.changed.some((file) => plugin.folder === "" || file.startsWith(`${plugin.folder}/`));
    /** Two agents can read one folder. What the first one gets there is what the other one has. */
    const kinds = new Map<string, boolean>();
    const placed = new Map<string, string>();
    const judged: Array<Judged> = [];
    for (const account of accounts) {
      const { linksSkills } = account;
      if (!kinds.has(account.folder)) kinds.set(account.folder, linksSkills);
      for (const plugin of wanted.plugins) {
        const links = linksOf(account, plugin).map(({ name, to }) => ({
          path: path.join(account.folder, name),
          target: path.join(folder, ...to.split("/")),
          plugin: plugin.name,
        }));
        if (
          !plugin.agents.includes(account.agent) ||
          kinds.get(account.folder) !== linksSkills ||
          // Muse knows a skill by its name alone, so two plugins can't both have one of that name.
          links.some((link) => (placed.get(link.path) ?? link.target) !== link.target)
        ) {
          judged.push({ account, plugin, links: [], state: "unsupported" });
          continue;
        }
        for (const link of links) placed.set(link.path, link.target);
        const has = yield* attempt("This agent's files can't be read.", async () => {
          // Beside a link to the plugin, a copy of one of its skills would show twice.
          const names = [plugin.name, ...plugin.skills].map((name) =>
            path.join(account.folder, name),
          );
          let isOwn = await account.hasInstalled(plugin.name);
          for (const place of linksSkills ? links.map((link) => link.path) : names) {
            const leads = await linkAt(place);
            isOwn ||= leads !== null && !isOurLink(now, place, leads);
          }
          let isWhole = true;
          for (const link of links) isWhole &&= (await linkAt(link.path)) === link.target;
          return { isOwn, isWhole };
        }).pipe(Effect.orElseSucceed(() => null));
        const state = (): SkillSyncCopyState => {
          if (has === null) return "unknown";
          if (has.isOwn) return "own";
          if (clone === null || !has.isWhole) return "missing";
          if (isChanged(plugin)) return "edited";
          if (trees.get(plugin.name) === plugin.tree) return "current";
          return clone.isAsLeft ? "behind" : "edited";
        };
        judged.push({ account, plugin, links, state: state() });
      }
    }
    return judged;
  });

  /** Links to plugins that are not in the repository any more, if they are still ours. */
  const leftLinks = Effect.fn("SkillSync.leftLinks")(function* (opened: Opened) {
    const { links } = yield* record(opened);
    return yield* attempt("The agents' folders can't be read.", async () => {
      const left: Array<RecordedLink> = [];
      for (const link of links) {
        const isLeft = !opened.wanted.plugins.some(({ name }) => name === link.plugin);
        if (isLeft && (await linkAt(link.path)) === link.target) left.push(link);
      }
      return left;
    });
  });

  const asksOf = Effect.fn("SkillSync.asks")(function* (opened: Opened, clone: Clone | null) {
    const { wanted, folder, home, clones } = opened;
    const about = (...parts: ReadonlyArray<string>) =>
      digestOf(wanted.repository, wanted.commit, folder, ...parts);
    const asks: Array<SkillSyncAsk> = [];
    const askAboutClone = (kind: SkillSyncAsk["kind"], name: string, seen: string) =>
      asks.push({ kind, name, question: about(kind, seen) });
    const shown = folder.replace(home, "~");
    if (clone !== null && !clone.isAsLeft) {
      const inOne = wanted.plugins.find(
        (plugin) =>
          plugin.folder !== "" &&
          clone.changed.length > 0 &&
          clone.changed.every((file) => file.startsWith(`${plugin.folder}/`)),
      );
      askAboutClone("changed", inOne?.name ?? shown, clone.seen);
    } else if (
      clone?.head != null &&
      clone.head !== wanted.commit &&
      (yield* clones.hasCommit(folder, wanted.commit)) &&
      !(yield* clones.leadsTo(folder, clone.head, wanted.commit))
    ) {
      askAboutClone("rewritten", shown, clone.seen);
    }
    const left = Map.groupBy(yield* leftLinks(opened), ({ plugin }) => plugin);
    for (const [name, links] of left) {
      const seen = links.map((link) => `${link.path}\n${link.target}`);
      asks.push({ kind: "left", name, question: about("left", ...seen) });
    }
    return asks;
  });

  const report = Effect.fn("SkillSync.report")(function* (
    opened: Opened,
    said: {
      readonly needsPack?: boolean;
      readonly problem?: string;
      /** When it was looked at a moment ago. */
      readonly clone?: Clone | null;
    } = {},
  ) {
    const { wanted, hasAntigravity, home, folder } = opened;
    // Another T3 Code is at it, or was stopped on the way. The next update finishes that.
    const isMoving = (yield* record(opened)).clones[folder]?.next !== undefined;
    const looked = yield* Effect.result(
      isMoving ? refused("") : said.clone === undefined ? look(opened) : Effect.succeed(said.clone),
    );
    const clone = looked._tag === "Success" ? looked.success : null;
    const isKnown = looked._tag === "Success";
    const copies: Array<SkillSyncCopy> = (yield* judge(opened, clone)).map(
      ({ account, plugin, state }) => ({
        agent: account.agent,
        plugin: plugin.name,
        state: isKnown || state === "unsupported" || state === "own" ? state : "unknown",
      }),
    );
    if (hasAntigravity) {
      for (const { name } of wanted.plugins) {
        copies.push({ agent: "antigravity", plugin: name, state: "unsupported" });
      }
    }
    const error = said.problem ?? (isKnown ? "" : looked.failure.message);
    return {
      about: syncAbout(wanted),
      head: clone?.head ?? null,
      needsPack: said.needsPack ?? false,
      error: error === "" ? null : error.replaceAll(home, "~"),
      copies,
      asks: isKnown ? yield* asksOf(opened, clone) : [],
    } satisfies SkillSyncState;
  });

  /** Finishes what was stopped on the way. Then there is the old clone or the new one. */
  const recover = Effect.fn("SkillSync.recover")(function* (opened: Opened) {
    const { folder, own, clones } = opened;
    const recorded = (yield* record(opened)).clones[folder];
    if (recorded?.next !== undefined) {
      const { next, ...before } = recorded;
      const { fresh } = next;
      const isDone =
        fresh === undefined
          ? before.commit !== null && (yield* clones.finish(folder, before.commit, next.commit))
          : yield* attempt("The skills folder could not be put in its place.", async () => {
              if ((await orNull(NodeFSP.lstat(fresh))) === null) return true;
              if ((await orNull(NodeFSP.lstat(folder))) !== null) return false;
              await NodeFSP.rename(fresh, folder);
              return true;
            });
      const { repository, commit } = next;
      yield* noteClone(opened, isDone ? { repository, commit } : before);
    }
    yield* attempt("T3 Code's own folder could not be tidied up.", () => clearFresh(own));
  });

  /** Makes a link, in place of one of ours that leads elsewhere. Never writes over anything else. */
  const putLinks = Effect.fn("SkillSync.putLinks")(function* (
    opened: Opened,
    links: ReadonlyArray<RecordedLink>,
  ) {
    const now = yield* record(opened);
    const wrong = yield* attempt("The agents' folders can't be read.", async () => {
      const found: Array<RecordedLink> = [];
      for (const link of links) {
        const isThere = (await orNull(NodeFSP.stat(link.target))) !== null;
        if (isThere && (await linkAt(link.path)) !== link.target) found.push(link);
      }
      return found;
    });
    if (wrong.length === 0) return false;
    // First, so that a link that was made is always known as ours.
    yield* note(opened, ({ clones, links: before }) => ({ clones, links: [...before, ...wrong] }));
    yield* attempt("A link could not be made.", async () => {
      for (const { path: place, target } of wrong) {
        await NodeFSP.mkdir(path.dirname(place), { recursive: true });
        const leads = await linkAt(place);
        if (leads !== null && isOurLink(now, place, leads)) await NodeFSP.unlink(place);
        await NodeFSP.symlink(target, place, "dir");
      }
    });
    return true;
  });

  /** Forgets links that are not ours any more, and removes ours to a skill that is gone. */
  const tidyLinks = Effect.fn("SkillSync.tidyLinks")(function* (opened: Opened) {
    const { folder, wanted } = opened;
    const { links } = yield* record(opened);
    const kept = yield* attempt("The agents' folders can't be read.", async () => {
      const still = new Map<string, RecordedLink>();
      for (const link of links) {
        if ((await linkAt(link.path)) !== link.target) continue;
        const isGone =
          isWithinRoot(path, link.target, folder) &&
          wanted.plugins.some(({ name }) => name === link.plugin) &&
          (await orNull(NodeFSP.lstat(link.target))) === null;
        if (isGone) await NodeFSP.unlink(link.path);
        else still.set(link.path, link);
      }
      return [...still.values()];
    });
    if (kept.length !== links.length) yield* note(opened, (now) => ({ ...now, links: kept }));
  });

  /** Agents keep a plugin that leaves the repository, as it is now, until the user removes it. */
  const keepLeft = Effect.fn("SkillSync.keepLeft")(function* (opened: Opened) {
    const { folder, own } = opened;
    const inClone = (yield* leftLinks(opened)).filter(({ target }) =>
      isWithinRoot(path, target, folder),
    );
    if (inClone.length === 0) return;
    const fresh = freshFolder(own);
    const kept = path.join(own, `left-${path.basename(fresh)}`);
    yield* attempt("A plugin that left your repo could not be kept.", async () => {
      await NodeFSP.cp(folder, fresh, {
        recursive: true,
        verbatimSymlinks: true,
        filter: (file) => file !== path.join(folder, ".git"),
      });
      await NodeFSP.rename(fresh, kept);
    });
    yield* putLinks(
      opened,
      inClone.map((link) => ({
        ...link,
        target: path.join(kept, path.relative(folder, link.target)),
      })),
    );
  });

  /** Puts a new clone in the place of what is there, and says where that is now. */
  const replaceClone = Effect.fn("SkillSync.replaceClone")(function* (
    opened: Opened,
    data: string,
    before: Clone | null,
  ) {
    const { wanted, folder, own, clones } = opened;
    const { repository, commit } = wanted;
    const fresh = freshFolder(own);
    yield* clones.make(fresh, wanted, data);
    yield* keepLeft(opened);
    // Making it took a while.
    if ((yield* look(opened))?.seen !== before?.seen) return yield* changedMeanwhile;
    const last = (yield* record(opened)).clones[folder] ?? { repository, commit: null };
    yield* noteClone(opened, { ...last, next: { repository, commit, fresh } });
    const time = TIME.format(yield* Clock.currentTimeMillis).replaceAll(":", "-");
    const keptAt = yield* attempt("The skills folder could not be put in its place.", async () => {
      let aside: string | null = null;
      if (before !== null) {
        aside = `${folder} ${time}`;
        for (let count = 2; (await orNull(NodeFSP.lstat(aside))) !== null; count += 1) {
          aside = `${folder} ${time} (${count})`;
        }
        await NodeFSP.rename(folder, aside);
      }
      await NodeFSP.rename(fresh, folder);
      return aside;
    });
    yield* noteClone(opened, { repository, commit });
    return keptAt;
  });

  /** Brings the clone to the wanted commit, if that needs no word of the user. */
  const bring = Effect.fn("SkillSync.bring")(function* (opened: Opened, data: string | null) {
    const { wanted, folder, clones } = opened;
    const { repository, commit } = wanted;
    const before = yield* look(opened);
    if (before === null) {
      if (data === null) return { clone: before, needsPack: true, hasChanged: false };
      yield* replaceClone(opened, data, null);
    } else if (before.head !== null && before.isAsLeft && before.head !== commit) {
      if (!(yield* clones.hasCommit(folder, commit))) {
        if (data === null) return { clone: before, needsPack: true, hasChanged: false };
        yield* clones.putPack(folder, commit, data);
      }
      // Now that the new commit is known, a file can be in its way.
      const clone = yield* look(opened);
      const isFollowing = yield* clones.leadsTo(folder, before.head, commit);
      if (clone?.isAsLeft !== true || !isFollowing) return { clone, hasChanged: false };
      yield* keepLeft(opened);
      yield* noteClone(opened, { repository, commit: before.head, next: { repository, commit } });
      const problem = yield* clones.moveOn(folder, commit);
      if (problem !== null) {
        yield* noteClone(opened, { repository, commit: before.head });
        return yield* refused(problem);
      }
    }
    const isSame = before !== null && (!before.isAsLeft || before.head === commit);
    const after = isSame ? before : yield* look(opened);
    if (after?.isAsLeft !== true || after.head !== commit) {
      return { clone: after, hasChanged: false };
    }
    const recorded = (yield* record(opened)).clones[folder];
    if (recorded?.commit !== commit) yield* noteClone(opened, { repository, commit });
    const judged = yield* judge(opened, after);
    const missing = judged.flatMap(({ links, state }) => (state === "missing" ? links : []));
    const hasLinked = yield* putLinks(opened, missing);
    yield* tidyLinks(opened);
    return { clone: after, hasChanged: hasLinked || before?.head !== commit };
  });

  const applyNow = Effect.fn("SkillSync.applyNow")(function* (opened: Opened, data: string | null) {
    const { hasChanged, ...said } = yield* bring(opened, data).pipe(
      Effect.catchTags({
        SkillSyncProblem: ({ message }) => Effect.succeed({ problem: message, hasChanged: false }),
      }),
    );
    return { state: yield* report(opened, said), hasChanged };
  });

  const answerNow = Effect.fn("SkillSync.answerNow")(function* (
    opened: Opened,
    question: string,
    data: string | null,
  ) {
    const clone = yield* look(opened);
    const asked = (yield* asksOf(opened, clone)).find((ask) => ask.question === question);
    if (asked === undefined) return yield* changedMeanwhile;
    let keptAt: string | null = null;
    if (asked.kind === "left") {
      const links = (yield* leftLinks(opened)).filter(({ plugin }) => plugin === asked.name);
      yield* attempt(`${asked.name} could not be removed.`, async () => {
        for (const { path: place, target } of links) {
          if ((await linkAt(place)) === target) await NodeFSP.unlink(place);
        }
      });
      yield* tidyLinks(opened);
    } else {
      if (data === null) return yield* refused("The new version did not arrive.");
      keptAt = yield* replaceClone(opened, data, clone);
    }
    return { state: (yield* applyNow(opened, null)).state, keptAt };
  });

  /** One at a time, and it goes on when the app that asked is closed. */
  const alone = <A>(running: Effect.Effect<A, AgentFilesError | SkillSyncProblem>) =>
    running.pipe(
      Effect.catchTags({ SkillSyncProblem: ({ message }) => Effect.fail(failed(message)) }),
      oneAtATime.withPermits(1),
      Effect.forkIn(serverScope),
      Effect.flatMap(Fiber.join),
    );
  const changing = <A>(
    wanted: SkillSyncWanted,
    run: (opened: Opened) => Effect.Effect<A, AgentFilesError | SkillSyncProblem>,
  ) =>
    alone(
      Effect.flatMap(open(wanted), (opened) =>
        withMachineLock(opened.own, Effect.andThen(recover(opened), run(opened))),
      ),
    );

  const mustBeLinked = Effect.fn("SkillSync.mustBeLinked")(function* (folder: string) {
    if ((yield* agentFiles.linkedFolders).includes(folder)) return;
    sources.delete(folder);
    return yield* failed("This repo is not linked here.");
  });

  return SkillSync.of({
    source: Effect.fn("SkillSync.source")(function* ({ folder, asksNow }) {
      yield* mustBeLinked(folder);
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
      yield* mustBeLinked(folder);
      if (sources.get(folder)?.wanted.commit !== commit) {
        return yield* failed("The repo changed in the meantime. Look again.");
      }
      return yield* packSkillSource(runner, folder, commit, have).pipe(
        Effect.mapError(({ message }) => failed(message)),
      );
    }),
    state: Effect.fn("SkillSync.state")((wanted) =>
      alone(Effect.flatMap(open(wanted), (opened) => report(opened))),
    ),
    apply: Effect.fn("SkillSync.apply")(({ wanted, pack }) =>
      changing(wanted, (opened) => applyNow(opened, pack?.data ?? null)),
    ),
    answer: Effect.fn("SkillSync.answer")(({ wanted, question, pack }) =>
      changing(wanted, (opened) => answerNow(opened, question, pack?.data ?? null)),
    ),
  });
});

export const layer = Layer.effect(SkillSync, make);
