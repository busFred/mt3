/**
 * Books in a private Git repository of their own. `bd` knows only a copy of the repository on this
 * disk, the mirror; mt3 takes that to the real one and back. So nothing is sent before its host said
 * that it is private, and what another machine sent is looked at before `bd` puts it into the notes.
 */
import * as NodeURL from "node:url";

import {
  type BeadsBook,
  type BeadsBookId,
  type BeadsBookMade,
  BeadsConflict,
  BeadsError,
  type BeadsNewPlace,
  type BeadsSettleInput,
  type BeadsSetUpInput,
  type BeadsTakeOverInput,
} from "@t3tools/contracts/beads";
import { IsoDateTime } from "@t3tools/contracts/baseSchemas";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { beadsBookId, type BookRecord } from "@t3tools/shared/beadsBooks";
import {
  cloneUrlForProtocol,
  cloneUrlProtocol,
  withoutRemoteUrlCredentials,
} from "@t3tools/shared/cloneUrl";
import { pinToken } from "@t3tools/shared/workspaces";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { gitEnvironment, runCommand, shownOutput } from "../agentFiles/runCommand.ts";
import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as BdCli from "./BdCli.ts";
import { inPlace } from "./listSwap.ts";
import { type NoteList, readList } from "./noteLists.ts";
import { mergeNotes, type Notes, readNotes, repairsOf } from "./notesMerge.ts";
import { applyRepairs, diskName, makeList, type Report, writesHere } from "./parts.ts";
import * as PrivateRepositories from "./PrivateRepositories.ts";

type GitPlace = Extract<BeadsNewPlace, { kind: "git" }>;

export class BeadsGit extends Context.Service<
  BeadsGit,
  {
    /** Notes that are in `folder` already go to the repository with their history. */
    readonly setUp: (
      input: Omit<BeadsSetUpInput, "place"> & { readonly place: GitPlace; readonly folder: string },
      report: Report,
    ) => Effect.Effect<BeadsBookMade, BeadsError>;
    readonly takeOver: (
      input: Pick<BeadsTakeOverInput, "owner"> & { readonly list: NoteList },
    ) => Effect.Effect<BeadsBookMade, BeadsError>;
    /** Fetches a book that another machine set up into `folder`. */
    readonly connect: (
      book: BookRecord,
      folder: string,
      report: Report,
    ) => Effect.Effect<void, BeadsError>;
    readonly sync: (
      book: BookRecord,
      folder: string,
      report: Report,
    ) => Effect.Effect<{ readonly syncedAt: string; readonly conflicts: number }, BeadsError>;
    /**
     * Has the repository's notes in the mirror, where a plain `bd dolt pull` finds them. For notes that
     * `bd` has to change first, which until then lets itself be told nothing else; `sync` is for all
     * others.
     */
    readonly fetch: (book: BookRecord) => Effect.Effect<void, BeadsError>;
    /** What the overview says of a book here. It asks no remote. */
    readonly stateOf: (
      book: BookRecord,
      folder: string,
    ) => Effect.Effect<{
      readonly conflicts: number;
      readonly syncedAt: string | null;
      /** Why it is not sent, such as a repository that is no longer private. */
      readonly problem: string | null;
    }>;
    /** The repository that the list in a folder is sent to, or null. It asks no remote. */
    readonly repositoryOf: (folder: string) => Effect.Effect<string | null, BeadsError>;
    /**
     * Writes the notes as this machine and the repository last both had them into `file`, as `bd export`
     * has them. False when that is not known.
     */
    readonly lastShared: (book: BeadsBook, file: string) => Effect.Effect<boolean, BeadsError>;
    /** This machine stops sending and fetching. The notes stay, also where a move put them aside. */
    readonly stop: (book: BeadsBook, folder: string) => Effect.Effect<void, BeadsError>;
    /** Of a move that did not work out: what this machine has of the book in other repositories. */
    readonly forgetOthers: (book: BeadsBook) => Effect.Effect<void>;
    /** What the last send found changed on two machines, without those that have an answer. */
    readonly conflicts: (
      book: BookRecord,
    ) => Effect.Effect<ReadonlyArray<BeadsConflict>, BeadsError>;
    /**
     * Notes the user's choice for the next send. Answers how many are left to choose. Refused when the
     * texts are no longer those that the user saw.
     */
    readonly answer: (
      book: BookRecord,
      answer: Omit<BeadsSettleInput, "bookId">,
    ) => Effect.Effect<number, BeadsError>;
  }
>()("t3/beads/BeadsGit") {}

/** What this machine knows of a book in a repository, in a file beside the mirror. */
const Known = Schema.Struct({
  /** A list whose own address is the mirror finds the real one here again. */
  url: Schema.NullOr(Schema.String),
  syncedAt: Schema.NullOr(IsoDateTime),
  problem: Schema.NullOr(Schema.String),
  conflicts: Schema.Array(BeadsConflict),
  answers: Schema.Array(
    Schema.Struct({
      kind: BeadsConflict.fields.kind,
      id: Schema.String,
      use: Schema.Literals(["here", "there"]),
      mark: Schema.String,
    }),
  ),
});
type Known = typeof Known.Type;
const KnownFile = Schema.fromJsonString(Known);
const decodeKnown = Schema.decodeEffect(KnownFile);
const encodeKnown = Schema.encodeEffect(KnownFile);
const NOTHING_KNOWN: Known = {
  url: null,
  syncedAt: null,
  problem: null,
  conflicts: [],
  answers: [],
};

const Remotes = Schema.Array(Schema.Struct({ name: Schema.String, url: Schema.String }));
const Identity = Schema.Struct({ sync_remote: Schema.optional(Schema.String) });
const Place = Schema.Struct({ prefix: Schema.optional(Schema.String) });
const Branch = Schema.Struct({ branch: Schema.String });
const Events = Schema.NullOr(
  Schema.Array(Schema.Struct({ actor: Schema.optional(Schema.String) })),
);
const decodeDistance = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      peers: Schema.Array(
        Schema.Struct({
          ReachError: Schema.String,
          Status: Schema.NullOr(
            Schema.Struct({ LocalAhead: Schema.Number, LocalBehind: Schema.Number }),
          ),
        }),
      ),
      pendingChanges: Schema.Number,
    }),
  ),
);

/** The mirror as `bd` knows it. Of its own, so a list that was taken over keeps its `origin`. */
const REMOTE = "mt3";
/** Where `bd` keeps a whole list in a repository. There is one place, so one list. */
const DATA = "refs/dolt/data";
/** As the real repository had it last. */
const THERE = "refs/mt3/there";
/** The last one that is in the notes of this machine and in the repository. */
const BOTH = "refs/mt3/both";
/** `bd` and Git hosts want a branch before anything else. */
const BRANCH = "refs/heads/main";

/** Another machine may send in between, or an agent write. */
const ATTEMPTS = 3;
const NETWORK_TIMEOUT = Duration.minutes(5);
/** So many authors of changes are looked up. */
const MAX_NAMED = 20;

const README = `# Notes of agents

Kept by [beads](https://github.com/gastownhall/beads) and sent by mt3. Keep this repository private.
The notes are in \`${DATA}\`, which no branch shows.
`;

const fail = (failure: BeadsError["failure"], message: string) =>
  new BeadsError({ failure, message });
export const quiet: Report = () => Effect.void;

/** As `bd` writes the address of a repository, and back. */
const toDolt = (url: string) => {
  const scp = /^(?:([^@/\s]+)@)?([^:/\s]+):(?!\/\/)\/?(.+)$/.exec(url);
  if (cloneUrlProtocol(url) === "ssh" && !url.includes("://") && scp !== null) {
    return `git+ssh://${scp[1] ?? "git"}@${scp[2]}/${scp[3]}`;
  }
  return url.startsWith("git+") ? url : `git+${url}`;
};
const fromDolt = (url: string) => withoutRemoteUrlCredentials(url.replace(/^git\+/, ""));
/** A repository takes one book only, also when nobody uses that one. */
export const copyStays = (url: string) =>
  `A copy of the notes is now in the repository ${url}, which nothing uses. Delete it there if you do not want it, and take another repository next time.`;
const isGitAddress = (url: string) =>
  /^git\+/.test(url) || cloneUrlProtocol(url) === "ssh" || /^https?:\/\/.*\.git$/i.test(url);

const isSignInFailure = (said: string) =>
  /could not read (?:username|password)|authentication failed|terminal prompts disabled|permission denied \(|host key verification failed|invalid username|HTTP 40[13]|error: 40[13]|repository not found/i.test(
    said,
  );

type Outcome =
  | { readonly kind: "sent" }
  | { readonly kind: "open"; readonly disputes: ReadonlyArray<BeadsConflict> }
  /** Something changed meanwhile. Nothing is lost, and it starts again. */
  | { readonly kind: "moved" };

const make = Effect.gen(function* () {
  const bd = yield* BdCli.BdCli;
  const repositories = yield* PrivateRepositories.PrivateRepositories;
  const runner = yield* ProcessRunner.ProcessRunner;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const root = path.join(config.stateDir, "beads-git");
  /**
   * Of a book in one repository. While it moves to another one it has two, and what the first needs is
   * there until the second is the book's place.
   */
  const nameOf = (bookId: BeadsBookId, url: string) =>
    `${bookId}-${pinToken(withoutRemoteUrlCredentials(url))}`;
  const mirrorOf = (name: string) => path.join(root, `${name}.git`);
  const knownPath = (name: string) => path.join(root, `${name}.json`);
  const addressOf = (folder: string) => `git+${NodeURL.pathToFileURL(folder).href}`;

  const onDisk = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>) =>
    effect.pipe(
      Effect.provideContext(files),
      Effect.mapError(() => fail("failed", "The folder of mt3 for these notes cannot be written.")),
    );

  const readKnown = (name: string) =>
    fs.readFileString(knownPath(name)).pipe(
      Effect.flatMap(decodeKnown),
      Effect.orElseSucceed(() => NOTHING_KNOWN),
    );
  const writeKnown = Effect.fnUntraced(function* (name: string, known: Known) {
    const contents = yield* encodeKnown(known);
    yield* writeFileStringAtomically({ filePath: knownPath(name), contents });
  }, onDisk);

  const git = Effect.fn("BeadsGit.git")(function* (
    args: ReadonlyArray<string>,
    options: { readonly stdin?: string; readonly timeout?: Duration.Input } = {},
  ) {
    // Hooks of the user's own are for their own repositories, and could ask something.
    const env = yield* gitEnvironment([["core.hooksPath", path.join(root, "no-hooks")]]);
    return yield* runCommand(runner, {
      command: "git",
      args,
      cwd: root,
      env: {
        ...env,
        GIT_AUTHOR_NAME: "mt3",
        GIT_AUTHOR_EMAIL: "mt3@localhost",
        GIT_COMMITTER_NAME: "mt3",
        GIT_COMMITTER_EMAIL: "mt3@localhost",
      },
      ...options,
    });
  });
  /** In a repository on this disk. */
  const inMirror = Effect.fnUntraced(function* (
    mirror: string,
    args: ReadonlyArray<string>,
    stdin?: string,
  ) {
    const output = yield* git(["--git-dir", mirror, ...args], stdin === undefined ? {} : { stdin });
    if (output.code !== 0) {
      const said = shownOutput(output.stderr);
      return yield* fail("failed", said === "" ? "Git did not answer." : `Git says: ${said}`);
    }
    return output.stdout.trim();
  });
  const commitAt = (mirror: string, ref: string) =>
    git(["--git-dir", mirror, "rev-parse", "--verify", "--quiet", ref]).pipe(
      Effect.map(({ code, stdout }) => (code === 0 ? stdout.trim() : null)),
    );
  const pointTo = (mirror: string, ref: string, commit: string | null) =>
    inMirror(mirror, commit === null ? ["update-ref", "-d", ref] : ["update-ref", ref, commit]);

  const openMirror = Effect.fn("BeadsGit.openMirror")(function* (name: string) {
    const mirror = mirrorOf(name);
    yield* onDisk(fs.makeDirectory(root, { recursive: true }));
    if ((yield* onDisk(fs.exists(mirror))) && (yield* commitAt(mirror, BRANCH)) !== null) {
      return mirror;
    }
    const made = yield* git(["init", "--quiet", "--bare", "--template=", mirror]);
    if (made.code !== 0) {
      return yield* fail("failed", `Git is not ready here: ${shownOutput(made.stderr)}`);
    }
    const readme = yield* inMirror(mirror, ["hash-object", "-w", "--stdin"], README);
    const tree = yield* inMirror(mirror, ["mktree"], `100644 blob ${readme}\tREADME.md\n`);
    const commit = yield* inMirror(mirror, ["commit-tree", tree, "-m", "Notes of agents"]);
    yield* pointTo(mirror, BRANCH, commit);
    return mirror;
  });

  /**
   * Git with the real repository. This machine may be signed in only the other way than the address
   * says, so that is tried too.
   */
  const withRepository = Effect.fn("BeadsGit.withRepository")(function* (
    url: string,
    argsFor: (address: string) => ReadonlyArray<string>,
  ) {
    const other = cloneUrlForProtocol(url, cloneUrlProtocol(url) === "ssh" ? "https" : "ssh");
    const first = yield* git(argsFor(url), { timeout: NETWORK_TIMEOUT });
    if (first.code === 0 || other === null || !isSignInFailure(first.stderr)) return first;
    const second = yield* git(argsFor(other), { timeout: NETWORK_TIMEOUT });
    return second.code === 0 || !isSignInFailure(second.stderr) ? second : first;
  });
  const notReached = (stderr: string) => {
    if (isSignInFailure(stderr)) {
      return fail(
        "unreachable",
        "Git of this machine could not sign in to the repository, or it is gone.",
      );
    }
    const said = shownOutput(stderr);
    return fail(
      "unreachable",
      `The repository cannot be reached.${said === "" ? "" : ` Git says: ${said}`}`,
    );
  };

  const look = Effect.fn("BeadsGit.look")(function* (url: string) {
    const { code, stdout, stderr } = yield* withRepository(url, (address) => [
      "ls-remote",
      "--",
      address,
    ]);
    if (code !== 0) return yield* notReached(stderr);
    const refs = stdout.split("\n").map((line) => line.trim().split(/\s+/));
    return {
      data: refs.find(([, name]) => name === DATA)?.[0] ?? null,
      hasBranch: refs.some(([, name]) => name?.startsWith("refs/heads/")),
    };
  });
  const fetchData = Effect.fn("BeadsGit.fetchData")(function* (mirror: string, url: string) {
    const fetched = yield* withRepository(url, (address) => [
      "--git-dir",
      mirror,
      "fetch",
      "--quiet",
      "--no-tags",
      "--",
      address,
      `+${DATA}:${THERE}`,
    ]);
    if (fetched.code !== 0) return yield* notReached(fetched.stderr);
    const there = yield* commitAt(mirror, THERE);
    if (there === null) return yield* fail("failed", "Git fetched nothing.");
    return there;
  });
  /** False when another machine was faster. Only ever called after the host was asked. */
  const sendData = Effect.fn("BeadsGit.sendData")(function* (
    mirror: string,
    url: string,
    hasBranch: boolean,
  ) {
    const sent = yield* withRepository(url, (address) => [
      "--git-dir",
      mirror,
      "push",
      "--quiet",
      "--",
      address,
      ...(hasBranch ? [] : [`${BRANCH}:${BRANCH}`]),
      `${DATA}:${DATA}`,
    ]);
    if (sent.code === 0) return true;
    if (
      /non-fast-forward|fetch first|cannot lock ref|incorrect old value|failed to update ref/i.test(
        sent.stderr,
      )
    ) {
      return false;
    }
    return yield* notReached(sent.stderr);
  });

  /** Has `bd` of a list know the mirror, wherever this machine's state is now. */
  const wire = Effect.fn("BeadsGit.wire")(function* (folder: string, mirror: string) {
    const url = addressOf(mirror);
    const remotes = yield* bd.read({ folder, args: ["dolt", "remote", "list"] }, Remotes);
    const now = remotes.find(({ name }) => name === REMOTE);
    if (now?.url === url) return;
    if (now !== undefined) yield* bd.write({ folder, args: ["dolt", "remote", "remove", REMOTE] });
    yield* bd.write({ folder, args: ["dolt", "remote", "add", REMOTE, url] });
  });
  const pushToMirror = (folder: string) =>
    bd.write({ folder, args: ["dolt", "push", "--remote", REMOTE] });

  /** How far the notes and the mirror are apart. It also has `bd` fetch the mirror. */
  const distance = Effect.fn("BeadsGit.distance")(function* (folder: string) {
    const answer = yield* bd
      .write({ folder, args: ["federation", "status", "--peer", REMOTE, "--json"] })
      .pipe(
        Effect.flatMap((text) =>
          Effect.mapError(decodeDistance(text), () =>
            fail("failed", "bd gave an answer that this version cannot read."),
          ),
        ),
      );
    const [peer] = answer.peers;
    if (peer === undefined || peer.ReachError !== "" || peer.Status === null) {
      return yield* fail("failed", `bd says: ${shownOutput(peer?.ReachError ?? "no answer")}`);
    }
    return {
      hasNews: peer.Status.LocalBehind > 0,
      hasUnsent: peer.Status.LocalAhead > 0 || answer.pendingChanges > 0,
    };
  });
  /**
   * Takes the mirror's notes in, all or nothing. Without `--strategy`, `bd` refuses as soon as both
   * sides changed one thing, so an agent that writes at this moment loses nothing.
   */
  const takeIn = (folder: string) =>
    bd.write({ folder, args: ["vc", "merge", `remotes/${REMOTE}/main`] });

  const exported = Effect.fn("BeadsGit.exported")(function* (folder: string, file: string) {
    yield* bd.write({ folder, args: ["export", "--all", "--output", file] });
    const text = yield* onDisk(fs.readFileString(file));
    return yield* Effect.try({
      try: () => readNotes(text),
      catch: () => fail("failed", "bd gave notes that this version of mt3 cannot read."),
    });
  });

  /** A list to try things in, at any state of the mirror. */
  const scratchList = Effect.fn("BeadsGit.scratchList")(function* (mirror: string, folder: string) {
    const source = `${folder}.git`;
    yield* onDisk(fs.makeDirectory(folder, { recursive: true }));
    yield* git(["init", "--quiet", "--bare", "--template=", source]);
    // Reads the mirror's objects instead of copying them.
    yield* onDisk(
      fs.writeFileString(
        path.join(source, "objects", "info", "alternates"),
        `${path.join(mirror, "objects").replaceAll("\\", "/")}\n`,
      ),
    );
    yield* pointTo(source, BRANCH, yield* commitAt(mirror, BRANCH));
    const at = (commit: string) => pointTo(source, DATA, commit);
    return {
      source,
      open: (commit: string) =>
        at(commit).pipe(
          Effect.andThen(
            makeList(bd, {
              folder,
              args: ["--remote", addressOf(source), "--database", "scratch"],
            }),
          ),
        ),
      pull: (commit: string) =>
        at(commit).pipe(
          Effect.andThen(bd.write({ folder, args: ["dolt", "pull", "--strategy", "ours"] })),
        ),
    };
  });

  const lastShared: BeadsGit["Service"]["lastShared"] = Effect.fn("BeadsGit.lastShared")(
    function* (book, file) {
      const bookId = beadsBookId(book.owner);
      const mirror = mirrorOf(nameOf(bookId, yield* urlOf(book)));
      const both = yield* commitAt(mirror, BOTH);
      if (both === null) return false;
      const scratch = path.join(root, `${bookId}.scratch`);
      const clear = fs.remove(scratch, { recursive: true, force: true }).pipe(Effect.ignore);
      yield* Effect.gen(function* () {
        const list = path.join(scratch, "shared");
        yield* (yield* scratchList(mirror, list)).open(both);
        yield* bd.write({ folder: list, args: ["export", "--all", "--output", file] });
      }).pipe(Effect.ensuring(clear), (effect) => Effect.andThen(clear, effect));
      return true;
    },
  );

  /** Who changed them here last. `bd` does not send that, so nobody knows it of the other side. */
  const withAuthors = (folder: string, disputes: ReadonlyArray<BeadsConflict>) =>
    Effect.forEach(disputes, (dispute, index) =>
      dispute.kind === "fact" || index >= MAX_NAMED
        ? Effect.succeed(dispute)
        : bd
            .read({ folder, args: ["history", dispute.id, "--events", "--limit", "1"] }, Events)
            .pipe(
              Effect.map((events) => ({
                ...dispute,
                here: { ...dispute.here, by: events?.[0]?.actor ?? "" },
              })),
              Effect.orElseSucceed(() => dispute),
            ),
    );

  const repair = Effect.fn("BeadsGit.repair")(function* (
    folder: string,
    should: Notes,
    file: string,
  ) {
    // Deletes, does the rest, and looks whether it is right.
    for (const isLast of [false, false, true]) {
      const repairs = repairsOf(yield* exported(folder, file), should);
      if (repairs === null) return;
      if (isLast) break;
      yield* applyRepairs(bd, { folder, repairs, file, allowStale: true }).pipe(
        Effect.provideContext(files),
      );
    }
    return yield* fail(
      "failed",
      "bd could not put the notes of both machines together. Nothing was changed.",
    );
  });

  /**
   * Both sides changed the same notes. They are put together in a list of its own and checked there,
   * and only the result goes to the mirror.
   */
  const reconcile = Effect.fn("BeadsGit.reconcile")(function* (
    bookId: BeadsBookId,
    name: string,
    prefix: string,
    folder: string,
    mirror: string,
    there: string,
  ) {
    const scratch = path.join(root, `${bookId}.scratch`);
    const clear = fs.remove(scratch, { recursive: true, force: true }).pipe(Effect.ignore);
    return yield* Effect.gen(function* () {
      const both = yield* commitAt(mirror, BOTH);
      // Everything after this looks at the notes as they are now, whatever an agent writes.
      yield* pointTo(mirror, DATA, both);
      yield* pushToMirror(folder);
      const here = yield* commitAt(mirror, DATA);
      if (here === null) return yield* fail("failed", "bd wrote nothing.");

      const joined = path.join(scratch, "joined");
      const ours = path.join(scratch, "here");
      const joinedList = yield* scratchList(mirror, joined);
      const oursList = yield* scratchList(mirror, ours);
      const [before, hereNotes] = yield* Effect.all(
        [
          joinedList
            .open(both ?? there)
            .pipe(Effect.andThen(exported(joined, path.join(scratch, "joined.jsonl")))),
          oursList
            .open(here)
            .pipe(Effect.andThen(exported(ours, path.join(scratch, "here.jsonl")))),
        ],
        { concurrency: 2 },
      );
      const file = path.join(scratch, "joined.jsonl");
      if (both !== null) yield* joinedList.pull(there);
      const thereNotes = both === null ? before : yield* exported(joined, file);

      const known = yield* readKnown(name);
      const plan = mergeNotes({
        base: both === null ? null : before,
        here: hereNotes,
        there: thereNotes,
        answers: known.answers,
        prefix,
        now: DateTime.formatIso(yield* DateTime.now),
      });
      if (plan.open.length > 0) return yield* withAuthors(folder, plan.open);

      yield* joinedList.pull(here);
      yield* repair(joined, plan.notes, file);
      yield* bd.write({ folder: joined, args: ["dolt", "push"] });
      yield* inMirror(mirror, [
        "fetch",
        "--quiet",
        "--no-tags",
        "--",
        joinedList.source,
        `+${DATA}:${DATA}`,
      ]);
      return [];
    }).pipe(Effect.ensuring(clear), (effect) => Effect.andThen(clear, effect));
  });

  const once = Effect.fn("BeadsGit.once")(function* (
    { id: bookId, prefix }: Pick<BookRecord, "id" | "prefix">,
    url: string,
    folder: string,
    report: Report,
  ): Effect.fn.Return<Outcome, BeadsError> {
    const name = nameOf(bookId, url);
    const mirror = yield* openMirror(name);
    yield* wire(folder, mirror);
    yield* report("fetching");
    const remote = yield* look(url);
    let there: string | null = null;
    let hasUnsent = true;
    if (remote.data !== null) {
      there = yield* fetchData(mirror, url);
      yield* pointTo(mirror, DATA, there);
      const apart = yield* distance(folder);
      hasUnsent = apart.hasUnsent;
      if (apart.hasNews) {
        const taken = yield* Effect.result(takeIn(folder));
        if (taken._tag === "Failure") {
          if (taken.failure.message.includes("no common ancestor")) {
            return yield* fail("exists", "The repository holds the notes of another book.");
          }
          yield* report("comparing");
          const disputes = yield* reconcile(bookId, name, prefix, folder, mirror, there);
          if (disputes.length > 0) return { kind: "open", disputes };
          yield* distance(folder);
          const isIn = yield* Effect.isSuccess(takeIn(folder));
          if (!isIn) return { kind: "moved" };
          hasUnsent = true;
          yield* writeKnown(name, { ...(yield* readKnown(name)), conflicts: [], answers: [] });
        }
      }
      yield* pointTo(mirror, BOTH, there);
    }
    if (hasUnsent) yield* pushToMirror(folder);
    yield* report("checking");
    yield* repositories.check(url);
    const here = yield* commitAt(mirror, DATA);
    if (here !== null && here !== there) {
      yield* report("sending");
      if (!(yield* sendData(mirror, url, remote.hasBranch))) return { kind: "moved" };
      yield* pointTo(mirror, THERE, here);
      yield* pointTo(mirror, BOTH, here);
    }
    return { kind: "sent" };
  });

  const exchange = Effect.fn("BeadsGit.exchange")(function* (
    book: Pick<BookRecord, "id" | "prefix">,
    url: string,
    folder: string,
    report: Report,
  ) {
    const name = nameOf(book.id, url);
    return yield* Effect.gen(function* () {
      for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
        const outcome = yield* once(book, url, folder, report);
        if (outcome.kind === "moved") continue;
        const now = DateTime.formatIso(yield* DateTime.now);
        const known = yield* readKnown(name);
        const conflicts = outcome.kind === "open" ? outcome.disputes : [];
        yield* writeKnown(name, {
          url,
          syncedAt: outcome.kind === "open" ? known.syncedAt : now,
          problem: null,
          conflicts,
          answers: outcome.kind === "open" ? known.answers : [],
        });
        return { syncedAt: now, conflicts: conflicts.length };
      }
      return yield* fail(
        "failed",
        "The notes changed all the time meanwhile. They are sent later.",
      );
    }).pipe(
      Effect.tapError(({ message }) =>
        readKnown(name).pipe(
          Effect.flatMap((known) => writeKnown(name, { ...known, problem: message })),
          Effect.ignore,
        ),
      ),
    );
  });

  const urlOf = (book: BeadsBook) =>
    book.place.kind === "git"
      ? Effect.succeed(withoutRemoteUrlCredentials(book.place.url))
      : Effect.fail(fail("failed", "These notes are not in a Git repository."));

  const prefixOf = (folder: string) =>
    Effect.map(bd.read({ folder, args: ["where"] }, Place), ({ prefix }) => prefix ?? null);

  const forget = (name: string) =>
    Effect.forEach(
      [mirrorOf(name), knownPath(name)],
      (place) => fs.remove(place, { recursive: true, force: true }),
      { discard: true },
    ).pipe(Effect.ignore);

  /** Makes a list in a folder without one, and takes it away again when `use` does not get through. */
  const inNewList = Effect.fn("BeadsGit.inNewList")(function* <A>(
    name: string,
    folder: string,
    use: (at: string) => Effect.Effect<A, BeadsError>,
  ) {
    const make = Effect.fnUntraced(function* (at: string) {
      const list = path.join(at, ".beads");
      if (yield* onDisk(fs.exists(list))) {
        return yield* fail("exists", `There is a list in ${folder} already.`);
      }
      yield* fs
        .makeDirectory(at, { recursive: true })
        .pipe(Effect.mapError(() => fail("failed", `${at} could not be made.`)));
      return yield* use(at).pipe(
        Effect.onError(() => fs.remove(list, { recursive: true, force: true }).pipe(Effect.ignore)),
      );
    });
    return yield* inPlace(folder, make).pipe(
      Effect.provideContext(files),
      Effect.onError(() => forget(name)),
    );
  });

  const setUp: BeadsGit["Service"]["setUp"] = Effect.fn("BeadsGit.setUp")(function* (
    { owner, database, prefix, place: { repository }, folder },
    report,
  ) {
    const bookId = beadsBookId(owner);
    const isNew = repository.kind === "new";
    const list = yield* readList(folder).pipe(Effect.provideContext(files));
    yield* onDisk(fs.makeDirectory(root, { recursive: true }));
    // Before a repository is made that nothing could be sent to.
    const ready = yield* git(["--version"]);
    if (ready.code !== 0) {
      return yield* fail("failed", `Git is not ready here: ${shownOutput(ready.stderr)}`);
    }
    if (isNew) yield* report("making");
    const url = isNew
      ? yield* repositories.make(repository.name)
      : withoutRemoteUrlCredentials(repository.url.trim());
    const name = nameOf(bookId, url);
    const connectList = Effect.fnUntraced(function* (folder: string) {
      const mirror = addressOf(yield* openMirror(name));
      // An agent's own `bd dolt push` then ends here too.
      const remotes = yield* bd.read({ folder, args: ["dolt", "remote", "list"] }, Remotes);
      for (const { name } of remotes) {
        yield* bd.write({ folder, args: ["dolt", "remote", "remove", name] });
      }
      yield* bd.write({ folder, args: ["dolt", "remote", "add", "origin", mirror] });
      yield* writesHere(bd, folder);
      const named = (yield* prefixOf(folder)) ?? prefix;
      // From here on a list that was left behind by a stop in the middle can be taken over.
      yield* writeKnown(name, { ...NOTHING_KNOWN, url });
      yield* exchange({ id: bookId, prefix: named }, url, folder, report);
      return {
        book: { owner, database, prefix: named, place: { kind: "git", url } as const },
      };
    });
    return yield* Effect.gen(function* () {
      yield* report("checking");
      yield* repositories.check(url);
      if ((yield* look(url)).data !== null) {
        return yield* fail(
          "exists",
          "The repository holds notes already, and it takes only one book. Choose another one.",
        );
      }
      yield* forget(name);
      if (list !== null) {
        return yield* connectList(folder).pipe(Effect.onError(() => forget(name)));
      }
      yield* report("making");
      return yield* inNewList(name, folder, (at) =>
        makeList(bd, {
          folder: at,
          args: ["--database", diskName(database), "--prefix", prefix],
        }).pipe(Effect.andThen(connectList(at))),
      );
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          // What stays there is the user's to delete.
          const left = yield* Effect.option(look(url));
          const hasNotes = Option.isSome(left) && left.value.data !== null;
          if (!isNew && (!hasNotes || error.failure === "exists")) return yield* error;
          return yield* fail(
            error.failure,
            hasNotes
              ? `${error.message} ${copyStays(url)}`
              : `${error.message} The repository ${url} is made and empty: choose it as one you have to go on.`,
          );
        }),
      ),
    );
  });

  /** Of a list that mt3 set up before, its own address is a mirror. */
  const realAddress = Effect.fnUntraced(function* (address: string) {
    if (!address.startsWith(`${addressOf(root)}/`)) return fromDolt(address);
    const name = address.slice(addressOf(root).length + 1).replace(/\.git$/, "");
    const known = yield* readKnown(name);
    if (known.url !== null) return known.url;
    return yield* fail("not_found", "mt3 does not know the repository of these notes any more.");
  });

  const takeOver: BeadsGit["Service"]["takeOver"] = Effect.fn("BeadsGit.takeOver")(function* ({
    owner,
    list: { folder, database },
  }) {
    yield* writesHere(bd, folder);
    const { sync_remote } = yield* bd.read({ folder, args: ["context"] }, Identity);
    const prefix = yield* prefixOf(folder);
    if (prefix === null || database === null || sync_remote === undefined) {
      return yield* fail("failed", `bd does not say what the notes in ${folder} are called.`);
    }
    if (!isGitAddress(sync_remote)) {
      return yield* fail("failed", "These notes are sent to a place that is not a Git repository.");
    }
    const { branch } = yield* bd.read({ folder, args: ["vc", "status"] }, Branch);
    if (branch !== "main") {
      return yield* fail("failed", `These notes are on the branch ${branch}. mt3 sends only main.`);
    }
    const bookId = beadsBookId(owner);
    const url = yield* realAddress(sync_remote);
    const name = nameOf(bookId, url);
    yield* forget(name);
    yield* wire(folder, yield* openMirror(name));
    yield* writeKnown(name, { ...NOTHING_KNOWN, url });
    return { book: { owner, database, prefix, place: { kind: "git", url } as const } };
  });

  const connect: BeadsGit["Service"]["connect"] = Effect.fn("BeadsGit.connect")(
    function* (book, folder, report) {
      const url = yield* urlOf(book);
      const list = yield* readList(folder).pipe(Effect.provideContext(files));
      if (list !== null) {
        return yield* fail("exists", `There are other notes in ${folder} already.`);
      }
      const name = nameOf(book.id, url);
      yield* inNewList(
        name,
        folder,
        Effect.fnUntraced(function* (at) {
          yield* forget(name);
          yield* report("connecting");
          const mirror = yield* openMirror(name);
          if ((yield* look(url)).data === null) {
            return yield* fail("not_found", "There are no notes in the repository yet.");
          }
          yield* report("fetching");
          const there = yield* fetchData(mirror, url);
          yield* pointTo(mirror, DATA, there);
          yield* makeList(bd, {
            folder: at,
            args: ["--remote", addressOf(mirror), "--database", diskName(book.database)],
          });
          yield* wire(at, mirror);
          yield* report("checking");
          yield* writesHere(bd, at);
          yield* bd.counts(at);
          yield* pointTo(mirror, BOTH, there);
          const syncedAt = DateTime.formatIso(yield* DateTime.now);
          yield* writeKnown(name, { ...NOTHING_KNOWN, url, syncedAt });
        }),
      );
    },
  );

  return BeadsGit.of({
    setUp,
    takeOver,
    connect,
    lastShared,
    sync: Effect.fn("BeadsGit.sync")(function* (book, folder, report) {
      return yield* exchange(book, yield* urlOf(book), folder, report);
    }),
    fetch: Effect.fn("BeadsGit.fetch")(function* (book) {
      const url = yield* urlOf(book);
      const mirror = yield* openMirror(nameOf(book.id, url));
      if ((yield* look(url)).data !== null) {
        yield* pointTo(mirror, DATA, yield* fetchData(mirror, url));
      }
    }),
    stateOf: Effect.fn("BeadsGit.stateOf")(function* ({ id, place }) {
      const { conflicts, syncedAt, problem } =
        place.kind === "git" ? yield* readKnown(nameOf(id, place.url)) : NOTHING_KNOWN;
      return { conflicts: conflicts.length, syncedAt, problem };
    }),
    repositoryOf: Effect.fn("BeadsGit.repositoryOf")(function* (folder) {
      const { sync_remote } = yield* bd.read({ folder, args: ["context"] }, Identity);
      return sync_remote === undefined ? null : yield* realAddress(sync_remote);
    }),
    stop: Effect.fn("BeadsGit.stop")(function* (book, folder) {
      const url = yield* urlOf(book);
      const name = nameOf(beadsBookId(book.owner), url);
      const mirror = addressOf(mirrorOf(name));
      const remotes = yield* bd.read({ folder, args: ["dolt", "remote", "list"] }, Remotes);
      for (const remote of remotes) {
        if (remote.url !== mirror) continue;
        yield* bd.write({ folder, args: ["dolt", "remote", "remove", remote.name] });
        if (remote.name !== REMOTE) {
          yield* bd.write({ folder, args: ["dolt", "remote", "add", remote.name, toDolt(url)] });
        }
      }
      // A stop in between took the address away, and nothing else in the folder has it.
      if (remotes.every(({ name: one }) => one === REMOTE)) {
        yield* bd.write({ folder, args: ["dolt", "remote", "add", "origin", toDolt(url)] });
      }
      yield* forget(name);
    }),
    forgetOthers: Effect.fn("BeadsGit.forgetOthers")(function* ({ owner, place }) {
      const bookId = beadsBookId(owner);
      const kept = place.kind === "git" ? nameOf(bookId, place.url) : null;
      const names = new Set(
        (yield* fs.readDirectory(root).pipe(Effect.orElseSucceed((): Array<string> => [])))
          .filter((file) => file.startsWith(`${bookId}-`))
          .map((file) => file.replace(/\.(?:git|json)$/, "")),
      );
      for (const name of names) if (name !== kept) yield* forget(name);
    }),
    conflicts: Effect.fn("BeadsGit.conflicts")(function* (book) {
      return (yield* readKnown(nameOf(book.id, yield* urlOf(book)))).conflicts;
    }),
    answer: Effect.fn("BeadsGit.answer")(function* (book, { kind, id, use, mark }) {
      const name = nameOf(book.id, yield* urlOf(book));
      const known = yield* readKnown(name);
      const found = known.conflicts.find((one) => one.kind === kind && one.id === id);
      if (found === undefined) {
        return yield* fail("not_found", "This is settled already, or it changed again.");
      }
      if (found.mark !== mark) {
        return yield* fail(
          "failed",
          "This note was changed again meanwhile, so nothing was chosen. Look at the new text and choose again.",
        );
      }
      const conflicts = known.conflicts.filter((one) => one !== found);
      const answers = [...known.answers, { kind, id, use, mark }];
      yield* writeKnown(name, { ...known, conflicts, answers });
      return conflicts.length;
    }),
  });
});

export const layer = Layer.effect(BeadsGit, make);
