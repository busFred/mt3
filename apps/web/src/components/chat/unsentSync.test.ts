import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { SessionUnsent } from "@t3tools/contracts/sessionDrafts";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  type ComposerImageAttachment,
  composerTargetKey,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { adoptAttachmentUpload } from "../../lib/attachmentUploadQueue";
import { startUnsentSync, type UnsentServer } from "./unsentSync";

const updatedAt = "2026-01-01T00:00:00.000Z";
const STORAGE_KEY = "t3code:unsent-synced:v1";
const Stored = Schema.Record(
  Schema.String,
  Schema.Struct({ revision: Schema.Number, content: Schema.String }),
);
let count = 0;

/** A session's server, and a message box of this app on it. */
function makeSession() {
  const environmentId = EnvironmentId.make("machine");
  const threadId = ThreadId.make(`thread-${(count += 1)}`);
  const draftTarget = scopeThreadRef(environmentId, threadId);
  const store = useComposerDraftStore.getState;
  const listeners = new Set<(unsent: SessionUnsent | null) => void>();
  const state = {
    unsent: null as SessionUnsent | null,
    text: "",
    isUnfinished: false,
    isRefusing: false,
    saves: 0,
    savedFiles: [] as ReadonlyArray<string>,
    /** Runs once, before the answer to the next save or fetch. */
    beforeAnswer: () => {},
  };
  const write = (text: string, writer = "another computer") => {
    state.text = text;
    const revision = (state.unsent?.revision ?? 0) + 1;
    state.unsent = { revision, writer, isEmpty: text === "", updatedAt };
    for (const listener of listeners) listener(state.unsent);
    return state.unsent;
  };
  const answerLater = async () => {
    const { beforeAnswer } = state;
    state.beforeAnswer = () => {};
    await Promise.resolve();
    beforeAnswer();
  };
  const server: UnsentServer = {
    subscribe: (listener) => {
      listeners.add(listener);
      listener(state.unsent);
      return () => listeners.delete(listener);
    },
    save: async ({ text, attachments, writer, revision }) => {
      state.saves += 1;
      await answerLater();
      if (state.isRefusing) return "failed";
      state.savedFiles = attachments.map(({ id }) => id);
      return revision === (state.unsent?.revision ?? 0) ? write(text, writer) : "changed";
    },
    open: async () => {
      const { unsent, text } = state;
      await answerLater();
      return unsent && { unsent, text, attachments: [], storedIds: [] };
    },
    restore: async ({ text }, { canReplace }) => {
      if (!canReplace()) return { error: "Changed meanwhile." };
      store().setPrompt(draftTarget, text);
      return { error: null, prompt: text, promptBefore: "", files: new Map() };
    },
  };
  return {
    state,
    write,
    key: composerTargetKey(draftTarget),
    box: () => store().getComposerDraft(draftTarget)?.prompt ?? "",
    type: (text: string) => store().setPrompt(draftTarget, text),
    send: () => store().clearComposerContent(draftTarget),
    addPicture: (attachmentId: string, content: string) => {
      const file = new File([content], "shot.png", { type: "image/png" });
      const image = {
        type: "image" as const,
        id: `picture-${count}`,
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        previewUrl: "",
        file,
      };
      store().addImages(draftTarget, [image]);
      adoptAttachmentUpload({ environmentId, image, draftTarget, attachmentId });
      return image;
    },
    editPicture: (image: ComposerImageAttachment, attachmentId: string, content: string) => {
      const file = new File([content], "shot.png", { type: "image/png" });
      store().replaceImageFile(draftTarget, image.id, file);
      adoptAttachmentUpload({ environmentId, image, draftTarget, attachmentId });
    },
    show: (start = startUnsentSync) => {
      const onOffer = vi.fn<(since: string | null) => void>();
      const shown = start(
        { environmentId, threadId, draftTarget },
        {
          server,
          isUnfinished: () => state.isUnfinished,
          isBoxTaken: () => false,
          onBoxReplaced: () => {},
          onOffer,
        },
      );
      return { ...shown, onOffer };
    },
  };
}
const later = () => vi.advanceTimersByTimeAsync(5_000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("saves a pause in typing and follows another computer", async () => {
  const session = makeSession();
  const shown = session.show();
  session.type("Half a sentence");
  await later();
  expect(session.state.text).toBe("Half a sentence");
  session.write("A whole sentence.");
  await later();
  expect(session.box()).toBe("A whole sentence.");
  session.write("");
  await later();
  expect(session.box()).toBe("");
  shown.stop();
});

it("does not save the box of an older browser tab over newer text", async () => {
  const session = makeSession();
  session.write("Typed in the newer tab");
  session.type("An older text");
  writeLocalStorageValue(
    STORAGE_KEY,
    () => ({ [session.key]: { revision: 1, content: "what the newer tab holds" } }),
    {},
    Stored,
  );
  const { onOffer, stop } = session.show();
  await later();
  expect(session.state.text).toBe("Typed in the newer tab");
  expect(session.box()).toBe("An older text");
  expect(onOffer).toHaveBeenLastCalledWith(updatedAt);
  stop();
});

it("leaves nothing on the server of a message sent during its first save", async () => {
  const session = makeSession();
  const shown = session.show();
  session.type("A message");
  session.state.beforeAnswer = () => {
    session.send();
    shown.stop();
  };
  await later();
  expect(session.state.unsent).toMatchObject({ revision: 2, isEmpty: true });
});

it("does not bring back a sent message when the app closed before the server heard of it", async () => {
  const session = makeSession();
  const before = session.show();
  session.type("A message");
  await later();
  session.state.isRefusing = true;
  session.send();
  await later();
  before.stop();
  await later();
  session.state.isRefusing = false;
  const stored = readLocalStorageValue(STORAGE_KEY, {}, Stored);
  vi.resetModules();
  const storage = await import("../../hooks/useLocalStorage");
  storage.writeLocalStorageValue(STORAGE_KEY, () => stored, {}, Stored);
  const restarted = await import("./unsentSync");
  const shown = session.show(restarted.startUnsentSync);
  await later();
  expect(session.box()).toBe("");
  expect(session.state.unsent).toMatchObject({ revision: 2, isEmpty: true });
  shown.stop();
});

it("sends an edited picture, and an unchanged one only once", async () => {
  const session = makeSession();
  const shown = session.show();
  const picture = session.addPicture("upload-1", "first");
  await later();
  session.type("Look");
  await later();
  expect(session.state.savedFiles).toEqual(["upload-1"]);
  session.editPicture(picture, "upload-2", "other");
  await later();
  expect(session.state.savedFiles).toEqual(["upload-2"]);
  shown.stop();
});

it("stops trying after a while", async () => {
  const session = makeSession();
  const shown = session.show();
  session.state.isRefusing = true;
  session.type("Refused");
  await vi.advanceTimersByTimeAsync(3_600_000);
  expect(session.state.saves).toBe(6);
  session.type("Refused again");
  await later();
  expect(session.state.saves).toBe(7);
  shown.stop();
});

it("shows the newest text after the session was left and opened again during a fetch", async () => {
  const session = makeSession();
  const first = session.show();
  let second: ReturnType<typeof session.show> | undefined;
  session.state.beforeAnswer = () => {
    first.stop();
    session.write("Newer");
    second = session.show();
  };
  session.write("Older");
  await later();
  expect(session.box()).toBe("Newer");
  second?.stop();
});

it("does not replace a key that waits beside an empty box", async () => {
  const session = makeSession();
  const shown = session.show();
  session.state.isUnfinished = true;
  session.write("From elsewhere");
  await later();
  expect(session.box()).toBe("");
  expect(shown.onOffer).toHaveBeenLastCalledWith(updatedAt);
  session.state.isUnfinished = false;
  await shown.sync();
  expect(session.box()).toBe("From elsewhere");
  shown.stop();
});

it("never saves a text that names a key", async () => {
  const session = makeSession();
  const shown = session.show();
  session.type(`Use ghp\\_9${"aBCd5".repeat(7)} here`);
  await later();
  expect(session.state.unsent).toBeNull();
  shown.stop();
});
