/** The program `bd` itself: which version is here, newer ones, and what they change about a book. */
import type {
  BeadsChangeStorageInput,
  BeadsError,
  BeadsInstallInput,
  BeadsVersions,
  BeadsVersionsInput,
} from "@t3tools/contracts/beads";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { notBuilt, type Report } from "./parts.ts";

export class BeadsUpdates extends Context.Service<
  BeadsUpdates,
  {
    readonly versions: (input: BeadsVersionsInput) => Effect.Effect<BeadsVersions, BeadsError>;
    /** Puts it at `BdCli.ownPath`, or in place of the user's own, once no turn runs. */
    readonly install: (input: BeadsInstallInput, report: Report) => Effect.Effect<void, BeadsError>;
    /** Once for each book, by one machine. There is no way back. */
    readonly changeStorage: (
      book: BookRecord,
      input: Omit<BeadsChangeStorageInput, "bookId">,
      report: Report,
    ) => Effect.Effect<void, BeadsError>;
    readonly setCounts: (sends: boolean) => Effect.Effect<void, BeadsError>;
  }
>()("t3/beads/BeadsUpdates") {}

export const layer = Layer.succeed(
  BeadsUpdates,
  BeadsUpdates.of({
    versions: notBuilt,
    install: notBuilt,
    changeStorage: notBuilt,
    setCounts: notBuilt,
  }),
);
