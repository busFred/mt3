import { detectPastedSecrets } from "@t3tools/client-runtime/secret-request";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment, ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUnsent, SessionUnsentOpenResult } from "@t3tools/contracts/sessionDrafts";
import * as Schema from "effect/Schema";

import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  composerTargetKey,
  composerDraftHasUserContent,
  type ComposerThreadDraftState,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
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
import { nextUnsentStep, NOTHING_SYNCED, type SyncedUnsent, unsentKey } from "./unsentText.logic";
import { withReplyReference } from "./useComposerSend";

const SAVE_AFTER_MS = 1_000;
const RETRY_AFTER_MS = 30_000;
const MAX_RETRIES = 5;
const STORAGE_KEY = "t3code:unsent-synced:v1";
const StoredSynced = Schema.Record(
  Schema.String,
  Schema.Struct({ revision: Schema.Number, content: Schema.String }),
);
const NONE: typeof StoredSynced.Type = {};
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

/** Per session, by this open app. */
const syncedByKey = new Map<string, SyncedUnsent>();
/** Sessions whose box dropped the text the server still has. */
const droppedKeys = new Set<string>();
/** Notes at once that a text was sent or deleted, so it does not come back after a restart. */
function noteDropped(key: string) {
  const synced = syncedByKey.get(key);
  if (!synced || synced.content === "" || droppedKeys.has(key)) return;
  droppedKeys.add(key);
  const dropped = { revision: synced.revision, content: "" };
  writeLocalStorageValue(
    STORAGE_KEY,
    (stored) => ({ ...stored, [key]: dropped }),
    NONE,
    StoredSynced,
  );
}
/**
 * Another browser tab writes the same storage for a box of its own. So a stored entry counts only
 * while it names what this box holds, or a text that was dropped; otherwise this box knows of
 * nothing on the server.
 */
function syncedOf(key: string, box: string): SyncedUnsent {
  let synced = syncedByKey.get(key);
  if (!synced) {
    const stored = readLocalStorageValue(STORAGE_KEY, NONE, StoredSynced)[key];
    synced = stored && [box, ""].includes(stored.content) ? stored : NOTHING_SYNCED;
    syncedByKey.set(key, synced);
  }
  return synced;
}
function setSynced(key: string, synced: SyncedUnsent) {
  syncedByKey.set(key, synced);
  droppedKeys.delete(key);
  writeLocalStorageValue(
    STORAGE_KEY,
    ({ [key]: _, ...others }) => (synced.content === "" ? others : { ...others, [key]: synced }),
    NONE,
    StoredSynced,
  );
}

/** The server's names for the files it keeps, so that neither side sends them again. */
const storedIds = new WeakMap<File, ChatAttachmentId>();
const storedIdOf = ({ file }: BoxFile) => file && storedIds.get(file);
/** An edited picture keeps its id in the box but is another file, so both are noted. */
const storedBoxIds = new Set<string>();
function noteStored({ id, file }: BoxFile, storedId: ChatAttachmentId) {
  if (!file) return;
  storedIds.set(file, storedId);
  storedBoxIds.add(id);
}

/** Sessions whose save or fetch is on its way. */
const busyKeys = new Set<string>();
/** Of those, the ones that changed meanwhile. */
const missedKeys = new Set<string>();
/** Of each shown session. Work that outlives its own sync goes on with the shown one. */
const syncLater = new Map<string, (delay?: number) => void>();

/** Text leaves on its own here, so a key anywhere in it stays, also one the editor escaped. */
function namesKey(prompt: string) {
  const plain = prompt.replace(/\\([_*~=-])/g, "$1");
  return [plain, plain.replace(/\s+/g, "\n")].some((text) => detectPastedSecrets(text) !== null);
}

/** The box as a message for the server, or null while it holds something that must not leave. */
async function boxContent(
  target: UnsentBox,
  box: ComposerThreadDraftState | null,
  checksUploads: boolean,
) {
  if (!box || unsentKey(box) === "") return { text: "", attachments: [] };
  const { environmentId, draftTarget } = target;
  if (namesKey(box.prompt)) return null;
  const files = filesOf(box);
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
    storedBoxIds.delete(file.id);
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
    },
  ) => ReturnType<typeof restoreMessageToDraft>;
}

/** What the message box lends the sync of the shown session. */
export interface UnsentHost {
  readonly server: UnsentServer;
  /** It holds a key or picture that only this app has yet. */
  readonly isUnfinished: () => boolean;
  /** Something else holds the box, such as an open question. */
  readonly isBoxTaken: () => boolean;
  /** The box got other content. */
  readonly onBoxReplaced: () => void;
  readonly onOffer: (since: string | null) => void;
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
  let offeredRevision = 0;

  let retries = 0;

  const boxKey = () => unsentKey(readBox(target));

  /** False when it is worth another try. */
  const save = async () => {
    const box = readBox(target);
    const synced = syncedOf(key, unsentKey(box));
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
        if (stored) noteStored(file, stored.id);
      });
      setSynced(key, { revision: saved.revision, content: unsentKey(box) });
      return true;
    }
    checksUploads = content.attachments.length > 0;
    // A server that lost its records, or got them back from an older copy, starts over.
    if (saved === "changed" && (remote?.revision ?? 0) < revision) {
      setSynced(key, NOTHING_SYNCED);
    }
    return false;
  };

  /** Fetches the other text, for the box or only to compare it. False when it is not in the box. */
  const take = async () => {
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
      setSynced(key, { revision: unsent.revision, content: unsentKey(before) });
      return true;
    }
    if (nextStep() !== "take") {
      release(attachments);
      offeredRevision = unsent.revision;
      return false;
    }
    const filesByName = new Map(files.map((file) => [storedIdOf(file), file.file]));
    const restored = await server.restore(opened, {
      heldFiles: new Map(
        attachments.flatMap(({ id }, index) => {
          const file = filesByName.get(names[index]);
          return names[index] && file ? [[id, file] as const] : [];
        }),
      ),
      canReplace: () =>
        !isStopped && boxKey() === expected && !host.isBoxTaken() && !host.isUnfinished(),
    });
    if (restored.error !== null) {
      release(attachments);
      return false;
    }
    releaseFiles(files);
    attachments.forEach((attachment, index) => {
      const image = restored.files.get(attachment.id);
      if (!image) return release([attachment]);
      adoptAttachmentUpload({ environmentId, image, draftTarget, attachmentId: attachment.id });
      if (names[index]) noteStored(image, names[index]);
    });
    setSynced(key, { revision: unsent.revision, content: boxKey() });
    host.onBoxReplaced();
    return true;
  };

  const nextStep = () => {
    if (remote === undefined) return "none";
    const box = boxKey();
    const synced = syncedOf(key, box);
    const isEdited = filesOf(readBox(target)).some(
      (file) => storedBoxIds.has(file.id) && !storedIdOf(file),
    );
    const step = nextUnsentStep({
      synced,
      box: isEdited ? `${box} edited` : box,
      remote,
      writer: WRITER,
    });
    // A key that is not stored yet is the person's own, though the text does not name it.
    return step === "take" && host.isUnfinished() ? "offer" : step;
  };

  /** False when another text stayed out of the box. */
  const sync = async (): Promise<boolean> => {
    if (busyKeys.has(key)) {
      missedKeys.add(key);
      return true;
    }
    const step = nextStep();
    if (isStopped && step !== "save") {
      syncLater.get(key)?.();
      return true;
    }
    if (step !== "offer") host.onOffer(null);
    if (step === "none" || !remote) {
      if (step !== "save") return true;
    } else if (step === "offer" && (offeredRevision === remote.revision || host.isUnfinished())) {
      host.onOffer(remote.updatedAt);
      return false;
    } else if (step !== "save") {
      if (host.isBoxTaken()) return true;
      if (step === "empty" && host.isUnfinished()) return true;
      if (step === "empty") {
        const files = filesOf(readBox(target));
        useComposerDraftStore.getState().clearComposerContent(draftTarget);
        releaseFiles(files);
        host.onBoxReplaced();
      }
      if (step === "empty" || step === "adopt") {
        setSynced(key, { revision: remote.revision, content: "" });
        if (step === "adopt") saveLater();
        return true;
      }
    }
    busyKeys.add(key);
    let isDone = false;
    try {
      isDone = await (step === "save" ? save() : take());
      if (!isDone && step !== "save" && remote) host.onOffer(remote.updatedAt);
    } finally {
      busyKeys.delete(key);
      // The box may have changed, or the session been left, while this was on its way.
      const shown = syncLater.get(key);
      if (missedKeys.delete(key)) (shown ?? saveLater)();
      else if (isStopped) shown?.();
      else if (!isDone && step !== "offer" && timer === undefined && retries < MAX_RETRIES) {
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

  let lastBox = readBox(target);
  const stopBox = useComposerDraftStore.subscribe((store) => {
    const box = store.getComposerDraft(draftTarget);
    if (box === lastBox) return;
    lastBox = box;
    retries = 0;
    if (!box || !composerDraftHasUserContent(box)) noteDropped(key);
    saveLater();
  });
  syncLater.set(key, saveLater);
  const stopLive = server.subscribe((unsent) => {
    remote = unsent;
    // The answer to an own save comes while the person types on; only a pause saves again.
    if (nextStep() === "save") saveLater();
    else void sync();
  });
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
      isStopped = true;
      stopBox();
      stopLive();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onHide);
      if (syncLater.get(key) === saveLater) syncLater.delete(key);
      if (busyKeys.has(key) || nextStep() === "save") void sync();
    },
  };
}
