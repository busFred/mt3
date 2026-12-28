import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { SessionDraftError, type SessionUnsent } from "@t3tools/contracts/sessionDrafts";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useRef, useState } from "react";

import type { ComposerHandleRef } from "../../composerHandleContext";
import {
  composerTargetKey,
  type ComposerThreadDraftState,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { useStableCallback } from "../../hooks/useStableCallback";
import {
  releaseDraftAttachments,
  releasePersistedAttachmentUpload,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { buildMessageContext } from "../../lib/composerContextRecords";
import { randomUUID } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { sessionDraftEnvironment } from "../../state/sessionDrafts";
import { boundAttachmentIds } from "../ChatView.logic";
import { prepareTurnAttachments, restoreMessageToDraft } from "./chatViewSend";
import { pendingDraftWork } from "./pendingDraftWork";
import { hasPendingKeys } from "./pendingKeys";
import { countPreparingComposerImages } from "./preparingComposerImages";
import { nextUnsentStep, NOTHING_SYNCED, type SyncedUnsent, unsentKey } from "./unsentText.logic";
import { withReplyReference } from "./useComposerSend";

const SAVE_AFTER_MS = 1_000;
const STORAGE_KEY = "t3code:unsent-synced:v1";
const StoredSynced = Schema.Record(
  Schema.String,
  Schema.Struct({ revision: Schema.Number, content: Schema.String }),
);
const isDraftError = Schema.is(SessionDraftError);
const NONE: typeof StoredSynced.Type = {};
const WRITER = randomUUID();

/**
 * Per session, by this open app: another tab of the browser has a box of its own, so what that
 * tab stored counts here only at the start.
 */
let syncedByKey: Map<string, SyncedUnsent> | null = null;
const syncedMap = () =>
  (syncedByKey ??= new Map(Object.entries(readLocalStorageValue(STORAGE_KEY, NONE, StoredSynced))));
const syncedOf = (key: string) => syncedMap().get(key) ?? NOTHING_SYNCED;
function setSynced(key: string, synced: SyncedUnsent) {
  syncedMap().set(key, synced);
  writeLocalStorageValue(
    STORAGE_KEY,
    ({ [key]: _, ...others }) => (synced.content === "" ? others : { ...others, [key]: synced }),
    NONE,
    StoredSynced,
  );
}
/** Sessions whose save or fetch is on its way. */
const busyKeys = new Set<string>();
/** Of those, the ones that changed meanwhile. */
const missedKeys = new Set<string>();

interface UnsentBox {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftTarget: ScopedThreadRef;
}

const readBox = ({ draftTarget }: UnsentBox) =>
  useComposerDraftStore.getState().getComposerDraft(draftTarget);

/** The box as a message for the server, or null while a picture or key is not ready to leave. */
async function boxContent(target: UnsentBox, box: ComposerThreadDraftState | null) {
  if (unsentKey(box) === "" || !box) return { text: "", attachments: [] };
  const { environmentId, draftTarget } = target;
  const key = composerTargetKey(draftTarget);
  if (hasPendingKeys(key) || pendingDraftWork.has(key) || countPreparingComposerImages(key) > 0) {
    return null;
  }
  const files = [...box.images, ...box.files];
  for (const image of files) startAttachmentUpload({ environmentId, image, draftTarget });
  const attachments = await prepareTurnAttachments({
    environmentId,
    attachments: files,
    usesAttachmentUploads: true,
    draftTarget,
  });
  const ids = boundAttachmentIds(attachments, files);
  const context = buildMessageContext({
    ...box,
    attachments: files.map((attachment, index) => ({ attachment, attachmentId: ids[index]! })),
  });
  return {
    text: withReplyReference(box.prompt, box.replyTo),
    attachments,
    ...(context ? { context } : {}),
  };
}

function emptyBox(target: UnsentBox) {
  const box = readBox(target);
  useComposerDraftStore.getState().clearComposerContent(target.draftTarget);
  releaseDraftAttachments([...(box?.images ?? []), ...(box?.files ?? [])]);
}

/** What the hook lends the sync of the shown session. */
interface UnsentHost {
  /** Something else holds the box, such as an open question. */
  readonly isBoxTaken: () => boolean;
  /** The box got other content. */
  readonly onBoxReplaced: () => void;
  readonly onOffer: (since: string | null) => void;
  readonly createAssetUrl: Parameters<typeof restoreMessageToDraft>[0]["createAssetUrl"];
}

/** Keeps the box of one session the same as on the person's other computers until stopped. */
function startUnsentSync(target: UnsentBox, host: UnsentHost) {
  const { environmentId, threadId, draftTarget } = target;
  const key = composerTargetKey(draftTarget);
  const live = sessionDraftEnvironment.live({ environmentId, input: { threadId } });
  let remote: SessionUnsent | null | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const save = async () => {
    const box = readBox(target);
    const content = await boxContent(target, box).catch(() => null);
    if (content === null) return;
    const synced = syncedOf(key);
    // An own save whose answer got lost still counts.
    const revision =
      remote?.writer === WRITER ? Math.max(remote.revision, synced.revision) : synced.revision;
    const saved = await runAtomCommand(
      appAtomRegistry,
      sessionDraftEnvironment.saveUnsent,
      { environmentId, input: { threadId, writer: WRITER, revision, ...content } },
      { reportFailure: false },
    );
    if (saved._tag === "Success") {
      setSynced(key, { revision: saved.value.revision, content: unsentKey(box) });
      return;
    }
    const error = squashAtomCommandFailure(saved);
    // A server that lost its records, or got them back from an older copy, starts over.
    if (isDraftError(error) && error.reason === "changed" && (remote?.revision ?? 0) < revision) {
      setSynced(key, NOTHING_SYNCED);
    }
  };

  /** False when the box was changed meanwhile or the files could not be fetched. */
  const take = async (expected: string) => {
    const opened = await runAtomCommand(
      appAtomRegistry,
      sessionDraftEnvironment.openUnsent,
      { environmentId, input: { threadId } },
      { reportFailure: false },
    );
    if (opened._tag === "Failure") return false;
    const { unsent, text, attachments, context } = opened.value;
    const before = readBox(target);
    const files = [...(before?.images ?? []), ...(before?.files ?? [])];
    const releaseCopies = () => {
      for (const { id } of attachments) {
        releasePersistedAttachmentUpload({ id, environmentId, attachmentId: id });
      }
    };
    // The same text on both sides, such as after a reload, is nothing to ask about.
    if (
      before &&
      expected !== "" &&
      attachments.length === files.length &&
      text.trim() === withReplyReference(before.prompt, before.replyTo).trim()
    ) {
      releaseCopies();
      setSynced(key, { revision: unsent.revision, content: unsentKey(before) });
      return true;
    }
    if (nextStep() === "offer") {
      releaseCopies();
      return false;
    }
    const restored = await restoreMessageToDraft({
      message: { text, attachments, ...(context ? { context } : {}) },
      environmentId,
      threadId,
      draftTarget,
      composerHasPendingAttachments: false,
      createAssetUrl: host.createAssetUrl,
      isUnsent: true,
      canReplace: () => unsentKey(readBox(target)) === expected && !host.isBoxTaken(),
    });
    releaseCopies();
    if (restored.error !== null) return false;
    releaseDraftAttachments(files);
    const box = readBox(target);
    for (const image of [...(box?.images ?? []), ...(box?.files ?? [])]) {
      startAttachmentUpload({ environmentId, image, draftTarget });
    }
    setSynced(key, { revision: unsent.revision, content: unsentKey(box) });
    host.onBoxReplaced();
    return true;
  };

  const nextStep = () =>
    remote === undefined
      ? "none"
      : nextUnsentStep({
          synced: syncedOf(key),
          box: unsentKey(readBox(target)),
          remote,
          writer: WRITER,
        });

  const sync = async () => {
    if (busyKeys.has(key)) {
      missedKeys.add(key);
      return;
    }
    const step = nextStep();
    if (step !== "offer") host.onOffer(null);
    if (step === "none") return;
    if (step !== "save" && host.isBoxTaken()) return;
    if (remote && (step === "adopt" || step === "empty")) {
      if (step === "empty") {
        emptyBox(target);
        host.onBoxReplaced();
      }
      setSynced(key, { revision: remote.revision, content: "" });
      if (step === "adopt") saveLater();
      return;
    }
    busyKeys.add(key);
    try {
      if (step === "save") await save();
      else if (!(await take(unsentKey(readBox(target)))) && remote) host.onOffer(remote.updatedAt);
    } finally {
      busyKeys.delete(key);
      if (missedKeys.delete(key)) saveLater();
    }
  };

  const saveLater = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void sync(), SAVE_AFTER_MS);
  };

  let lastBox = readBox(target);
  const stopBox = useComposerDraftStore.subscribe((store) => {
    const box = store.getComposerDraft(draftTarget);
    if (box === lastBox) return;
    lastBox = box;
    saveLater();
  });
  const stopLive = appAtomRegistry.subscribe(
    live,
    (result) => {
      const list = AsyncResult.getOrElse(result, () => null);
      if (list === null) return;
      remote = list.unsent ?? null;
      // The answer to an own save comes while the person types on; only a pause saves again.
      if (nextStep() === "save") saveLater();
      else void sync();
    },
    { immediate: true },
  );
  const onHide = () => {
    if (document.visibilityState === "hidden") void sync();
  };
  document.addEventListener("visibilitychange", onHide);

  return {
    sync,
    /** The next save replaces the other computer's text. */
    keepMine: () => {
      setSynced(key, { revision: remote?.revision ?? 0, content: "" });
      return sync();
    },
    stop: () => {
      stopBox();
      stopLive();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onHide);
      if (nextStep() === "save") void sync();
    },
  };
}

/**
 * The shown session's message box on all of the person's computers. A box with text of its own is
 * never replaced: `otherSince` then says since when there is another text.
 */
export function useUnsentText(input: {
  /** The session's server keeps unsent text and answers, and this person may operate it. */
  readonly isOn: boolean;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly isBoxTaken: boolean;
  readonly composerRef: ComposerHandleRef;
  readonly promptRef: { current: string };
  readonly createAssetUrl: UnsentHost["createAssetUrl"];
  readonly saveDraft: () => Promise<boolean>;
}) {
  const { environmentId, threadId, isOn, isBoxTaken, composerRef, promptRef, saveDraft } = input;
  const key = composerTargetKey(scopeThreadRef(environmentId, threadId));
  const syncRef = useRef<ReturnType<typeof startUnsentSync>>(null);
  const [offered, setOffered] = useState<{ readonly key: string; readonly since: string } | null>(
    null,
  );
  const readIsBoxTaken = useStableCallback(() => isBoxTaken);
  const createAssetUrl = useStableCallback(input.createAssetUrl);
  const onBoxReplaced = useStableCallback((boxKey: string) => {
    if (composerRef.current?.getAttachmentTargetKey() !== boxKey) return;
    const prompt =
      useComposerDraftStore.getState().getComposerDraft(scopeThreadRef(environmentId, threadId))
        ?.prompt ?? "";
    promptRef.current = prompt;
    composerRef.current.resetCursorState({ prompt, cursor: prompt.length });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the box in step with the server while its session is shown
  useEffect(() => {
    if (!isOn) return;
    const draftTarget = scopeThreadRef(environmentId, threadId);
    const boxKey = composerTargetKey(draftTarget);
    const started = startUnsentSync(
      { environmentId, threadId, draftTarget },
      {
        isBoxTaken: readIsBoxTaken,
        onBoxReplaced: () => onBoxReplaced(boxKey),
        onOffer: (since) => setOffered(since === null ? null : { key: boxKey, since }),
        createAssetUrl,
      },
    );
    syncRef.current = started;
    return () => {
      syncRef.current = null;
      started.stop();
    };
  }, [isOn, environmentId, threadId, readIsBoxTaken, onBoxReplaced, createAssetUrl]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a text that waited for an answered question goes into the box
  useEffect(() => {
    if (!isBoxTaken) void syncRef.current?.sync();
  }, [isBoxTaken]);

  return {
    otherSince: offered?.key === key ? offered.since : null,
    /** Keeps this box's text as a draft of the session, then shows the other computer's. */
    useOther: async () => {
      if (await saveDraft()) await syncRef.current?.sync();
    },
    keepMine: () => void syncRef.current?.keepMine(),
  };
}
