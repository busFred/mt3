/**
 * What the user's machines ask each other about books on servers. A key is only ever in a request to the
 * machine that is to have it, never in an answer, so nobody can fetch one by asking.
 */
import * as Schema from "effect/Schema";

import { EnvironmentId, NonNegativeInt } from "./baseSchemas.ts";
import { BeadsBook, BeadsBookId, BeadsDatabaseName, BeadsServerId } from "./beads.ts";

/** One move, so that nothing of another one is let go or overwritten. */
const MoveId = Schema.String.check(Schema.isPattern(/^[a-z0-9]{1,16}$/));
const OnServer = {
  bookId: BeadsBookId,
  serverId: BeadsServerId,
  database: BeadsBook.fields.database,
  move: MoveId,
};
/** Part of a copy of a database, as Dolt names its files. */
const CopiedFile = Schema.String.check(
  Schema.isPattern(/^(?:oldgen\/)?[a-zA-Z0-9]{1,64}(?:\.darc)?$/),
);
/** Fits into the body of a request with what JSON makes of it. */
export const COPY_PIECE_BYTES = 512 * 1024;

const PeerLinkBeadsMoveRequest = [
  /** Nobody writes to the database any more, until the keeper is told or hears nothing for a while. */
  Schema.Struct({ kind: Schema.Literal("hold"), ...OnServer }),
  /** Refused when it was let go in between. */
  Schema.Struct({ kind: Schema.Literal("keepHolding"), ...OnServer }),
  Schema.Struct({
    kind: Schema.Literal("letGo"),
    ...OnServer,
    /** The notes are somewhere else now, and these are only to read for good. */
    isMoved: Schema.Boolean,
  }),
  /** Makes a copy of a held database on the keeper, whose files the answer names. */
  Schema.Struct({ kind: Schema.Literal("copyOut"), ...OnServer }),
  Schema.Struct({
    kind: Schema.Literal("read"),
    bookId: BeadsBookId,
    move: MoveId,
    file: CopiedFile,
    at: NonNegativeInt,
  }),
  /** Without `data` it only asks whether the way is safe. */
  Schema.Struct({
    kind: Schema.Literal("write"),
    bookId: BeadsBookId,
    move: MoveId,
    file: CopiedFile,
    at: NonNegativeInt,
    data: Schema.optionalKey(Schema.String),
  }),
  /** Makes a database of what was written, and sends its key. */
  Schema.Struct({
    kind: Schema.Literal("bringIn"),
    ...OnServer,
    database: BeadsDatabaseName,
    prefix: BeadsBook.fields.prefix,
  }),
  /** Deletes a database that `bringIn` made, as long as no entry names it. */
  Schema.Struct({ kind: Schema.Literal("takeBack"), ...OnServer }),
] as const;

export const PeerLinkBeadsKeyRequest = Schema.Union([
  /** "Send me the key of this book." */
  Schema.Struct({
    kind: Schema.Literal("want"),
    bookId: BeadsBookId,
    /** Where the one that asks knows the book. The other one may not have heard of a move yet. */
    serverId: BeadsServerId,
    /** Who asks. Believed only when the link's session is known to be that machine's. */
    machine: EnvironmentId,
  }),
  /** Without `key` it only asks whether the key would be taken, so it leaves only for a way that is safe. */
  Schema.Struct({
    kind: Schema.Literal("give"),
    bookId: BeadsBookId,
    /** What the key is for: another server can have a database of the same name. */
    serverId: BeadsServerId,
    user: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
    key: Schema.optionalKey(
      Schema.RedactedFromValue(Schema.NonEmptyString.check(Schema.isMaxLength(1_000))),
    ),
  }),
  ...PeerLinkBeadsMoveRequest,
]);
export type PeerLinkBeadsKeyRequest = typeof PeerLinkBeadsKeyRequest.Type;

export const BeadsKeyRefusal = Schema.Literals([
  /** Not a full-access link of one of the user's own machines, or links are off. */
  "not_own_machine",
  /** It is one, but this side has not yet made sure which. Soon it has. */
  "not_known_yet",
  /** The request came through a relay, which could read the key. */
  "relay_address",
  /** The machine does not know the book yet, or the book is on no server. */
  "no_book",
  /** The machine that would get it takes no part in the book. */
  "takes_no_part",
  /** The machine that was asked does not have it. */
  "no_key",
  /** The machine signs in to the server in its own way. */
  "other_login",
  /** The machine that has it could not reach the one that asked over its own link. */
  "no_way_back",
  "failed",
]);
export type BeadsKeyRefusal = typeof BeadsKeyRefusal.Type;

export const PeerLinkBeadsKeyResponse = Schema.Struct({
  /** `ready`: a check that the key would pass. */
  outcome: Schema.Literals(["ready", "done", "refused"]),
  reason: Schema.optionalKey(BeadsKeyRefusal),
  /** What went wrong with a move, for the user. */
  problem: Schema.optionalKey(Schema.String),
  files: Schema.optionalKey(
    Schema.Array(Schema.Struct({ file: CopiedFile, bytes: NonNegativeInt })),
  ),
  /** In base64. */
  data: Schema.optionalKey(Schema.String),
});
export type PeerLinkBeadsKeyResponse = typeof PeerLinkBeadsKeyResponse.Type;
