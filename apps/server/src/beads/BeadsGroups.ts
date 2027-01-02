/** Which session groups there are on this machine, so the app knows whose notes have nobody left. */
import type { BeadsError, BeadsOverview } from "@t3tools/contracts/beads";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { canonicalizeJson } from "@t3tools/contracts/canonicalDigest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as Beads from "./Beads.ts";

export class BeadsGroups extends Context.Service<
  BeadsGroups,
  {
    /** As `Beads.overview`, with the groups, and again after each change of theirs. */
    readonly overview: Stream.Stream<BeadsOverview, BeadsError>;
  }
>()("t3/beads/BeadsGroups") {}

/** Setting a group is told as a change of the tags. */
const changesGroups = (event: OrchestrationV2DomainEvent) =>
  event.type === "thread.tags-updated" ||
  ((event.type === "thread.created" ||
    event.type === "thread.deleted" ||
    event.type === "thread.side-chat-promoted") &&
    event.payload.group != null);

/** `eventsAfter` is asked for what came after the reading, so no group falls in between. */
export const withGroups = <E, E2>({
  overview,
  read,
  eventsAfter,
}: {
  readonly overview: Stream.Stream<BeadsOverview, BeadsError>;
  readonly read: Effect.Effect<
    Effect.Success<ReturnType<ProjectionStore.ProjectionStoreV2["Service"]["listThreadGroups"]>>,
    E
  >;
  readonly eventsAfter: (sequence: number) => Stream.Stream<OrchestrationV2DomainEvent, E2>;
}): Stream.Stream<BeadsOverview, BeadsError> => {
  const groups = Stream.unwrap(
    Effect.map(read, (first) =>
      Stream.concat(
        Stream.make(first.groups),
        eventsAfter(first.snapshotSequence).pipe(
          Stream.filter(changesGroups),
          // Many sessions at once, as an import brings them, are read once.
          Stream.buffer({ capacity: 1, strategy: "sliding" }),
          Stream.mapEffect(() => Effect.map(read, (next) => next.groups)),
        ),
      ),
    ),
  ).pipe(
    Stream.changesWith((left, right) => canonicalizeJson(left) === canonicalizeJson(right)),
    Stream.map((found): Pick<BeadsOverview, "groups"> => ({ groups: found })),
    Stream.tapError((cause) => Effect.logWarning("the groups of sessions are not known", cause)),
    // What was read before is no answer once nothing follows it.
    Stream.catch(() => Stream.make<[Pick<BeadsOverview, "groups">]>({})),
  );
  return Stream.zipLatestWith(overview, groups, (seen, found) => ({ ...seen, ...found }));
};

const make = Effect.gen(function* () {
  const beads = yield* Beads.Beads;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  return BeadsGroups.of({
    overview: withGroups({
      overview: beads.overview,
      read: Effect.suspend(projections.listThreadGroups),
      eventsAfter: (sequence) => threads.streamReactorEvents("lifecycle", sequence),
    }),
  });
});

export const layer = Layer.effect(BeadsGroups, make);
