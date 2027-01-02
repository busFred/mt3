/** Folders whose notes are on a server: what `bd` keeps in them, and how mt3 makes and removes it. */
import { type BeadsBook, BeadsError, type BeadsServer } from "@t3tools/contracts/beads";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import * as BdCli from "./BdCli.ts";
import type { Login } from "./BeadsSecrets.ts";
import { KEY_VARIABLE, writeKey } from "./bookKeys.ts";
import { hasUserSettings, isOfList, removeBeside } from "./listSwap.ts";
import { readList } from "./noteLists.ts";
import { makeList } from "./parts.ts";

/** What `bd` keeps of a list whose notes are on a server. Anything else may be the user's. */
const OF_A_CONNECTION =
  /^(?:\.env|\.gitignore|\.local_version|README\.md|config\.yaml|metadata\.json|last-touched|(?:sync|push)-state\.json|dolt|dolt-server\..*|.*\.lock(?:\.info)?)$/;

const Metadata = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));
const decodeMetadata = Schema.decodeEffect(Metadata);
const encodeMetadata = Schema.encodeEffect(Metadata);

const Settings = Schema.Struct({
  issue_prefix: Schema.optional(Schema.String),
  /** With it, bd writes new notes into another list. */
  "routing.mode": Schema.optional(Schema.String),
});

const fail = (message: string, failure: BeadsError["failure"] = "failed") =>
  new BeadsError({ failure, message });

export const makeServerFolders = Effect.gen(function* () {
  const bd = yield* BdCli.BdCli;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();

  const settingsOf = Effect.fnUntraced(function* (folder: string) {
    const found = yield* bd.read({ folder, args: ["config", "list"] }, Settings);
    if (found["routing.mode"] === undefined) return found;
    return yield* fail(`bd puts new notes of ${folder} into another list (routing.mode).`);
  });

  /** In `config.yaml`, where `bd` wants the port; it warns about the one in `metadata.json`. */
  const pointAt = Effect.fnUntraced(
    function* (folder: string, { host, port }: Pick<BeadsServer, "host" | "port">) {
      const beads = path.join(folder, ".beads");
      const metadataPath = path.join(beads, "metadata.json");
      yield* bd.write({
        folder,
        args: ["config", "set", "dolt.port", String(port)],
        // It opens the notes before it saves the setting, and only these win over the old address.
        env: { BEADS_DOLT_SERVER_HOST: host, BEADS_DOLT_SERVER_PORT: String(port) },
      });
      const { dolt_server_port: _port, ...metadata } = yield* fs
        .readFileString(metadataPath)
        .pipe(Effect.flatMap(decodeMetadata));
      yield* writeFileStringAtomically({
        filePath: metadataPath,
        contents: yield* encodeMetadata({ ...metadata, dolt_server_host: host }),
      });
      // What bd last used would win.
      yield* fs.remove(path.join(beads, "dolt-server.port"), { force: true });
    },
    Effect.provideContext(files),
    Effect.mapError((cause) =>
      cause._tag === "BeadsError" ? cause : fail("The server's address could not be saved."),
    ),
  );

  /** Whether `.beads` holds nothing but a connection, so it can go without losing a note. */
  const isOnlyConnection = Effect.fnUntraced(function* (folder: string) {
    return (
      (yield* canBeDropped(folder)) &&
      (yield* fs.readDirectory(path.join(folder, ".beads"))).every((name) =>
        OF_A_CONNECTION.test(name),
      )
    );
  });
  /** Whether a list is nothing but a connection, whatever else of the user's lies beside it. */
  const canBeDropped = Effect.fnUntraced(function* (folder: string) {
    const beads = path.join(folder, ".beads");
    const names = (yield* fs.readDirectory(beads)).filter(isOfList);
    if (!names.every((name) => OF_A_CONNECTION.test(name))) return false;
    if (yield* hasUserSettings(folder)) return false;
    return (
      !names.includes("dolt") || (yield* fs.readDirectory(path.join(beads, "dolt"))).length === 0
    );
  }, Effect.provideContext(files));
  const removeConnection = Effect.fnUntraced(function* (folder: string) {
    // Half of it would be worse: without its settings bd starts an empty list in what is left.
    yield* fs.remove(path.join(folder, ".beads"), { recursive: true, force: true });
    yield* fs.remove(path.join(folder, ".beads.gate.lock"), { force: true });
  });

  /** Points a folder without notes at a database, as `bd` itself does it. */
  const connectFolder = Effect.fn("beads.connectFolder")(
    function* (
      { database, prefix }: Pick<BeadsBook, "database" | "prefix">,
      server: Pick<BeadsServer, "host" | "port">,
      { user, key }: Login,
      folder: string,
    ) {
      const beads = path.join(folder, ".beads");
      const wasThere = yield* fs.exists(beads);
      if (wasThere && ((yield* readList(folder)) !== null || !(yield* isOnlyConnection(folder)))) {
        return yield* fail(
          `There are other notes in ${folder} already. They were left as they are: move or stop them first.`,
          "exists",
        );
      }
      yield* fs.makeDirectory(folder, { recursive: true });
      yield* Effect.gen(function* () {
        yield* makeList(bd, {
          folder,
          args: [
            "--server",
            "--external",
            `--server-host=${server.host}`,
            `--server-port=${server.port}`,
            `--server-user=${user}`,
            `--database=${database}`,
            `--prefix=${prefix}`,
          ],
          // The address once more: only then bd believes that one on another machine is meant.
          env: { [KEY_VARIABLE]: Redacted.value(key), BEADS_DOLT_SERVER_HOST: server.host },
        });
        yield* writeKey(folder, key);
        // Else bd starts an empty server of its own, where Dolt is installed, when this one is off.
        yield* bd.write({ folder, args: ["config", "set", "dolt.auto-start", "false"] });
        yield* pointAt(folder, server);
        yield* settingsOf(folder);
        yield* bd.counts(folder);
      }).pipe(
        Effect.onError(() => (wasThere ? Effect.void : Effect.ignore(removeConnection(folder)))),
      );
    },
    Effect.provideContext(files),
    Effect.mapError((cause) =>
      cause._tag === "BeadsError" ? cause : fail("The folder of these notes could not be written."),
    ),
  );

  /** Of a connection that was put aside. False when there is more than that in the folder, which stays. */
  const removeOldConnection = Effect.fnUntraced(
    function* (old: string) {
      const isMore =
        (yield* fs.exists(path.join(old, ".beads"))) && !(yield* isOnlyConnection(old));
      if (!isMore) yield* removeBeside(old);
      return !isMore;
    },
    Effect.provideContext(files),
    Effect.orElseSucceed(() => false),
  );

  return {
    settingsOf,
    pointAt,
    connectFolder,
    canBeDropped,
    removeOldConnection,
  };
});
