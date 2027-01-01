import { canonicalizeJson } from "@t3tools/contracts/canonicalDigest";
import type { SessionUnsent } from "@t3tools/contracts/sessionDrafts";
import { sha256 } from "@noble/hashes/sha2";
import * as Hex from "effect/encoding/Hex";

import {
  composerDraftHasUserContent,
  type ComposerThreadDraftState,
  type SyncedUnsent,
} from "../../composerDraftStore";
import { buildMessageContext } from "../../lib/composerContextRecords";
import { composerImageFingerprint } from "./composerAttachmentFiles";

export const NOTHING_SYNCED: SyncedUnsent = { revision: 0, content: "" };

/** Names what a box holds. The same after a reload, and empty for an empty box. */
export function unsentKey(box: ComposerThreadDraftState | null): string {
  if (!box || !composerDraftHasUserContent(box)) return "";
  const file = ({ id, sizeBytes }: { readonly id: string; readonly sizeBytes: number }) => [
    id,
    sizeBytes,
  ];
  // Compared as they are sent: the person writes in them, so the same id says nothing.
  const { previewAnnotations, reviewComments } = box;
  const written = buildMessageContext({ terminalContexts: [], previewAnnotations, reviewComments });
  const content = [
    box.prompt.trim(),
    // An edited picture keeps its id.
    box.images.map((image) => [...file(image), composerImageFingerprint(image.file)]),
    box.files.map(file),
    [
      ...box.terminalContexts.map(({ id }) => id),
      ...(written?.records ?? []).map(canonicalizeJson),
    ],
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
  if (remote && remote.revision > synced.revision) {
    // Nobody wrote since this app did, so the box counts, also after an undo or a lost answer.
    if (remote.writer === input.writer) return remote.isEmpty && box === "" ? "none" : "save";
    if (remote.isEmpty) {
      if (box === "") return isUnchangedHere ? "none" : "adopt";
      return isUnchangedHere ? "empty" : "adopt";
    }
    // An emptied box follows too: what is newer than the emptied text was typed after it.
    return box === "" || isUnchangedHere ? "take" : "offer";
  }
  return isUnchangedHere ? "none" : "save";
}
