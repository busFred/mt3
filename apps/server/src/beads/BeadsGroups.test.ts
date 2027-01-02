import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import type { BeadsOverview } from "@t3tools/contracts/beads";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2DomainEvent,
} from "@t3tools/contracts/orchestrationV2";
import { EventId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { makeThread, threadCreatedEvent } from "../../testkit/PersistenceFixtures.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { withGroups } from "./BeadsGroups.ts";

const now = DateTime.makeUnsafe("2027-01-01T00:00:00.000Z");
const spring = { id: "spring", name: "Spring work" };
const nothing: BeadsOverview = { bd: null, books: [], found: [], old: [] };

const layer = ProjectionStore.layer.pipe(
  Layer.provide(NodeCrypto.layerDigest),
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

it.layer(layer)("BeadsGroups", (it) => {
  it.effect("names a group until its last session, archived or settled, leaves or is deleted", () =>
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      const events = yield* Queue.unbounded<OrchestrationV2DomainEvent, Error>();
      const apply = Effect.fn(function* (event: OrchestrationV2DomainEvent) {
        yield* store.apply(event);
        yield* Queue.offer(events, event);
      });
      const change = (
        type: "thread.archived" | "thread.settled" | "thread.tags-updated" | "thread.deleted",
        payload: OrchestrationV2AppThread,
      ) =>
        apply({
          id: EventId.make(`${type}:${payload.id}`),
          type,
          threadId: payload.id,
          occurredAt: now,
          payload,
        });
      const archived = makeThread(ThreadId.make("archived"), now, { group: spring });
      const settled = makeThread(ThreadId.make("settled"), now, { group: spring });
      yield* store.apply(threadCreatedEvent("archived", archived));
      yield* store.apply(threadCreatedEvent("settled", settled));

      const told = yield* Queue.unbounded<BeadsOverview["groups"]>();
      yield* withGroups({
        overview: Stream.make(nothing),
        read: Effect.suspend(store.listThreadGroups),
        eventsAfter: () => Stream.fromQueue(events),
      }).pipe(
        Stream.runForEach(({ groups }) => Queue.offer(told, groups)),
        Effect.forkScoped,
      );
      assert.deepStrictEqual(yield* Queue.take(told), [spring]);

      yield* change("thread.archived", { ...archived, archivedAt: now });
      yield* change("thread.settled", { ...settled, settledAt: now, settledOverride: "settled" });
      const autumn = { id: "autumn", name: "Autumn work" };
      const other = makeThread(ThreadId.make("other"), now, { group: autumn });
      yield* apply(threadCreatedEvent("other", other));
      assert.deepStrictEqual(yield* Queue.take(told), [autumn, spring]);

      yield* change("thread.deleted", { ...archived, archivedAt: now, deletedAt: now });
      yield* change("thread.tags-updated", { ...settled, group: null });
      let groups = yield* Queue.take(told);
      // The first of the two changes nothing, and may be read together with the other.
      while (groups?.length === 2) groups = yield* Queue.take(told);
      assert.deepStrictEqual(groups, [autumn]);

      // Nobody follows the sessions any more: unknown, and not as it was before.
      yield* Queue.fail(events, new Error("lost"));
      assert.isUndefined(yield* Queue.take(told));
    }),
  );
});
