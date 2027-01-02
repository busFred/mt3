/** Dolt servers that hold books: one mt3 runs here, or one it only connects to. */
import type {
  BeadsAddServerInput,
  BeadsBook,
  BeadsBookMade,
  BeadsChangeServerInput,
  BeadsError,
  BeadsKeyGiven,
  BeadsNewPlace,
  BeadsRunServerInput,
  BeadsServerId,
  BeadsServerMade,
  BeadsServerState,
  BeadsSetUpInput,
  BeadsTakeOverInput,
} from "@t3tools/contracts/beads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { BookRecord } from "@t3tools/shared/beadsBooks";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { NoteList } from "./noteLists.ts";
import { notBuilt, type Report } from "./parts.ts";

type ServerPlace = Extract<BeadsNewPlace, { kind: "server" }>;

export class BeadsServers extends Context.Service<
  BeadsServers,
  {
    /** Asked of the server's keeper. Null for `folder` when it has no folder of the owner. */
    readonly setUp: (
      input: Omit<BeadsSetUpInput, "place"> & {
        readonly place: ServerPlace;
        readonly folder: string | null;
      },
      report: Report,
    ) => Effect.Effect<BeadsBookMade, BeadsError>;
    readonly takeOver: (
      input: Pick<BeadsTakeOverInput, "owner"> & { readonly list: NoteList },
    ) => Effect.Effect<BeadsBookMade, BeadsError>;
    /** Points `folder` at a book on a server, once this machine has its key. */
    readonly connect: (
      book: BookRecord,
      folder: string,
      report: Report,
    ) => Effect.Effect<void, BeadsError>;
    /** This machine forgets the key. The notes stay on the server. */
    readonly stop: (book: BeadsBook, folder: string) => Effect.Effect<void, BeadsError>;
    readonly run: (
      input: BeadsRunServerInput,
      report: Report,
    ) => Effect.Effect<BeadsServerMade, BeadsError>;
    readonly add: (input: BeadsAddServerInput) => Effect.Effect<BeadsServerMade, BeadsError>;
    readonly change: (input: BeadsChangeServerInput) => Effect.Effect<BeadsServerMade, BeadsError>;
    /** Stops it, or forgets it. No notes are deleted. */
    readonly remove: (serverId: BeadsServerId) => Effect.Effect<void, BeadsError>;
    readonly state: (serverId: BeadsServerId) => Effect.Effect<BeadsServerState, BeadsError>;
    readonly replaceKey: (book: BookRecord) => Effect.Effect<BeadsKeyGiven, BeadsError>;
    readonly giveKey: (book: BookRecord, to: EnvironmentId) => Effect.Effect<void, BeadsError>;
  }
>()("t3/beads/BeadsServers") {}

export const layer = Layer.succeed(
  BeadsServers,
  BeadsServers.of({
    setUp: notBuilt,
    takeOver: notBuilt,
    connect: notBuilt,
    stop: notBuilt,
    run: notBuilt,
    add: notBuilt,
    change: notBuilt,
    remove: notBuilt,
    state: notBuilt,
    replaceKey: notBuilt,
    giveKey: notBuilt,
  }),
);
