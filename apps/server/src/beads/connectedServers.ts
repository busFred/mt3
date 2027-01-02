/** Which server the folder of a book is connected to. Two servers can each have a database of one name. */
import type { BeadsBook, BeadsServer } from "@t3tools/contracts/beads";
import { beadsBookId } from "@t3tools/shared/beadsBooks";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { readConnection } from "./bookKeys.ts";
import type { NoteList } from "./noteLists.ts";

/** The folders mt3 connected itself, and to what. Lists the user connected by hand are not in it. */
export const Connected = Schema.fromJsonString(
  Schema.Record(
    Schema.String,
    Schema.Struct({
      folder: Schema.String,
      serverId: Schema.String,
      database: Schema.String,
      host: Schema.String,
      port: Schema.Number,
      /** Of the entry that said these notes were stopped, which was still there when it connected. */
      stoppedBefore: Schema.optionalKey(Schema.String),
    }),
  ),
);
export type Connected = typeof Connected.Type;
const decodeConnected = Schema.decodeEffect(Connected);

export const connectedPath = (path: Path.Path, stateDir: string) =>
  path.join(stateDir, "beads-server", "connected.json");

export const readConnected = Effect.fn("beads.readConnected")(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* fs.exists(filePath))) return {} satisfies Connected;
  return yield* Effect.flatMap(fs.readFileString(filePath), decodeConnected);
});

/** Whether `bd` in a folder asks the server at this address, as far as its files say. */
export const isAt = Effect.fn("beads.isAt")(function* (
  folder: string,
  { host, port }: Pick<BeadsServer, "host" | "port">,
) {
  const connection = yield* readConnection(folder);
  return (
    connection?.host?.toLowerCase() === host.toLowerCase() &&
    (connection.port === null || connection.port === port)
  );
});

/** Whether the notes that `bd` finds in a list are those of the book's place, without asking `bd`. */
export const isOfPlace = Effect.fn("beads.isOfPlace")(function* (
  { owner, place, database }: Pick<BeadsBook, "owner" | "place" | "database">,
  list: NoteList,
  savedPath: string,
  servers: ReadonlyMap<string, BeadsServer>,
) {
  if (place.kind !== "server") return list.isOnDisk;
  if (list.isOnDisk || list.database !== database) return false;
  const own = (yield* readConnected(savedPath))[beadsBookId(owner)];
  if (own?.folder === list.folder && own.database === database) {
    return own.serverId === place.serverId;
  }
  // By hand. An address that no entry names can still be another name of the right one.
  const there = yield* Effect.filter([...servers], ([, server]) => isAt(list.folder, server));
  return there.length === 0 || there.some(([id]) => id === place.serverId);
});
