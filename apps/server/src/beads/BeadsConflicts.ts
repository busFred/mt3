/** What two machines changed at the same time. Found before bd merges, settled by the user. */
import type { BeadsConflict, BeadsError, BeadsSettleInput } from "@t3tools/contracts/beads";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as BeadsGit from "./BeadsGit.ts";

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

const make = Effect.gen(function* () {
  const git = yield* BeadsGit.BeadsGit;
  return BeadsConflicts.of({
    list: Effect.fn("BeadsConflicts.list")((book) => git.conflicts(book.id)),
    settle: Effect.fn("BeadsConflicts.settle")(function* (book, folder, answer) {
      const left = yield* git.answer(book.id, answer);
      if (left > 0 || book.send === "hand") return;
      // The answer is kept, and a book that cannot be sent says why itself.
      yield* git.sync(book, folder, BeadsGit.quiet).pipe(Effect.ignore);
    }),
  });
});

export const layer = Layer.effect(BeadsConflicts, make);
