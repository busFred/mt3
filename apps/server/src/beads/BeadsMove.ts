/** Takes notes to another place, and what a gone group or workspace leaves to its projects. */
import type {
  BeadsBookMade,
  BeadsDeleteOldInput,
  BeadsError,
  BeadsGoneNotes,
  BeadsMoveInput,
  BeadsOldNotes,
} from "@t3tools/contracts/beads";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { notBuilt, type Report } from "./parts.ts";

export class BeadsMove extends Context.Service<
  BeadsMove,
  {
    /** The old place stays the only one unless every entry and fact arrived the same. */
    readonly move: (
      book: BookRecord,
      input: Omit<BeadsMoveInput, "bookId">,
      report: Report,
    ) => Effect.Effect<BeadsBookMade, BeadsError>;
    readonly goneNotes: (book: BookRecord) => Effect.Effect<BeadsGoneNotes, BeadsError>;
    readonly give: (book: BookRecord, report: Report) => Effect.Effect<void, BeadsError>;
    /** What moves left here. */
    readonly old: Effect.Effect<ReadonlyArray<BeadsOldNotes>>;
    readonly deleteOld: (input: BeadsDeleteOldInput) => Effect.Effect<void, BeadsError>;
  }
>()("t3/beads/BeadsMove") {}

export const layer = Layer.succeed(
  BeadsMove,
  BeadsMove.of({
    move: notBuilt,
    goneNotes: notBuilt,
    give: notBuilt,
    old: Effect.succeed([]),
    deleteOld: notBuilt,
  }),
);
