import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import { SessionDraftId } from "@t3tools/contracts/sessionDrafts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { createPendingAttachmentId } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as SessionDraftService from "./SessionDraftService.ts";
import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { makeThread, threadCreatedEvent } from "../../testkit/PersistenceFixtures.ts";

const makeLayer = () => {
  const layerBase = McpToolkitSupport.makeMcpTestBaseLayer({ prefix: "t3-session-drafts-" });
  return DocumentText.layer.pipe(Layer.provideMerge(layerBase));
};

/** A server start on the same database and folders. */
const onServer = <A, E, R>(use: Effect.Effect<A, E, R>) =>
  use.pipe(Effect.provide(Layer.fresh(SessionDraftService.layer)), Effect.scoped);

const createThread = Effect.fn(function* (name: string) {
  const threadId = ThreadId.make(`thread:${name}`);
  const now = yield* DateTime.now;
  const sink = yield* EventSink.EventSinkV2;
  yield* sink.write({
    events: [threadCreatedEvent(`event:${name}`, makeThread(threadId, now), now)],
  });
  return threadId;
});

const upload = Effect.fn(function* (name: string) {
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const id = ChatAttachmentId.make(createPendingAttachmentId("txt"));
  yield* fileSystem.writeFileString(path.join(attachmentsDir, `${id}.txt`), "hello");
  return { type: "file" as const, id, name, mimeType: "text/plain", sizeBytes: 5 };
});

const listOf = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const drafts = yield* SessionDraftService.SessionDraftService;
    return Option.getOrThrow(yield* drafts.subscribe(threadId).pipe(Stream.runHead)).drafts;
  });

it.effect("keeps a draft's files apart from the uploads until it is opened or removed", () =>
  Effect.gen(function* () {
    const { attachmentsDir, stateDir } = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const threadId = yield* createThread("files");
    const id = SessionDraftId.make("draft-files");
    const file = yield* upload("notes.txt");
    const input = {
      threadId,
      id,
      text: "\nCheck this\nlater",
      attachments: [file],
      context: {
        version: 1 as const,
        records: [
          {
            version: 1 as const,
            contextId: ComposerContextId.make("context-1"),
            label: "notes.txt",
            kind: "file" as const,
            attachmentId: file.id,
            name: file.name,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
          },
        ],
      },
      sendAt: null,
    };

    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        const saved = yield* drafts.save(input);
        assert.strictEqual(saved.preview, "Check this");
        assert.strictEqual(saved.fileCount, 1);
        assert.deepStrictEqual(yield* fileSystem.readDirectory(attachmentsDir), []);
        // The answer was lost on the way, so the app saves again.
        assert.deepStrictEqual(yield* drafts.save(input), saved);
        assert.lengthOf(yield* listOf(threadId), 1);
      }),
    );

    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        const opened = yield* drafts.open({ threadId, id });
        assert.strictEqual(opened.text, input.text);
        const fresh = opened.attachments[0]!;
        assert.notStrictEqual(fresh.id, file.id);
        assert.strictEqual(
          yield* fileSystem.readFileString(path.join(attachmentsDir, `${fresh.id}.txt`)),
          "hello",
        );
        assert.deepInclude(opened.context?.records[0], { attachmentId: fresh.id });

        const seen = { threadId, id, revision: opened.draft.revision };
        yield* drafts.remove(seen);
        assert.deepStrictEqual(yield* listOf(threadId), []);
        assert.isFalse(yield* fileSystem.exists(path.join(stateDir, "drafts", id)));
        assert.strictEqual((yield* drafts.remove(seen).pipe(Effect.flip)).reason, "changed");
      }),
    );
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("starts by removing what belongs to no session or no draft", () =>
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const sql = yield* SqlClient.SqlClient;
    const threadId = yield* createThread("kept");
    const deletedThreadId = ThreadId.make("thread:deleted-by-an-older-version");
    const draft = { threadId, text: "Later", sendAt: null };
    const kept = SessionDraftId.make("kept");
    const orphan = SessionDraftId.make("orphan");
    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        yield* drafts.save({ ...draft, id: kept, attachments: [yield* upload("a.txt")] });
        yield* drafts.save({ ...draft, id: orphan, attachments: [yield* upload("b.txt")] });
      }),
    );
    yield* sql`UPDATE session_drafts SET thread_id = ${deletedThreadId} WHERE draft_id = ${orphan}`;
    yield* fileSystem.makeDirectory(path.join(stateDir, "drafts", "unfinished-save"));

    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        yield* drafts.subscribe(deletedThreadId).pipe(
          Stream.takeUntil((list) => list.drafts.length === 0),
          Stream.runDrain,
        );
        assert.lengthOf(yield* listOf(threadId), 1);
      }),
    );
    assert.deepStrictEqual(yield* fileSystem.readDirectory(path.join(stateDir, "drafts")), [kept]);
  }).pipe(Effect.provide(makeLayer())),
);
