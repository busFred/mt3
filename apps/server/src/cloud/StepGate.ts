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
     * Closes the gate and waits until none of the counted `steps` runs, the wait is skipped or it
     * has lasted ten minutes. It then stays closed for the handover, until the returned effect
     * runs or `closedFor` is over. A failure or an interruption ends it too. With several drains
     * the gate opens after the last one.
     */
    readonly drain: <E>(input: {
      readonly steps: Effect.Effect<ReadonlyArray<RunningStep>>;
      readonly closedFor: Duration.Input;
      readonly onWaiting: (sessions: number) => Effect.Effect<void, E>;
    }) => Effect.Effect<Effect.Effect<void>, E>;
    /** Ends the running waits. */
    readonly skipWait: Effect.Effect<void>;
  }
>()("t3/cloud/StepGate") {}

interface Closed {
  readonly opened: Deferred.Deferred<void>;
  /** One per drain, from its wait to the end of its handover. Completing it skips the wait. */
  readonly drains: Set<Deferred.Deferred<void>>;
  readonly held: Set<StepStart>;
}

export const make = Effect.fn("StepGate.make")(function* () {
  const scope = yield* Effect.scope;
  const closed = yield* Ref.make<Closed | null>(null);
  let lastStartAt = -Infinity;

  const endDrain = (gate: Closed, drain: Deferred.Deferred<void>) =>
    Ref.modify(closed, (current) => {
      gate.drains.delete(drain);
      const opens = gate.drains.size === 0;
      return [opens, opens && current === gate ? null : current] as const;
    }).pipe(
      Effect.flatMap((opens) => (opens ? Deferred.succeed(gate.opened, undefined) : Effect.void)),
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
        drains: new Set(),
        held: new Set(),
      };
      const skipped = yield* Deferred.make<void>();
      let reported = 0;
      const drained = Effect.fnUntraced(function* (gate: Closed) {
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
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const gate = yield* Ref.modify(closed, (current) => {
            const kept = current ?? next;
            kept.drains.add(skipped);
            return [kept, kept] as const;
          });
          const end = endDrain(gate, skipped);
          yield* restore(
            drained(gate).pipe(
              Effect.repeat({ until: (done) => done, schedule: Schedule.spaced("1 second") }),
              Effect.raceFirst(Deferred.await(skipped)),
              Effect.timeoutOption(MAX_WAIT),
            ),
          ).pipe(Effect.onError(() => end));
          yield* end.pipe(Effect.delay(input.closedFor), Effect.forkIn(scope));
          return end;
        }),
      );
    }),
    skipWait: Ref.get(closed).pipe(
      Effect.flatMap((gate) =>
        Effect.forEach(gate?.drains ?? [], (drain) => Deferred.succeed(drain, undefined), {
          discard: true,
        }),
      ),
    ),
  });
});

export const layer = Layer.effect(StepGate, make());
