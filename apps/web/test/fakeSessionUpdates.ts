import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  SessionUpdateError,
  SessionUpdateId,
  type SessionUpdateMoveInput,
  type SessionUpdateOpenInput,
  type SessionUpdateOpenResult,
  type SessionUpdateRow,
  type SessionUpdateSection,
  SessionUpdateSectionId,
  type SessionUpdatesEvent,
  type SessionUpdateSetSettledInput,
} from "@t3tools/contracts/sessionUpdates";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { answerRpc } from "./fakeEnvironment";

const PAGE_AT = "2026-03-17T16:20:00.000Z";

export function updateRow(name: string, row: Partial<SessionUpdateRow> = {}): SessionUpdateRow {
  return {
    id: SessionUpdateId.make(name.toLowerCase().replaceAll(" ", "-")),
    name,
    mark: null,
    isSettled: false,
    updatedAt: PAGE_AT,
    revision: 1,
    ...row,
  };
}

export function updateSection(
  heading: string,
  text: string,
  section: Partial<SessionUpdateSection> = {},
): SessionUpdateSection {
  return {
    id: SessionUpdateSectionId.make(heading),
    heading,
    text,
    mark: null,
    updatedAt: PAGE_AT,
    earlierVersions: 0,
    ...section,
  };
}

// The app's subscription outlives a test, so the next one's pages reach it here.
const subscribers = new Set<Queue.Queue<SessionUpdatesEvent>>();
const send = (event: SessionUpdatesEvent) => {
  for (const queue of subscribers) Effect.runSync(Queue.offer(queue, event));
};

/** Keeps the pages of one session as the server does, as far as the web app sees it. */
export function installFakeUpdates(threadId: ThreadId, first: readonly SessionUpdateRow[]) {
  let rows = first;
  let refuses = false;
  const pages = new Map<SessionUpdateId, Partial<SessionUpdateOpenResult>>();
  const opened: SessionUpdateOpenInput[] = [];
  const moves: SessionUpdateMoveInput[] = [];
  const stack = new DisposableStack();

  const publish = (next: readonly SessionUpdateRow[]) => {
    rows = next;
    send({ type: "session", threadId, pages: rows });
  };
  const change = (id: SessionUpdateId, values: Partial<SessionUpdateRow>) =>
    publish(rows.map((row) => (row.id === id ? { ...row, ...values } : row)));
  /** Answers a change of page `id`, or says why not. */
  const act = <A>(id: SessionUpdateId, run: (row: SessionUpdateRow) => A) =>
    Effect.suspend(() => {
      const row = rows.find((candidate) => candidate.id === id);
      if (refuses)
        return Effect.fail(new SessionUpdateError({ message: "Not now.", reason: "refused" }));
      if (row === undefined)
        return Effect.fail(new SessionUpdateError({ message: "Gone.", reason: "missing" }));
      return Effect.succeed(run(row));
    });

  stack.use(
    answerRpc(WS_METHODS.sessionUpdatesSubscribe, () =>
      Stream.unwrap(
        Effect.gen(function* () {
          const queue = yield* Queue.unbounded<SessionUpdatesEvent>();
          yield* Queue.offer(queue, { type: "snapshot", sessions: [{ threadId, pages: rows }] });
          subscribers.add(queue);
          yield* Effect.addFinalizer(() => Effect.sync(() => subscribers.delete(queue)));
          return Stream.fromQueue(queue);
        }),
      ),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.sessionUpdatesOpen, (input: SessionUpdateOpenInput) =>
      act(input.id, (row): SessionUpdateOpenResult => {
        opened.push(input);
        if (row.mark !== null) change(row.id, { mark: null });
        return { ...row, title: row.name, marksSince: 0, sections: [], ...pages.get(row.id) };
      }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.sessionUpdatesSetSettled, (input: SessionUpdateSetSettledInput) =>
      act(input.id, ({ id }) => {
        change(id, {
          isSettled: input.isSettled,
          isArchived: input.isSettled && input.isArchived === true,
        });
        return { id };
      }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.sessionUpdatesMove, (input: SessionUpdateMoveInput) => {
      moves.push(input);
      return act(input.id, (row) => {
        const others = rows.filter(({ id }) => id !== row.id);
        const at = others.findIndex(({ id }) => id === input.beforeId);
        publish(others.toSpliced(at === -1 ? others.length : at, 0, row));
        return { id: row.id };
      });
    }),
  );
  send({ type: "snapshot", sessions: [{ threadId, pages: rows }] });
  return {
    opened,
    moves,
    /** What `open` returns for a page beside its row. */
    pages,
    change,
    publish,
    refuse: () => void (refuses = true),
    [Symbol.dispose]: () => stack.dispose(),
  };
}
