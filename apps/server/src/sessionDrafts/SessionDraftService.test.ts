import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import type { OrchestrationV2ThreadHandoff } from "@t3tools/contracts/orchestrationV2";
import { SessionDraftId, type SessionDraft } from "@t3tools/contracts/sessionDrafts";
import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "@t3tools/shared/composerContextReferences";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { createPendingAttachmentId } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as SessionDraftService from "./SessionDraftService.ts";
import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import {
  makeRun,
  makeThread,
  runEvent,
  TEST_MODEL_SELECTION,
  TEST_PROVIDER_DRIVER,
  TEST_PROVIDER_INSTANCE_ID,
  threadCreatedEvent,
} from "../../testkit/PersistenceFixtures.ts";

const makeLayer = () => {
  const layerBase = McpToolkitSupport.makeMcpTestBaseLayer({
    prefix: "t3-session-drafts-",
    adapterRegistry: ProviderAdapterRegistry.layerSingle(
      McpToolkitSupport.makeScriptedProviderAdapter({
        instanceId: TEST_PROVIDER_INSTANCE_ID,
        driver: TEST_PROVIDER_DRIVER,
        model: TEST_MODEL_SELECTION.model,
        cwd: process.cwd(),
        capabilities: CodexProviderCapabilities,
        turns: [],
      }),
    ),
  });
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

const untilList = (threadId: ThreadId, ready: (drafts: ReadonlyArray<SessionDraft>) => boolean) =>
  Effect.gen(function* () {
    const drafts = yield* SessionDraftService.SessionDraftService;
    const list = yield* drafts.subscribe(threadId).pipe(
      Stream.filter((result) => ready(result.drafts)),
      Stream.runHead,
    );
    return Option.getOrThrow(list).drafts;
  });

const inHours = (hours: number) =>
  Effect.map(DateTime.now, (now) => DateTime.formatIso(DateTime.add(now, { hours })));

const sentOf = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    const { messages, runs } = yield* threads.getThreadRecords(threadId, ["messages", "runs"]);
    return { texts: messages.map((message) => message.text), messages, runs };
  });

const person = { managesProviders: true };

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

it.effect("sends each due draft once in a turn of its own, also when the server was off", () =>
  Effect.gen(function* () {
    const threadId = yield* createThread("due");
    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        const draft = { threadId, attachments: [] };
        yield* drafts.save({
          ...draft,
          id: SessionDraftId.make("second"),
          text: "Second",
          sendAt: yield* inHours(2),
        });
        yield* drafts.save({
          ...draft,
          id: SessionDraftId.make("first"),
          text: "",
          attachments: [yield* upload("notes.txt")],
          sendAt: yield* inHours(1),
        });
        yield* drafts.save({
          ...draft,
          id: SessionDraftId.make("untimed"),
          text: "Untimed",
          sendAt: null,
        });
      }),
    );
    yield* TestClock.adjust("3 hours");
    assert.deepStrictEqual((yield* sentOf(threadId)).texts, []);

    yield* onServer(untilList(threadId, (drafts) => drafts.length === 1));
    const { messages, runs, texts } = yield* sentOf(threadId);
    assert.deepStrictEqual(texts, [ATTACHMENT_ONLY_BOOTSTRAP_PROMPT, "Second"]);
    assert.deepStrictEqual(
      messages[0]?.attachments.map((attachment) => attachment.name),
      ["notes.txt"],
    );
    assert.lengthOf(runs, 2);
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("names who opened a draft last until it is changed", () =>
  Effect.gen(function* () {
    const threadId = yield* createThread("claims");
    const id = SessionDraftId.make("claims");
    const sendAt = yield* inHours(1);
    const last = yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        const change = (revision: number, time: string | null, claim?: string) =>
          drafts.setTime(
            { threadId, id, revision, sendAt: time, ...(claim ? { claim } : {}) },
            person,
          );
        const claimOf = Effect.map(drafts.open({ threadId, id }), ({ claim }) => claim);
        const saved = yield* drafts.save({ threadId, id, text: "Mine", attachments: [], sendAt });
        const first = yield* change(saved.revision, null, "first");
        assert.strictEqual(yield* claimOf, "first");
        const second = yield* change(first.revision, null, "second");
        assert.strictEqual(yield* claimOf, "second");
        const byHand = yield* change(second.revision, null);
        assert.isUndefined(yield* claimOf);
        yield* change(byHand.revision, null, "third");
        return yield* claimOf;
      }),
    );
    assert.strictEqual(last, "third");
    // Only the memory of this server start knows it.
    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        assert.isUndefined((yield* drafts.open({ threadId, id })).claim);
      }),
    );
  }).pipe(Effect.provide(makeLayer())),
);

it.effect.each(["sent", "removed", "deleted with its session"])(
  "forgets who opened a draft that was %s",
  (how) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const threadId = yield* createThread("gone");
      const draft = { threadId, id: SessionDraftId.make("gone") };
      yield* onServer(
        Effect.gen(function* () {
          const drafts = yield* SessionDraftService.SessionDraftService;
          const input = { ...draft, text: "Mine", attachments: [], sendAt: null };
          const saved = yield* drafts.save(input);
          const { revision, claim } = yield* drafts.setTime(
            { ...draft, revision: saved.revision, sendAt: null, claim: "first" },
            person,
          );
          assert.strictEqual(claim, "first");
          if (how === "sent") yield* drafts.sendNow({ ...draft, revision }, person);
          else if (how === "removed") yield* drafts.remove({ ...draft, revision });
          else yield* drafts.deleteForThread(threadId);
          // A save repeated after a lost answer brings the same id back.
          yield* drafts.save(input);
          yield* sql`UPDATE session_drafts SET revision = ${revision}`;
          assert.isUndefined((yield* drafts.open(draft)).claim);
        }),
      );
    }).pipe(Effect.provide(makeLayer())),
);

it.effect("does not send twice when the server stops between sending and deleting", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const threadId = yield* createThread("crash");
    const id = SessionDraftId.make("crash");
    // The delete never lands, as when the server stops right after the message is in.
    yield* sql`
      CREATE TRIGGER stop_before_delete BEFORE DELETE ON session_drafts
      BEGIN SELECT RAISE(ABORT, 'stopped'); END
    `;
    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        const { revision } = yield* drafts.save({
          threadId,
          id,
          text: "Only once",
          attachments: [yield* upload("notes.txt")],
          sendAt: null,
        });
        yield* drafts.sendNow({ threadId, id, revision }, person).pipe(Effect.flip);
      }),
    );
    assert.deepStrictEqual((yield* sentOf(threadId)).texts, ["Only once"]);

    yield* sql`DROP TRIGGER stop_before_delete`;
    yield* onServer(untilList(threadId, (drafts) => drafts.length === 0));
    const { runs, texts } = yield* sentOf(threadId);
    assert.deepStrictEqual(texts, ["Only once"]);
    assert.lengthOf(runs, 1);
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("leaves a paused queue paused at its time, and releases it when sent by hand", () =>
  Effect.gen(function* () {
    const sink = yield* EventSink.EventSinkV2;
    const threadId = yield* createThread("paused");
    const now = yield* DateTime.now;
    const pausedRunId = RunId.make("run:paused");
    const paused = makeRun(threadId, pausedRunId, now, { status: "queued", queueHeld: true });
    yield* sink.write({ events: [runEvent("event:paused-run", "run.created", paused)] });
    const isPaused = Effect.map(
      sentOf(threadId),
      ({ runs }) => runs.find((run) => run.id === pausedRunId)?.queueHeld === true,
    );
    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        const draft = { threadId, attachments: [] };
        yield* drafts.save({
          ...draft,
          id: SessionDraftId.make("timed"),
          text: "At its time",
          sendAt: yield* inHours(1),
        });
        yield* TestClock.adjust("61 minutes");
        yield* untilList(threadId, (list) => list.length === 0);
        assert.include((yield* sentOf(threadId)).texts, "At its time");
        assert.isTrue(yield* isPaused);

        const id = SessionDraftId.make("by-hand");
        const { revision } = yield* drafts.save({ ...draft, id, text: "By hand", sendAt: null });
        yield* drafts.sendNow({ threadId, id, revision }, person);
        assert.isFalse(yield* isPaused);
      }),
    );
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("keeps a refused draft without its time, and can send it later", () =>
  Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    const threadId = yield* createThread("refused");
    const id = SessionDraftId.make("refused");
    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        const saved = yield* drafts.save({
          threadId,
          id,
          text: "Later",
          attachments: [],
          sendAt: yield* inHours(1),
        });
        yield* threads.dispatch({
          type: "thread.archive",
          commandId: CommandId.make("archive"),
          threadId,
        });
        yield* TestClock.adjust("61 minutes");
        const [refused] = yield* untilList(threadId, ([draft]) => draft?.error != null);
        assert.deepInclude(refused, {
          sendAt: null,
          isSending: false,
          error: "The session is archived.",
        });
        yield* threads.dispatch({
          type: "thread.unarchive",
          commandId: CommandId.make("unarchive"),
          threadId,
        });

        // Another computer still shows the draft as it was saved.
        const stale = { threadId, id, revision: saved.revision };
        const changed = { reason: "changed" as const };
        assert.deepInclude(
          yield* drafts.setTime({ ...stale, sendAt: null }, person).pipe(Effect.flip),
          changed,
        );
        assert.deepInclude(yield* drafts.sendNow(stale, person).pipe(Effect.flip), changed);
        assert.deepInclude(yield* drafts.remove(stale).pipe(Effect.flip), changed);

        const move = (expected: "departing" | null, handoff: OrchestrationV2ThreadHandoff | null) =>
          threads.dispatch({
            type: "thread.handoff.update",
            commandId: CommandId.make(`move:${handoff?.state}`),
            threadId,
            expected,
            handoff,
          });
        yield* move(null, {
          state: "departing",
          handoffId: "handoff",
          environmentId: EnvironmentId.make("environment-elsewhere"),
          label: "Elsewhere",
        });
        yield* drafts.sendNow({ ...stale, revision: refused!.revision }, person).pipe(Effect.flip);
        yield* move("departing", null);
        // The refusal is on record under its id, so this try needs another.
        const [again] = yield* listOf(threadId);
        yield* drafts.sendNow({ ...stale, revision: again!.revision }, person);
        assert.deepStrictEqual((yield* sentOf(threadId)).texts, ["Later"]);
      }),
    );
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("keeps unsent text for the other computers and refuses a box that is behind", () =>
  Effect.gen(function* () {
    const { attachmentsDir, stateDir } = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const threadId = yield* createThread("unsent");
    const [first, second] = [yield* upload("one.txt"), yield* upload("two.txt")];
    const keptFiles = Effect.gen(function* () {
      const folder = path.join(stateDir, "drafts");
      const [kept] = yield* fileSystem.readDirectory(folder);
      return kept === undefined ? [] : yield* fileSystem.readDirectory(path.join(folder, kept));
    });
    const save = { threadId, writer: "laptop", attachments: [] };

    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        assert.isUndefined(
          Option.getOrThrow(yield* drafts.subscribe(threadId).pipe(Stream.runHead)).unsent,
        );
        const files = { ...save, attachments: [first, second] };
        yield* drafts.saveUnsent({ ...files, revision: 0, text: "Half a" });
        // The box keeps its uploads, and the next pause sends only the text.
        assert.isTrue(yield* fileSystem.exists(path.join(attachmentsDir, `${first.id}.txt`)));
        yield* fileSystem.remove(path.join(attachmentsDir, `${second.id}.txt`));
        yield* drafts.saveUnsent({ ...files, revision: 1, text: "Half a sentence" });
        const behind = yield* drafts
          .saveUnsent({ ...save, writer: "desktop", revision: 1, text: "Other" })
          .pipe(Effect.flip);
        assert.strictEqual(behind.reason, "changed");
      }),
    );
    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        const { unsent, storedIds, text, attachments } = yield* drafts.openUnsent({ threadId });
        assert.deepInclude(unsent, { revision: 2, writer: "laptop", isEmpty: false });
        assert.strictEqual(text, "Half a sentence");
        assert.deepStrictEqual(
          attachments.map(({ name }) => name),
          ["one.txt", "two.txt"],
        );
        assert.notInclude(
          attachments.map(({ id }) => id),
          first.id,
        );
        // Another computer sends its change without sending the unchanged file again.
        assert.deepStrictEqual(storedIds, [first.id, second.id]);
        yield* fileSystem.remove(path.join(attachmentsDir, `${first.id}.txt`));
        yield* drafts.saveUnsent({ ...save, revision: 2, text: "One", attachments: [first] });
        assert.deepStrictEqual(yield* keptFiles, [`${first.id}.txt`]);
        const emptied = yield* drafts.saveUnsent({ ...save, revision: 3, text: "" });
        assert.deepInclude(emptied, { revision: 4, isEmpty: true });
        assert.deepStrictEqual(yield* keptFiles, []);
        yield* drafts.saveUnsent({ ...save, revision: 4, text: "Again" });
        yield* drafts.deleteForThread(threadId);
        assert.isUndefined(
          Option.getOrThrow(yield* drafts.subscribe(threadId).pipe(Stream.runHead)).unsent,
        );
      }),
    );
  }).pipe(Effect.provide(makeLayer())),
);

it.effect("keeps a session's pinned messages in the order of the chat until it is deleted", () =>
  Effect.gen(function* () {
    const threadId = yield* createThread("pins");
    const other = yield* createThread("other");
    const pin = (id: string, minute: number) => ({
      messageId: MessageId.make(id),
      isOwn: true,
      preview: id,
      sentAt: `2026-01-01T00:0${minute}:00.000Z`,
    });
    const pinsOf = (id: ThreadId) =>
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        const { pins = [] } = Option.getOrThrow(yield* drafts.subscribe(id).pipe(Stream.runHead));
        return pins.map(({ preview }) => preview);
      });
    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        for (const [id, minute] of [
          ["later", 2],
          ["first", 1],
          ["later", 2],
        ] as const) {
          yield* drafts.setPin({ threadId, pin: pin(id, minute), isPinned: true });
        }
        yield* drafts.setPin({ threadId: other, pin: pin("later", 2), isPinned: true });
        yield* drafts.setPin({ threadId: other, pin: pin("later", 2), isPinned: false });
      }),
    );
    yield* onServer(
      Effect.gen(function* () {
        const drafts = yield* SessionDraftService.SessionDraftService;
        assert.deepStrictEqual(yield* pinsOf(threadId), ["first", "later"]);
        assert.deepStrictEqual(yield* pinsOf(other), []);
        yield* drafts.deleteForThread(threadId);
        assert.deepStrictEqual(yield* pinsOf(threadId), []);
      }),
    );
  }).pipe(Effect.provide(makeLayer())),
);
