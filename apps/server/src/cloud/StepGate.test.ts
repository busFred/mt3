import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import * as StepGate from "./StepGate.ts";

it.effect("stays closed until the last of several waits is over", () =>
  Effect.gen(function* () {
    const gate = yield* StepGate.make();
    const drain = () =>
      gate
        .drain({
          steps: Effect.succeed([
            { threadId: "a", sessionId: "a", nativeItemId: "a1", startedAt: 0 },
          ]),
          closedFor: "1 minute",
          onWaiting: () => Effect.void,
        })
        .pipe(Effect.forkChild({ startImmediately: true }));
    const left = yield* drain();
    const stays = yield* drain();
    const held = yield* gate
      .awaitStart({ nativeItemId: "next" })
      .pipe(Effect.forkChild({ startImmediately: true }));

    yield* Fiber.interrupt(left);
    yield* TestClock.adjust("1 second");
    expect(held.pollUnsafe()).toBeUndefined();

    yield* gate.skipWait;
    const end = yield* Fiber.join(stays);
    expect(held.pollUnsafe()).toBeUndefined();
    yield* end;
    yield* Fiber.join(held);
  }),
);
