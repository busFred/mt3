import {
  type AtomCommandResult,
  isAtomCommandOutcomeUnknown,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  SessionDraftId,
  type SessionDraft,
  type SessionDraftOpenResult,
} from "@t3tools/contracts/sessionDrafts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import {
  isClearComposerCommand,
  isForkComposerCommand,
  parseSideChatCommand,
} from "@t3tools/shared/composerTrigger";
import { parseCodexFeedbackCommand } from "@t3tools/client-runtime/state/threads";
import { threadContextsOutsideEnvironment } from "@t3tools/shared/composerContextReferences";
import { isUsageLimitsCommand } from "@t3tools/shared/usageLimits";
import * as Record from "effect/Record";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { getMessages, msg, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import type { ComposerHandleRef } from "../../composerHandleContext";
import {
  composerDraftHasUserContent,
  composerTargetKey,
  type ComposerThreadDraftState,
  flushComposerDrafts,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { useLayoutMode } from "../../hooks/useSettings";
import {
  hasRejectedLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  readAttachmentUpload,
  releaseDraftAttachments,
  retryAttachmentUpload,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { buildMessageContext } from "../../lib/composerContextRecords";
import { readMachineFileCopies } from "../../lib/machineFileCopies";
import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { sessionDraftEnvironment } from "../../state/sessionDrafts";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  boundAttachmentIds,
  deriveComposerSendState,
  snapshotComposerSend,
} from "../ChatView.logic";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { draftSendState, prepareTurnAttachments, restoreMessageToDraft } from "./chatViewSend";
import { serializeComposerImages } from "./composerImagePersistence";
import { composerDraftContentChanged } from "./composerSend.logic";
import { DRAFTS_OPEN_STORAGE_KEY, draftErrorText, isAnswerLost } from "./DraftsControl";
import {
  forgetTakenTime,
  noteTakenTime,
  putTimeBack,
  releaseOpenedFiles,
  restoreTakenTime,
  withDraftTime,
} from "./draftTakenTimes";
import { isAhead } from "./draftTime";
import { hasPendingKeys } from "./pendingKeys";
import { liveAttachmentCapabilities, withReplyReference } from "./useComposerSend";

/** What the message box offers for drafts. */
export interface ComposerDrafts {
  /** The time the draft in the box had before the pencil took it off the list. */
  readonly keptSendAt: string | null;
  readonly isSaving: boolean;
  readonly isPickingTime: boolean;
  readonly timestampFormat: TimestampFormat;
  readonly setPickingTime: (open: boolean) => void;
  /** Without a time, the kept one counts while it is still ahead. False when nothing was saved. */
  readonly save: (sendAt?: string) => Promise<boolean>;
  /** False when the box is empty and there is no draft to show. */
  readonly saveOrShow: () => boolean;
}

const KEPT_TIMES_STORAGE_KEY = "t3code:draft-kept-times:v2";
/** The time of a draft that is in the box, and the text the box held before: undo leads back there. */
const KeptTimes = Schema.Record(
  Schema.String,
  Schema.Struct({ sendAt: Schema.String, textBefore: Schema.NullOr(Schema.String) }),
);
const NO_KEPT_TIMES: typeof KeptTimes.Type = {};

/** A save whose answer got lost may be on the list: the same text again keeps its id. */
const unsettledSaves = new Map<
  string,
  { readonly id: SessionDraftId; readonly box: ComposerThreadDraftState | null }
>();

/** The command that works only in the message box, such as `/fork`. */
function boxOnlyCommand(text: string, input: { isCodex: boolean; clearsSession: boolean }) {
  return isForkComposerCommand(text) ||
    parseSideChatCommand(text) !== null ||
    isUsageLimitsCommand(text) ||
    (input.clearsSession && isClearComposerCommand(text)) ||
    (input.isCodex && parseCodexFeedbackCommand(text) !== null)
    ? text.trim().split(/\s/, 1)[0]!
    : null;
}

/** Whether browser storage has every picture of the box besides those with these ids. */
function arePicturesStored(box: ComposerThreadDraftState | null, besides: ReadonlySet<string>) {
  const kept = new Set(box?.persistedAttachments.map(({ id }) => id));
  const unstored = new Set(box?.nonPersistedImageIds);
  return (box?.images ?? []).every(
    ({ id }) => besides.has(id) || (kept.has(id) && !unstored.has(id)),
  );
}

interface DraftMove {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftTarget: ScopedThreadRef;
  readonly draft: SessionDraft;
  readonly open: () => Promise<AtomCommandResult<SessionDraftOpenResult, unknown>>;
  /** Takes its time off, and tells the server which opening did it. */
  readonly claim: (claim: string) => Promise<AtomCommandResult<SessionDraft, unknown>>;
  readonly remove: (revision: number) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly createAssetUrl: Parameters<typeof restoreMessageToDraft>[0]["createAssetUrl"];
  readonly onInBox: (prompt: string, kept: (typeof KeptTimes.Type)[string] | null) => void;
}

/**
 * It is claimed first, which takes its time off: moving the files can take longer than that, and it
 * must not be sent meanwhile. A note of the time stays until the box has the text.
 */
async function fillBox(input: DraftMove) {
  const m = await getMessages();
  const { environmentId, threadId, draftTarget } = input;
  const { id, sendAt } = input.draft;
  const box = () => useComposerDraftStore.getState().getComposerDraft(draftTarget);
  const brokenWithTime = () =>
    new Error(m(msg("The connection broke. The draft gets its time back once it is connected.")));
  const failure = (result: AsyncResult.Failure<unknown, unknown>) =>
    !isAnswerLost(result)
      ? squashAtomCommandFailure(result)
      : isAhead(sendAt, new Date())
        ? brokenWithTime()
        : new Error(m(msg("The connection broke. Try again once it is connected.")));
  // An earlier try may have been cut off with the time taken away.
  if (!(await restoreTakenTime(id))) throw brokenWithTime();
  const claim = randomUUID();
  if (sendAt !== null && !noteTakenTime(id, { environmentId, threadId, claim, sendAt })) {
    throw new Error(
      m(msg("This computer has no room to note the time, so the draft stays on the list with it.")),
    );
  }
  const claimed = await input.claim(claim);
  if (claimed._tag === "Failure") {
    if (!isAtomCommandOutcomeUnknown(claimed)) forgetTakenTime(id);
    throw failure(claimed);
  }
  const giveUp = async (error: unknown): Promise<never> => {
    await putTimeBack(id, claimed.value.revision);
    throw error;
  };
  const opened = await input.open();
  if (opened._tag === "Failure") return giveUp(failure(opened));
  const { draft, text, attachments, context } = opened.value;
  const releaseCopies = () => releaseOpenedFiles(environmentId, attachments);
  // Another computer gave it a time meanwhile, and the server may send it any moment.
  if (draft.sendAt !== null) {
    releaseCopies();
    forgetTakenTime(id);
    throw new Error(m(msg("The draft was given a new time meanwhile. Open it again to edit it.")));
  }
  const heldIds = new Set([...(box()?.images ?? []), ...(box()?.files ?? [])].map(({ id }) => id));
  const restored = await restoreMessageToDraft({
    message: { text, attachments, ...(context ? { context } : {}) },
    environmentId,
    threadId,
    draftTarget,
    composerHasPendingAttachments: false,
    createAssetUrl: input.createAssetUrl,
    isUnsent: true,
  });
  releaseCopies();
  if (restored.error !== null) return giveUp(new Error(restored.error));
  // The box keeps the time from here on, also over a restart. The note makes room for it.
  forgetTakenTime(id);
  input.onInBox(
    restored.prompt,
    sendAt === null
      ? null
      : {
          sendAt,
          // A draft of pictures alone leaves the text as it was.
          textBefore: restored.prompt === restored.promptBefore ? null : restored.promptBefore,
        },
  );
  flushComposerDrafts();
  return { draft, heldIds };
}

/** Puts a draft in the box, and takes it off the list only once this computer holds all of it. */
async function moveDraftToBox(input: DraftMove): Promise<void> {
  const m = await getMessages();
  const { environmentId, draftTarget } = input;
  const box = () => useComposerDraftStore.getState().getComposerDraft(draftTarget);
  const { draft, heldIds } = await withDraftTime(input.draft.id, () => fillBox(input));
  const images = (box()?.images ?? []).filter(({ id }) => !heldIds.has(id));
  const files = [...images, ...(box()?.files ?? []).filter(({ id }) => !heldIds.has(id))];
  for (const image of files) startAttachmentUpload({ environmentId, image, draftTarget });
  await awaitAttachmentUploads(files.map(({ id }) => id));
  // The message box stores its pictures itself, but only while its session is on screen.
  await useComposerDraftStore
    .getState()
    .appendPersistedAttachments(draftTarget, images, await serializeComposerImages(images, []));
  const isHeld =
    flushComposerDrafts() &&
    !hasRejectedLocalStorageValue(KEPT_TIMES_STORAGE_KEY) &&
    arePicturesStored(box(), heldIds) &&
    getUploadedAttachments({ environmentId, images: files }) !== null;
  const removed = isHeld ? await input.remove(draft.revision) : null;
  if (removed?._tag === "Success") return;
  toastManager.add(
    stackedThreadToast({
      type: "warning",
      title: m(msg("The draft is in the message box and may still be on the list")),
      description:
        removed === null
          ? m(msg("This computer could not store all of it yet, so the list keeps its copy."))
          : isAnswerLost(removed)
            ? m(msg("The connection broke before the answer came."))
            : draftErrorText(squashAtomCommandFailure(removed), m),
    }),
  );
}

/** Saving the message box as a draft of the session, and putting a draft back in the box. */
export function useSessionDrafts(input: {
  /** The session is on a server that keeps drafts, and this person may operate it. */
  readonly available: boolean;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly routeThreadKey: string;
  readonly currentRouteThreadKeyRef: { readonly current: string | null };
  readonly draftTarget: ScopedThreadRef;
  readonly composerRef: ComposerHandleRef;
  readonly promptRef: { current: string };
  readonly isConnected: boolean;
  readonly isReverting: boolean;
  readonly isEditingQueuedMessage: boolean;
  readonly hasOpenQuestion: boolean;
  /** `/clear` starts a fresh session here instead of going to the agent. */
  readonly clearsSession: boolean;
  readonly timestampFormat: TimestampFormat;
  readonly createAssetUrl: Parameters<typeof restoreMessageToDraft>[0]["createAssetUrl"];
}) {
  const m = useMessages();
  const { environmentId, threadId, routeThreadKey, draftTarget, composerRef, promptRef } = input;
  const plainLayout = useLayoutMode() === "vscode";
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  const saveCommand = useAtomCommand(sessionDraftEnvironment.save, { reportFailure: false });
  const setTime = useAtomCommand(sessionDraftEnvironment.setTime, { reportFailure: false });
  const open = useAtomCommand(sessionDraftEnvironment.open, { reportFailure: false });
  const remove = useAtomCommand(sessionDraftEnvironment.remove, { reportFailure: false });
  const { sendInFlight: sendInFlightRef } = draftSendState(routeThreadKey);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [pickingKey, setPickingKey] = useState<string | null>(null);
  const [keptTimes, setKeptTimes] = useLocalStorage(
    KEPT_TIMES_STORAGE_KEY,
    NO_KEPT_TIMES,
    KeptTimes,
  );
  const boxIsEmpty = useComposerDraftStore(
    (store) => !composerDraftHasUserContent(store.getComposerDraft(draftTarget)),
  );
  const kept = keptTimes[routeThreadKey];
  const isBackBeforeDraft = useComposerDraftStore(
    (store) => store.getComposerDraft(draftTarget)?.prompt === kept?.textBefore,
  );
  const keptSendAt = boxIsEmpty || isBackBeforeDraft ? null : (kept?.sendAt ?? null);
  const forgetsKeptTime = boxIsEmpty && routeThreadKey in keptTimes;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops a time from browser storage once its text left the box by any way: sent, saved or deleted
  useEffect(() => {
    if (forgetsKeptTime) setKeptTimes(Record.remove(routeThreadKey));
  }, [forgetsKeptTime, routeThreadKey, setKeptTimes]);

  const showsBox = () =>
    composerRef.current?.getAttachmentTargetKey() === composerTargetKey(draftTarget);

  const refuse = (title: string, description?: string) => {
    toastManager.add(
      stackedThreadToast({ type: "warning", title, ...(description ? { description } : {}) }),
    );
    return false;
  };

  /** Without `wantedSendAt` a time the draft had before stays; null saves it without one. */
  const save = async (wantedSendAt?: string | null): Promise<boolean> => {
    const composer = composerRef.current;
    const contents = composer?.getSendContext();
    if (!composer || !contents || !showsBox() || input.isReverting) return false;
    if (sendInFlightRef.current) return refuse(m(msg("Still sending your previous message.")));
    if (!input.isConnected) {
      return refuse(
        m(msg("Not connected: draft not saved")),
        m(msg("The message box keeps it. Save it again once it is connected.")),
      );
    }
    if (composer.isVoiceInputActive()) {
      return refuse(m(msg("Finish dictation before you save a draft.")));
    }
    if (hasPendingKeys(composerTargetKey(draftTarget))) {
      return refuse(m(msg("Secure or remove pending keys before you save a draft.")));
    }
    if (composer.hasPendingAttachments()) {
      return refuse(m(msg("Wait for attachments to finish preparing, then try again.")));
    }
    const command = boxOnlyCommand(contents.prompt, {
      isCodex: contents.selectedProvider === "codex",
      clearsSession: input.clearsSession,
    });
    if (command !== null) {
      return refuse(
        m(msg`${{ command }} cannot be saved as a draft`),
        m(msg("It works only when you send it from the message box.")),
      );
    }
    const box = useComposerDraftStore.getState().getComposerDraft(draftTarget);
    const replyTo = box?.replyTo ?? null;
    const prompt = withReplyReference(contents.prompt, replyTo);
    const { sendableTerminalContexts, hasSendableContent } = deriveComposerSendState({
      prompt,
      imageCount: contents.images.length + contents.files.length,
      terminalContexts: contents.terminalContexts,
      elementContextCount:
        contents.previewAnnotations.length +
        contents.reviewComments.length +
        contents.threadContexts.length +
        contents.environmentContexts.length,
    });
    if (!hasSendableContent) return false;
    const strandedThread = threadContextsOutsideEnvironment({
      text: prompt,
      records: contents.threadContexts,
      environmentId,
      linkedEnvironments,
    })[0];
    if (strandedThread) {
      return refuse(
        m(msg("Attached thread is on another machine")),
        m(
          msg`This machine's agent can't read "${{ title: strandedThread.title }}". Remove it to save the draft.`,
        ),
      );
    }
    sendInFlightRef.current = true;
    setSavingKey(routeThreadKey);
    // The server may send a draft at its time without this app, so its files are copied now.
    const machineFiles = await settlePromise(() =>
      readMachineFileCopies({
        environmentId,
        prompt,
        records: contents.environmentContexts,
        attachmentCount: contents.images.length + contents.files.length,
      }),
    ).finally(() => {
      sendInFlightRef.current = false;
      setSavingKey(null);
    });
    if (machineFiles._tag === "Failure") {
      return refuse(
        m(msg("Draft not saved")),
        draftErrorText(squashAtomCommandFailure(machineFiles), m),
      );
    }
    const snapshot = snapshotComposerSend({
      ...contents,
      environmentContexts: machineFiles.value.records,
      machineFileCopies: machineFiles.value.copies,
      prompt,
      sendableTerminalContexts,
      replyTo,
    });
    const { fileBlockReason } = liveAttachmentCapabilities(environmentId, snapshot.sentFiles, m);
    if (fileBlockReason !== null) return refuse(m(msg("Draft not saved")), fileBlockReason);
    if (!composer.validateProviderInput(snapshot.messageText)) return false;

    const sendAt =
      wantedSendAt === undefined && isAhead(keptSendAt, new Date())
        ? keptSendAt
        : (wantedSendAt ?? null);
    const unsettled = unsettledSaves.get(routeThreadKey);
    const id =
      unsettled && !composerDraftContentChanged(unsettled.box, box)
        ? unsettled.id
        : SessionDraftId.make(randomUUID().toLowerCase());
    const boxChanged = () =>
      composerDraftContentChanged(
        box,
        useComposerDraftStore.getState().getComposerDraft(draftTarget),
      );
    sendInFlightRef.current = true;
    setSavingKey(routeThreadKey);
    const saved = await settlePromise(async () => {
      for (const image of snapshot.attachments) {
        const upload =
          readAttachmentUpload(image.id)?.status === "failed"
            ? retryAttachmentUpload
            : startAttachmentUpload;
        upload({ environmentId, image, draftTarget });
      }
      const attachments = await prepareTurnAttachments({
        environmentId,
        attachments: snapshot.attachments,
        usesAttachmentUploads: true,
        draftTarget,
      });
      if (boxChanged()) {
        throw new Error(
          m(msg("Draft changed while preparing this message. Review it and save again.")),
        );
      }
      const attachmentIds = boundAttachmentIds(attachments, snapshot.attachments);
      const context = buildMessageContext({
        ...snapshot,
        attachments: snapshot.attachments.map((attachment, index) => ({
          attachment,
          attachmentId: attachmentIds[index]!,
        })),
      });
      unsettledSaves.set(routeThreadKey, { id, box });
      return saveCommand({
        environmentId,
        input: {
          threadId,
          id,
          text: snapshot.messageText,
          attachments,
          sendAt,
          ...(context ? { context } : {}),
        },
      });
    }).finally(() => {
      sendInFlightRef.current = false;
      setSavingKey(null);
      releaseDraftAttachments(machineFiles.value.copies);
    });
    const answer = saved._tag === "Failure" ? saved : saved.value;
    if (answer._tag === "Failure") {
      return isAnswerLost(answer)
        ? refuse(m(msg("The connection broke, so the draft may be saved already.")))
        : refuse(m(msg("Draft not saved")), draftErrorText(squashAtomCommandFailure(answer), m));
    }
    unsettledSaves.delete(routeThreadKey);
    if (boxChanged()) {
      toastManager.add({
        type: "info",
        title: m(msg("Draft saved. The message box keeps what you changed since.")),
      });
    } else {
      useComposerDraftStore.getState().clearComposerContent(draftTarget);
      if (showsBox()) {
        promptRef.current = "";
        composerRef.current?.resetCursorState();
      }
      releaseDraftAttachments(snapshot.attachments);
      for (const { previewUrl } of snapshot.images) {
        if (previewUrl.startsWith("blob:")) URL.revokeObjectURL(previewUrl);
      }
    }
    // An earlier try with this id got through with another time.
    if (answer.value.sendAt !== null || sendAt !== null) {
      const { revision } = answer.value;
      const savedAt = answer.value.sendAt === null ? null : Date.parse(answer.value.sendAt);
      if (savedAt !== (sendAt === null ? null : Date.parse(sendAt))) {
        const timed = await setTime({ environmentId, input: { threadId, id, revision, sendAt } });
        if (isAnswerLost(timed)) {
          refuse(m(msg("The connection broke. Check the time of the draft in the list.")));
        } else if (timed._tag === "Failure") {
          refuse(
            m(msg("Draft saved without its new time")),
            draftErrorText(squashAtomCommandFailure(timed), m),
          );
        }
      }
    }
    return true;
  };
  const saveStable = useStableCallback(save);

  const saveOrShow = useStableCallback(() => {
    if (!boxIsEmpty) {
      void save();
      return true;
    }
    const list = AsyncResult.getOrElse(
      appAtomRegistry.get(sessionDraftEnvironment.live({ environmentId, input: { threadId } })),
      () => null,
    );
    if (!list?.drafts.length) return false;
    writeLocalStorageValue(DRAFTS_OPEN_STORAGE_KEY, true, false, Schema.Boolean);
    return true;
  });

  const setPickingTime = useStableCallback((isOpen: boolean) => {
    if (isOpen && boxIsEmpty) refuse(m(msg("Write the message first, then pick its time.")));
    else setPickingKey(isOpen ? routeThreadKey : null);
  });

  const editDraft = useStableCallback(async (draft: SessionDraft) => {
    const { id } = draft;
    if (composerRef.current?.hasPendingAttachments()) {
      refuse(m(msg("Wait for attachments to finish preparing, then try again.")));
      return;
    }
    const moved = await settlePromise(() =>
      moveDraftToBox({
        environmentId,
        threadId,
        draftTarget,
        draft,
        open: () => open({ environmentId, input: { threadId, id } }),
        claim: (claim) =>
          setTime({
            environmentId,
            input: { threadId, id, revision: draft.revision, sendAt: null, claim },
          }),
        remove: (revision) => remove({ environmentId, input: { threadId, id, revision } }),
        createAssetUrl: input.createAssetUrl,
        onInBox: (prompt, opened) => {
          if (opened !== null) {
            writeLocalStorageValue(
              KEPT_TIMES_STORAGE_KEY,
              (times) => ({ ...times, [routeThreadKey]: opened }),
              NO_KEPT_TIMES,
              KeptTimes,
              { keepRejected: true },
            );
          }
          if (input.currentRouteThreadKeyRef.current !== routeThreadKey || !showsBox()) return;
          promptRef.current = prompt;
          composerRef.current?.resetCursorState({ prompt, cursor: prompt.length });
          requestAnimationFrame(() => {
            if (input.currentRouteThreadKeyRef.current === routeThreadKey) {
              composerRef.current?.focusAtEnd();
            }
          });
        },
      }),
    );
    if (moved._tag === "Success") return;
    toastManager.add({
      type: "error",
      title: m(msg("Could not open the draft")),
      description: draftErrorText(squashAtomCommandFailure(moved), m),
    });
  });

  const composerDrafts: ComposerDrafts | null =
    input.available && plainLayout && !input.hasOpenQuestion && !input.isEditingQueuedMessage
      ? {
          keptSendAt,
          isSaving: savingKey === routeThreadKey,
          isPickingTime: pickingKey === routeThreadKey,
          timestampFormat: input.timestampFormat,
          setPickingTime,
          save: saveStable,
          saveOrShow,
        }
      : null;

  return {
    composerDrafts,
    saveDraft: saveStable,
    editDraft,
    editBlockedReason: input.hasOpenQuestion
      ? m(msg("Answer the question to edit a draft"))
      : input.isEditingQueuedMessage
        ? m(msg("Finish editing the queued message to edit a draft"))
        : null,
  };
}
