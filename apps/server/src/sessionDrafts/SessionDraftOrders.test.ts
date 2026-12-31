import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type SessionDraft,
  type SessionDraftError,
  SessionDraftId,
} from "@t3tools/contracts/sessionDrafts";
import {
  type DraftAnswer,
  type DraftHost,
  openDraftForEditing,
  settleTakenTime,
  type TakenTimeNote,
} from "@t3tools/shared/draftOpening";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as SessionDraftService from "./SessionDraftService.ts";
import * as McpToolkitSupport from "../../testkit/McpToolkitSupport.ts";
import { makeThread, threadCreatedEvent } from "../../testkit/PersistenceFixtures.ts";

/** What a person can do with the listed draft, and what the server can do. */
const EXTRAS = [
  "a new time",
  "no time",
  "removed",
  "sent by hand",
  "the server restarts",
  "the time passes",
] as const;
type Extra = (typeof EXTRAS)[number];
const person = { managesProviders: true };
const NAMES = ["A", "B"] as const;
type Name = (typeof NAMES)[number];

interface Call {
  readonly name: string;
  /** The revision it names, for the calls that name one. */
  readonly revision: number | null;
  readonly run: () => Promise<DraftAnswer<unknown>>;
  readonly answer: (answer: DraftAnswer<never>) => void;
}

interface Computer {
  isOnline: boolean;
  isOldApp: boolean;
  note: TakenTimeNote | null;
  /** The text is in the box. `isOpen` until a person gives the listed draft a time after that. */
  box: { isOpen: boolean; readonly sendAt: string | null } | null;
  call: Call | null;
  work: string | null;
  calls: number;
  wake: () => void;
}

const lost = { problem: "lost", error: null } as const;

/** Runs every order of what two computers, a person and the server can do with one timed draft. */
const explore = Effect.fn(function* (options: {
  readonly extras: ReadonlyArray<Extra>;
  /** How many of them one order has. */
  readonly most: number;
  /** How often the two computers open the draft together. */
  readonly opens: number;
  /** How often a connection breaks or the server cannot read the draft. */
  readonly failures: number;
  /** The server knows no claims, and B has the app from before them. */
  readonly isOldServer?: boolean;
}) {
  const threadId = ThreadId.make("thread:orders");
  const now = yield* DateTime.now;
  const sink = yield* EventSink.EventSinkV2;
  yield* sink.write({
    events: [threadCreatedEvent("event:orders", makeThread(threadId, now), now)],
  });
  const realThreads = yield* ThreadManagement.ThreadManagementService;

  let onSend = () => {};
  const receipts = new Set<string>();
  const layerThreads = Layer.succeed(ThreadManagement.ThreadManagementService, {
    ...realThreads,
    dispatch: (command) =>
      Effect.sync(() => {
        receipts.add(command.commandId);
        onSend();
        return { sequence: 1, storedEvents: [] };
      }),
    hasAcceptedReceipt: (id) => Effect.sync(() => receipts.has(id)),
  });
  let sendDue: Effect.Effect<void> = Effect.void;
  const layerScheduler = Layer.succeed(Scheduler.Scheduler, {
    register: <E, R>(_name: string, work: Effect.Effect<void, E, R>) =>
      Effect.contextWith((context: Context.Context<R>) =>
        Effect.sync(() => {
          sendDue = Effect.orDie(Effect.provideContext(work, context));
        }),
      ),
  });
  const layerServer = Layer.fresh(SessionDraftService.layer).pipe(
    Layer.provide(Layer.merge(layerThreads, layerScheduler)),
  );
  // The test clock would also wake everything else of the server, which takes half a second.
  let nowMs = Date.parse("2030-01-01T09:00:00.000Z");
  const realClock = yield* Clock.clockWith(Effect.succeed);
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: () => nowMs,
    currentTimeMillis: Effect.sync(() => nowMs),
    currentTimeNanosUnsafe: () => BigInt(nowMs) * 1_000_000n,
    currentTimeNanos: Effect.sync(() => BigInt(nowMs) * 1_000_000n),
    monotonicTimeNanosUnsafe: () => BigInt(nowMs) * 1_000_000n,
    monotonicTimeNanos: Effect.sync(() => BigInt(nowMs) * 1_000_000n),
    sleep: (duration) => realClock.sleep(duration),
  };
  const context = Context.add(
    yield* Effect.context<Layer.Services<typeof layerServer>>(),
    Clock.Clock,
    clock,
  );
  // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- the code under test is async and asks the service from its promises
  const run = Effect.runPromiseWith(context);
  const boot = async () => {
    const scope = await run(Scope.make());
    const built = await run(Layer.buildWithScope(layerServer, scope));
    return {
      scope,
      drafts: Context.get(built, SessionDraftService.SessionDraftService),
    };
  };

  let server = yield* Effect.promise(boot);

  let orders = 0;
  const seen = new Set<string>();
  const problems: string[] = [];

  /** One draft from its saving on. */
  const begin = async (path: ReadonlyArray<string>) => {
    const id = SessionDraftId.make(`order-${++orders}`);
    const inHours = (hours: number) =>
      DateTime.formatIso(DateTime.makeUnsafe(nowMs + hours * 3_600_000));
    const first = inHours(1);
    const second = inHours(1.5);
    await run(server.drafts.save({ threadId, id, text: "Text", attachments: [], sendAt: first }));
    /** What a person set last. Null once a person took it off, or the draft away. */
    let wanted: string | null = first;
    let isTold = false;
    let sends = 0;
    let isByHand = false;
    let opens = 0;
    let failures = 0;
    let row: SessionDraft | null = null;
    let claims = 0;
    const done: string[] = [];
    const report = (what: string) => problems.push(`${what}: ${path.join(", ")}`);
    const read = async () => {
      const list = await run(server.drafts.subscribe(threadId).pipe(Stream.runHead));
      row = Option.getOrThrow(list).drafts.find((draft) => draft.id === id) ?? null;
    };
    onSend = () => {
      sends += 1;
      if (sends > 1) report("sent twice");
      if (!isByHand && NAMES.some((name) => computers[name].box?.isOpen))
        report("sent while its text is in a box");
    };
    const makeComputer = (isOldApp: boolean): Computer => ({
      isOnline: true,
      isOldApp,
      note: null,
      box: null,
      call: null,
      work: null,
      calls: 0,
      wake: () => {},
    });
    const computers: Record<Name, Computer> = {
      A: makeComputer(false),
      B: makeComputer(options.isOldServer === true),
    };

    const ask = <A>(
      computer: Computer,
      name: string,
      revision: number | null,
      effect: () => Effect.Effect<A, SessionDraftError>,
    ) =>
      new Promise<DraftAnswer<A>>((resolve) => {
        if (!computer.isOnline) return resolve({ problem: "offline", error: null });
        computer.calls += 1;
        computer.call = {
          name,
          revision,
          answer: resolve,
          run: async () => {
            const result = await run(Effect.result(effect()));
            const answer: DraftAnswer<A> = Result.isSuccess(result)
              ? { problem: null, value: result.success }
              : {
                  problem: result.failure.reason === "changed" ? "changed" : "failed",
                  error: result.failure,
                };
            return answer;
          },
        };
        computer.wake();
      });
    const withoutClaim = <A extends { readonly claim?: string }>({ claim, ...rest }: A) => ({
      ...rest,
      ...(options.isOldServer || claim === undefined ? {} : { claim }),
    });
    const hostOf = (computer: Computer): DraftHost => ({
      open: () =>
        ask(computer, "open", null, () =>
          Effect.map(server.drafts.open({ threadId, id }), withoutClaim),
        ),
      setTime: (input) =>
        ask(computer, input.sendAt === null ? "claim" : "give back", input.revision, () =>
          Effect.map(
            server.drafts.setTime({ threadId, id, ...withoutClaim(input) }, person),
            withoutClaim,
          ),
        ),
      readNote: () => computer.note,
      writeNote: (note) => {
        computer.note = note;
        return true;
      },
      dropNote: () => {
        computer.note = null;
      },
      releaseFiles: () => {},
      tell: () => {
        isTold = true;
      },
      now: () => nowMs,
    });
    const remove = (computer: Computer, revision: number) =>
      ask(computer, "remove", revision, () => server.drafts.remove({ threadId, id, revision }));

    /** Goes on until the work waits for the server or is over. */
    const start = async (computer: Computer, kind: string, work: () => Promise<unknown>) => {
      computer.work = kind;
      computer.calls = 0;
      const waits = new Promise<void>((resolve) => (computer.wake = resolve));
      const over = work().then(() => {
        computer.work = null;
        computer.wake();
      });
      await Promise.race([waits, over]);
    };
    const reply = async (computer: Computer, answer: DraftAnswer<unknown>) => {
      const { call } = computer;
      computer.call = null;
      const waits = new Promise<void>((resolve) => (computer.wake = resolve));
      call!.answer(answer as DraftAnswer<never>);
      await waits;
    };
    const open = (computer: Computer, draft: SessionDraft) =>
      start(computer, `open ${draft.sendAt === null ? "untimed" : "timed"}`, async () => {
        const host = hostOf(computer);
        if (computer.isOldApp) {
          let { revision } = draft;
          if (draft.sendAt !== null) {
            const untimed = await host.setTime({ revision, sendAt: null });
            if (untimed.problem !== null) return;
            ({ revision } = untimed.value);
          }
          const opened = await host.open();
          if (opened.problem !== null || opened.value.draft.sendAt !== null) return;
          computer.box = { isOpen: true, sendAt: draft.sendAt };
          return remove(computer, opened.value.draft.revision);
        }
        const opening = await openDraftForEditing(
          host,
          draft,
          `claim-${++claims}`,
          async (_, ok) => {
            const files = await ask(computer, "files", null, () => Effect.void);
            if (files.problem !== null) return { error: "no files" };
            if (!(await ok())) return { error: "not confirmed" };
            computer.box = { isOpen: true, sendAt: draft.sendAt };
            computer.note = null;
            return { error: null };
          },
        );
        if (opening.problem === null) await remove(computer, opening.revision);
      });

    const byHand = async (
      name: string,
      act: (draft: SessionDraft) => Effect.Effect<unknown, SessionDraftError>,
    ) => {
      done.push(name);
      isByHand = true;
      await run(Effect.ignore(act(row!)));
      isByHand = false;
    };

    const events = () => {
      const list: string[] = [];
      for (const name of NAMES) {
        const computer = computers[name];
        if (computer.call) {
          list.push(`${name} goes on`);
          if (failures < options.failures) {
            list.push(`${name} loses the answer`, `${name} loses the request`);
            if (computer.call.name === "open") list.push(`${name} gets an error`);
          }
        }
        if (!computer.isOnline && computer.work === null) list.push(`${name} is back`);
        else if (computer.work === null && !computer.box && row && opens < options.opens)
          list.push(`${name} opens`);
      }
      if (done.length < options.most) {
        for (const extra of options.extras) {
          const isOfServer = extra === "the server restarts" || extra === "the time passes";
          if (!done.includes(extra) && (row || isOfServer)) list.push(extra);
        }
      }
      return list;
    };

    const act = async (event: string) => {
      const [name] = event.split(" ") as [Name];
      const computer = computers[name];
      if (event.endsWith("goes on")) await reply(computer, await computer.call!.run());
      else if (event.endsWith("loses the answer")) {
        await computer.call!.run();
        computer.isOnline = false;
        failures += 1;
        await reply(computer, lost);
      } else if (event.endsWith("loses the request")) {
        computer.isOnline = false;
        failures += 1;
        await reply(computer, lost);
      } else if (event.endsWith("gets an error")) {
        failures += 1;
        await reply(computer, { problem: "failed", error: null });
      } else if (event.endsWith("is back")) {
        computer.isOnline = true;
        await start(computer, "settle", () => settleTakenTime(hostOf(computer)));
      } else if (event.endsWith("opens")) {
        opens += 1;
        await open(computer, row!);
      } else if (event === "a new time") {
        await byHand(event, ({ revision }) =>
          server.drafts.setTime({ threadId, id, revision, sendAt: second }, person),
        );
        wanted = second;
        isTold = false;
        for (const { box } of Object.values(computers)) if (box) box.isOpen = false;
      } else if (event === "no time") {
        await byHand(event, ({ revision }) =>
          server.drafts.setTime({ threadId, id, revision, sendAt: null }, person),
        );
        wanted = null;
      } else if (event === "removed") {
        await byHand(event, ({ revision }) => server.drafts.remove({ threadId, id, revision }));
        wanted = null;
      } else if (event === "sent by hand") {
        await byHand(event, ({ revision }) =>
          server.drafts.sendNow({ threadId, id, revision }, person),
        );
        wanted = null;
      } else if (event === "the server restarts") {
        done.push(event);
        await run(Scope.close(server.scope, Exit.void));
        server = await boot();
      } else {
        done.push(event);
        nowMs += 2 * 3_600_000;
      }
      // A time given back late goes out with the next look at the clock.
      if (done.includes("the time passes")) {
        await run(sendDue);
        await run(
          server.drafts.subscribe(threadId).pipe(
            Stream.filter(({ drafts }) => !drafts.some((draft) => draft.id === id && draft.sendAt)),
            Stream.runHead,
          ),
        );
      }
      await read();
      const all = Object.values(computers);
      if (row?.sendAt && all.some(({ box }) => box?.isOpen))
        report("would go out while its text is in a box");
      const isQuiet = all.every(({ work, isOnline }) => work === null && isOnline);
      const isKnown =
        row?.sendAt === wanted || sends > 0 || all.some(({ box }) => box?.sendAt === wanted);
      if (isQuiet && wanted !== null && !isKnown && !isTold && !options.isOldServer)
        report("lost its time without a word");
    };

    /** Everything that decides what can still happen. A and B are alike, so their order is not. */
    const state = () => {
      const timeName = (sendAt: string | null) =>
        sendAt === null ? "none" : sendAt === first ? "first" : "second";
      const each = NAMES.map((name) => {
        const { call, note, box, isOnline, isOldApp, work, calls } = computers[name];
        const isCurrent = call?.revision == null ? null : call.revision === row?.revision;
        return JSON.stringify([
          isOnline,
          isOldApp,
          work,
          call && [call.name, isCurrent, calls],
          note && [timeName(note.sendAt), note.claim === current],
          box && [box.isOpen, timeName(box.sendAt)],
        ]);
      });
      return JSON.stringify([
        row && timeName(row.sendAt),
        timeName(wanted),
        isTold,
        sends,
        opens,
        failures,
        done.toSorted(),
        each.toSorted(),
      ]);
    };
    let current: string | undefined;
    const readClaim = async () => {
      const opened = row
        ? await run(Effect.option(server.drafts.open({ threadId, id })))
        : Option.none();
      current = Option.getOrUndefined(opened)?.claim;
    };
    const end = async () => {
      onSend = () => {};
      for (const computer of Object.values(computers)) {
        computer.isOnline = false;
        while (computer.call) await reply(computer, lost);
      }
      await read();
      if (row)
        await run(Effect.ignore(server.drafts.remove({ threadId, id, revision: row.revision })));
    };
    await read();
    return { act, events, state, readClaim, end };
  };

  const walk = async () => {
    const open: ReadonlyArray<string>[] = [[]];
    while (open.length > 0) {
      const path = [...open.pop()!];
      const order = await begin(path);
      for (const event of path) await order.act(event);
      // The last event goes on in place; the others start over later.
      for (;;) {
        await order.readClaim();
        const state = order.state();
        if (seen.has(state)) break;
        seen.add(state);
        const [next, ...others] = order.events();
        for (const other of others) open.push([...path, other]);
        if (next === undefined) break;
        path.push(next);
        await order.act(next);
      }
      await order.end();
      if (problems.length > 0) break;
    }
  };
  yield* Effect.promise(walk);
  yield* Effect.promise(() => run(Scope.close(server.scope, Exit.void)));
  return { orders, states: seen.size, problems };
});

const layer = DocumentText.layer.pipe(
  Layer.provideMerge(McpToolkitSupport.makeMcpTestBaseLayer({ prefix: "t3-draft-orders-" })),
);

it.effect.each([
  { server: "this server", extras: EXTRAS, isOldServer: false },
  { server: "an older server", extras: [], isOldServer: true },
])("sends a draft once and never from an open box, in every order with $server", (options) =>
  Effect.gen(function* () {
    const { problems } = yield* explore({ ...options, most: 1, opens: 2, failures: 1 });
    assert.deepStrictEqual(problems, []);
  }).pipe(Effect.provide(layer)),
);
