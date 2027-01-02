/** Books in a private Git repository of their own. */
import type {
  BeadsBook,
  BeadsBookMade,
  BeadsError,
  BeadsNewPlace,
  BeadsSetUpInput,
  BeadsTakeOverInput,
} from "@t3tools/contracts/beads";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { NoteList } from "./noteLists.ts";
import { notBuilt, type Report } from "./parts.ts";

type GitPlace = Extract<BeadsNewPlace, { kind: "git" }>;

export class BeadsGit extends Context.Service<
  BeadsGit,
  {
    /** `folder` is there and has no notes yet. */
    readonly setUp: (
      input: Omit<BeadsSetUpInput, "place"> & { readonly place: GitPlace; readonly folder: string },
      report: Report,
    ) => Effect.Effect<BeadsBookMade, BeadsError>;
    readonly takeOver: (
      input: Pick<BeadsTakeOverInput, "owner"> & { readonly list: NoteList },
    ) => Effect.Effect<BeadsBookMade, BeadsError>;
    /** Fetches a book that another machine set up into `folder`. */
    readonly connect: (
      book: BookRecord,
      folder: string,
      report: Report,
    ) => Effect.Effect<void, BeadsError>;
    readonly sync: (
      book: BookRecord,
      folder: string,
      report: Report,
    ) => Effect.Effect<{ readonly syncedAt: string; readonly conflicts: number }, BeadsError>;
    /** What the overview says of a book here. It asks no remote. */
    readonly stateOf: (
      book: BookRecord,
      folder: string,
    ) => Effect.Effect<{
      readonly conflicts: number;
      readonly syncedAt: string | null;
      /** Why it is not sent, such as a repository that is no longer private. */
      readonly problem: string | null;
    }>;
    /** This machine stops sending and fetching. The notes stay. */
    readonly stop: (book: BeadsBook, folder: string) => Effect.Effect<void, BeadsError>;
  }
>()("t3/beads/BeadsGit") {}

export const layer = Layer.succeed(
  BeadsGit,
  BeadsGit.of({
    setUp: notBuilt,
    takeOver: notBuilt,
    connect: notBuilt,
    sync: notBuilt,
    stateOf: Effect.fn("BeadsGit.stateOf")(() =>
      Effect.succeed({ conflicts: 0, syncedAt: null, problem: null }),
    ),
    stop: notBuilt,
  }),
);
