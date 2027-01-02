/** The key of a book on a server, in the place where `bd` reads it: `.beads/.env`. */
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { Login } from "./BeadsSecrets.ts";

export const KEY_VARIABLE = "BEADS_DOLT_PASSWORD";
const LINE = new RegExp(`^[ \\t]*(?:export[ \\t]+)?${KEY_VARIABLE}[ \\t]*=.*$`, "m");

const Connection = Schema.fromJsonString(
  Schema.Struct({
    dolt_server_user: Schema.optional(Schema.String),
    dolt_server_host: Schema.optional(Schema.String),
    dolt_server_port: Schema.optional(Schema.Number),
    dolt_database: Schema.optional(Schema.String),
  }),
);

/** How a folder's notes say where they are on a server. */
export const readConnection = Effect.fn("beads.readConnection")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settings = yield* fs
    .readFileString(path.join(folder, ".beads", "config.yaml"))
    .pipe(Effect.orElseSucceed(() => ""));
  // Where `bd` wants it now. Lists from before have it in the other file.
  const port = /^\s*(?:dolt\.)?port:\s*["']?(\d+)/m.exec(settings)?.[1];
  return yield* fs.readFileString(path.join(folder, ".beads", "metadata.json")).pipe(
    Effect.flatMap(Schema.decodeEffect(Connection)),
    Effect.map((found) => ({
      user: found.dolt_server_user ?? null,
      host: found.dolt_server_host ?? null,
      port: port === undefined ? (found.dolt_server_port ?? null) : Number(port),
      database: found.dolt_database ?? null,
    })),
    Effect.orElseSucceed(() => null),
  );
});

const envPath = (path: Path.Path, folder: string) => path.join(folder, ".beads", ".env");

export const readKey = Effect.fn("beads.readKey")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const text = yield* fs.readFileString(envPath(path, folder)).pipe(Effect.orElseSucceed(() => ""));
  const value =
    LINE.exec(text)?.[0]
      .replace(/^[^=]*=\s*/, "")
      .trim() ?? "";
  const key = /^(["'])(.*)\1$/.exec(value)?.[2] ?? value;
  return key === "" ? null : Redacted.make(key);
});

export const readLogin = Effect.fn("beads.readLogin")(function* (folder: string) {
  const key = yield* readKey(folder);
  const user = (yield* readConnection(folder))?.user ?? null;
  return key === null || user === null ? null : ({ user, key } satisfies Login);
});

/** Leaves the other lines of the file as they are. Null takes the key away. */
export const writeKey = Effect.fn("beads.writeKey")(function* (
  folder: string,
  key: Redacted.Redacted | null,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = envPath(path, folder);
  const isThere = yield* fs.exists(filePath);
  if (key === null && !isThere) return;
  // A file that others could read would keep its mode.
  if (isThere) yield* fs.chmod(filePath, 0o600);
  const before = isThere ? yield* fs.readFileString(filePath) : "";
  const line = key === null ? "" : `${KEY_VARIABLE}=${Redacted.value(key)}`;
  const contents = LINE.test(before)
    ? before.replace(LINE, () => line)
    : `${before}${before === "" || before.endsWith("\n") ? "" : "\n"}${line}\n`;
  yield* writeFileStringAtomically({ filePath, contents });
});
