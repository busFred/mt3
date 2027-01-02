/**
 * How one of the user's machines gets the key of a book on a server from another one, over their
 * links. The key is only ever in a request, never in an answer: who holds it sends it to the
 * machine it linked itself, so nobody can fetch one by asking.
 */
import * as Schema from "effect/Schema";

import { EnvironmentId } from "./baseSchemas.ts";
import { BeadsBookId } from "./beads.ts";

export const PeerLinkBeadsKeyRequest = Schema.Union([
  /** "Send me the key of this book." */
  Schema.Struct({
    kind: Schema.Literal("want"),
    bookId: BeadsBookId,
    /** Who asks. Believed only when the link's session is known to be that machine's. */
    machine: EnvironmentId,
  }),
  /** Without `key` it only asks whether the key would be taken, so it leaves only for a way that is safe. */
  Schema.Struct({
    kind: Schema.Literal("give"),
    bookId: BeadsBookId,
    user: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
    key: Schema.optionalKey(
      Schema.RedactedFromValue(Schema.NonEmptyString.check(Schema.isMaxLength(1_000))),
    ),
  }),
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
});
export type PeerLinkBeadsKeyResponse = typeof PeerLinkBeadsKeyResponse.Type;
