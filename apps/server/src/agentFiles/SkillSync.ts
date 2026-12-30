/**
 * Gives every agent on this machine links into one clone of the linked repository. The clone is
 * moved on only while it is exactly as T3 Code left it, and a link is changed only while it is
 * exactly the one T3 Code made. Everything else stays as it is and is reported.
 */
// oxlint-disable effecttsgo/node-builtin-import -- folders are swapped by renaming, and links must be told from what they lead to, which Effect's FileSystem cannot do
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
import * as Semaphore from "effect/Semaphore";

import * as ProcessRunner from "../processRunner.ts";
import { isWithinRoot } from "../workspace/KnownWorkspaces.ts";
import * as AgentFiles from "./AgentFiles.ts";
import { linksOf, realPlace, skillAccounts } from "./skillAccounts.ts";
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
  type SkillSyncProblem,
  withMachineLock,
  writeRecord,
} from "./skillRecord.ts";
import * as SkillSend from "./SkillSend.ts";
import { packSkillSource, readSkillSource } from "./skillSource.ts";

const ASKS_REMOTE_EVERY = Duration.toMillis(Duration.minutes(5));
/** In the time of this machine, like `2026-01-31 09:05:00`. */
const TIME = new Intl.DateTimeFormat("sv", { dateStyle: "short", timeStyle: "medium" });

const failed = ({ message }: { readonly message: string }) =>
  new AgentFilesError({ failure: "operation_failed", message });
const changedMeanwhile = refused("This changed in the meantime. Look again.");

const digestOf = (...parts: ReadonlyArray<string>) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const isIn = (plugin: SkillSyncPlugin, file: string) =>
  plugin.folder === "" || file.startsWith(`${plugin.folder}/`);
const exists = async (place: string) => (await orNull(NodeFSP.lstat(place))) !== null;

/** What an update came to. */
interface Brought {
  /** As it is now. */
  readonly clone: Clone | null;
  /** Whether it needs a pack to go on. */
  readonly needsPack?: boolean;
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
    /**
     * Moves the clone on and makes missing links, after it did what the user said yes to. Goes on
     * when the caller leaves.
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
    const { agents, accounts } = yield* attempt("The agents' folders can't be read.", async () => ({
      agents: await realPlace(path.join(homes.home, ".agents")),
      accounts: await skillAccounts(homes),
    }));
    return {
      wanted,
      accounts,
      /** T3 Code's own folder. */
      own: recordFolder(agents),
      folder: path.join(agents, wanted.marketplace),
      shown: (text: string) => text.replaceAll(homes.home, "~"),
      clones: yield* makeSkillClones(runner),
    };
  });
  /** `record` is kept as it is on the disk. */
  type Opened = Effect.Success<ReturnType<typeof open>> & { record: SkillRecord };

  const readNotes = ({ own }: { readonly own: string }) =>
    attempt("What T3 Code noted about the skills can't be read.", () => readRecord(own));
  const note = (opened: Opened, change: Partial<SkillRecord>) =>
    attempt("What T3 Code does could not be noted, so nothing was changed.", async () => {
      const next = { ...opened.record, ...change };
      await writeRecord(opened.own, next);
      opened.record = next;
    });
  const noteClone = (opened: Opened, clone: SkillRecord["clones"][string]) =>
    note(opened, { clones: { ...opened.record.clones, [opened.folder]: clone } });
  const look = ({ clones, folder, record, wanted }: Opened) =>
    clones.look(folder, record.clones[folder], wanted);

  /** What each account has of each plugin, and the links it should have. */
  const judge = Effect.fn("SkillSync.judge")(function* (opened: Opened, clone: Clone | null) {
    const { wanted, accounts, folder, record, clones } = opened;
    const trees = clone?.head == null ? new Map() : yield* clones.trees(folder, wanted);
    // Two agents can read one folder. What the first one gets there is what the other one has.
    const kinds = new Map(
      accounts.toReversed().map((account) => [account.folder, account.linksSkills]),
    );
    const placed = new Map<string, string>();
    const judged: Array<{ copy: SkillSyncCopy; links: ReadonlyArray<RecordedLink> }> = [];
    for (const account of accounts) {
      const { agent, folder: at, linksSkills } = account;
      for (const plugin of wanted.plugins) {
        const links = linksOf(account, plugin).map(({ name, to }) => ({
          path: path.join(at, name),
          target: path.join(folder, ...to.split("/")),
          plugin: plugin.name,
        }));
        const say = (state: SkillSyncCopyState) =>
          judged.push({ copy: { agent, plugin: plugin.name, state }, links });
        if (
          !plugin.agents.includes(agent) ||
          kinds.get(at) !== linksSkills ||
          // Muse knows a skill by its name alone, so two plugins can't both have one of that name.
          links.some((link) => (placed.get(link.path) ?? link.target) !== link.target)
        ) {
          say("unsupported");
          continue;
        }
        for (const link of links) placed.set(link.path, link.target);
        // Beside a link to the plugin, a copy of one of its skills would show twice.
        const names = linksSkills ? plugin.skills : [plugin.name, ...plugin.skills];
        const has = yield* attempt("This agent's files can't be read.", async () => {
          let [isOwn, isWhole] = [await account.hasInstalled(plugin.name), true];
          for (const name of names) {
            const leads = await linkAt(path.join(at, name));
            isOwn ||= leads !== null && !isOurLink(record, path.join(at, name), leads);
          }
          for (const link of links) isWhole &&= (await linkAt(link.path)) === link.target;
          return { isOwn, isWhole };
        }).pipe(Effect.orElseSucceed(() => null));
        if (has === null) say("unknown");
        else if (has.isOwn) say("own");
        else if (clone === null || !has.isWhole) say("missing");
        else if (clone.changed.some((file) => isIn(plugin, file))) say("edited");
        else if (trees.get(plugin.name) === plugin.tree) say("current");
        else say(clone.isAsLeft ? "behind" : "edited");
      }
    }
    return judged;
  });

  /** Our links to plugins that are not in the repository any more. */
  const leftLinks = ({ record, wanted }: Opened) =>
    attempt("The agents' folders can't be read.", async () => {
      const left: Array<RecordedLink> = [];
      for (const link of record.links) {
        if (wanted.plugins.some(({ name }) => name === link.plugin)) continue;
        if ((await linkAt(link.path)) === link.target) left.push(link);
      }
      return left;
    });

  const asksOf = Effect.fn("SkillSync.asks")(function* (opened: Opened, clone: Clone | null) {
    const { wanted, folder, shown, clones } = opened;
    const asks: Array<SkillSyncAsk> = [];
    const ask = (kind: SkillSyncAsk["kind"], name: string, ...seen: ReadonlyArray<string>) =>
      asks.push({
        kind,
        name,
        question: digestOf(wanted.repository, wanted.commit, folder, kind, name, ...seen),
      });
    if (clone?.isAsLeft === false) {
      const { changed, seen } = clone;
      const inOne = wanted.plugins.find(
        (plugin) => plugin.folder !== "" && changed.every((file) => isIn(plugin, file)),
      );
      ask("changed", (changed.length > 0 && inOne?.name) || shown(folder), seen);
    } else if (
      clone?.head != null &&
      clone.head !== wanted.commit &&
      (yield* clones.hasCommit(folder, wanted.commit)) &&
      !(yield* clones.leadsTo(folder, clone.head, wanted.commit))
    ) {
      ask("rewritten", shown(folder), clone.seen);
    }
    for (const [name, links] of Map.groupBy(yield* leftLinks(opened), ({ plugin }) => plugin)) {
      ask("left", name, ...links.flatMap((link) => [link.path, link.target]));
    }
    return asks;
  });

  const report = Effect.fn("SkillSync.report")(function* (
    opened: Opened,
    brought?: Brought | { readonly problem: string },
  ) {
    const { wanted, folder, shown, record } = opened;
    // Another T3 Code is at it, or was stopped on the way. The next update finishes that.
    const isMoving = record.clones[folder]?.next !== undefined;
    const looked = yield* Effect.result(
      isMoving
        ? refused("")
        : brought !== undefined && "clone" in brought
          ? Effect.succeed(brought.clone)
          : look(opened),
    );
    const isKnown = looked._tag === "Success";
    const clone = isKnown ? looked.success : null;
    const error =
      brought !== undefined && "problem" in brought
        ? brought.problem
        : isKnown
          ? ""
          : looked.failure.message;
    const copies = (yield* judge(opened, clone)).map(({ copy }) =>
      isKnown || copy.state === "unsupported" || copy.state === "own"
        ? copy
        : { ...copy, state: "unknown" as const },
    );
    return {
      about: syncAbout(wanted),
      head: clone?.head ?? null,
      needsPack: brought !== undefined && "clone" in brought && brought.needsPack === true,
      error: error === "" ? null : shown(error),
      copies,
      asks: isKnown ? yield* asksOf(opened, clone) : [],
    } satisfies SkillSyncState;
  });

  /** Finishes what was stopped on the way. Then there is the old clone or the new one. */
  const recover = Effect.fn("SkillSync.recover")(function* (opened: Opened) {
    const { folder, own, clones, record } = opened;
    const recorded = record.clones[folder];
    if (recorded?.next !== undefined) {
      const {
        next: { fresh, ...after },
        ...before
      } = recorded;
      const isDone =
        fresh === undefined
          ? before.commit !== null && (yield* clones.finish(folder, before.commit, after.commit))
          : yield* attempt("The skills folder could not be put in its place.", async () => {
              if (!(await exists(fresh))) return true;
              if (await exists(folder)) return false;
              await NodeFSP.rename(fresh, folder);
              return true;
            });
      yield* noteClone(opened, isDone ? after : before);
    }
    yield* attempt("T3 Code's own folder could not be tidied up.", () => clearFresh(own));
  });

  /** Makes links, also in place of ours that lead elsewhere. Never writes over anything else. */
  const putLinks = Effect.fn("SkillSync.putLinks")(function* (
    opened: Opened,
    links: ReadonlyArray<RecordedLink>,
  ) {
    const before = opened.record;
    // First, so that a link that was made is always known as ours.
    if (links.length > 0) yield* note(opened, { links: [...before.links, ...links] });
    yield* attempt("A link could not be made.", async () => {
      for (const { path: place, target } of links) {
        await NodeFSP.mkdir(path.dirname(place), { recursive: true });
        const leads = await linkAt(place);
        if (leads === target) continue;
        if (isOurLink(before, place, leads)) await NodeFSP.unlink(place);
        await NodeFSP.symlink(target, place, "dir");
      }
    });
  });

  /** Removes our links that `isOver` says so of, and forgets those that are not ours any more. */
  const dropLinks = Effect.fn("SkillSync.dropLinks")(function* (
    opened: Opened,
    isOver: (link: RecordedLink) => Promise<boolean> | boolean,
  ) {
    const { links } = opened.record;
    const kept = yield* attempt("A link could not be removed.", async () => {
      const still = new Map<string, RecordedLink>();
      for (const link of links) {
        if ((await linkAt(link.path)) !== link.target) continue;
        if (await isOver(link)) await NodeFSP.unlink(link.path);
        else still.set(link.path, link);
      }
      return [...still.values()];
    });
    if (kept.length !== links.length) yield* note(opened, { links: kept });
  });

  /** Agents keep a plugin that leaves the repository, as it is now, until the user removes it. */
  const keepLeft = Effect.fn("SkillSync.keepLeft")(function* (opened: Opened) {
    const { folder, own } = opened;
    const links = (yield* leftLinks(opened)).filter((link) =>
      isWithinRoot(path, link.target, folder),
    );
    if (links.length === 0) return;
    const fresh = freshFolder(own);
    const kept = path.join(own, `left-${path.basename(fresh)}`);
    yield* attempt("A plugin that left your repo could not be kept.", async () => {
      const filter = (file: string) => file !== path.join(folder, ".git");
      await NodeFSP.cp(folder, fresh, { recursive: true, verbatimSymlinks: true, filter });
      await NodeFSP.rename(fresh, kept);
    });
    const inKept = (target: string) => path.join(kept, path.relative(folder, target));
    yield* putLinks(
      opened,
      links.map((link) => ({ ...link, target: inKept(link.target) })),
    );
  });

  /** Puts a new clone in the place of what is there, and says where that is now. */
  const replaceClone = Effect.fn("SkillSync.replaceClone")(function* (
    opened: Opened,
    before: Clone | null,
    data: string,
  ) {
    const { wanted, folder, own, clones } = opened;
    const after = { repository: wanted.repository, commit: wanted.commit };
    const fresh = freshFolder(own);
    yield* clones.make(fresh, wanted, data);
    yield* keepLeft(opened);
    // Making it took a while.
    if ((yield* look(opened))?.seen !== before?.seen) return yield* changedMeanwhile;
    const last = opened.record.clones[folder] ?? { ...after, commit: null };
    yield* noteClone(opened, { ...last, next: { ...after, fresh } });
    const aside = `${folder} ${TIME.format(yield* Clock.currentTimeMillis).replaceAll(":", "-")}`;
    const keptAt = yield* attempt("The skills folder could not be put in its place.", async () => {
      let place = aside;
      for (let count = 2; await exists(place); count += 1) place = `${aside} (${count})`;
      if (before !== null) await NodeFSP.rename(folder, place);
      await NodeFSP.rename(fresh, folder);
      return before === null ? null : place;
    });
    yield* noteClone(opened, after);
    return keptAt;
  });

  /** Moves the clone on to the wanted commit, if that needs no word of the user. */
  const bring = Effect.fn("SkillSync.bring")(function* (
    opened: Opened,
    data: string | undefined,
  ): Effect.fn.Return<Brought, SkillSyncProblem> {
    const { folder, clones } = opened;
    const { repository, commit } = opened.wanted;
    const clone = yield* look(opened);
    if (clone === null) {
      if (data === undefined) return { clone, needsPack: true };
      yield* replaceClone(opened, clone, data);
      return { clone: yield* look(opened) };
    }
    const { head } = clone;
    if (head === null || !clone.isAsLeft || head === commit) return { clone };
    if (!(yield* clones.hasCommit(folder, commit))) {
      if (data === undefined) return { clone, needsPack: true };
      yield* clones.putPack(folder, commit, data);
      // Now that the new commit is known, a file can be in its way.
      return yield* bring(opened, undefined);
    }
    if (!(yield* clones.leadsTo(folder, head, commit))) return { clone };
    yield* keepLeft(opened);
    yield* noteClone(opened, { repository, commit: head, next: { repository, commit } });
    const problem = yield* clones.moveOn(folder, commit);
    yield* noteClone(opened, { repository, commit: problem === null ? commit : head });
    return problem === null ? { clone: yield* look(opened) } : yield* refused(problem);
  });

  const update = Effect.fn("SkillSync.update")(function* (
    opened: Opened,
    data: string | undefined,
  ) {
    const { folder, wanted } = opened;
    const { repository, commit } = wanted;
    const brought = yield* bring(opened, data);
    const { clone } = brought;
    if (clone?.isAsLeft !== true || clone.head !== commit) return brought;
    if (opened.record.clones[folder]?.commit !== commit) {
      yield* noteClone(opened, { repository, commit });
    }
    const judged = yield* judge(opened, clone);
    const missing = judged.flatMap(({ copy, links }) => (copy.state === "missing" ? links : []));
    yield* putLinks(opened, missing);
    // To a skill that its plugin no longer has.
    yield* dropLinks(
      opened,
      async ({ plugin, target }) =>
        wanted.plugins.some(({ name }) => name === plugin) &&
        isWithinRoot(path, target, folder) &&
        !(await exists(target)),
    );
    return brought;
  });

  /** Does what the user said yes to, unless something is different from what they saw. */
  const settle = Effect.fn("SkillSync.settle")(function* (
    opened: Opened,
    question: string,
    data: string | undefined,
  ) {
    const clone = yield* look(opened);
    const asked = (yield* asksOf(opened, clone)).find((ask) => ask.question === question);
    if (asked === undefined) return yield* changedMeanwhile;
    if (asked.kind !== "left") {
      if (data === undefined) return yield* refused("The new version did not arrive.");
      return yield* replaceClone(opened, clone, data);
    }
    yield* dropLinks(opened, ({ plugin }) => plugin === asked.name);
    return null;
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
      const wanted =
        known?.wanted.commit === pushed.commit && known.wanted.address === pushed.address
          ? known.wanted
          : yield* readSkillSource(runner, folder, pushed).pipe(Effect.mapError(failed));
      sources.set(folder, { askedAt: now, wanted });
      return wanted;
    }),
    pack: Effect.fn("SkillSync.pack")(function* ({ folder, commit, have }) {
      yield* mustBeLinked(folder);
      if (sources.get(folder)?.wanted.commit !== commit) return yield* failed(changedMeanwhile);
      return yield* packSkillSource(runner, folder, commit, have).pipe(Effect.mapError(failed));
    }),
    state: Effect.fn("SkillSync.state")(function* (wanted) {
      const found = yield* open(wanted);
      return yield* report({ ...found, record: yield* readNotes(found) });
    }, alone),
    apply: Effect.fn("SkillSync.apply")(function* ({ wanted, pack, question }) {
      const found = yield* open(wanted);
      const run = Effect.gen(function* () {
        const opened = { ...found, record: yield* readNotes(found) };
        yield* recover(opened);
        const keptAt = question === undefined ? null : yield* settle(opened, question, pack?.data);
        const updated = yield* Effect.result(update(opened, pack?.data));
        const brought =
          updated._tag === "Success" ? updated.success : { problem: updated.failure.message };
        return { state: yield* report(opened, brought), keptAt };
      });
      return yield* withMachineLock(found.own, run);
    }, alone),
  });
});

export const layer = Layer.effect(SkillSync, make);
