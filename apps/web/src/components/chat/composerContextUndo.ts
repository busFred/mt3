import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type {
  ComposerContextId,
  EnvironmentContextRecord,
  ThreadContextRecord,
} from "@t3tools/contracts/composerContext";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import { useEffect, useState } from "react";

import type {
  ComposerFileAttachment,
  ComposerImageAttachment,
  ComposerThreadTarget,
} from "../../composerDraftStore";
import {
  fileContextReference,
  imageContextReference,
  previewAnnotationContextId,
} from "../../lib/composerContextRecords";
import { collectInlineContextIds } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import type { DraftPictureMove } from "@t3tools/client-runtime/composer-editor/draft-pictures";
import type { ComposerHistoryStep } from "@t3tools/client-runtime/composer-editor/undo-grouping";
import type { TerminalContextDraft } from "../../lib/terminalContext";
import type { ReviewCommentContext } from "../../reviewCommentContext";
import {
  getOrCreateComposerDraftPayloads,
  markComposerDraftMounted,
} from "@t3tools/client-runtime/composer-editor/draft-history-cache";
import { isReadyPicture, type PreparingComposerImage } from "./preparingComposerImages";
import { isQueuedFileAttachment, isQueuedImageAttachment } from "./queuedMessageEdit";

/** A picture of a draft. One that is still being prepared is prepared again when undo returns it. */
export type DraftPicture = ComposerImageAttachment | PreparingComposerImage;

interface RetainedPreviewAnnotation {
  annotation: PreviewAnnotationPayload;
  image: ComposerImageAttachment | undefined;
}

export interface QueuedAttachmentContextBinding {
  readonly attachment: ChatAttachment;
  readonly contextIds: ReadonlyArray<ComposerContextId>;
}

export interface RetainedAttachmentContextPayloads {
  files: Map<string, ComposerFileAttachment>;
  previewAnnotations: Map<string, RetainedPreviewAnnotation>;
  /** Pictures that took the place of another, and those they replaced. Undo swaps them back. */
  swappedImages: Map<string, SwappedPicture>;
  /** Queued images brought back because their chip reappeared. */
  restoredQueuedImageIds: Map<string, ComposerHistoryStep>;
  /** Pictures that left with a deletion or undo of their own, by context id. */
  takenPictures: Map<string, TakenPicture>;
  /** The draft or answer a picture left or joined. Answers share one undo history. */
  pictureHomes: Map<string, ComposerThreadTarget>;
  /** The attachments behind one that left, by its id, so that it comes back in front of them. */
  attachmentsBehind: Map<string, Set<string>>;
  /** Pasted pictures without a label that are still on their way, by context id. */
  arrivingPictures: Set<string>;
}

/** A picture that left with its label, and the way through the history that takes it again. */
interface SwappedPicture {
  readonly image: DraftPicture;
  readonly leavesWith: ComposerHistoryStep;
}

/** Null while the picture is still on its way, or was gone already. */
export type TakenPicture =
  | { readonly image: DraftPicture }
  | { readonly file: ComposerFileAttachment }
  | { readonly queued: ChatAttachment }
  | null;

/** One change of the text, and which pictures leave with what it deletes. */
export interface ComposerTextChange {
  readonly before: string;
  readonly after: string;
  readonly history?: ComposerHistoryStep | undefined;
  /** What the comments on the files and update pages cited in `before` named. */
  readonly commentsBefore?: ReadonlyArray<string>;
  /** Whether a picture leaves with the label that names it. */
  readonly named: boolean;
}

export interface RetainedContextPayloads extends RetainedAttachmentContextPayloads {
  terminals: Map<string, TerminalContextDraft>;
  reviewComments: Map<string, ReviewCommentContext>;
  threads: Map<string, ThreadContextRecord>;
  environments: Map<string, EnvironmentContextRecord>;
}

function createRetainedContextPayloads(): RetainedContextPayloads {
  return {
    terminals: new Map(),
    reviewComments: new Map(),
    threads: new Map(),
    environments: new Map(),
    files: new Map(),
    previewAnnotations: new Map(),
    swappedImages: new Map(),
    restoredQueuedImageIds: new Map(),
    takenPictures: new Map(),
    pictureHomes: new Map(),
    attachmentsBehind: new Map(),
    arrivingPictures: new Set(),
  };
}

function clearRetainedContextPayloads(payloads: RetainedContextPayloads): void {
  for (const collection of Object.values(payloads)) collection.clear();
}

// Deleted chips keep their payloads until their draft's undo history ends.
export function useRetainedContextPayloads(draftTargetKey: string): RetainedContextPayloads {
  const [ephemeralPayloads] = useState(createRetainedContextPayloads);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears unnamed composer payloads when the composer unmounts
  useEffect(
    () => () => {
      clearRetainedContextPayloads(ephemeralPayloads);
    },
    [ephemeralPayloads],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pins the shown draft in the shared payload cache, which other windows also fill
  useEffect(
    () => (draftTargetKey.length > 0 ? markComposerDraftMounted(draftTargetKey) : undefined),
    [draftTargetKey],
  );
  if (draftTargetKey.length === 0) {
    return ephemeralPayloads;
  }
  return getOrCreateComposerDraftPayloads(
    draftTargetKey,
    createRetainedContextPayloads,
    clearRetainedContextPayloads,
  );
}

export function reconcileAttachmentContextReferences(input: {
  referencedContextIds: ReadonlySet<string>;
  files: ReadonlyArray<ComposerFileAttachment>;
  /** Attachments of a queued message being edited, and those removed during the edit. */
  queuedAttachments?: ReadonlyArray<QueuedAttachmentContextBinding>;
  removedQueuedAttachments?: ReadonlyArray<QueuedAttachmentContextBinding>;
  change?: ComposerTextChange | undefined;
  /** Files of an answer can be without a label, so only one that lost it leaves. */
  keepsUnnamedFiles?: boolean;
  images: ReadonlyArray<DraftPicture>;
  previewAnnotations: ReadonlyArray<PreviewAnnotationPayload>;
  retained: RetainedAttachmentContextPayloads;
}): {
  filesToRemove: string[];
  filesToRestore: ComposerFileAttachment[];
  queuedAttachmentIdsToRemove: string[];
  queuedAttachmentsToRestore: ChatAttachment[];
  annotationIdsToRemove: string[];
  annotationsToRestore: RetainedPreviewAnnotation[];
  imagesToRemove: string[];
  imagesToRestore: DraftPicture[];
} {
  const { swappedImages, takenPictures } = input.retained;
  const { change } = input;
  const fromHistory = change?.history !== undefined;
  const namesBefore = new Set([
    ...collectInlineContextIds(change?.before ?? ""),
    ...(change?.commentsBefore ?? []),
  ]);
  const lostNames = new Set(
    [...namesBefore].filter((contextId) => !input.referencedContextIds.has(contextId)),
  );
  // What an undo brings back leaves again with the redo, and what an edit or a redo brings back
  // with the undo. The other way only takes the label.
  const leavesWith = change?.history === "undo" ? "redo" : "undo";
  const losesPicture = (contextId: string) =>
    change?.named === true && !fromHistory && lostNames.has(contextId);
  const liveImages = new Map(
    input.images.map((image) => [imageContextReference(image).contextId, image]),
  );
  const imagesToRemove = [...liveImages].flatMap(([contextId, image]) => {
    const swapped = fromHistory && swappedImages.get(contextId)?.leavesWith === change.history;
    if (!losesPicture(contextId) && !swapped) return [];
    if (input.referencedContextIds.has(contextId)) return [];
    swappedImages.set(contextId, { image, leavesWith: change?.history ?? "redo" });
    return [image.id];
  });
  const imagesToRestore = [...input.referencedContextIds].flatMap((contextId) => {
    if (liveImages.has(contextId)) return [];
    // A label can come back in another text than the one its picture was removed from.
    const taken = takenPictures.get(contextId);
    const swapped =
      swappedImages.get(contextId) ??
      (taken && "image" in taken ? { image: taken.image, leavesWith } : undefined);
    if (!swapped) return [];
    // A caret move can follow before the draft shows the picture again.
    if (!namesBefore.has(contextId)) swappedImages.set(contextId, { ...swapped, leavesWith });
    return [swapped.image];
  });
  const liveFileContextIds = new Set<string>(
    input.files.map((file) => fileContextReference(file).contextId),
  );
  const filesToRemove: string[] = [];
  for (const file of input.files) {
    const contextId = fileContextReference(file).contextId;
    if (input.referencedContextIds.has(contextId)) continue;
    if (input.keepsUnnamedFiles && !lostNames.has(contextId)) continue;
    input.retained.files.set(contextId, file);
    filesToRemove.push(file.id);
  }
  const filesToRestore = [...input.referencedContextIds].flatMap((contextId) => {
    if (liveFileContextIds.has(contextId)) return [];
    const file = input.retained.files.get(contextId);
    return file ? [file] : [];
  });

  const isReferenced = (entry: QueuedAttachmentContextBinding) =>
    entry.contextIds.some((contextId) => input.referencedContextIds.has(contextId));
  const restoredImageIds = input.retained.restoredQueuedImageIds;
  const queuedAttachmentIdsToRemove = (input.queuedAttachments ?? []).flatMap((entry) => {
    if (entry.contextIds.length === 0 || isReferenced(entry)) return [];
    if (isQueuedFileAttachment(entry.attachment)) return [entry.attachment.id];
    const swapped = fromHistory && restoredImageIds.get(entry.attachment.id) === change.history;
    return swapped || entry.contextIds.some(losesPicture) ? [entry.attachment.id] : [];
  });
  const queuedAttachmentsToRestore = (input.removedQueuedAttachments ?? []).flatMap((entry) => {
    if (!isReferenced(entry)) return [];
    const returnsNow = !entry.contextIds.some((contextId) => namesBefore.has(contextId));
    if (returnsNow && isQueuedImageAttachment(entry.attachment))
      restoredImageIds.set(entry.attachment.id, leavesWith);
    return [entry.attachment];
  });

  const imagesById = new Map(input.images.filter(isReadyPicture).map((image) => [image.id, image]));
  const liveAnnotationContextIds = new Set<string>(
    input.previewAnnotations.map((annotation) => previewAnnotationContextId(annotation.id)),
  );
  const annotationIdsToRemove: string[] = [];
  for (const annotation of input.previewAnnotations) {
    const contextId = previewAnnotationContextId(annotation.id);
    if (input.referencedContextIds.has(contextId)) continue;
    input.retained.previewAnnotations.set(contextId, {
      annotation,
      image: imagesById.get(annotation.id),
    });
    annotationIdsToRemove.push(annotation.id);
  }
  const annotationsToRestore = [...input.referencedContextIds].flatMap((contextId) => {
    if (liveAnnotationContextIds.has(contextId)) return [];
    const retained = input.retained.previewAnnotations.get(contextId);
    return retained ? [retained] : [];
  });

  return {
    filesToRemove,
    filesToRestore,
    queuedAttachmentIdsToRemove,
    queuedAttachmentsToRestore,
    annotationIdsToRemove,
    annotationsToRestore,
    imagesToRemove,
    imagesToRestore,
  };
}

/** The pictures that no words name: they leave when the whole text is cut or deleted. */
export function unnamedPictureIds(input: {
  images: ReadonlyArray<DraftPicture>;
  queued: ReadonlyArray<QueuedAttachmentContextBinding>;
  /** Pictures the text or a note names, by context id. */
  namedContextIds: ReadonlySet<string>;
  arriving: ReadonlySet<string>;
}): string[] {
  const { images, queued, namedContextIds, arriving } = input;
  return [
    ...images
      .map((image) => imageContextReference(image).contextId)
      .filter((contextId) => !namedContextIds.has(contextId)),
    ...queued
      .filter(
        ({ attachment, contextIds }) =>
          isQueuedImageAttachment(attachment) &&
          !contextIds.some((contextId) => namedContextIds.has(contextId)),
      )
      .map(({ attachment }) => attachment.id),
    ...arriving,
  ];
}

/** What the draft loses or gets back when attachments leave or join it with a change of their own. */
export function movePictures(input: {
  move: DraftPictureMove;
  imagesIn: (target: ComposerThreadTarget) => ReadonlyArray<DraftPicture>;
  filesIn: (target: ComposerThreadTarget) => ReadonlyArray<ComposerFileAttachment>;
  queued: ReadonlyArray<QueuedAttachmentContextBinding>;
  removedQueued: ReadonlyArray<QueuedAttachmentContextBinding>;
  taken: RetainedAttachmentContextPayloads["takenPictures"];
  homes: RetainedAttachmentContextPayloads["pictureHomes"];
  /** The draft or answer that is shown. */
  target: ComposerThreadTarget;
}): {
  imagesToRemove: Array<{ id: string; target: ComposerThreadTarget }>;
  imagesToRestore: Array<{ image: DraftPicture; target: ComposerThreadTarget }>;
  filesToRemove: Array<{ id: string; target: ComposerThreadTarget }>;
  filesToRestore: Array<{ file: ComposerFileAttachment; target: ComposerThreadTarget }>;
  queuedIdsToRemove: string[];
  queuedToRestore: ChatAttachment[];
} {
  const { move, imagesIn, filesIn, queued, removedQueued, taken, homes } = input;
  const imagesToRemove: ReturnType<typeof movePictures>["imagesToRemove"] = [];
  const imagesToRestore: ReturnType<typeof movePictures>["imagesToRestore"] = [];
  const filesToRemove: ReturnType<typeof movePictures>["filesToRemove"] = [];
  const filesToRestore: ReturnType<typeof movePictures>["filesToRestore"] = [];
  const queuedIdsToRemove: string[] = [];
  const queuedToRestore: ChatAttachment[] = [];
  const isPicture = (id: string) => (entry: QueuedAttachmentContextBinding) =>
    entry.attachment.id === id || entry.contextIds.some((contextId) => contextId === id);
  for (const id of move.pictureIds) {
    const pictureIn = (target: ComposerThreadTarget) =>
      imagesIn(target).find((entry) => imageContextReference(entry).contextId === id);
    const fileIn = (target: ComposerThreadTarget) =>
      filesIn(target).find((entry) => fileContextReference(entry).contextId === id);
    // The attachments of an answer can move to the message when its question ends.
    const moved = !move.joins && (pictureIn(input.target) ?? fileIn(input.target)) !== undefined;
    const home = (moved ? undefined : homes.get(id)) ?? input.target;
    homes.set(id, home);
    if (move.joins) {
      const picture = taken.get(id);
      taken.delete(id);
      if (picture && "image" in picture)
        imagesToRestore.push({ image: picture.image, target: home });
      else if (picture && "file" in picture)
        filesToRestore.push({ file: picture.file, target: home });
      else if (picture && removedQueued.some(isPicture(id))) queuedToRestore.push(picture.queued);
      continue;
    }
    const image = pictureIn(home);
    const file = fileIn(home);
    const attachment = queued.find(isPicture(id))?.attachment;
    if (image) imagesToRemove.push({ id: image.id, target: home });
    else if (file) filesToRemove.push({ id: file.id, target: home });
    else if (attachment) queuedIdsToRemove.push(attachment.id);
    taken.set(id, image ? { image } : file ? { file } : attachment ? { queued: attachment } : null);
  }
  return {
    imagesToRemove,
    imagesToRestore,
    filesToRemove,
    filesToRestore,
    queuedIdsToRemove,
    queuedToRestore,
  };
}

/** Which pictures leave the draft with their label, noted so that undo can swap them back. */
export function retireReplacedPictures(input: {
  replaced: ReadonlyArray<string>;
  prompt: string;
  images: ReadonlyArray<DraftPicture>;
  queued: ReadonlyArray<{
    readonly attachment: ChatAttachment;
    readonly contextIds?: ReadonlyArray<ComposerContextId> | undefined;
  }>;
  swapped: RetainedAttachmentContextPayloads["swappedImages"];
}): { images: string[]; queuedIds: string[] } {
  if (input.replaced.length === 0) return { images: [], queuedIds: [] };
  const named = new Set(collectInlineContextIds(input.prompt));
  const gone = new Set(input.replaced.filter((contextId) => !named.has(contextId)));
  const images = input.images.filter((image) => gone.has(imageContextReference(image).contextId));
  for (const image of images) {
    input.swapped.set(imageContextReference(image).contextId, { image, leavesWith: "redo" });
  }
  const queuedIds = input.queued.flatMap(({ attachment, contextIds }) =>
    attachment.type === "image" &&
    contextIds?.length &&
    contextIds.every((contextId) => gone.has(contextId))
      ? [attachment.id]
      : [],
  );
  return { images: images.map((image) => image.id), queuedIds };
}
