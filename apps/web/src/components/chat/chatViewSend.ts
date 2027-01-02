import type { PreviewAnnotationPayload } from "@t3tools/contracts/ipc";
import { CommandId, type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  wasBootstrapThreadDeleted,
  wasBootstrapThreadNotCreated,
} from "@t3tools/client-runtime/errors";
import * as Atom from "effect/reactivity/Atom";
import { type M, getMessages, msg, plural, part } from "gt-react";
import {
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { readLocalApi } from "../../localApi";
import {
  getUploadedAttachments,
  refreshExpiredAttachmentUploads,
} from "../../lib/attachmentUploadQueue";
import { findRevertCheckpoint } from "@t3tools/client-runtime/state/thread-checkpoints";
import { type ChatMessage } from "../../types";
import { randomUUID } from "~/lib/utils";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { newThreadId } from "~/lib/utils";
import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type ComposerThreadDraftState,
  type ComposerThreadTarget,
  type DraftParts,
  terminalContextDedupKey,
  useComposerDraftStore,
  DraftId,
} from "../../composerDraftStore";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  machineFileCopyIds,
} from "@t3tools/shared/composerContextReferences";
import { createModelSelection } from "@t3tools/shared/model";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { getComposerPromptInjectionState, getComposerProviderState } from "./composerProviderState";
import {
  formatOutgoingPrompt,
  getAntigravitySendBlockReason,
  cloneComposerImageForRetry,
  type ComposerSendSnapshot,
  readFileAsDataUrl,
  prepareRevertedMessageAttachments,
  waitForRevertedMessage,
} from "../ChatView.logic";
import { readPreparedConnection } from "../../state/session";
import {
  type AttachmentChip,
  recallComposerComment,
  recallComposerMessage,
} from "./composerPromptHistory";
import { joinUnsentTexts } from "@t3tools/shared/unsentTexts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import { composerFilesHaveSameBytes } from "./composerAttachmentFiles";
import {
  asKnownContextRecord,
  draftContextIds,
  fileContextReference,
  imageContextReference,
  isResponseContextRecord,
  previewAnnotationContextId,
  previewAnnotationContextReference,
  previewAnnotationContextRecord,
  previewAnnotationFromRecord,
  reviewCommentContextId,
  reviewCommentContextRecord,
  reviewCommentContextReference,
  reviewCommentFromRecord,
  terminalContextDraftFromRecord,
  terminalContextReference,
} from "../../lib/composerContextRecords";
import { machineFilesOutOfReach } from "../../lib/machineFileCopies";
import type { TerminalContextDraft } from "../../lib/terminalContext";
import type { ReviewCommentContext } from "../../reviewCommentContext";
import {
  type ComposerContextReference,
  formatInlineContextReference,
} from "@t3tools/client-runtime/composer-editor/inline-context-references";

// Kept per route so a send in flight, and the multiple-model selections, survive
// ChatView remounting while the user navigates.
export const draftFanoutSelectionsAtom = Atom.family((_routeKey: string) =>
  Atom.make<ReadonlyArray<ModelSelection> | null>(null).pipe(Atom.keepAlive),
);
const draftSendStateByRouteKey = new Map<
  string,
  {
    readonly sendInFlight: { current: boolean };
    readonly uncertainSubmissions: { current: Map<string, ThreadId> };
  }
>();
export function draftSendState(routeKey: string) {
  let state = draftSendStateByRouteKey.get(routeKey);
  if (!state) {
    state = { sendInFlight: { current: false }, uncertainSubmissions: { current: new Map() } };
    draftSendStateByRouteKey.set(routeKey, state);
  }
  return state;
}

/**
 * Starts one thread of a multiple-model send. A request that may have
 * reached the server before failing is remembered by `retryKey`, so sending
 * again cannot silently create a duplicate thread; its failure toast offers
 * to open that thread or to allow the retry.
 */
export async function startFanoutThread(input: {
  readonly retryKey: string;
  readonly model: string;
  readonly uncertainSubmissions: Map<string, ThreadId>;
  readonly start: (threadId: ThreadId) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly openThread: (threadId: ThreadId) => void;
}): Promise<boolean> {
  const m = await getMessages();
  const { retryKey, uncertainSubmissions } = input;
  const uncertainThreadId = uncertainSubmissions.get(retryKey);
  const targetThreadId = uncertainThreadId ?? newThreadId();
  let requestMayHaveStarted = false;
  try {
    if (uncertainThreadId) {
      throw new Error(
        m(
          msg(
            "The previous request may have started. Open its thread to check before sending again.",
          ),
        ),
      );
    }
    requestMayHaveStarted = true;
    const result = await input.start(targetThreadId);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      if (wasBootstrapThreadDeleted(error) || wasBootstrapThreadNotCreated(error)) {
        requestMayHaveStarted = false;
      }
      throw error;
    }
    return true;
  } catch (error) {
    if (requestMayHaveStarted && !uncertainSubmissions.has(retryKey)) {
      uncertainSubmissions.set(retryKey, targetThreadId);
    }
    const retainedThreadId = uncertainSubmissions.get(retryKey);
    const failureToastId = toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(msg`Could not start ${{ model: input.model }}`),
        description: error instanceof Error ? error.message : m(msg("Failed to send message.")),
        ...(retainedThreadId
          ? {
              timeout: 0,
              data: {
                secondaryActionProps: {
                  children: m(msg("Allow retry")),
                  onClick: () => {
                    void readLocalApi()
                      ?.dialogs.confirm(
                        m(
                          msg(
                            "The previous request may already be running. Check its thread first. Allow another send that could create a duplicate thread?",
                          ),
                        ),
                      )
                      .then(
                        (confirmed) => {
                          if (
                            confirmed &&
                            uncertainSubmissions.get(retryKey) === retainedThreadId
                          ) {
                            uncertainSubmissions.delete(retryKey);
                            toastManager.close(failureToastId);
                          }
                        },
                        () => undefined,
                      );
                  },
                },
              },
              actionProps: {
                children: m(msg("Open thread")),
                onClick: () => input.openThread(retainedThreadId),
              },
            }
          : {}),
      }),
    );
    return false;
  }
}

/**
 * Reverts the thread to before `message` and puts that message's text, mentions
 * and attachments back in the composer draft. Returns the restored prompt, or the
 * error to show; on error the draft is untouched.
 */
export async function rewindToMessage(input: {
  readonly message: ChatMessage;
  readonly environmentId: EnvironmentId;
  readonly routeThreadRef: ScopedThreadRef;
  readonly threadId: ThreadId;
  readonly turnCount: number;
  readonly restoreFiles: boolean;
  readonly checkpoint: ReturnType<typeof findRevertCheckpoint>;
  readonly draftTarget: ScopedThreadRef | DraftId;
  readonly composerHasPendingAttachments: boolean;
  readonly createAssetUrl: Parameters<
    typeof prepareRevertedMessageAttachments
  >[0]["createAssetUrl"];
  readonly revertThreadCheckpoint: (value: {
    environmentId: EnvironmentId;
    input: {
      commandId: CommandId;
      threadId: ThreadId;
      turnCount: number;
      restoreFiles: boolean;
      checkpointId?: string;
      scopeId?: string;
    };
  }) => Promise<AtomCommandResult<unknown, unknown>>;
}): Promise<RestoredMessage> {
  return restoreMessageToDraft({
    ...input,
    beforeWrite: () => {
      const commandId = CommandId.make(randomUUID());
      return waitForRevertedMessage(input.routeThreadRef, input.turnCount, commandId, async () => {
        const result = await input.revertThreadCheckpoint({
          environmentId: input.environmentId,
          input: {
            commandId,
            threadId: input.threadId,
            turnCount: input.turnCount,
            restoreFiles: input.restoreFiles,
            ...(input.checkpoint === undefined
              ? {}
              : { checkpointId: input.checkpoint.id, scopeId: input.checkpoint.scopeId }),
          },
        });
        if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      });
    },
  });
}

const isSameAnnotation = (one: PreviewAnnotationPayload, other: PreviewAnnotationPayload) => {
  const [first, second] = [one, other].map((annotation) =>
    JSON.stringify(previewAnnotationContextRecord({ ...annotation, id: "same" })),
  );
  return first === second;
};

const isSameReviewComment = (one: ReviewCommentContext, other: ReviewCommentContext) => {
  const [first, second] = [one, other].map((comment) =>
    JSON.stringify(reviewCommentContextRecord({ ...comment, id: "same" })),
  );
  return first === second;
};

type RestoredMessage =
  | { readonly error: string; readonly prompt?: never }
  | {
      readonly error: null;
      readonly prompt: string;
      readonly promptBefore: string;
      /** The draft's files, by the id of the message's attachment they came from. */
      readonly files: ReadonlyMap<string, ComposerImageAttachment | ComposerFileAttachment>;
    };

/**
 * Puts a message's text, mentions and attachments in a composer draft, below what it holds.
 * `beforeWrite` runs once the files are here and resolves with the repositories it left alone.
 */
export async function restoreMessageToDraft(input: {
  readonly message: Pick<ChatMessage, "text" | "attachments" | "context">;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftTarget: ScopedThreadRef | DraftId;
  readonly composerHasPendingAttachments: boolean;
  readonly createAssetUrl: Parameters<
    typeof prepareRevertedMessageAttachments
  >[0]["createAssetUrl"];
  readonly beforeWrite?: () => Promise<ReadonlyArray<string>>;
  /** The message takes the place of what the draft holds, unless this says no once the files are here. */
  readonly canReplace?: () => boolean;
  /**
   * Keeps what the draft holds after all, and writes what both texts start with only once. Names
   * the draft's files that the message has too, by the id of its attachment.
   */
  readonly joinedFiles?: ReadonlyMap<string, ComposerImageAttachment | ComposerFileAttachment>;
  readonly heldFiles?: ReadonlyMap<string, File>;
  /** The message was saved before it was sent, so its text comes back unchanged. */
  readonly isUnsent?: boolean;
}): Promise<RestoredMessage> {
  const m = await getMessages();
  const { environmentId, draftTarget } = input;
  const sentRecords = input.message.context?.records ?? [];
  // Such a file goes back as the copy the message has: it could not be copied again.
  const outOfReach = await machineFilesOutOfReach(sentRecords);
  const copyIds = machineFileCopyIds(
    sentRecords.filter(({ contextId }) => !outOfReach.has(contextId)),
  );
  const message = {
    ...input.message,
    attachments: input.message.attachments?.filter(
      ({ id }) => !copyIds.has(id) && !input.joinedFiles?.has(id),
    ),
  };
  try {
    if (input.composerHasPendingAttachments) {
      throw new Error(m(msg("Wait for attachments to finish preparing, then try again.")));
    }
    const connection = readPreparedConnection(environmentId);
    if (!connection) throw new Error(m(msg("The environment is not connected.")));
    const files = await prepareRevertedMessageAttachments({
      message,
      environmentId,
      httpBaseUrl: connection.httpBaseUrl,
      createAssetUrl: input.createAssetUrl,
      ...(input.heldFiles && { heldFiles: input.heldFiles }),
    });
    const store = useComposerDraftStore.getState();
    const isReplacing = input.canReplace !== undefined && !input.joinedFiles;
    const draft = isReplacing ? null : store.getComposerDraft(draftTarget);
    const joinedFiles = new Map(input.joinedFiles);
    if (input.joinedFiles) {
      // After a reload only their content tells which files both have.
      const taken = new Set(joinedFiles.values());
      for (const [index, file] of files.entries()) {
        const original = message.attachments?.[index];
        for (const own of [...(draft?.images ?? []), ...(draft?.files ?? [])]) {
          if (!original || taken.has(own) || own.type !== original.type || !own.file) continue;
          if (own.type === "file" && own.name !== original.name) continue;
          if (!(await composerFilesHaveSameBytes(own.file, file))) continue;
          taken.add(own);
          joinedFiles.set(original.id, own);
          break;
        }
      }
    }
    // An annotation and its screenshot stay together: both are the ones held here, or neither.
    const keptAnnotations = new Map<string, PreviewAnnotationPayload>();
    for (const candidate of input.joinedFiles ? (message.context?.records ?? []) : []) {
      const record = asKnownContextRecord(candidate);
      if (record?.kind !== "preview-annotation") continue;
      const imported = previewAnnotationFromRecord(record);
      const kept = draft?.previewAnnotations.find((held) => isSameAnnotation(held, imported));
      if (kept) keptAnnotations.set(record.contextId, kept);
      const screenshot = message.context?.records.find(
        (entry) => entry.contextId === record.screenshotContextId,
      );
      if (!screenshot || !("attachmentId" in screenshot)) continue;
      const image = kept && draft?.images.find(({ id }) => id === kept.id);
      if (image) joinedFiles.set(screenshot.attachmentId, image);
      else joinedFiles.delete(screenshot.attachmentId);
    }
    const added = files.flatMap((file, index) => {
      const original = message.attachments?.[index];
      return original && joinedFiles.has(original.id) ? [] : [{ file, original }];
    });
    if (
      (draft?.images.length ?? 0) + (draft?.files.length ?? 0) + added.length >
      PROVIDER_SEND_TURN_MAX_ATTACHMENTS
    ) {
      throw new Error(
        m(msg("Make room for this message's attachments in the composer, then try again.")),
      );
    }
    const unrestored = (await input.beforeWrite?.()) ?? [];
    if (unrestored.length > 0) {
      toastManager.add({
        type: "warning",
        title: m(msg("Some repositories were not rewound")),
        description: m(
          msg`${plural(
            { count: unrestored.length },
            {
              one: part`${{ repositories: unrestored.join(", ") }} had no snapshot from before these turns, so it keeps the changes. Check the uncommitted changes there.`,
              other: part`${{ repositories: unrestored.join(", ") }} had no snapshot from before these turns, so they keep the changes. Check the uncommitted changes there.`,
            },
          )}`,
        ),
      });
    }
    if (input.canReplace?.() === false) throw new Error("The draft was changed meanwhile.");
    if (isReplacing) store.clearComposerContent(draftTarget);
    const records = message.context?.records ?? [];
    // Page annotations go back as drafts; the store replaces by id, so a held id gets a fresh one.
    const heldAnnotations = store.getComposerDraft(draftTarget)?.previewAnnotations ?? [];
    const annotationChips = new Map<string, AttachmentChip>();
    const annotationIdByScreenshot = new Map<string, string>();
    const previewAnnotations = records.flatMap((candidate) => {
      const record = asKnownContextRecord(candidate);
      if (record?.kind !== "preview-annotation") return [];
      const kept = keptAnnotations.get(record.contextId);
      if (kept) {
        annotationChips.set(
          record.contextId,
          formatInlineContextReference(previewAnnotationContextReference(kept)),
        );
        return [];
      }
      const imported = previewAnnotationFromRecord(record);
      const restored = heldAnnotations.some((entry) => entry.id === imported.id)
        ? { ...imported, id: randomUUID() }
        : imported;
      annotationChips.set(
        record.contextId,
        formatInlineContextReference(previewAnnotationContextReference(restored)),
      );
      const screenshot = records.find((entry) => entry.contextId === record.screenshotContextId);
      if (screenshot && "attachmentId" in screenshot) {
        annotationIdByScreenshot.set(screenshot.attachmentId, restored.id);
      }
      return [restored];
    });
    const images: ComposerImageAttachment[] = [];
    const restoredFiles: ComposerFileAttachment[] = [];
    const chipsByAttachmentId = new Map<string, ComposerContextReference>();
    const draftFiles = new Map<string, ComposerImageAttachment | ComposerFileAttachment>();
    for (const [id, file] of joinedFiles) {
      chipsByAttachmentId.set(
        id,
        file.type === "image" ? imageContextReference(file) : fileContextReference(file),
      );
    }
    for (const { file, original } of added) {
      const attachment = {
        // An annotation finds its screenshot by sharing its id.
        id: annotationIdByScreenshot.get(original?.id ?? "") ?? randomUUID(),
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        file,
      };
      let reference;
      if (original?.type === "image") {
        const image = {
          ...attachment,
          type: "image" as const,
          previewUrl: URL.createObjectURL(file),
        };
        images.push(image);
        draftFiles.set(original.id, image);
        reference = imageContextReference(image);
      } else {
        const restoredFile = { ...attachment, type: "file" as const };
        restoredFiles.push(restoredFile);
        if (original) draftFiles.set(original.id, restoredFile);
        reference = fileContextReference(restoredFile);
      }
      if (original) chipsByAttachmentId.set(original.id, reference);
    }
    // The sent text names attachments by their old chip ids; point those chips at the copies. Each
    // mention keeps its own words.
    const attachmentChips = new Map<string, AttachmentChip>([
      ...annotationChips,
      ...records.flatMap((record) => {
        const chip =
          (record.kind === "image" || record.kind === "file") && "attachmentId" in record
            ? chipsByAttachmentId.get(record.attachmentId)
            : undefined;
        if (chip === undefined) return [];
        return [
          [
            record.contextId,
            (label: string) => formatInlineContextReference({ ...chip, label }),
          ] as const,
        ];
      }),
      ...[...outOfReach].flatMap(([contextId, copyContextId]) => {
        const copy = records.find((record) => record.contextId === copyContextId);
        const chip =
          copy && "attachmentId" in copy ? chipsByAttachmentId.get(copy.attachmentId) : undefined;
        return chip ? [[contextId, formatInlineContextReference(chip)] as const] : [];
      }),
    ]);
    // Terminal excerpts go back as drafts; one the draft already holds keeps its chip.
    const heldTerminalContexts = store.getComposerDraft(draftTarget)?.terminalContexts ?? [];
    const terminalContexts: TerminalContextDraft[] = [];
    for (const candidate of message.context?.records ?? []) {
      const record = asKnownContextRecord(candidate);
      if (record?.kind !== "terminal") continue;
      const held = [...heldTerminalContexts, ...terminalContexts];
      const imported = terminalContextDraftFromRecord(record, input.threadId);
      const kept = held.find(
        (entry) => terminalContextDedupKey(entry) === terminalContextDedupKey(imported),
      );
      const restored =
        kept ??
        (held.some((entry) => entry.id === imported.id)
          ? { ...imported, id: randomUUID() }
          : imported);
      if (!kept) terminalContexts.push(restored);
      attachmentChips.set(
        record.contextId,
        formatInlineContextReference(terminalContextReference(restored)),
      );
    }
    // Comments on citations go back as drafts, naming what is in this draft now. The store replaces
    // by id, so a held id gets a fresh one.
    const heldReviewComments = store.getComposerDraft(draftTarget)?.reviewComments ?? [];
    const reviewComments: ReviewCommentContext[] = [];
    for (const candidate of message.context?.records ?? []) {
      const record = asKnownContextRecord(candidate);
      if (record?.kind !== "review-comment") continue;
      const comment = reviewCommentFromRecord(record);
      const imported = {
        ...comment,
        text: recallComposerComment(comment.text, message, attachmentChips),
      };
      const kept = input.joinedFiles
        ? heldReviewComments.find((held) => isSameReviewComment(held, imported))
        : undefined;
      if (kept) {
        attachmentChips.set(
          record.contextId,
          formatInlineContextReference(reviewCommentContextReference(kept)),
        );
        continue;
      }
      const restored = [...heldReviewComments, ...reviewComments].some(
        (entry) => entry.id === imported.id,
      )
        ? { ...imported, id: randomUUID() }
        : imported;
      reviewComments.push(restored);
      attachmentChips.set(
        record.contextId,
        formatInlineContextReference(reviewCommentContextReference(restored)),
      );
    }
    const currentPrompt = store.getComposerDraft(draftTarget)?.prompt ?? "";
    const { prompt: restoredPrompt, mentions } = recallComposerMessage(
      message,
      attachmentChips,
      input.isUnsent,
      reviewComments.map(({ text }) => text),
    );
    // The reply shows above the composer, not in the text. One picked since then wins.
    const reply = records
      .filter(isResponseContextRecord)
      .find((record) => message.text.includes(record.contextId));
    const ownReply = store.getComposerDraft(draftTarget)?.replyTo;
    const isSecondReply = reply && ownReply && ownReply.contextId !== reply.contextId;
    const nextPrompt = input.joinedFiles
      ? joinUnsentTexts(
          currentPrompt,
          restoredPrompt,
          isSecondReply ? serializeAssistantCitation(reply.citation) : "",
        )
      : restoredPrompt.length === 0
        ? currentPrompt
        : currentPrompt.length > 0
          ? `${currentPrompt}\n\n${restoredPrompt}`
          : restoredPrompt;
    // Only what is named: a record without its name in the text would put the name back.
    const named = new Set(draftContextIds(nextPrompt, reviewComments));
    store.fillDraft(
      draftTarget,
      draftPartsWith(store.getComposerDraft(draftTarget), {
        prompt: nextPrompt,
        replyTo: ownReply ?? reply ?? null,
        addedImages: images,
        addedFiles: restoredFiles,
        allowDuplicates: true,
        terminalContexts: terminalContexts.filter((context) =>
          named.has(terminalContextReference(context).contextId),
        ),
        previewAnnotations: previewAnnotations.filter((annotation) =>
          named.has(previewAnnotationContextId(annotation.id)),
        ),
        reviewComments: reviewComments.filter((comment) =>
          named.has(reviewCommentContextId(comment.id)),
        ),
        threadContexts: mentions.threadContexts.filter(({ contextId }) => named.has(contextId)),
        environmentContexts: mentions.environmentContexts.filter(({ contextId }) =>
          named.has(contextId),
        ),
      }),
    );
    return { error: null, prompt: nextPrompt, promptBefore: currentPrompt, files: draftFiles };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : m(msg("Failed to revert thread state.")),
    };
  }
}

/** What is in the draft already counts when a part comes back that it has too. */
function draftPartsWith(
  current: ComposerThreadDraftState | null,
  restored: Required<DraftParts>,
): DraftParts {
  return {
    ...restored,
    terminalContexts: withRestored(
      current?.terminalContexts,
      restored.terminalContexts,
      (context) => context.id,
    ),
    previewAnnotations: withRestored(
      current?.previewAnnotations,
      restored.previewAnnotations,
      (annotation) => annotation.id,
    ),
    reviewComments: withRestored(
      current?.reviewComments,
      restored.reviewComments,
      (comment) => comment.id,
    ),
    threadContexts: withRestored(
      current?.threadContexts,
      restored.threadContexts,
      (record) => record.contextId,
    ),
    environmentContexts: withRestored(
      current?.environmentContexts,
      restored.environmentContexts,
      (record) => record.contextId,
    ),
  };
}

function withRestored<T>(
  existing: ReadonlyArray<T> | undefined,
  restored: ReadonlyArray<T>,
  key: (item: T) => string,
): T[] {
  const kept = existing ?? [];
  return [...kept, ...restored.filter((item) => !kept.some((other) => key(other) === key(item)))];
}

/**
 * Writes a failed send's composer contents back into its draft, after anything
 * typed since. Returns the restored images, which are fresh copies so their
 * preview URLs outlive the optimistic row that held the originals.
 */
export function restoreComposerDraft(
  draftTarget: ScopedThreadRef | DraftId,
  snapshot: ComposerSendSnapshot,
): ComposerImageAttachment[] {
  const store = useComposerDraftStore.getState();
  const current = store.getComposerDraft(draftTarget);
  const images = snapshot.images.map(cloneComposerImageForRetry);
  store.fillDraft(
    draftTarget,
    draftPartsWith(current, {
      prompt: current?.prompt.trim()
        ? `${current.prompt}\n\n${snapshot.draftText}`
        : snapshot.draftText,
      replyTo: current?.replyTo ?? snapshot.replyTo,
      addedImages: images,
      addedFiles: snapshot.files,
      allowDuplicates: false,
      terminalContexts: snapshot.terminalContexts,
      previewAnnotations: snapshot.previewAnnotations,
      reviewComments: snapshot.reviewComments,
      threadContexts: snapshot.threadContexts,
      environmentContexts: snapshot.environmentContexts,
    }),
  );
  return images;
}

export interface MultipleModelTarget {
  readonly selection: ModelSelection;
  readonly text: string;
}

/**
 * The thread each selected model starts for a multiple-model send, in
 * selection order, or why that model cannot take the message.
 */
export function resolveMultipleModelTargets(
  input: {
    readonly selections: ReadonlyArray<ModelSelection>;
    readonly providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry>;
    readonly messageText: string;
  },
  m: M,
): Array<MultipleModelTarget | { readonly error: string }> {
  const { messageText } = input;
  return input.selections.map((selection) => {
    const provider = input.providerInstanceEntries.find(
      (entry) => entry.instanceId === selection.instanceId,
    );
    if (!provider?.enabled || !provider.isAvailable || provider.status !== "ready") {
      return { error: m(msg`Provider for ${{ model: selection.model }} is unavailable.`) };
    }
    const providerBlockReason = getAntigravitySendBlockReason(
      provider.snapshot,
      selection.model,
      m,
    );
    if (providerBlockReason) return { error: providerBlockReason };
    const providerState = getComposerProviderState({
      provider: provider.driverKind,
      model: selection.model,
      models: provider.models,
      modelOptions: selection.options,
      promptInjectionState: getComposerPromptInjectionState(messageText),
    });
    return {
      selection: createModelSelection(
        selection.instanceId,
        selection.model,
        providerState.modelOptionsForDispatch,
      ),
      text: formatOutgoingPrompt({
        provider: provider.driverKind,
        model: selection.model,
        models: provider.models,
        effort: providerState.promptEffort,
        text: messageText || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
      }),
    };
  });
}

/**
 * The attachments a turn sends: the server's upload records when it takes uploads, otherwise
 * images inlined as data URLs. Waits for in-flight uploads; rejects when one cannot go out.
 */
export function prepareTurnAttachments(input: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<ComposerImageAttachment | ComposerFileAttachment>;
  readonly usesAttachmentUploads: boolean;
  readonly draftTarget: ComposerThreadTarget;
}) {
  const { environmentId, usesAttachmentUploads, draftTarget } = input;
  return Promise.all(
    input.attachments.map(async (attachment) => {
      const m = await getMessages();
      if (usesAttachmentUploads) {
        await refreshExpiredAttachmentUploads({
          environmentId,
          images: [attachment],
          draftTarget,
        });
        const uploaded = getUploadedAttachments({ environmentId, images: [attachment] })?.[0];
        if (!uploaded) {
          throw new Error(m(msg`Attachment '${{ name: attachment.name }}' failed to upload.`));
        }
        return uploaded;
      }
      if (attachment.type !== "image") {
        throw new Error(m(msg("This server does not support file attachments.")));
      }
      return {
        type: "image" as const,
        id: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        dataUrl: await readFileAsDataUrl(attachment.file),
        ...(attachment.source ? { source: attachment.source } : {}),
      };
    }),
  );
}
