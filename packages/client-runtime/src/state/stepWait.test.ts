import { expect, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as EnvironmentRegistry from "../connection/registry.ts";
import { waitForSteps } from "./stepWait.ts";

const start = Effect.fn("test.start_step_wait")(function* (
  ...answers: ReadonlyArray<
    Stream.Stream<{ readonly sessions: number; readonly ready?: boolean }, Error>
  >
) {
  const asked = yield* Deferred.make<void>();
  const seen: number[] = [];
  let left = 0;
  const waiting = yield* waitForSteps({
    environmentIds: answers.map((_, index) => EnvironmentId.make(`server-${index}`)),
    onWaiting: (_, sessions) => void seen.push(sessions),
  }).pipe(
    Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, {
      runStream: (environmentId: EnvironmentId) =>
        Stream.unwrap(
          Effect.as(
            Deferred.succeed(asked, undefined),
            answers[Number(environmentId.slice("server-".length))]!,
          ),
        ).pipe(Stream.ensuring(Effect.sync(() => void left++))),
    } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]),
    Effect.forkChild,
  );
  yield* Deferred.await(asked);
  return { waiting, seen, left: () => left };
});

// An update must never hang on the server it is about to stop.
it.effect(
  "goes on when the server is silent, too old or gone, and waits for one that answers",
  () =>
    Effect.gen(function* () {
      const silent = yield* start(Stream.never);
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(silent.waiting);

      const old = yield* start(Stream.fail(new Error("unknown request")));
      yield* Fiber.join(old.waiting);

      const finish = yield* Deferred.make<void>();
      const answering = yield* start(
        Stream.make({ sessions: 0 }, { sessions: 2 }).pipe(
          Stream.concat(Stream.drain(Stream.fromEffect(Deferred.await(finish)))),
        ),
      );
      yield* TestClock.adjust("1 minute");
      expect(answering.waiting.pollUnsafe()).toBeUndefined();
      expect(answering.seen).toEqual([0, 2]);
      yield* Deferred.succeed(finish, undefined);
      yield* Fiber.join(answering.waiting);
    }),
);

it.effect("stays with a server that is ready until the others are", () =>
  Effect.gen(function* () {
    const finish = yield* Deferred.make<void>();
    const { waiting, left } = yield* start(
      Stream.make({ sessions: 0 }, { sessions: 0, ready: true }).pipe(Stream.concat(Stream.never)),
      Stream.make({ sessions: 1 }).pipe(
        Stream.concat(
          Stream.fromEffect(Effect.as(Deferred.await(finish), { sessions: 0, ready: true })),
        ),
        Stream.concat(Stream.never),
      ),
    );
    yield* TestClock.adjust("9 minutes");
    expect(waiting.pollUnsafe()).toBeUndefined();
    expect(left()).toBe(0);
    yield* Deferred.succeed(finish, undefined);
    yield* Fiber.join(waiting);
    expect(left()).toBe(2);
  }),
);
