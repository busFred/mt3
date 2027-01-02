import { assert, it } from "@effect/vitest";
import type { BeadsOwner, BeadsSend } from "@t3tools/contracts/beads";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { MilestoneId } from "@t3tools/contracts/milestones";
import { beadsBookId, type BookRecord } from "@t3tools/shared/beadsBooks";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import * as BeadsOccasions from "./BeadsOccasions.ts";

const machine = EnvironmentId.make("workstation");
const book = (id: string, send: BeadsSend, isInGit = true): BookRecord => {
  const owner: BeadsOwner = { kind: "group", id, name: id };
  return {
    id: beadsBookId(owner),
    owner,
    database: id,
    prefix: id,
    place: isInGit ? { kind: "git", url: "https://x/y" } : { kind: "machine", machine },
    without: new Set(),
    send,
    gone: null,
  };
};
const books = {
  turn: book("turn", "turn"),
  clock: book("clock", "tenMinutes"),
  hand: book("hand", "hand"),
  local: book("local", "turn", false),
};
const all = Object.values(books);

it.effect("sends a book when its setting says, and only one in a repository", () =>
  Effect.gen(function* () {
    const hub = yield* MilestoneHub.MilestoneHub;
    const sent = yield* Queue.unbounded<string>();
    yield* BeadsOccasions.watch({
      machineId: machine,
      books: Effect.succeed(all),
      ofThread: (threadId) =>
        Effect.succeed(all.find(({ database }) => database === threadId) ?? null),
      send: ({ database }, begin) => Effect.andThen(begin, Queue.offer(sent, database)),
    });
    for (const { database } of [books.local, books.hand, books.clock, books.turn]) {
      yield* hub.publish({
        id: MilestoneId.make(database),
        occurredAt: "2027-01-01T00:00:00.000Z",
        projectId: null,
        threadId: ThreadId.make(database),
        parentThreadId: null,
        actor: { type: "agent" },
        isSubagentChild: true,
        type: "thread.run_settled",
        runId: RunId.make(database),
        outcome: "completed",
      });
    }
    assert.strictEqual(yield* Queue.take(sent), "turn");
    yield* TestClock.adjust("9 minutes");
    assert.strictEqual(yield* Queue.size(sent), 0);
    yield* TestClock.adjust("1 minute");
    assert.strictEqual(yield* Queue.take(sent), "clock");
    assert.strictEqual(yield* Queue.size(sent), 0);
  }).pipe(Effect.scoped, Effect.provide(MilestoneHub.layer)),
);
