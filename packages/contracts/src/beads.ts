/**
 * Notes of agents, kept by the program `bd` (beads). A book is one list of notes; it belongs to a
 * project, a workspace or a session group. Which book belongs to whom travels between the user's
 * machines as entries of `everywhere`, and the app writes those. Each machine answers only for
 * itself: the app asks every one. A key is in no entry, no answer and no error.
 */
import * as Schema from "effect/Schema";

import {
  EnvironmentId,
  IsoDateTime,
  NonNegativeInt,
  PortSchema,
  ProjectId,
} from "./baseSchemas.ts";

const Name = Schema.NonEmptyString.check(Schema.isMaxLength(200));
const FolderPath = Schema.NonEmptyString.check(Schema.isMaxLength(4_096));

/** Made of its owner (`beadsBookId`), so two computers that set one up mean the same book. */
export const BeadsBookId = Schema.String.check(Schema.isPattern(/^[a-z0-9]{1,16}$/));
export type BeadsBookId = typeof BeadsBookId.Type;
export const BeadsServerId = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9-]{1,64}$/));
export type BeadsServerId = typeof BeadsServerId.Type;

/** Without `_`, which stands for any letter in a server's grants. bd's own lists get `_` for `-`. */
export const BeadsDatabaseName = Schema.String.check(
  Schema.isMaxLength(30),
  Schema.isPattern(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
);
/** What a note's name begins with, such as `shop` in `shop-a3f2`. */
export const BeadsPrefix = BeadsDatabaseName;

const OwnerId = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]{1,64}$/));

export const BeadsOwner = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("project"),
    /** `everywhereProjectKey` when the book was set up. */
    key: Schema.NonEmptyString.check(Schema.isMaxLength(600)),
    name: Name,
    /** Find the project again once its key is another one, as after it got a repository. */
    copies: Schema.Array(Schema.Struct({ machine: EnvironmentId, projectId: ProjectId })).check(
      Schema.isMaxLength(24),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literals(["workspace", "group"]),
    id: OwnerId,
    name: Name,
  }),
]);
export type BeadsOwner = typeof BeadsOwner.Type;

export const BeadsPlace = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("machine"), machine: EnvironmentId }),
  /** A private repository of its own. */
  Schema.Struct({
    kind: Schema.Literal("git"),
    url: Schema.NonEmptyString.check(Schema.isMaxLength(2_000)),
  }),
  Schema.Struct({ kind: Schema.Literal("server"), serverId: BeadsServerId }),
]);
export type BeadsPlace = typeof BeadsPlace.Type;

/** The entry `beads.book.<id>.book`. */
export const BeadsBook = Schema.Struct({
  owner: BeadsOwner,
  /** One that was taken over keeps the names it has. */
  database: Schema.NonEmptyString.check(Schema.isMaxLength(100)),
  prefix: Schema.NonEmptyString.check(Schema.isMaxLength(100)),
  place: BeadsPlace,
});
export type BeadsBook = typeof BeadsBook.Type;

/** When a book in a repository is sent and fetched: the entry `beads.book.<id>.send`. */
export const BeadsSend = Schema.Literals(["turn", "tenMinutes", "hand"]);
export type BeadsSend = typeof BeadsSend.Type;

/**
 * What became of the notes of a group or workspace that is gone: the entry `beads.book.<id>.gone`.
 * `ask` until the user chose.
 */
export const BeadsGone = Schema.Literals(["ask", "given", "kept"]);
export type BeadsGone = typeof BeadsGone.Type;

/** The settings of the same names. */
export const BeadsNewProjects = Schema.Literals(["ask", "never"]);
export type BeadsNewProjects = typeof BeadsNewProjects.Type;
export const BeadsGoneChoice = Schema.Literals(["ask", "give", "keep"]);
export type BeadsGoneChoice = typeof BeadsGoneChoice.Type;

/** The entry `beads.server.<id>`. Its admin key lies on `keeper` and nowhere else. */
export const BeadsServer = Schema.Struct({
  name: Name,
  host: Schema.NonEmptyString.check(Schema.isMaxLength(255)),
  port: PortSchema,
  keeper: EnvironmentId,
  /** Whether mt3 runs it on `keeper`, or only connects to it. */
  isRunHere: Schema.Boolean,
});
export type BeadsServer = typeof BeadsServer.Type;

export class BeadsError extends Schema.TaggedError<BeadsError>()("BeadsError", {
  failure: Schema.Literals([
    /** A later part of this feature does it. */
    /** This machine has no `bd`. */
    "no_bd",
    /** There are notes already; take those over instead. */
    "exists",
    "not_found",
    "not_private",
    "unreachable",
    "failed",
  ]),
  /** For the user, without a key or a password. */
  message: Schema.String,
}) {}

/** What a long action does right now. */
export const BeadsStep = Schema.Literals([
  "checking",
  "making",
  "waiting",
  "copying",
  "comparing",
  "switching",
  "connecting",
  "sending",
  "fetching",
  "downloading",
  "installing",
  "changing",
]);
export type BeadsStep = typeof BeadsStep.Type;

const Running = Schema.Struct({ type: Schema.Literal("step"), step: BeadsStep });
/** What a long action streams: its steps, then `done` once. */
const progressTo = <Result extends Schema.Top>(result: Result) =>
  Schema.Union([Running, Schema.Struct({ type: Schema.Literal("done"), result })]);
export type BeadsProgress<Result> =
  | typeof Running.Type
  | { readonly type: "done"; readonly result: Result };

/* One machine and its books. */

/** Entries, closed ones too, and saved facts ("memories"). */
export const BeadsCounts = Schema.Struct({ entries: NonNegativeInt, facts: NonNegativeInt });
export type BeadsCounts = typeof BeadsCounts.Type;

export const BeadsBookHere = Schema.Struct({
  bookId: BeadsBookId,
  /** `bookSign` of the entry that this is about. */
  sign: Schema.String,
  state: Schema.Literals([
    "ready",
    /** It should be used here and is not set up here yet. */
    "missing",
    /** This machine takes no part: the notes are on another one, or nothing of the owner is here. */
    "elsewhere",
    /** It is here and cannot be read or sent; `problem` says why. */
    "trouble",
  ]),
  problem: Schema.NullOr(Schema.String),
  folder: Schema.NullOr(Schema.String),
  counts: Schema.NullOr(BeadsCounts),
  /** On this machine's disk. Null for a book on a server. */
  bytes: Schema.NullOr(NonNegativeInt),
  /** Changed on two machines and not settled yet. The book is not sent before. */
  conflicts: NonNegativeInt,
  /** When it was last sent and fetched here; only for a book in a repository. */
  syncedAt: Schema.NullOr(IsoDateTime),
});
export type BeadsBookHere = typeof BeadsBookHere.Type;

/** Notes that are here and belong to no book. */
export const BeadsFoundList = Schema.Struct({
  folder: Schema.String,
  /** The project whose own folder it is in. */
  projectId: Schema.NullOr(ProjectId),
  kind: Schema.Literals(["machine", "git", "server"]),
  prefix: Schema.NullOr(Schema.String),
  /** Null when bd could not read them. */
  counts: Schema.NullOr(BeadsCounts),
});
export type BeadsFoundList = typeof BeadsFoundList.Type;

/** What a move left behind, only to read until the user deletes it. */
export const BeadsOldNotes = Schema.Struct({
  bookId: BeadsBookId,
  folder: Schema.String,
  bytes: NonNegativeInt,
});
export type BeadsOldNotes = typeof BeadsOldNotes.Type;

export const BeadsProgram = Schema.Struct({
  version: Schema.String,
  path: Schema.String,
  /** False for one the user installed themselves. */
  isOurs: Schema.Boolean,
});
export type BeadsProgram = typeof BeadsProgram.Type;

const BeadsGroup = Schema.Struct({ id: OwnerId, name: Name });

/** Sent anew when one of these changes here. */
export const BeadsOverview = Schema.Struct({
  /** Null without `bd`; then nothing could be read either. */
  bd: Schema.NullOr(BeadsProgram),
  books: Schema.Array(BeadsBookHere),
  found: Schema.Array(BeadsFoundList),
  old: Schema.Array(BeadsOldNotes),
  /**
   * The session groups that a session of this machine is in, archived and settled ones too, which the
   * app's own list lacks. Unset from older servers and while it cannot be read: then nobody may
   * conclude that a group is gone.
   */
  groups: Schema.optionalKey(Schema.Array(BeadsGroup)),
});
export type BeadsOverview = typeof BeadsOverview.Type;

export const BeadsBookInput = Schema.Struct({ bookId: BeadsBookId });
export type BeadsBookInput = typeof BeadsBookInput.Type;

/** A place that may still have to be made. */
export const BeadsNewPlace = Schema.Union([
  /** The machine that is asked. */
  Schema.Struct({ kind: Schema.Literal("machine") }),
  Schema.Struct({
    kind: Schema.Literal("git"),
    repository: Schema.Union([
      Schema.Struct({ kind: Schema.Literal("new"), name: BeadsDatabaseName }),
      Schema.Struct({
        kind: Schema.Literal("existing"),
        url: Schema.NonEmptyString.check(Schema.isMaxLength(2_000)),
      }),
    ]),
  }),
  Schema.Struct({ kind: Schema.Literal("server"), serverId: BeadsServerId }),
]);
export type BeadsNewPlace = typeof BeadsNewPlace.Type;

export const BeadsSetUpInput = Schema.Struct({
  owner: BeadsOwner,
  database: BeadsDatabaseName,
  prefix: BeadsPrefix,
  place: BeadsNewPlace,
});
export type BeadsSetUpInput = typeof BeadsSetUpInput.Type;

export const BeadsTakeOverInput = Schema.Struct({ owner: BeadsOwner, folder: FolderPath });
export type BeadsTakeOverInput = typeof BeadsTakeOverInput.Type;

/** The book as the app has to note it, and a server that no entry names yet. */
export const BeadsBookMade = Schema.Struct({
  book: BeadsBook,
  server: Schema.optionalKey(Schema.Struct({ id: BeadsServerId, server: BeadsServer })),
});
export type BeadsBookMade = typeof BeadsBookMade.Type;

export const BeadsBookProgress = progressTo(BeadsBookMade);
/** Steps of an action with nothing to say at its end. */
export const BeadsPlainProgress = progressTo(Schema.Null);

/* Git, and two machines that changed the same thing. */

export const BeadsSyncProgress = progressTo(
  Schema.Struct({ syncedAt: IsoDateTime, conflicts: NonNegativeInt }),
);

const ConflictSide = Schema.Struct({
  /** The machine or person that wrote it, as bd names it. */
  by: Schema.String,
  at: Schema.NullOr(IsoDateTime),
  /** Null when it was deleted there. */
  text: Schema.NullOr(Schema.String),
});
export const BeadsConflict = Schema.Struct({
  /** The entry's or the saved fact's own name. */
  id: Schema.String,
  kind: Schema.Literals(["entry", "fact"]),
  title: Schema.String,
  here: ConflictSide,
  there: ConflictSide,
  /** Another one once a side changed again, so an answer holds only for the texts it was given to. */
  mark: Schema.String,
});
export type BeadsConflict = typeof BeadsConflict.Type;

export const BeadsSettleInput = Schema.Struct({
  bookId: BeadsBookId,
  kind: BeadsConflict.fields.kind,
  id: Schema.String,
  use: Schema.Literals(["here", "there"]),
  mark: BeadsConflict.fields.mark,
});
export type BeadsSettleInput = typeof BeadsSettleInput.Type;

/* Moving, and a group or workspace that is gone. */

export const BeadsMoveInput = Schema.Struct({
  bookId: BeadsBookId,
  place: BeadsNewPlace,
  database: BeadsDatabaseName,
  old: Schema.Literals(["keep", "delete"]),
});
export type BeadsMoveInput = typeof BeadsMoveInput.Type;

/** What can go to the projects, by the session that wrote it. */
export const BeadsGoneNotes = Schema.Struct({
  projects: Schema.Array(
    Schema.Struct({
      projectId: ProjectId,
      sessions: Schema.Array(Schema.String),
      open: NonNegativeInt,
      facts: NonNegativeInt,
    }),
  ),
  /** These stay behind. */
  finished: NonNegativeInt,
  /** Between notes of two projects; they become plain text. */
  links: NonNegativeInt,
});
export type BeadsGoneNotes = typeof BeadsGoneNotes.Type;

export const BeadsDeleteOldInput = Schema.Struct({ bookId: BeadsBookId, folder: FolderPath });
export type BeadsDeleteOldInput = typeof BeadsDeleteOldInput.Type;

/* Servers. */

export const BeadsServerReach = Schema.Literals(["network", "machine"]);
export type BeadsServerReach = typeof BeadsServerReach.Type;
export const BeadsServerCopies = Schema.Literals(["none", "daily", "weekly"]);
export type BeadsServerCopies = typeof BeadsServerCopies.Type;

export const BeadsRunServerInput = Schema.Struct({
  name: Name,
  reach: BeadsServerReach,
  port: PortSchema,
  copies: BeadsServerCopies,
});
export type BeadsRunServerInput = typeof BeadsRunServerInput.Type;

export const BeadsServerMade = Schema.Struct({ id: BeadsServerId, server: BeadsServer });
export type BeadsServerMade = typeof BeadsServerMade.Type;
export const BeadsRunServerProgress = progressTo(BeadsServerMade);

export const BeadsAddServerInput = Schema.Struct({
  name: Name,
  host: BeadsServer.fields.host,
  port: PortSchema,
  user: Name,
  adminKey: Schema.RedactedFromValue(Schema.NonEmptyString.check(Schema.isMaxLength(1_000))),
});
export type BeadsAddServerInput = typeof BeadsAddServerInput.Type;

export const BeadsServerInput = Schema.Struct({ serverId: BeadsServerId });
export type BeadsServerInput = typeof BeadsServerInput.Type;

export const BeadsChangeServerInput = Schema.Struct({
  serverId: BeadsServerId,
  reach: Schema.optionalKey(BeadsServerReach),
  port: Schema.optionalKey(PortSchema),
  copies: Schema.optionalKey(BeadsServerCopies),
});
export type BeadsChangeServerInput = typeof BeadsChangeServerInput.Type;

/** What its keeper says about a server. */
export const BeadsServerState = Schema.Struct({
  /** Why it says nothing of its databases, for the user. Null while it answers. */
  problem: Schema.NullOr(
    Schema.Struct({
      /** `noMainKey` for one that was connected by hand: its notes work, mt3 just cannot look. */
      kind: Schema.Literals(["down", "noMainKey"]),
      message: Schema.String,
    }),
  ),
  /** The Dolt version, or null while it does not answer. */
  version: Schema.NullOr(Schema.String),
  /** Null, like those below, on a server mt3 does not run: it does not tell. */
  bytes: Schema.NullOr(NonNegativeInt),
  reach: BeadsServerReach,
  databases: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      /** Null for one that no book uses. */
      bookId: Schema.NullOr(BeadsBookId),
      entries: NonNegativeInt,
      bytes: Schema.NullOr(NonNegativeInt),
    }),
  ),
  copies: Schema.Struct({
    every: BeadsServerCopies,
    /** Where they lie and what they take, whenever there are any. */
    folder: Schema.NullOr(Schema.String),
    bytes: NonNegativeInt,
  }),
});
export type BeadsServerState = typeof BeadsServerState.Type;

/** Which of the user's machines have the book's key now. Never the key. */
export const BeadsKeyGiven = Schema.Struct({
  machines: Schema.Array(Schema.Struct({ machine: EnvironmentId, hasKey: Schema.Boolean })),
});
export type BeadsKeyGiven = typeof BeadsKeyGiven.Type;

/** Gives the key to one more machine, over this one's own link to it. */
export const BeadsGiveKeyInput = Schema.Struct({ bookId: BeadsBookId, machine: EnvironmentId });
export type BeadsGiveKeyInput = typeof BeadsGiveKeyInput.Type;

/* The program itself. */

export const BeadsVersionsInput = Schema.Struct({
  /** Asks for the newest one now, instead of what was last heard. */
  look: Schema.Boolean,
});
export type BeadsVersionsInput = typeof BeadsVersionsInput.Type;

export const BeadsVersions = Schema.Struct({
  newest: Schema.NullOr(
    Schema.Struct({
      version: Schema.String,
      /** Older versions must not write to a book afterwards. */
      changesStorage: Schema.Boolean,
    }),
  ),
  /** Books here whose storage the newest installed version has to change first. */
  toChange: Schema.Array(BeadsBookId),
  /** Turns an update waits for. */
  runningTurns: NonNegativeInt,
  /** What a copy of the books here would take. */
  copyBytes: NonNegativeInt,
  /** Whether bd tells its makers which commands run. */
  sendsCounts: Schema.Boolean,
});
export type BeadsVersions = typeof BeadsVersions.Type;

export const BeadsInstallInput = Schema.Struct({ version: Schema.NonEmptyString });
export type BeadsInstallInput = typeof BeadsInstallInput.Type;

export const BeadsChangeStorageInput = Schema.Struct({
  bookId: BeadsBookId,
  /** Keep one from before, only with the user's switch. */
  copy: Schema.Boolean,
});
export type BeadsChangeStorageInput = typeof BeadsChangeStorageInput.Type;

export const BeadsSetCountsInput = Schema.Struct({ sends: Schema.Boolean });
export type BeadsSetCountsInput = typeof BeadsSetCountsInput.Type;

/* Agents. */

/** Null for a session without notes. */
export const BeadsToldInput = Schema.Struct({ bookId: Schema.NullOr(BeadsBookId) });
export type BeadsToldInput = typeof BeadsToldInput.Type;
export const BeadsTold = Schema.Struct({ text: Schema.String });
export type BeadsTold = typeof BeadsTold.Type;
