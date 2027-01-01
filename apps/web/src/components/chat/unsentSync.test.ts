import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { SessionUnsent } from "@t3tools/contracts/sessionDrafts";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  type ComposerImageAttachment,
  composerTargetKey,
  partializeComposerDraftStoreState,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { adoptAttachmentUpload } from "../../lib/attachmentUploadQueue";
import { readComposerImageBytes } from "./composerAttachmentFiles";
import { type OtherUnsent, startUnsentSync, type UnsentServer } from "./unsentSync";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import { joinUnsentTexts } from "@t3tools/shared/unsentTexts";

const updatedAt = "2026-01-01T00:00:00.000Z";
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
    hasUnsavedWords: false,
    isOpenFailing: false,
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
      if (state.isOpenFailing) return null;
      return unsent && { unsent, text, attachments: [], storedIds: [] };
    },
    restore: async ({ text }, { canReplace, joinedFiles }) => {
      if (!canReplace()) return { error: "Changed meanwhile." };
      const own = store().getComposerDraft(draftTarget)?.prompt ?? "";
      store().setPrompt(draftTarget, joinedFiles ? joinUnsentTexts(own, text) : text);
      return { error: null, prompt: text, promptBefore: "", files: new Map() };
    },
  };
  return {
    state,
    write,
    key: composerTargetKey(draftTarget),
    box: () => store().getComposerDraft(draftTarget)?.prompt ?? "",
    type: (text: string) => store().setPrompt(draftTarget, text),
    setSynced: (content: string) =>
      store().setSyncedUnsent(draftTarget, { revision: state.unsent?.revision ?? 0, content }),
    send: (options?: { readonly keepSavedUntil: Promise<unknown> }) =>
      store().clearComposerContent(draftTarget, options),
    addComment: (text: string, diff: string) =>
      store().addReviewComment(draftTarget, {
        id: "comment",
        sectionId: "file",
        sectionTitle: "File comment",
        filePath: "notes.txt",
        startIndex: 0,
        endIndex: 0,
        rangeLabel: "L1",
        text,
        diff,
      }),
    addPicture: (
      attachmentId: string,
      content: string,
      source?: ComposerImageAttachment["source"],
    ) => {
      const file = new File([content], "shot.png", { type: "image/png" });
      const image = {
        type: "image" as const,
        id: `picture-${count}`,
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        previewUrl: "",
        file,
        ...(source && { source }),
      };
      store().addImages(draftTarget, [image]);
      adoptAttachmentUpload({ environmentId, image, draftTarget, attachmentId });
      return image;
    },
    editPicture: async (image: ComposerImageAttachment, attachmentId: string, content: string) => {
      const file = new File([content], "shot.png", { type: "image/png" });
      await readComposerImageBytes(file);
      store().replaceImageFile(draftTarget, image.id, file);
      adoptAttachmentUpload({ environmentId, image, draftTarget, attachmentId });
    },
    show: (start = startUnsentSync) => {
      const onOffer = vi.fn<(other: OtherUnsent | null) => void>();
      const shown = start(
        { environmentId, threadId, draftTarget },
        {
          server,
          isUnfinished: () => state.isUnfinished,
          isBoxTaken: () => false,
          hasUnsavedWords: () => state.hasUnsavedWords,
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

it("asks about a newer text when only the comment on a citation was changed here", async () => {
  const session = makeSession();
  const shown = session.show();
  session.type("Look at ");
  session.addComment("", "the words");
  await later();
  const { saves } = session.state;
  session.addComment("Is this still true?", "the words");
  session.write("From elsewhere");
  await later();
  expect(session.box()).toContain("notes.txt");
  expect(shown.onOffer).toHaveBeenLastCalledWith(
    expect.objectContaining({ content: { text: "From elsewhere", files: [] } }),
  );
  await shown.keepMine();
  expect(session.state.saves).toBe(saves + 1);
  shown.stop();
});

it.each([
  ["an unchanged box", "Is this still true?", false],
  ["a comment changed after the update", "Is it?", true],
])("after the update to a fuller key, %s stays what it is", async (_, comment, isKept) => {
  const session = makeSession();
  session.type("Look at ");
  session.addComment("Is this still true?", "the words");
  session.write("Look at the words");
  // What 0.1.18-rev.17 stored for this box: the ids of the comments, without their text.
  session.setSynced("fbdc9babf785fe089e315687c896fd68");
  const shown = session.show();
  session.addComment(comment, "the words");
  session.write("");
  await later();
  expect(session.box() !== "").toBe(isKept);
  shown.stop();
});

it("does not write the box of an older browser tab over newer text", async () => {
  const session = makeSession();
  // Both tabs opened with this text, and only the other one had the session on screen since.
  session.type("Half a sentence");
  const shown = session.show();
  await later();
  shown.stop();
  session.write("A whole sentence");
  session.write("");
  const again = session.show();
  await later();
  expect(session.box()).toBe("");
  expect(session.state.unsent).toMatchObject({ revision: 3, isEmpty: true });
  again.stop();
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

it("does not bring back a text that was deleted without the server", async () => {
  const session = makeSession();
  const before = session.show();
  session.type("A message");
  await later();
  before.stop();
  session.send();
  const reloaded = partializeComposerDraftStoreState(useComposerDraftStore.getState());
  expect(reloaded.draftsByThreadKey[session.key]?.synced).toMatchObject({ revision: 1 });
  const after = session.show();
  await later();
  expect(session.box()).toBe("");
  expect(session.state.unsent).toMatchObject({ revision: 2, isEmpty: true });
  expect(useComposerDraftStore.getState().draftsByThreadKey[session.key]).toBeUndefined();
  after.stop();
});

it("deletes on the server what was deleted while its save was on its way", async () => {
  const session = makeSession();
  const shown = session.show();
  session.type("Typed");
  await later();
  session.type("Typed on");
  session.state.beforeAnswer = () => {
    session.send();
    shown.stop();
    session.state.isRefusing = true;
  };
  await later();
  session.state.isRefusing = false;
  const again = session.show();
  await later();
  expect(session.box()).toBe("");
  expect(session.state.unsent?.isEmpty).toBe(true);
  again.stop();
});

it("keeps a key on this computer, also one in quotes", async () => {
  const session = makeSession();
  const shown = session.show();
  session.type(
    'curl -H "Authorization: Bearer ghp_KEYBODY"'.replace(
      "KEYBODY",
      "aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0dF3gHJ",
    ),
  );
  await later();
  expect(session.state.saves).toBe(0);
  shown.stop();
});

it("keeps a failed message for its box, and empties the server only after the send", async () => {
  const session = makeSession();
  const shown = session.show();
  session.type("A message");
  await later();
  let fail = () => {};
  const sending = new Promise<void>((resolve) => (fail = resolve));
  session.send({ keepSavedUntil: sending });
  await later();
  expect(session.state.text).toBe("A message");
  fail();
  session.type("A message");
  await later();
  expect(session.state.unsent).toMatchObject({ revision: 1 });
  session.send();
  await later();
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
  await session.editPicture(picture, "upload-2", "other");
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
  expect(shown.onOffer).toHaveBeenLastCalledWith({ since: updatedAt, content: null });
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

it.each(["the comment", "the lines", "a quote", "an address", "a sentence", "a screenshot"])(
  "keeps a text on this computer that has a key in %s",
  async (place) => {
    const key = `ghp_9${"aBCd5".repeat(7)}`;
    const session = makeSession();
    const shown = session.show();
    if (place === "the comment") session.addComment(`Remove\n${key}`, "");
    if (place === "the lines") session.addComment("Remove this", `+one\n+${key}`);
    if (place === "a sentence") session.type(`It is ${key}.`);
    if (place === "a screenshot") {
      session.addPicture("upload-1", "first", {
        kind: "snap-shot",
        capturedAt: updatedAt,
        appName: "Editor",
        windowTitle: "Notes",
        accessibleText: `Token: ${key}`,
      });
    }
    if (place === "an address") session.type(`See https://example.com/?token=${key}&page=2`);
    if (place === "a quote") {
      session.type(
        serializeAssistantCitation({
          version: 1,
          environmentId: EnvironmentId.make("machine"),
          threadId: ThreadId.make("other"),
          messageId: MessageId.make("answer"),
          text: "Set the token",
          start: 0,
          end: 13,
          prefix: "",
          suffix: "",
          comment: `Like ${key} here`,
        }),
      );
    }
    await later();
    expect(session.state.saves).toBe(0);
    shown.stop();
  },
);

it("waits with another text while words stand in an open window", async () => {
  const session = makeSession();
  const shown = session.show();
  session.type("One");
  await later();
  session.state.beforeAnswer = () => (session.state.hasUnsavedWords = true);
  session.write("Two");
  await later();
  session.write("Three");
  await later();
  expect(session.box()).toBe("One");
  expect(shown.onOffer).toHaveBeenLastCalledWith(null);
  session.state.hasUnsavedWords = false;
  await later();
  expect(session.box()).toBe("Three");
  shown.stop();
});

it("shows a newer text before the one here replaces it", async () => {
  const session = makeSession();
  const shown = session.show();
  session.type("Mine");
  session.write("Theirs");
  await later();
  session.write("Theirs, longer");
  void shown.keepMine();
  await later();
  expect(session.state.text).toBe("Theirs, longer");
  expect(shown.onOffer).toHaveBeenLastCalledWith({
    since: updatedAt,
    content: { text: "Theirs, longer", files: [] },
  });
  session.state.isUnfinished = true;
  session.write("Theirs, not read yet");
  await later();
  expect(shown.onOffer).toHaveBeenLastCalledWith({ since: updatedAt, content: null });
  void shown.keepMine();
  session.state.isUnfinished = false;
  await later();
  await shown.sync();
  expect(session.state.text).toBe("Theirs, not read yet");
  void shown.keepMine();
  await later();
  expect(session.state.text).toBe("Mine");
  shown.stop();
});

it("fetches the other text again after a failure", async () => {
  const session = makeSession();
  const shown = session.show();
  session.type("Mine");
  session.write("Theirs");
  await later();
  session.state.isOpenFailing = true;
  session.write("Theirs, longer");
  await later();
  expect(shown.onOffer).toHaveBeenLastCalledWith({ since: updatedAt, content: null });
  session.state.isOpenFailing = false;
  await vi.advanceTimersByTimeAsync(60_000);
  expect(shown.onOffer).toHaveBeenLastCalledWith({
    since: updatedAt,
    content: { text: "Theirs, longer", files: [] },
  });
  shown.stop();
});

it("puts two texts together for all computers", async () => {
  const session = makeSession();
  const shown = session.show();
  session.type("Make the list shorter.");
  await later();
  session.type("Make the list shorter. Keep the dates.");
  session.write("Make the list shorter. Drop the icons.");
  await later();
  expect(session.box()).toBe("Make the list shorter. Keep the dates.");
  expect(shown.onOffer).toHaveBeenLastCalledWith({
    since: updatedAt,
    content: { text: "Make the list shorter. Drop the icons.", files: [] },
  });
  expect(await shown.useBoth()).toBe(true);
  await later();
  expect(session.box()).toBe("Make the list shorter. Keep the dates.\n\nDrop the icons.");
  expect(session.state.text).toBe(session.box());
  expect(shown.onOffer).toHaveBeenLastCalledWith(null);
  shown.stop();
});
