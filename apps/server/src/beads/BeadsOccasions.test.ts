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
  project: book("project", "turn"),
  clock: book("clock", "tenMinutes"),
  hand: book("hand", "hand"),
  local: book("local", "turn", false),
};
const all = Object.values(books);

it.effect("sends a book when its setting says, and only one in a repository", () =>
  Effect.gen(function* () {
    const hub = yield* MilestoneHub.MilestoneHub;
    const sent = yield* Queue.unbounded<string>();
    const asked: Array<string> = [];
    let known = [books.clock, books.hand, books.local];
    yield* BeadsOccasions.watch({
      machineId: machine,
      books: Effect.sync(() => known),
      ofThread: (threadId) =>
        Effect.sync(() => {
          asked.push(threadId);
          const own = all.filter(({ database }) => database === threadId);
          return threadId === books.turn.database ? [...own, books.project, books.clock] : own;
        }),
      send: ({ database }, begin) => Effect.andThen(begin, Queue.offer(sent, database)),
    });
    const endTurn = ({ database }: BookRecord) =>
      hub.publish({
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
    yield* endTurn(books.hand);
    yield* endTurn(books.clock);
    // Nothing was read of a session as long as no book is sent after turns.
    yield* TestClock.adjust("0 seconds");
    assert.deepStrictEqual(asked, []);
    known = all;
    for (const one of [books.local, books.hand, books.clock, books.turn]) yield* endTurn(one);
    // What the session wrote to its project's notes goes out too.
    assert.strictEqual(yield* Queue.take(sent), "turn");
    assert.strictEqual(yield* Queue.take(sent), "project");
    yield* TestClock.adjust("9 minutes");
    assert.strictEqual(yield* Queue.size(sent), 0);
    yield* TestClock.adjust("1 minute");
    assert.strictEqual(yield* Queue.take(sent), "clock");
    assert.strictEqual(yield* Queue.size(sent), 0);
  }).pipe(Effect.scoped, Effect.provide(MilestoneHub.layer)),
);
