/** Reads for a Status page who works on what. Nothing runs while nobody has such a page open. */
import type { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BeadsBookId, BeadsError } from "@t3tools/contracts/beads";
import {
  type BeadsWorkChange,
  type BeadsWorkEntry,
  type BeadsWorkInput,
  beadsWorkKey,
  type BeadsWorkSession,
} from "@t3tools/contracts/beadsWork";
import { canonicalizeJson } from "@t3tools/contracts/canonicalDigest";
import { type BookRecord, takesPart } from "@t3tools/shared/beadsBooks";
import { LIST_WORK, ListedWork, shortened, workOf } from "@t3tools/shared/beadsWork";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as BdCli from "./BdCli.ts";
import * as BeadsBooks from "./BeadsBooks.ts";

export class BeadsWork extends Context.Service<
  BeadsWork,
  {
    readonly watch: (input: BeadsWorkInput) => Stream.Stream<BeadsWorkChange, BeadsError>;
  }
>()("t3/beads/BeadsWork") {}

/** All pages of this machine share what was read, so `bd` starts no more often than this. */
const READ_AGAIN = "15 seconds";
const LOOK_AGAIN = "5 seconds";
const MAX_BOOKS = 64;

interface Look {
  /** Null for a book that could not be read: what was there before stays. */
  readonly books: ReadonlyMap<BeadsBookId, ReadonlyArray<BeadsWorkEntry> | null>;
  readonly sessions: ReadonlyArray<BeadsWorkSession>;
  readonly problem: string | null;
}
interface Told {
  readonly entries: ReadonlyMap<string, { readonly entry: BeadsWorkEntry; readonly text: string }>;
  readonly sessions: string;
  readonly problem: string | null;
}

/** What to send after a look, or nothing when all is as it was. */
function changeSince(
  before: Told | null,
  look: Look,
): readonly [Told, ReadonlyArray<BeadsWorkChange>] {
  const entries = new Map<string, { entry: BeadsWorkEntry; text: string }>();
  for (const [bookId, read] of look.books) {
    const list =
      read ??
      [...(before?.entries.values() ?? [])].flatMap(({ entry }) =>
        entry.bookId === bookId ? [entry] : [],
      );
    for (const entry of list) {
      entries.set(beadsWorkKey(entry), { entry, text: canonicalizeJson(entry) });
    }
  }
  const sessions = canonicalizeJson(look.sessions);
  const told: Told = { entries, sessions, problem: look.problem };
  const changed = [...entries].flatMap(([key, { entry, text }]) =>
    before?.entries.get(key)?.text === text ? [] : [entry],
  );
  const gone = [...(before?.entries.keys() ?? [])].filter((key) => !entries.has(key));
  const isSame =
    before !== null &&
    changed.length === 0 &&
    gone.length === 0 &&
    before.sessions === sessions &&
    before.problem === look.problem;
  return [
    told,
    isSame
      ? []
      : [
          {
            entries: changed,
            gone,
            ...(before?.sessions === sessions ? {} : { sessions: look.sessions }),
            problem: look.problem,
          },
        ],
  ];
}

/** What the reading needs from this machine. */
interface Sources {
  /** All entries of a book, or null where this machine has none of them. */
  readonly readBook: (
    bookId: BeadsBookId,
  ) => Effect.Effect<typeof ListedWork.Type | null, BeadsError>;
  readonly bookOf: (
    threadId: ThreadId,
  ) => Effect.Effect<Pick<BookRecord, "id" | "owner"> | null, BeadsError>;
  /** Another book can be theirs after each. */
  readonly changes: BeadsBooks.BeadsBooks["Service"]["changes"];
  readonly running: (
    threadIds: ReadonlyArray<ThreadId>,
  ) => Effect.Effect<
    ReadonlyArray<{ readonly id: ThreadId; readonly runId: RunId; readonly began: number }>,
    ProjectionStore.ProjectionStoreV2Error
  >;
  readonly changedFiles: (
    threadId: ThreadId,
    runId: RunId,
  ) => Effect.Effect<boolean, ProjectionStore.ProjectionStoreV2Error>;
  readonly questionOf: (
    threadId: ThreadId,
  ) => Effect.Effect<string | null, ProjectionStore.ProjectionStoreV2Error>;
}

export const makeWatch = Effect.fn("BeadsWork.makeWatch")(function* (sources: Sources) {
  const lists = yield* Cache.make({
    capacity: MAX_BOOKS,
    timeToLive: READ_AGAIN,
    lookup: (bookId: BeadsBookId) => Effect.result(sources.readBook(bookId)),
  });

  const watchBooks = Effect.fn("BeadsWork.watchBooks")(function* (input: BeadsWorkInput) {
    const writers = new Set<string>(input.writers);
    const found = yield* Effect.forEach(
      input.sessions,
      (threadId) => sources.bookOf(threadId).pipe(Effect.orElseSucceed(() => null)),
      { concurrency: 4 },
    );
    const used = new Map(
      found.flatMap((book) => (book === null ? [] : [[book.id, book] as const])),
    );
    /** Runs that changed a file: they stay so. */
    const changing = new Set<RunId>();

    const findWithoutNote = Effect.fnUntraced(
      function* (work: ReadonlyArray<BeadsWorkEntry>, readable: ReadonlySet<BeadsBookId>) {
        const without: ThreadId[] = [];
        for (const { id, runId, began } of yield* sources.running(input.writers)) {
          // Between closing its note and the end of the turn it still has had one.
          const hasNote = work.some(
            ({ status, takenBy, since }) =>
              takenBy === id &&
              (status === "claimed" || (status === "closed" && Date.parse(since) >= began)),
          );
          if (hasNote) continue;
          if (!changing.has(runId)) {
            if (!(yield* sources.changedFiles(id, runId))) continue;
            changing.add(runId);
          }
          const book = yield* sources.bookOf(id);
          if (book !== null && readable.has(book.id)) without.push(id);
        }
        return without;
      },
      Effect.orElseSucceed((): ReadonlyArray<ThreadId> => []),
    );

    const look = Effect.gen(function* () {
      const read = new Map<BeadsBookId, ReadonlyArray<BeadsWorkEntry> | null>();
      let problem: string | null = null;
      const readable = new Set<BeadsBookId>();
      for (const [bookId, { owner }] of used) {
        const answer = yield* Cache.get(lists, bookId);
        if (answer._tag === "Failure") {
          problem = answer.failure.message;
          read.set(bookId, null);
        } else if (answer.success !== null) {
          readable.add(bookId);
          const isWhole = owner.kind === "group" && owner.id === input.groupId;
          read.set(bookId, workOf(bookId, answer.success, writers, isWhole));
        }
      }
      const work = [...read.values()].flatMap((entries) => entries ?? []);
      const questions = new Map<ThreadId, string>();
      // Each time: a session can ask another question without anything else changing.
      for (const threadId of input.asking) {
        const text = yield* sources.questionOf(threadId).pipe(Effect.orElseSucceed(() => null));
        if (text !== null) questions.set(threadId, shortened(text));
      }
      const without = new Set(readable.size > 0 ? yield* findWithoutNote(work, readable) : []);
      const sessions = [...new Set([...questions.keys(), ...without])].map((threadId) => ({
        threadId,
        question: questions.get(threadId) ?? null,
        isWithoutNote: without.has(threadId),
      }));
      return { books: read, sessions, problem } satisfies Look;
    }).pipe(Effect.withSpan("BeadsWork.look"));
    return Stream.tick(LOOK_AGAIN).pipe(Stream.mapEffect(() => look));
  });

  return (input: BeadsWorkInput): Stream.Stream<BeadsWorkChange, BeadsError> =>
    Stream.unwrap(
      Effect.map(sources.changes, (changes) =>
        Stream.concat(Stream.make(undefined), changes).pipe(
          Stream.switchMap(() => Stream.unwrap(watchBooks(input))),
          Stream.mapAccum((): Told | null => null, changeSince),
        ),
      ),
    );
});

const make = Effect.gen(function* () {
  const bd = yield* BdCli.BdCli;
  const books = yield* BeadsBooks.BeadsBooks;
  const projections = yield* ProjectionStore.ProjectionStoreV2;

  const watch = yield* makeWatch({
    readBook: Effect.fn("BeadsWork.readBook")(function* (bookId) {
      const book = yield* books.get(bookId);
      // Another machine has them, or this one is not connected yet: the page of the book says so.
      if (!takesPart(book, yield* books.machineId)) return null;
      const { list } = yield* books.here(book);
      if (list === null || !(yield* books.isOfPlace(book, list))) return null;
      return yield* bd.read({ folder: list.folder, args: LIST_WORK }, ListedWork);
    }),
    bookOf: books.ofThread,
    changes: books.changes,
    running: Effect.fn("BeadsWork.running")(function* (threadIds) {
      const { threads } = yield* projections.getShellSnapshot({
        threadIds,
        activityCandidatesOnly: true,
      });
      return threads.flatMap(({ id, activeRunId, latestRunStartedAt }) =>
        activeRunId === null
          ? []
          : [
              {
                id,
                runId: activeRunId,
                began: latestRunStartedAt ? DateTime.toEpochMillis(latestRunStartedAt) : 0,
              },
            ],
      );
    }),
    changedFiles: Effect.fn("BeadsWork.changedFiles")(function* (threadId, runId) {
      const { turnItems } = yield* projections.getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["file_change"],
        turnItemRunIds: [runId],
      });
      return turnItems.length > 0;
    }),
    questionOf: Effect.fn("BeadsWork.questionOf")(function* (threadId) {
      const request = (yield* projections.getThreadShell(threadId))?.pendingRuntimeRequest;
      if (request?.kind !== "user_input") return null;
      const { turnItems } = yield* projections.getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["user_input_request"],
        turnItemRequestIds: [request.id],
      });
      const item = turnItems.find((found) => found.type === "user_input_request");
      return item?.type === "user_input_request" ? (item.questions[0]?.question ?? null) : null;
    }),
  });
  return BeadsWork.of({ watch });
});

export const layer = Layer.effect(BeadsWork, make);
