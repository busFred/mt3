import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { createBuildConfig } from "../../build-desktop-artifact.ts";
import type { Break } from "../desk.ts";
import expected from "../program.json" with { type: "json" };

const WindowsBuild = Schema.Struct({
  appId: Schema.String,
  productName: Schema.String,
  nsis: Schema.Record(Schema.String, Schema.Unknown),
  win: Schema.Struct({
    target: Schema.Unknown,
    executableName: Schema.optional(Schema.String),
  }),
});

const PROGRAM_PART = "the program keeps its name and ids";

/**
 * Windows finds the Start menu entry, the taskbar pin and the program to update by these values.
 * The rest needs a Windows computer.
 */
export const checkProgram = Effect.fn("ownerLines.checkProgram")(function* (
  repository: string,
  broken: Break | null,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const build = yield* createBuildConfig(
    "win",
    "nsis",
    "0.1.0",
    false,
    false,
    undefined,
    undefined,
  ).pipe(Effect.flatMap(Schema.decodeUnknownEffect(WindowsBuild)));
  const environment = yield* fs.readFileString(
    path.join(repository, "apps/desktop/src/app/DesktopEnvironment.ts"),
  );
  const builder = yield* fs.readFileString(
    path.join(repository, "scripts/build-desktop-artifact.ts"),
  );
  const now = {
    appId: build.appId,
    productName: broken?.value ?? build.productName,
    executableName: build.win.executableName ?? null,
    taskbarId:
      /appUserModelId: [\s\S]{0,120}?isDevelopment \? "[^"]+" : "([^"]+)"/.exec(environment)?.[1] ??
      null,
    // The installer's folder has the name of the package that the build puts together.
    packageName: /const stagePackageJson[\s\S]{0,80}?name: "([^"]+)"/.exec(builder)?.[1] ?? null,
    target: build.win.target,
    installer: build.nsis,
  } satisfies Record<keyof typeof expected, unknown>;
  const problems = Object.entries(expected).flatMap(([name, value]) => {
    const is = now[name as keyof typeof expected];
    return JSON.stringify(is) === JSON.stringify(value)
      ? []
      : [
          {
            part: PROGRAM_PART,
            measured: `${name} is ${JSON.stringify(is)}, before it was ${JSON.stringify(value)}.`,
            picture: null,
          },
        ];
  });
  return {
    problems,
    notHere: ["The entry and the pin after a real update: only on a Windows computer."],
  };
});

export const PROGRAM_LINE = {
  number: 20,
  says: "An update keeps the name, the Start menu entry and the taskbar pin.",
  breaks: [
    {
      how: "The build has another name for the program.",
      part: PROGRAM_PART,
      value: "mt3 (new)",
    },
  ],
} as const satisfies { number: number; says: string; breaks: ReadonlyArray<Break> };
