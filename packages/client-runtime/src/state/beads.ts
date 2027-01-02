import type { BeadsProgress, BeadsStep } from "@t3tools/contracts/beads";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import type { EnvironmentRpcStreamValue, EnvironmentStreamCommandRpcTag } from "../rpc/client.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcStreamCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

type LongTag = Extract<EnvironmentStreamCommandRpcTag, `beads.${string}`>;
type ResultOf<Event> = Event extends { readonly type: "done"; readonly result: infer Result }
  ? Result
  : never;

/** The machine stopped saying how far it is, as when it was switched off. What it did is not known. */
export class BeadsActionLostError extends Schema.TaggedError<BeadsActionLostError>()(
  "BeadsActionLostError",
  {},
) {
  override get message(): string {
    return "The machine did not say how it ended. Look at the notes before you try again.";
  }
}

/** One machine's `beads.*`. A long action calls `onStep` with what the machine does right now. */
export function createBeadsEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const long = <TTag extends LongTag>(tag: TTag) =>
    createEnvironmentRpcStreamCommand(runtime, {
      label: `environment-command:${tag}`,
      tag,
      execute: (
        events,
        { onStep }: { readonly onStep?: ((step: BeadsStep) => void) | undefined },
      ) =>
        events.pipe(
          Stream.map((event) => event as BeadsProgress<ResultOf<EnvironmentRpcStreamValue<TTag>>>),
          Stream.tap((event) =>
            Effect.sync(() => {
              if (event.type === "step") onStep?.(event.step);
            }),
          ),
          Stream.runLast,
          Effect.flatMap((last) =>
            Option.isSome(last) && last.value.type === "done"
              ? Effect.succeed(last.value.result)
              : Effect.fail(new BeadsActionLostError()),
          ),
        ),
    });
  const command = <TTag extends Parameters<typeof createEnvironmentRpcCommand>[1]["tag"]>(
    tag: TTag,
  ) => createEnvironmentRpcCommand(runtime, { label: `environment-command:${tag}`, tag });
  const overview = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:beads:overview",
    tag: WS_METHODS.beadsSubscribe,
    // Agents write all the time, and the next look at the page counts anew.
    idleTtlMs: 5_000,
  });
  return {
    overview,
    conflicts: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:beads:conflicts",
      tag: WS_METHODS.beadsConflicts,
      idleTtlMs: 5_000,
      // It says how many there are, and another number means other ones.
      refreshTrigger: ({ environmentId }) => overview({ environmentId, input: {} }),
    }),
    goneNotes: command(WS_METHODS.beadsGoneNotes),
    serverState: command(WS_METHODS.beadsServerState),
    versions: command(WS_METHODS.beadsVersions),
    told: command(WS_METHODS.beadsTold),
    setUp: long(WS_METHODS.beadsSetUp),
    takeOver: command(WS_METHODS.beadsTakeOver),
    connect: long(WS_METHODS.beadsConnect),
    stop: command(WS_METHODS.beadsStop),
    sync: long(WS_METHODS.beadsSync),
    settle: command(WS_METHODS.beadsSettle),
    move: long(WS_METHODS.beadsMove),
    give: long(WS_METHODS.beadsGive),
    deleteOld: command(WS_METHODS.beadsDeleteOld),
    runServer: long(WS_METHODS.beadsRunServer),
    addServer: command(WS_METHODS.beadsAddServer),
    changeServer: command(WS_METHODS.beadsChangeServer),
    removeServer: command(WS_METHODS.beadsRemoveServer),
    replaceKey: command(WS_METHODS.beadsReplaceKey),
    giveKey: command(WS_METHODS.beadsGiveKey),
    install: long(WS_METHODS.beadsInstall),
    changeStorage: long(WS_METHODS.beadsChangeStorage),
    setCounts: command(WS_METHODS.beadsSetCounts),
  };
}
