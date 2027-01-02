/** When books in a repository are sent and fetched without the user's press. */
import type { BeadsBookId } from "@t3tools/contracts/beads";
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

const start = Effect.gen(function* () {
  const beads = yield* Beads.Beads;
  const books = yield* BeadsBooks.BeadsBooks;
  const git = yield* BeadsGit.BeadsGit;
  const hub = yield* MilestoneHub.MilestoneHub;
  const scope = yield* Effect.scope;
  const machineId = yield* books.machineId;
  const waiting = new Set<BeadsBookId>();

  /** One that fails shows why on its page, and is tried again at the next occasion. */
  const send = Effect.fn("BeadsOccasions.send")(function* ({ id }: BookRecord) {
    if (waiting.has(id)) return;
    waiting.add(id);
    // Once it begins, what is written goes with the next one.
    const begin = Effect.sync(() => waiting.delete(id));
    yield* beads
      .withBook(id, (book, folder) => Effect.andThen(begin, git.sync(book, folder, BeadsGit.quiet)))
      .pipe(
        Effect.catch(({ message }) =>
          // Before it began, when the notes are not set up here.
          Effect.andThen(begin, Effect.logDebug("notes were not sent", { id, message })),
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
      (threadId === null ? Effect.succeed(null) : books.ofThread(threadId)).pipe(
        Effect.flatMap((book) =>
          book !== null && isSentBy(book, "turn") ? send(book) : Effect.void,
        ),
        Effect.catch(({ message }) => Effect.logDebug("no notes for a turn", { message })),
      ),
    ),
    forkParked,
  );
  yield* books.all.pipe(
    Effect.flatMap((all) =>
      Effect.forEach(
        all.filter((book) => isSentBy(book, "tenMinutes")),
        send,
        { discard: true },
      ),
    ),
    Effect.ignore,
    Effect.schedule(Schedule.spaced(Duration.minutes(10))),
    forkParked,
  );
});

export const layer = Layer.effectDiscard(start);
