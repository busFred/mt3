/** When books in a repository are sent and fetched without the user's press. */
import type { BeadsBookId, BeadsError } from "@t3tools/contracts/beads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { type BookRecord, takesPart } from "@t3tools/shared/beadsBooks";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import * as MilestoneHub from "../milestones/MilestoneHub.ts";
import { forkParked } from "../serverActivation.ts";
import * as Beads from "./Beads.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsGit from "./BeadsGit.ts";

interface Occasions {
  readonly machineId: EnvironmentId;
  readonly books: Effect.Effect<ReadonlyArray<BookRecord>, BeadsError>;
  /** All a session may have written to: its own, and that of its project. */
  readonly ofThread: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<BookRecord>, BeadsError>;
  /** Waits until nobody else does something with the book, and runs `begin` then. */
  readonly send: (
    book: BookRecord,
    begin: Effect.Effect<unknown>,
  ) => Effect.Effect<unknown, BeadsError>;
}

export const watch = Effect.fn("BeadsOccasions.watch")(function* ({
  machineId,
  books,
  ofThread,
  send,
}: Occasions) {
  const hub = yield* MilestoneHub.MilestoneHub;
  const scope = yield* Effect.scope;
  const waiting = new Set<BeadsBookId>();

  /** One that fails shows why on its page, and is tried again at the next occasion. */
  const queue = Effect.fnUntraced(function* (book: BookRecord) {
    if (waiting.has(book.id)) return;
    waiting.add(book.id);
    // Once it begins, what is written goes with the next one.
    const begin = Effect.sync(() => waiting.delete(book.id));
    yield* send(book, begin).pipe(
      Effect.catch(({ message }) =>
        // It may have failed before it began.
        Effect.andThen(begin, Effect.logDebug("notes were not sent", { id: book.id, message })),
      ),
      Effect.forkIn(scope),
    );
  });
  const isSentBy = (book: BookRecord, occasion: BookRecord["send"]) =>
    book.place.kind === "git" &&
    book.gone === null &&
    book.send === occasion &&
    takesPart(book, machineId);

  const turns = yield* hub.subscribe({
    types: ["thread.run_settled"],
    includeSubagentChildren: true,
  });
  yield* turns.pipe(
    Stream.runForEach(({ threadId }) =>
      books.pipe(
        // A session's books are read from the database, after every turn of everybody.
        Effect.flatMap((all) =>
          threadId !== null && all.some((book) => isSentBy(book, "turn"))
            ? ofThread(threadId)
            : Effect.succeed([]),
        ),
        Effect.flatMap((found) =>
          Effect.forEach(
            found.filter((book) => isSentBy(book, "turn")),
            queue,
            { discard: true },
          ),
        ),
        Effect.catch(({ message }) => Effect.logDebug("no notes for a turn", { message })),
      ),
    ),
    forkParked,
  );
  yield* books.pipe(
    Effect.flatMap((all) =>
      Effect.forEach(
        all.filter((book) => isSentBy(book, "tenMinutes")),
        queue,
        { discard: true },
      ),
    ),
    Effect.ignore,
    Effect.schedule(Schedule.spaced(Duration.minutes(10))),
    forkParked,
  );
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const beads = yield* Beads.Beads;
    const books = yield* BeadsBooks.BeadsBooks;
    const git = yield* BeadsGit.BeadsGit;
    yield* watch({
      machineId: yield* books.machineId,
      books: books.all,
      ofThread: (threadId) =>
        Effect.all([books.ofThread(threadId), books.ofProject(threadId)]).pipe(
          Effect.map((found) => found.filter((book) => book !== null)),
        ),
      send: ({ id }, begin) =>
        beads.withBook(id, (book, folder) =>
          Effect.andThen(begin, git.sync(book, folder, BeadsGit.quiet)),
        ),
    });
  }),
);
