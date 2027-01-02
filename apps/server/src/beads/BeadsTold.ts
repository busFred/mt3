/** What agents read about the notes of their session. */
import type { BeadsError } from "@t3tools/contracts/beads";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { notBuilt } from "./parts.ts";

export class BeadsTold extends Context.Service<
  BeadsTold,
  {
    /** Null for a session without notes. Never with a key. */
    readonly text: (book: BookRecord | null) => Effect.Effect<string, BeadsError>;
  }
>()("t3/beads/BeadsTold") {}

export const layer = Layer.succeed(BeadsTold, BeadsTold.of({ text: notBuilt }));
