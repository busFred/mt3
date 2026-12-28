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
import { isQueuedFileAttachment, isQueuedImageAttachment } from "./queuedMessageEdit";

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
  swappedImages: Map<string, ComposerImageAttachment | null>;
  /** Queued images brought back because their chip reappeared. */
  restoredQueuedImageIds: Set<string>;
  /** Pictures that left with a deletion or undo of their own, by context id. */
  takenPictures: Map<string, TakenPicture>;
  /** Pasted pictures without a label that are still on their way, by context id. */
  arrivingPictures: Set<string>;
}

/** Null while the picture is still on its way, or was gone already. */
export type TakenPicture =
  | { readonly image: ComposerImageAttachment; readonly target: ComposerThreadTarget }
  | { readonly queued: ChatAttachment }
  | null;

/** One change of the text, and which pictures leave with what it deletes. */
export interface ComposerTextChange {
  readonly before: string;
  readonly after: string;
  readonly history?: ComposerHistoryStep | undefined;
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
    restoredQueuedImageIds: new Set(),
    takenPictures: new Map(),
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
  images: ReadonlyArray<ComposerImageAttachment>;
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
  imagesToRestore: ComposerImageAttachment[];
} {
  const { swappedImages } = input.retained;
  const { change } = input;
  const fromHistory = change?.history !== undefined;
  const lostNames = new Set(
    collectInlineContextIds(change?.before ?? "").filter(
      (contextId) => !input.referencedContextIds.has(contextId),
    ),
  );
  const losesPicture = (contextId: string) =>
    change?.named === true && !fromHistory && lostNames.has(contextId);
  const liveImages = new Map(
    input.images.map((image) => [imageContextReference(image).contextId, image]),
  );
  const imagesToRemove = [...liveImages].flatMap(([contextId, image]) => {
    if (!losesPicture(contextId) && !(fromHistory && swappedImages.has(contextId))) return [];
    if (input.referencedContextIds.has(contextId)) return [];
    swappedImages.set(contextId, image);
    return [image.id];
  });
  const imagesToRestore = [...input.referencedContextIds].flatMap((contextId) => {
    const image = liveImages.has(contextId) ? null : swappedImages.get(contextId);
    return image ? [image] : [];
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
    // Undo or redo takes away a chip whose return had brought the image back.
    const wasRestored = restoredImageIds.delete(entry.attachment.id);
    return (wasRestored && fromHistory) || entry.contextIds.some(losesPicture)
      ? [entry.attachment.id]
      : [];
  });
  const queuedAttachmentsToRestore = (input.removedQueuedAttachments ?? []).flatMap((entry) => {
    if (!isReferenced(entry)) return [];
    if (isQueuedImageAttachment(entry.attachment)) restoredImageIds.add(entry.attachment.id);
    return [entry.attachment];
  });

  const imagesById = new Map(input.images.map((image) => [image.id, image]));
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
  images: ReadonlyArray<ComposerImageAttachment>;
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

/** What the draft loses or gets back when pictures leave or join it with a change of their own. */
export function movePictures(input: {
  move: DraftPictureMove;
  images: ReadonlyArray<ComposerImageAttachment>;
  queued: ReadonlyArray<QueuedAttachmentContextBinding>;
  removedQueued: ReadonlyArray<QueuedAttachmentContextBinding>;
  taken: RetainedAttachmentContextPayloads["takenPictures"];
  /** The draft or answer that holds the images. Answers share one undo history. */
  target: ComposerThreadTarget;
}): {
  imagesToRemove: string[];
  imagesToRestore: Array<{ image: ComposerImageAttachment; target: ComposerThreadTarget }>;
  queuedIdsToRemove: string[];
  queuedToRestore: ChatAttachment[];
} {
  const { move, images, queued, removedQueued, taken, target } = input;
  const imagesToRemove: string[] = [];
  const imagesToRestore: ReturnType<typeof movePictures>["imagesToRestore"] = [];
  const queuedIdsToRemove: string[] = [];
  const queuedToRestore: ChatAttachment[] = [];
  const isPicture = (id: string) => (entry: QueuedAttachmentContextBinding) =>
    entry.attachment.id === id || entry.contextIds.some((contextId) => contextId === id);
  for (const id of move.pictureIds) {
    if (move.joins) {
      const picture = taken.get(id);
      taken.delete(id);
      if (picture && "image" in picture) imagesToRestore.push(picture);
      else if (picture && removedQueued.some(isPicture(id))) queuedToRestore.push(picture.queued);
      continue;
    }
    const image = images.find((entry) => imageContextReference(entry).contextId === id);
    const attachment = queued.find(isPicture(id))?.attachment;
    if (image) imagesToRemove.push(image.id);
    else if (attachment) queuedIdsToRemove.push(attachment.id);
    taken.set(id, image ? { image, target } : attachment ? { queued: attachment } : null);
  }
  return { imagesToRemove, imagesToRestore, queuedIdsToRemove, queuedToRestore };
}

/** Which pictures leave the draft with their label, noted so that undo can swap them back. */
export function retireReplacedPictures(input: {
  replaced: ReadonlyArray<string>;
  added: ReadonlyArray<{ readonly contextId: string }>;
  prompt: string;
  images: ReadonlyArray<ComposerImageAttachment>;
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
  for (const image of images) input.swapped.set(imageContextReference(image).contextId, image);
  for (const { contextId } of input.added) input.swapped.set(contextId, null);
  const queuedIds = input.queued.flatMap(({ attachment, contextIds }) =>
    attachment.type === "image" &&
    contextIds?.length &&
    contextIds.every((contextId) => gone.has(contextId))
      ? [attachment.id]
      : [],
  );
  return { images: images.map((image) => image.id), queuedIds };
}
