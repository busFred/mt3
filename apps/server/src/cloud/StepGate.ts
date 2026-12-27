import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";

import type { RunningStep } from "./RunningSteps.ts";

export interface StepStart {
  readonly nativeItemId: string;
  /** For providers whose item ids are only unique within a session. */
  readonly threadId?: string;
}

/** The longest wait. Claude Code's hook timeout has to outlast this plus the handover. */
const MAX_WAIT = Duration.minutes(10);
/** A step that has run this long is a build or a server, not something about to end. */
const LONG_STEP_MS = Duration.toMillis(Duration.minutes(10));
/** A step let through just before the gate closed may not be projected yet. */
const PROJECTION_LAG_MS = 2_000;

/**
 * Holds back new agent steps while an update waits for the running ones. It lives in memory
 * only: a server that dies takes the held steps with it, and none of them ever ran.
 */
export class StepGate extends Context.Service<
  StepGate,
  {
    /** Returns at once, or when the gate opens again. `onHold` runs only for a step that waits. */
    readonly awaitStart: (step: StepStart, onHold?: Effect.Effect<void>) => Effect.Effect<void>;
    /**
     * Closes the gate and waits until none of the counted `steps` runs, the wait is skipped or it has lasted
     * ten minutes. It then stays closed for the handover, for at most `closedFor`. A failure or
     * an interruption opens it.
     */
    readonly drain: <E>(input: {
      readonly steps: Effect.Effect<ReadonlyArray<RunningStep>>;
      readonly closedFor: Duration.Input;
      readonly onWaiting: (sessions: number) => Effect.Effect<void, E>;
    }) => Effect.Effect<void, E>;
    /** Ends the running wait. */
    readonly skipWait: Effect.Effect<void>;
    readonly open: Effect.Effect<void>;
  }
>()("t3/cloud/StepGate") {}

interface Closed {
  readonly opened: Deferred.Deferred<void>;
  readonly skipped: Deferred.Deferred<void>;
  readonly held: Set<StepStart>;
}

export const make = Effect.fn("StepGate.make")(function* () {
  const scope = yield* Effect.scope;
  const closed = yield* Ref.make<Closed | null>(null);
  let lastStartAt = -Infinity;

  const openGate = (gate: Closed) =>
    Ref.update(closed, (current) => (current === gate ? null : current)).pipe(
      Effect.andThen(Deferred.succeed(gate.opened, undefined)),
      Effect.asVoid,
    );

  const isHeld = (gate: Closed, step: RunningStep) =>
    gate.held
      .values()
      .some(
        (start) =>
          start.nativeItemId === step.nativeItemId &&
          (start.threadId === undefined || start.threadId === step.threadId),
      );

  return StepGate.of({
    awaitStart: Effect.fnUntraced(function* (step, onHold = Effect.void) {
      const gate = yield* Ref.get(closed);
      if (gate === null) {
        lastStartAt = yield* Clock.currentTimeMillis;
        return;
      }
      gate.held.add(step);
      yield* onHold.pipe(
        Effect.andThen(Deferred.await(gate.opened)),
        Effect.ensuring(Effect.sync(() => gate.held.delete(step))),
      );
    }),
    drain: Effect.fn("StepGate.drain")(function* (input) {
      const next: Closed = {
        opened: yield* Deferred.make<void>(),
        skipped: yield* Deferred.make<void>(),
        held: new Set(),
      };
      const gate = yield* Ref.modify(closed, (current) => {
        const kept = current ?? next;
        return [kept, kept] as const;
      });
      let reported = 0;
      const drained = Effect.gen(function* () {
        const steps = yield* input.steps;
        const now = yield* Clock.currentTimeMillis;
        const counted = steps.filter(
          (step) => now - step.startedAt <= LONG_STEP_MS && !isHeld(gate, step),
        );
        const sessions = new Set(counted.map((step) => step.sessionId)).size;
        if (sessions > 0 && sessions !== reported) {
          reported = sessions;
          yield* input.onWaiting(sessions);
        }
        return sessions === 0 && now - lastStartAt >= PROJECTION_LAG_MS;
      });
      yield* drained.pipe(
        Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("1 second") }),
        Effect.raceFirst(Deferred.await(gate.skipped)),
        Effect.timeoutOption(MAX_WAIT),
        Effect.onError(() => openGate(gate)),
      );
      yield* openGate(gate).pipe(Effect.delay(input.closedFor), Effect.forkIn(scope));
    }),
    skipWait: Ref.get(closed).pipe(
      Effect.flatMap((gate) =>
        gate === null ? Effect.void : Deferred.succeed(gate.skipped, undefined),
      ),
      Effect.asVoid,
    ),
    open: Ref.get(closed).pipe(
      Effect.flatMap((gate) => (gate === null ? Effect.void : openGate(gate))),
    ),
  });
});

export const layer = Layer.effect(StepGate, make());
