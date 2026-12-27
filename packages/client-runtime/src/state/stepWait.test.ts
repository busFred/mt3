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
  answers: Stream.Stream<{ readonly sessions: number }, Error>,
) {
  const asked = yield* Deferred.make<void>();
  const seen: number[] = [];
  const waiting = yield* waitForSteps({
    environmentId: EnvironmentId.make("this-app"),
    onWaiting: (sessions) => void seen.push(sessions),
  }).pipe(
    Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, {
      runStream: () => Stream.unwrap(Effect.as(Deferred.succeed(asked, undefined), answers)),
    } as unknown as EnvironmentRegistry.EnvironmentRegistry["Service"]),
    Effect.forkChild,
  );
  yield* Deferred.await(asked);
  return { waiting, seen };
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
