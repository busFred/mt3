import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type {
  ComposerContextId,
  EnvironmentContextRecord,
  ThreadContextRecord,
} from "@t3tools/contracts/composerContext";
import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import { useEffect, useState } from "react";

import type { ComposerFileAttachment, ComposerImageAttachment } from "../../composerDraftStore";
import {
  fileContextReference,
  imageContextReference,
  previewAnnotationContextId,
} from "../../lib/composerContextRecords";
import { collectInlineContextIds } from "@t3tools/client-runtime/composer-editor/inline-context-references";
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
  /** Pictures without a label that left with the whole text, by that text. */
  unnamedPictures: Map<string, UnnamedPictures>;
}

interface UnnamedPictures {
  readonly images: ReadonlyArray<ComposerImageAttachment>;
  readonly queued: ReadonlyArray<ChatAttachment>;
}

/** One change of the text, and which pictures leave with what it deletes. */
export interface ComposerTextChange {
  readonly before: string;
  readonly after: string;
  /** Everything was selected and then cut or deleted. */
  readonly tookEverything?: boolean | undefined;
  readonly history?: ComposerHistoryStep | undefined;
  readonly named: boolean;
  readonly unnamed: boolean;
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
    unnamedPictures: new Map(),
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

/** Pictures that no words name leave with the whole text, and undo brings them back with it. */
export function reconcileUnnamedPictures(input: {
  change: ComposerTextChange;
  images: ReadonlyArray<ComposerImageAttachment>;
  queued: ReadonlyArray<QueuedAttachmentContextBinding>;
  removedQueued: ReadonlyArray<QueuedAttachmentContextBinding>;
  /** Pictures the text or a note names, by context id. */
  namedContextIds: ReadonlySet<string>;
  retained: RetainedAttachmentContextPayloads["unnamedPictures"];
}): {
  remove: UnnamedPictures;
  restore: UnnamedPictures;
} {
  const none: UnnamedPictures = { images: [], queued: [] };
  const { before, after, history, tookEverything, unnamed } = input.change;
  if (history === "undo") {
    const gone = before === "" ? input.retained.get(after) : undefined;
    if (!gone) return { remove: none, restore: none };
    const shown = new Set(input.images.map((image) => image.id));
    const removed = new Set(input.removedQueued.map(({ attachment }) => attachment.id));
    return {
      remove: none,
      restore: {
        images: gone.images.filter((image) => !shown.has(image.id)),
        queued: gone.queued.filter((attachment) => removed.has(attachment.id)),
      },
    };
  }
  const again = history === "redo" && after === "" && input.retained.has(before);
  if (!again && !(tookEverything && unnamed && history === undefined)) {
    return { remove: none, restore: none };
  }
  const remove = {
    images: input.images.filter(
      (image) => !input.namedContextIds.has(imageContextReference(image).contextId),
    ),
    queued: input.queued.flatMap(({ attachment, contextIds }) =>
      isQueuedImageAttachment(attachment) &&
      !contextIds.some((contextId) => input.namedContextIds.has(contextId))
        ? [attachment]
        : [],
    ),
  };
  if (remove.images.length + remove.queued.length === 0) return { remove: none, restore: none };
  input.retained.set(before, remove);
  return { remove, restore: none };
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
