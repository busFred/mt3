/** What two machines changed at the same time. Found before bd merges, settled by the user. */
import type { BeadsConflict, BeadsError, BeadsSettleInput } from "@t3tools/contracts/beads";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { notBuilt } from "./parts.ts";

export class BeadsConflicts extends Context.Service<
  BeadsConflicts,
  {
    readonly list: (
      book: BookRecord,
      folder: string,
    ) => Effect.Effect<ReadonlyArray<BeadsConflict>, BeadsError>;
    readonly settle: (
      book: BookRecord,
      folder: string,
      answer: Omit<BeadsSettleInput, "bookId">,
    ) => Effect.Effect<void, BeadsError>;
  }
>()("t3/beads/BeadsConflicts") {}

export const layer = Layer.succeed(
  BeadsConflicts,
  BeadsConflicts.of({ list: notBuilt, settle: notBuilt }),
);
