import type { SessionUnsent } from "@t3tools/contracts/sessionDrafts";
import { sha256 } from "@noble/hashes/sha2";
import * as Hex from "effect/encoding/Hex";

import {
  composerDraftHasUserContent,
  type ComposerThreadDraftState,
} from "../../composerDraftStore";

/** What this app last had in common with the session's server. */
export interface SyncedUnsent {
  readonly revision: number;
  /** `unsentKey` of the box at that revision. Empty also when the box dropped its text since. */
  readonly content: string;
}

export const NOTHING_SYNCED: SyncedUnsent = { revision: 0, content: "" };

/** Names what a box holds. The same after a reload, and empty for an empty box. */
export function unsentKey(box: ComposerThreadDraftState | null): string {
  if (!box || !composerDraftHasUserContent(box)) return "";
  const file = ({ id, sizeBytes }: { readonly id: string; readonly sizeBytes: number }) => [
    id,
    sizeBytes,
  ];
  const content = [
    box.prompt.trim(),
    box.images.map(file),
    box.files.map(file),
    [...box.terminalContexts, ...box.previewAnnotations, ...box.reviewComments].map(({ id }) => id),
    [...box.threadContexts, ...box.environmentContexts].map(({ contextId }) => contextId),
    box.replyTo?.contextId,
  ];
  return Hex.encode(sha256(new TextEncoder().encode(JSON.stringify(content)))).slice(0, 32);
}

/**
 * `take` fills the box, `empty` clears a text sent or deleted elsewhere, `adopt` keeps what was
 * typed here after such a clearing, and `offer` leaves two different texts to the person.
 */
export type UnsentStep = "none" | "save" | "take" | "empty" | "adopt" | "offer";

export function nextUnsentStep(input: {
  readonly synced: SyncedUnsent;
  readonly box: string;
  readonly remote: SessionUnsent | null;
  /** This open app. Its own saves come back in `remote`. */
  readonly writer: string;
}): UnsentStep {
  const { synced, box, remote } = input;
  const isUnchangedHere = box === synced.content;
  if (remote && remote.revision > synced.revision && remote.writer !== input.writer) {
    if (remote.isEmpty) return isUnchangedHere && box !== "" ? "empty" : "adopt";
    return box === "" || isUnchangedHere ? "take" : "offer";
  }
  // The box dropped this very text, and the app closed before the server heard of it.
  const isDroppedHere =
    remote?.revision === synced.revision && !remote.isEmpty && synced.content === "";
  return isUnchangedHere && !isDroppedHere ? "none" : "save";
}
