import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2AppThread } from "@t3tools/contracts/orchestrationV2";
import {
  SESSION_UPDATE_VERSIONS_MAX,
  type SessionUpdateRow,
  type SessionUpdatesEvent,
} from "@t3tools/contracts/sessionUpdates";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { makeThread, threadCreatedEvent } from "../../testkit/PersistenceFixtures.ts";
import * as SessionUpdateService from "./SessionUpdateService.ts";

const layer = SessionUpdateService.layer.pipe(
  Layer.provideMerge(McpToolkitSupport.makeMcpTestBaseLayer({ prefix: "t3-session-updates-" })),
);

const createThread = Effect.fn(function* (
  name: string,
  lineage: Partial<OrchestrationV2AppThread["lineage"]> = {},
) {
  const threadId = ThreadId.make(`thread:${name}`);
  const now = yield* DateTime.now;
  const sink = yield* EventSink.EventSinkV2;
  const thread = makeThread(threadId, now);
  yield* sink.write({
    events: [
      threadCreatedEvent(
        `event:${name}`,
        { ...thread, lineage: { ...thread.lineage, ...lineage } },
        now,
      ),
    ],
  });
  return threadId;
});

const rowsOf = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const updates = yield* SessionUpdateService.SessionUpdateService;
    const event = Option.getOrThrow(yield* Stream.runHead(updates.subscribe));
    assert.strictEqual(event.type, "snapshot");
    return event.type === "snapshot"
      ? (event.sessions.find((session) => session.threadId === threadId)?.pages ?? [])
      : [];
  });

const page = (name: string, texts: Record<string, string>) => ({
  page: name,
  title: `What about ${name}?`,
  sections: Object.entries(texts).map(([heading, text]) => ({ heading, text })),
});

it.effect("marks what the owner has not seen, and keeps the versions a change replaced", () =>
  Effect.gen(function* () {
    const updates = yield* SessionUpdateService.SessionUpdateService;
    const threadId = yield* createThread("marks");
    const { id } = yield* updates.write(threadId, page("Start time", { Answer: "4 s", Why: "x" }));
    assert.strictEqual((yield* rowsOf(threadId))[0]?.mark, "new");

    const first = yield* updates.open({ threadId, id });
    assert.strictEqual(first.mark, "new");
    assert.strictEqual((yield* rowsOf(threadId))[0]?.mark, null);
    const firstTime = first.sections[0]!.updatedAt;

    yield* TestClock.adjust("1 hour");
    const written = yield* updates.write(threadId, {
      page: "start  Time",
      sections: [
        { heading: "answer", text: "3 s" },
        { heading: "Why", text: "x" },
        { heading: "Next", text: "Cache" },
      ],
    });
    assert.strictEqual(written.id, id);
    assert.deepStrictEqual(written.sections, [
      { heading: "answer", mark: "changed" },
      { heading: "Next", mark: "new" },
    ]);
    const [row] = yield* rowsOf(threadId);
    assert.strictEqual(row?.mark, "changed");
    const outlineOf = (row: SessionUpdateRow | undefined) =>
      row?.outline?.map(({ heading, mark }) => [heading, mark]);
    assert.deepStrictEqual(outlineOf(row), [
      ["answer", "changed"],
      ["Why", null],
      ["Next", "new"],
    ]);
    assert.strictEqual(row?.outline?.[0]?.id, first.sections[0]!.id);
    assert.notStrictEqual(row?.updatedAt, firstTime);

    const marksOf = (opened: typeof first) => opened.sections.map((section) => section.mark);
    const second = yield* updates.open({ threadId, id });
    assert.deepStrictEqual(marksOf(second), ["changed", null, "new"]);
    assert.strictEqual(second.sections[1]?.updatedAt, firstTime);
    assert.deepStrictEqual(marksOf(yield* updates.open({ threadId, id })), [null, null, null]);
    assert.deepStrictEqual(outlineOf((yield* rowsOf(threadId))[0])?.[2], ["Next", null]);

    // The page changes while it is open: what was new at its opening stays marked.
    yield* updates.write(threadId, page("Start time", { Why: "y" }));
    const again = { threadId, id, marksSince: second.marksSince };
    assert.deepStrictEqual(marksOf(yield* updates.open(again)), ["changed", "changed", "new"]);
    assert.strictEqual((yield* rowsOf(threadId))[0]?.mark, null);
    yield* updates.markUnread({ threadId, id });
    assert.strictEqual((yield* rowsOf(threadId))[0]?.mark, "changed");
    assert.deepStrictEqual(marksOf(yield* updates.open({ threadId, id })), [
      "changed",
      "changed",
      "new",
    ]);

    const sectionId = first.sections[0]!.id;
    assert.deepStrictEqual((yield* updates.versions({ threadId, id, sectionId })).versions, [
      { heading: "Answer", text: "4 s", writtenAt: firstTime },
    ]);
    yield* Effect.forEach(
      Array.from({ length: SESSION_UPDATE_VERSIONS_MAX + 5 }, (_, index) => `${index}`),
      (text) => updates.write(threadId, page("Start time", { Answer: text })),
    );
    const { versions } = yield* updates.versions({ threadId, id, sectionId });
    assert.lengthOf(versions, SESSION_UPDATE_VERSIONS_MAX);
    assert.strictEqual(versions[0]?.text, `${SESSION_UPDATE_VERSIONS_MAX + 3}`);
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps the owner's order and settling, and shows agents none of the order", () =>
  Effect.gen(function* () {
    const updates = yield* SessionUpdateService.SessionUpdateService;
    const threadId = yield* createThread("order");
    const names = Effect.map(rowsOf(threadId), (rows) =>
      rows.map((row) => (row.isSettled ? `${row.name} settled` : row.name)),
    );
    const add = (name: string) =>
      Effect.map(updates.write(threadId, page(name, { Answer: name })), ({ id }) => id);
    const b = yield* add("B");
    const a = yield* add("A");
    const c = yield* add("C");
    yield* updates.move({ threadId, id: c, beforeId: b });
    yield* updates.setSettled({ threadId, id: b, isSettled: true });
    yield* add("D");
    assert.deepStrictEqual(yield* names, ["C", "A", "D", "B settled"]);
    yield* updates.move({ threadId, id: a, beforeId: null });
    assert.deepStrictEqual(yield* names, ["C", "D", "A", "B settled"]);

    const listed = yield* updates.list(threadId);
    assert.deepStrictEqual(
      listed.map((row) => row.name),
      ["A", "B", "C", "D"],
    );
    assert.hasAllKeys(listed[0], ["name", "title", "asOf", "isSettled"]);

    yield* updates.open({ threadId, id: b });
    const repeated = yield* updates.write(threadId, page("B", { Answer: "B" }));
    assert.deepInclude(repeated, { outcome: "unchanged", isReopened: false });
    assert.include(yield* names, "B settled");
    const reopened = yield* updates.write(threadId, page("B", { Answer: "Changed" }));
    assert.isTrue(reopened.isReopened);
    // It returns to the place the owner gave it.
    assert.deepStrictEqual(yield* names, ["C", "B", "D", "A"]);
    assert.strictEqual((yield* rowsOf(threadId))[1]?.mark, "changed");

    yield* updates.delete({ threadId, id: b });
    assert.deepStrictEqual(yield* names, ["C", "D", "A"]);
    assert.strictEqual(
      (yield* updates.open({ threadId, id: b }).pipe(Effect.flip)).reason,
      "missing",
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps a page in the archive until it is opened again, also by an older server", () =>
  Effect.gen(function* () {
    const updates = yield* SessionUpdateService.SessionUpdateService;
    const sql = yield* SqlClient.SqlClient;
    const threadId = yield* createThread("archive");
    const { id } = yield* updates.write(threadId, page("Topic", { Answer: "1" }));
    const state = Effect.map(rowsOf(threadId), ([row]) =>
      row?.isArchived ? "archived" : row?.isSettled ? "settled" : "open",
    );
    const settle = (isSettled: boolean, isArchived?: boolean) =>
      Effect.andThen(
        updates.setSettled({
          threadId,
          id,
          isSettled,
          ...(isArchived === undefined ? {} : { isArchived }),
        }),
        TestClock.adjust("1 hour"),
      );
    yield* settle(true);
    assert.strictEqual(yield* state, "settled");
    yield* settle(true, true);
    assert.strictEqual(yield* state, "archived");
    // An app that knows no archive settles it as before.
    yield* settle(true);
    assert.strictEqual(yield* state, "archived");
    assert.isTrue((yield* updates.read(threadId, "Topic")).isSettled);
    yield* settle(false);
    assert.strictEqual(yield* state, "open");

    yield* settle(true, true);
    assert.isTrue((yield* updates.write(threadId, page("Topic", { Answer: "2" }))).isReopened);
    assert.strictEqual(yield* state, "open");

    yield* settle(true, true);
    yield* sql`UPDATE session_updates SET settled_at = NULL WHERE update_id = ${id}`;
    yield* settle(true);
    assert.strictEqual(yield* state, "settled");
  }).pipe(Effect.provide(layer)),
);

it.effect("changes a page completely or not at all", () =>
  Effect.gen(function* () {
    const updates = yield* SessionUpdateService.SessionUpdateService;
    const threadId = yield* createThread("whole");
    const { id } = yield* updates.write(threadId, page("Topic", { One: "1", Two: "2" }));
    const before = yield* updates.open({ threadId, id });
    const changed = [{ heading: "One", text: "new" }];
    const refusals = [
      [{ page: "Topic", sections: [...changed, { heading: " ", text: "x" }] }, "has no heading"],
      [{ page: "Topic", sections: [...changed, { heading: "Two", text: " " }] }, "has no text"],
      [
        { page: "Topic", sections: [...changed, { heading: "Two", text: "x".repeat(20_001) }] },
        "the limit is 20000",
      ],
      [
        { page: "Topic", sections: [{ heading: "One", text: "```figure\nno numbers\n```" }] },
        'Figure 1 of the section "One" cannot be drawn',
      ],
      [{ page: "Topic", sections: changed, remove: ["Three"] }, 'no section "Three"'],
      [{ page: "Topic", sections: changed, order: ["Two"] }, "every section once"],
      [{ page: "Topic", remove: ["One", "Two"] }, "at least one section"],
      [{ page: "A name that is far too long", sections: changed }, "the limit is 24"],
      [{ page: "Topics", sections: changed }, 'There is: "Topic"'],
    ] as const;
    for (const [input, message] of refusals) {
      const error = yield* updates.write(threadId, input).pipe(Effect.flip);
      assert.strictEqual(error.reason, "refused");
      assert.include(error.message, message);
    }
    assert.deepStrictEqual(yield* updates.open({ threadId, id }), {
      ...before,
      mark: null,
      marksSince: 1,
      sections: before.sections.map((section) => ({ ...section, mark: null })),
    });

    yield* updates.write(threadId, {
      page: "Topic",
      sections: [{ heading: "Three", text: "3" }],
      remove: ["One"],
      order: ["Three", "Two"],
    });
    const { sections } = yield* updates.read(threadId, "Topic");
    assert.deepStrictEqual(sections, [
      { heading: "Three", text: "3" },
      { heading: "Two", text: "2" },
    ]);
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps a side chat's pages in its parent and refuses a delegated child", () =>
  Effect.gen(function* () {
    const updates = yield* SessionUpdateService.SessionUpdateService;
    const parentThreadId = yield* createThread("main");
    const sideChat = yield* createThread("side", {
      parentThreadId,
      relationshipToParent: "fork",
      sideChat: true,
    });
    const child = yield* createThread("child", {
      parentThreadId,
      relationshipToParent: "subagent",
    });
    const written = yield* updates.write(sideChat, page("Topic", { Answer: "Yes" }));
    assert.strictEqual(written.threadId, parentThreadId);
    assert.lengthOf(yield* rowsOf(parentThreadId), 1);
    assert.lengthOf(yield* rowsOf(sideChat), 0);
    assert.lengthOf(yield* updates.list(sideChat), 1);

    const refused = yield* updates.write(child, page("Topic", { Answer: "No" })).pipe(Effect.flip);
    assert.include(refused.message, "agent that gave you this task");
    assert.strictEqual((yield* updates.read(parentThreadId, "Topic")).sections[0]?.text, "Yes");
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "sends only the session that changed, without texts, and nothing while switched off",
  () =>
    Effect.gen(function* () {
      const updates = yield* SessionUpdateService.SessionUpdateService;
      const settings = yield* ServerSettings.ServerSettingsService;
      const one = yield* createThread("one");
      const two = yield* createThread("two");
      yield* createThread("without pages");
      const text = "a text only the open page needs";
      const { id } = yield* updates.write(one, page("Topic", { Answer: text }));
      yield* updates.write(two, page("Topic", { Answer: text }));

      const events = yield* Queue.unbounded<SessionUpdatesEvent>();
      yield* updates.subscribe.pipe(
        Stream.runForEach((event) => Queue.offer(events, event)),
        Effect.forkScoped,
      );
      const first = yield* Queue.take(events);
      assert.strictEqual(first.type === "snapshot" && first.sessions.length, 2);
      assert.notInclude(JSON.stringify(first), text);

      yield* updates.open({ threadId: one, id });
      const next = yield* Queue.take(events);
      assert.deepInclude(next, { type: "session", threadId: one });
      // Nothing is new to them, so opening it again sends nothing before the switch does.
      yield* updates.open({ threadId: one, id });
      yield* settings.updateSettings({ figuresAndUpdatesEnabled: false });
      assert.deepStrictEqual(yield* Queue.take(events), { type: "snapshot", sessions: [] });
      yield* updates.delete({ threadId: one, id });
      yield* settings.updateSettings({ figuresAndUpdatesEnabled: true });
      const back = yield* Queue.take(events);
      assert.deepStrictEqual(
        back.type === "snapshot" ? back.sessions.map((session) => session.threadId) : [],
        [two],
      );
    }).pipe(Effect.scoped, Effect.provide(layer)),
);
