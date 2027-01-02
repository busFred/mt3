/**
 * What the notes say about the sessions of a Status page. Each machine answers for the books it has;
 * the app asks every machine of the tree and puts the answers together.
 */
import * as Schema from "effect/Schema";

import { IsoDateTime, ThreadId } from "./baseSchemas.ts";
import { BeadsBookId } from "./beads.ts";

/** More sessions than a Status page shows. */
export const BEADS_WORK_MAX_SESSIONS = 1_000;

const Sessions = Schema.Array(ThreadId).check(Schema.isMaxLength(BEADS_WORK_MAX_SESSIONS));

export const BeadsWorkInput = Schema.Struct({
  /** Whose books are read. A helper that writes into the book of the session above it is left out. */
  sessions: Sessions,
  /** Every session of the tree, also those of other machines: they can share a book. */
  writers: Sessions,
  /** Those with an open question, whose words are read. */
  asking: Sessions,
  /** On the page of a group: all entries of its own book belong there, whoever made them. */
  groupId: Schema.NullOr(Schema.String.check(Schema.isMaxLength(64))),
});
export type BeadsWorkInput = typeof BeadsWorkInput.Type;

/** The code change that a finished entry names. */
export const BeadsWorkProof = Schema.Struct({
  label: Schema.String,
  /** Null for a commit, which has no address of its own. */
  url: Schema.NullOr(Schema.String),
});
export type BeadsWorkProof = typeof BeadsWorkProof.Type;

export const BeadsWorkEntry = Schema.Struct({
  bookId: BeadsBookId,
  id: Schema.String,
  title: Schema.String,
  /** Of closed ones only the last that each session finished. */
  status: Schema.Literals(["open", "claimed", "closed"]),
  /** Null when that is no session of the tree. */
  madeBy: Schema.NullOr(ThreadId),
  takenBy: Schema.NullOr(ThreadId),
  /** The name on the claim as `bd` has it. It stays on when that session is long gone. */
  claimedAs: Schema.NullOr(Schema.String),
  /** When it was made, claimed or closed. */
  since: IsoDateTime,
  /** The entries of the same book that have to be closed first. */
  waitsFor: Schema.Array(Schema.Struct({ id: Schema.String, title: Schema.String })),
  proof: Schema.NullOr(BeadsWorkProof),
});
export type BeadsWorkEntry = typeof BeadsWorkEntry.Type;

/** What a machine knows of its own sessions that no list of sessions says. */
export const BeadsWorkSession = Schema.Struct({
  threadId: ThreadId,
  /** Its open question. */
  question: Schema.NullOr(Schema.String),
  /** It changed files in the turn that runs, has notes, and claimed nothing. */
  isWithoutNote: Schema.Boolean,
});
export type BeadsWorkSession = typeof BeadsWorkSession.Type;

/** The first has everything, a later one only what is another than before. */
export const BeadsWorkChange = Schema.Struct({
  entries: Schema.Array(BeadsWorkEntry),
  /** `beadsWorkKey` of entries that no longer belong here. */
  gone: Schema.Array(Schema.String),
  /** All of them, where one changed. */
  sessions: Schema.optionalKey(Schema.Array(BeadsWorkSession)),
  /** Why the notes could not be read just now. */
  problem: Schema.NullOr(Schema.String),
});
export type BeadsWorkChange = typeof BeadsWorkChange.Type;

export const beadsWorkKey = ({ bookId, id }: Pick<BeadsWorkEntry, "bookId" | "id">) =>
  `${bookId}/${id}`;
