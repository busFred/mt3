import { holdsKey } from "@t3tools/client-runtime/secret-request";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment, ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUnsent, SessionUnsentOpenResult } from "@t3tools/contracts/sessionDrafts";

import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  composerTargetKey,
  type ComposerThreadDraftState,
  loadSavedComposerDraft,
  resolveComposerDraftKey,
  type SyncedUnsent,
  useComposerDraftStore,
} from "../../composerDraftStore";
import {
  adoptAttachmentUpload,
  getUploadedAttachments,
  releaseDraftAttachments,
  releasePersistedAttachmentUpload,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { buildMessageContext } from "../../lib/composerContextRecords";
import { randomUUID } from "../../lib/utils";
import { boundAttachmentIds } from "../ChatView.logic";
import { prepareTurnAttachments, type restoreMessageToDraft } from "./chatViewSend";
import { isSameUnsent, nextUnsentStep, NOTHING_SYNCED, unsentKey } from "./unsentText.logic";
import { withReplyReference } from "./useComposerSend";

const SAVE_AFTER_MS = 1_000;
const RETRY_AFTER_MS = 30_000;
const MAX_RETRIES = 5;
const WRITER = randomUUID();

type BoxFile = ComposerImageAttachment | ComposerFileAttachment;

export interface UnsentBox {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftTarget: ScopedThreadRef;
}

const readBox = ({ draftTarget }: UnsentBox) =>
  useComposerDraftStore.getState().getComposerDraft(draftTarget);
const filesOf = (box: ComposerThreadDraftState | null): BoxFile[] =>
  box ? [...box.images, ...box.files] : [];

/** The server's names for the files it keeps, so that neither side sends them again. */
const storedIds = new WeakMap<File, ChatAttachmentId>();
const storedIdOf = ({ file }: BoxFile) => file && storedIds.get(file);
/** Sessions whose save or fetch is on its way. */
const busyKeys = new Set<string>();
/** Of those, the ones that changed meanwhile. */
const missedKeys = new Set<string>();
/** What the box held when it came from this browser's own storage, so nobody typed it in this window. */
const loadedKeys = new Map<string, string>();
/** Of each shown session. Work that outlives its own sync goes on with the shown one. */
const shownSyncs = new Map<string, () => Promise<unknown>>();

function isSending(target: ScopedThreadRef) {
  const state = useComposerDraftStore.getState();
  return state.sendingDraftsByThreadKey[resolveComposerDraftKey(state, target) ?? ""] !== undefined;
}

/** A box emptied by a send is empty for good only once the server has the message. */
const untilSent = (target: ScopedThreadRef) =>
  new Promise<void>((resolve) => {
    const stop = useComposerDraftStore.subscribe(() => {
      if (isSending(target)) return;
      stop();
      resolve();
    });
  });

/** The box as a message for the server, or null while it holds something that must not leave. */
async function boxContent(
  target: UnsentBox,
  box: ComposerThreadDraftState | null,
  checksUploads: boolean,
) {
  if (!box || unsentKey(box) === "") return { text: "", attachments: [] };
  const { environmentId, draftTarget } = target;
  const files = filesOf(box);
  const withoutFiles = buildMessageContext({ ...box, attachments: [] });
  const named = files.map(({ name, source }) => [name, source]);
  // Text leaves on its own here, so a key in any part of it keeps all of it here.
  if (holdsKey([box.prompt, withoutFiles, named])) return null;
  const attachments = await Promise.all(
    files.map(async (image): Promise<ChatAttachment> => {
      const { type, name, mimeType, sizeBytes, source } = image;
      const id = checksUploads ? undefined : storedIdOf(image);
      if (id) return { type, id, name, mimeType, sizeBytes, ...(source ? { source } : {}) };
      startAttachmentUpload({ environmentId, image, draftTarget });
      const ready = checksUploads
        ? null
        : getUploadedAttachments({ environmentId, images: [image] })?.[0];
      if (ready) return ready;
      const [sent] = await prepareTurnAttachments({
        environmentId,
        attachments: [image],
        usesAttachmentUploads: true,
        draftTarget,
      });
      return sent as ChatAttachment;
    }),
  );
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

function releaseFiles(files: ReadonlyArray<BoxFile>) {
  releaseDraftAttachments(files);
  for (const file of files) {
    if (file.type === "image" && file.previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(file.previewUrl);
    }
  }
}

type UnsentContent = NonNullable<Awaited<ReturnType<typeof boxContent>>>;

/** The session's server, as the sync uses it. */
export interface UnsentServer {
  readonly subscribe: (onUnsent: (unsent: SessionUnsent | null) => void) => () => void;
  /** "changed" when the server has another revision than the one the box is based on. */
  readonly save: (
    content: UnsentContent & { readonly writer: string; readonly revision: number },
  ) => Promise<SessionUnsent | "changed" | "failed">;
  /** Null when it could not be fetched. */
  readonly open: () => Promise<SessionUnsentOpenResult | null>;
  /** Puts it in the box, unless `canReplace` says no by then. */
  readonly restore: (
    opened: SessionUnsentOpenResult,
    options: {
      readonly heldFiles: ReadonlyMap<string, File>;
      readonly canReplace: () => boolean;
      /** Set to add it to the box: the files of the box it has too, by its attachment's id. */
      readonly joinedFiles?: ReadonlyMap<string, BoxFile>;
    },
  ) => ReturnType<typeof restoreMessageToDraft>;
}

/** Another text than the one in the box. */
export interface OtherUnsent {
  readonly since: string;
  /** Null until it was fetched. */
  readonly content: { readonly text: string; readonly files: ReadonlyArray<string> } | null;
}

/** What the message box lends the sync of the shown session. */
export interface UnsentHost {
  readonly server: UnsentServer;
  /** It holds a key or picture that only this app has yet. */
  readonly isUnfinished: () => boolean;
  /** Something else holds the box, such as an open question. */
  readonly isBoxTaken: () => boolean;
  /** Words in an open window of a picture or quote, which would close with a new text. */
  readonly hasUnsavedWords: () => boolean;
  /** The box got other content. */
  readonly onBoxReplaced: () => void;
  readonly onOffer: (other: OtherUnsent | null) => void;
}

/** Keeps the box of one session the same as on the person's other computers until stopped. */
export function startUnsentSync(target: UnsentBox, host: UnsentHost) {
  const { environmentId, draftTarget } = target;
  const { server } = host;
  const key = composerTargetKey(draftTarget);
  let remote: SessionUnsent | null | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let checksUploads = false;
  let isStopped = false;
  /** The other text that was found to differ from the one here. */
  let offered: { readonly revision: number; readonly content: OtherUnsent["content"] } | null =
    null;
  /** Of the other text that the person could read. */
  let shownRevision = 0;
  let missedOtherTabs = false;

  let retries = 0;

  const boxKey = () => unsentKey(readBox(target));
  const offerOther = () => {
    if (!remote) return;
    const content = offered?.revision === remote.revision ? offered.content : null;
    if (content) shownRevision = remote.revision;
    host.onOffer({ since: remote.updatedAt, content });
  };
  const setSynced = (synced: SyncedUnsent) =>
    useComposerDraftStore.getState().setSyncedUnsent(draftTarget, synced);

  /** False when it is worth another try. */
  const save = async () => {
    if (isSending(draftTarget)) {
      await untilSent(draftTarget);
      // A failed message is back in the box by now, or the person typed on.
      missedKeys.add(key);
      return true;
    }
    const box = readBox(target);
    const synced = box?.synced ?? NOTHING_SYNCED;
    if (host.isUnfinished()) return false;
    const content = await boxContent(target, box, checksUploads).catch(() => null);
    if (content === null) return false;
    // An own save whose answer got lost still counts.
    const revision =
      remote?.writer === WRITER ? Math.max(remote.revision, synced.revision) : synced.revision;
    const saved = await server.save({ writer: WRITER, revision, ...content });
    if (typeof saved !== "string") {
      checksUploads = false;
      filesOf(box).forEach((file, index) => {
        const stored = content.attachments[index];
        if (stored && file.file) storedIds.set(file.file, stored.id);
      });
      setSynced({ revision: saved.revision, content: unsentKey(box) });
      return true;
    }
    checksUploads = content.attachments.length > 0;
    // A server that lost its records, or got them back from an older copy, starts over.
    if (saved === "changed" && (remote?.revision ?? 0) < revision) {
      setSynced(NOTHING_SYNCED);
    }
    return false;
  };

  /** Fetches the other text, for the box or only to compare it. False when it is not in the box. */
  const take = async (isJoining = false) => {
    const expected = boxKey();
    const opened = await server.open();
    if (opened === null) return false;
    const { unsent, storedIds: names, text, attachments, context } = opened;
    const release = (copies: ReadonlyArray<ChatAttachment>) => {
      for (const { id } of copies) {
        releasePersistedAttachmentUpload({ id, environmentId, attachmentId: id });
      }
    };
    const before = readBox(target);
    const files = filesOf(before);
    // The same words on both sides, such as after a reload, are nothing to ask about.
    if (
      before &&
      expected !== "" &&
      attachments.length === 0 &&
      !context &&
      files.length === 0 &&
      !buildMessageContext({ ...before, attachments: [] }) &&
      text.trim() === before.prompt.trim()
    ) {
      setSynced({ revision: unsent.revision, content: unsentKey(before) });
      return true;
    }
    if (nextStep() !== (isJoining ? "offer" : "take")) {
      release(attachments);
      offered = {
        revision: unsent.revision,
        content: { text, files: attachments.map(({ name }) => name) },
      };
      return false;
    }
    const filesByName = new Map(files.map((file) => [storedIdOf(file), file]));
    const held = attachments.flatMap(({ id }, index) => {
      const file = filesByName.get(names[index]);
      return names[index] && file ? [[id, file] as const] : [];
    });
    const restored = await server.restore(opened, {
      heldFiles: new Map(held.flatMap(([id, { file }]) => (file ? [[id, file] as const] : []))),
      ...(isJoining && { joinedFiles: new Map(held) }),
      canReplace: () =>
        !isStopped &&
        boxKey() === expected &&
        !host.isBoxTaken() &&
        !host.isUnfinished() &&
        !host.hasUnsavedWords(),
    });
    if (restored.error !== null) {
      release(attachments);
      return false;
    }
    if (!isJoining) releaseFiles(files);
    attachments.forEach((attachment, index) => {
      const image = restored.files.get(attachment.id);
      if (!image) return release([attachment]);
      adoptAttachmentUpload({ environmentId, image, draftTarget, attachmentId: attachment.id });
      if (names[index] && image.file) storedIds.set(image.file, names[index]);
    });
    // Both together are new to the server and the other computers.
    setSynced({ revision: unsent.revision, content: isJoining ? "" : boxKey() });
    host.onBoxReplaced();
    return true;
  };

  const nextStep = () => {
    if (remote === undefined) return "none";
    const box = readBox(target);
    const synced = box?.synced ?? NOTHING_SYNCED;
    const step = nextUnsentStep({ synced, box: unsentKey(box), remote, writer: WRITER });
    // A key that is not stored yet is the person's own, though the text does not name it.
    return step === "take" && host.isUnfinished() ? "offer" : step;
  };

  /** False when another text stayed out of the box. */
  const sync = async (): Promise<boolean> => {
    if (busyKeys.has(key)) {
      missedKeys.add(key);
      return true;
    }
    if (missedOtherTabs && !isStopped) {
      followOtherTabs();
      if (missedOtherTabs) return true;
    }
    const step = nextStep();
    if (isStopped && step !== "save") {
      void shownSyncs.get(key)?.();
      return true;
    }
    if (step !== "offer") host.onOffer(null);
    if (step === "none" || !remote) {
      if (step !== "save") return true;
    } else if (step === "offer" && (offered?.revision === remote.revision || host.isUnfinished())) {
      offerOther();
      return false;
    } else if (step !== "save") {
      if (host.isBoxTaken()) return true;
      if (host.hasUnsavedWords()) {
        saveLater();
        return true;
      }
      if (step === "empty" && host.isUnfinished()) return true;
      if (step === "empty") {
        const files = filesOf(readBox(target));
        useComposerDraftStore.getState().clearComposerContent(draftTarget);
        releaseFiles(files);
        host.onBoxReplaced();
      }
      if (step === "empty" || step === "adopt") {
        setSynced({ revision: remote.revision, content: "" });
        if (step === "adopt") saveLater();
        return true;
      }
    }
    busyKeys.add(key);
    let isDone = false;
    try {
      isDone = await (step === "save" ? save() : take());
      if (!isDone && step !== "save") {
        if (step === "take" && host.hasUnsavedWords()) saveLater();
        else offerOther();
      }
    } finally {
      busyKeys.delete(key);
      // The box may have changed, or the session been left, while this was on its way.
      const shown = shownSyncs.get(key);
      if (missedKeys.delete(key)) void (shown ?? sync)();
      else if (isStopped) void shown?.();
      else if (
        !isDone &&
        (step !== "offer" || offered?.revision !== remote?.revision) &&
        timer === undefined &&
        retries < MAX_RETRIES
      ) {
        retries += 1;
        saveLater(RETRY_AFTER_MS);
      }
    }
    return isDone;
  };

  const saveLater = (delay = SAVE_AFTER_MS) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void sync();
    }, delay);
  };

  if (!loadedKeys.has(key)) loadedKeys.set(key, boxKey());
  const followOtherTabs = () => {
    missedOtherTabs = host.hasUnsavedWords();
    if (missedOtherTabs) {
      saveLater();
      return;
    }
    const isUntouched = (box: ComposerThreadDraftState | null) => {
      const now = unsentKey(box);
      const { content } = box?.synced ?? NOTHING_SYNCED;
      return now === "" || now === loadedKeys.get(key) || isSameUnsent(content, now);
    };
    const isLoaded = loadSavedComposerDraft(draftTarget, isUntouched);
    completeKey();
    if (!isLoaded) return;
    loadedKeys.set(key, boxKey());
    host.onBoxReplaced();
  };
  /** An older release stored no more than the ids of the comments. From here on a change shows. */
  const completeKey = () => {
    const synced = readBox(target)?.synced;
    const now = boxKey();
    if (synced && synced.content !== now && isSameUnsent(synced.content, now))
      setSynced({ ...synced, content: now });
  };
  followOtherTabs();
  let lastBox = readBox(target);
  const stopBox = useComposerDraftStore.subscribe((store) => {
    const box = store.getComposerDraft(draftTarget);
    if (box === lastBox) return;
    lastBox = box;
    retries = 0;
    saveLater();
  });
  shownSyncs.set(key, sync);
  const stopLive = server.subscribe((unsent) => {
    remote = unsent;
    // The answer to an own save comes while the person types on; only a pause saves again.
    if (nextStep() !== "save") void sync();
    else if (timer === undefined) saveLater();
  });
  const onVisibility = () => {
    if (document.visibilityState === "hidden") void sync();
    else followOtherTabs();
  };
  document.addEventListener("visibilitychange", onVisibility);

  return {
    sync,
    /** Adds the other text below the one here. False when both stayed as they were. */
    useBoth: async () => {
      if (busyKeys.has(key) || host.isBoxTaken() || host.isUnfinished() || host.hasUnsavedWords()) {
        return false;
      }
      busyKeys.add(key);
      try {
        return await take(true);
      } finally {
        busyKeys.delete(key);
        missedKeys.delete(key);
        void (shownSyncs.get(key) ?? sync)();
      }
    },
    /** The next save replaces the text that was shown. A newer one is shown first. */
    keepMine: () => {
      setSynced({ revision: shownRevision, content: "" });
      return sync();
    },
    stop: () => {
      isStopped = true;
      stopBox();
      stopLive();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      if (shownSyncs.get(key) === sync) shownSyncs.delete(key);
      if (busyKeys.has(key) || nextStep() === "save") void sync();
    },
  };
}
