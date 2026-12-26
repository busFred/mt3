import * as NodeUtil from "node:util";

import { upsertServiceEnv } from "@t3tools/shared/serviceEnv";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

const read = Effect.fn("DesktopServiceEnv.read")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const path = environment.path.join(environment.baseDir, "service.env");
  const contents = yield* fs
    .readFileString(path)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed("")));
  return { path, contents };
});

/** What `service.env` names for the background service of this T3 home. */
export const readServiceEnv = Effect.fn("DesktopServiceEnv.readServiceEnv")(function* () {
  const { contents } = yield* read();
  return Object.fromEntries(
    Object.entries(NodeUtil.parseEnv(contents)).flatMap(([key, value]) =>
      value === undefined ? [] : [[key, value] as const],
    ),
  );
});

/** Sets or removes (`undefined`) entries; every other line stays as the user wrote it. */
export const updateServiceEnv = Effect.fn("DesktopServiceEnv.updateServiceEnv")(function* (
  entries: Readonly<Record<string, string | undefined>>,
) {
  if (Object.keys(entries).length === 0) return;
  const fs = yield* FileSystem.FileSystem;
  const { path, contents } = yield* read();
  const next = upsertServiceEnv(contents, entries);
  if (next !== contents) yield* fs.writeFileString(path, next);
});

/** One value, parsed as the server parses it. */
export const parseServiceEnv = <A>(
  env: Readonly<Record<string, string>>,
  config: Config.Config<A>,
) => config.parse(ConfigProvider.fromEnv({ env }));
