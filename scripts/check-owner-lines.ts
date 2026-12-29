#!/usr/bin/env node
// Checks in the built desktop app what the owner never wants to see broken again. It runs before
// each release, and one failure stops it. docs/internals/15_testing.md says how to add a line.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Net from "@t3tools/shared/Net";
import { parseThemeImport } from "@t3tools/shared/vscodeThemeImport";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import { driven, OwnerLinesError, startApp, startMachine } from "./owner-lines/app.ts";
import {
  type Break,
  type Desk,
  makeDesk,
  type OwnerLine,
  type Problem,
} from "./owner-lines/desk.ts";
import { makeHome } from "./owner-lines/home.ts";
import { CHAT_LINES } from "./owner-lines/lines/chat.ts";
import { LIST_LINES } from "./owner-lines/lines/list.ts";
import { LOOK_LINES } from "./owner-lines/lines/look.ts";
import { MACHINE_LINES } from "./owner-lines/lines/machines.ts";
import { checkProgram, PROGRAM_LINE } from "./owner-lines/lines/program.ts";
import { settingsOf } from "./owner-lines/lines/settings.ts";
import { TYPING_LINES } from "./owner-lines/lines/typing.ts";

const LINES = [...LIST_LINES, ...CHAT_LINES, ...TYPING_LINES, ...LOOK_LINES, ...MACHINE_LINES];
const LINE_LIMIT = Duration.seconds(100);

interface Result {
  readonly number: number;
  readonly broken: Break | null;
  readonly seconds: number;
  readonly problems: ReadonlyArray<Problem>;
  readonly notHere: ReadonlyArray<string>;
}

interface Turn {
  readonly line: OwnerLine;
  readonly broken: Break | null;
}

const RepoRoot = Effect.flatMap(Path.Path, (path) =>
  path.fromFileUrl(new URL("..", import.meta.url)),
);

const encodeThemes = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

/** The app's storage with the theme file as its theme, read by the app's own import. */
const themeStorage = Effect.fn("ownerLines.themeStorage")(function* (repository: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const own = parseThemeImport(
    yield* fs.readFileString(path.join(repository, "scripts/owner-lines/theme.json")),
  );
  return {
    "t3code:themes:v1": yield* encodeThemes([{ version: 1, name: own.label, ...own }]),
    "t3code:theme": own.id,
  };
});

/** A folder for homes. Its server can write for a moment after its app has ended. */
const makeRoot = Effect.fn("ownerLines.makeRoot")(function* (name: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* Effect.acquireRelease(
    fs.makeTempDirectory({ prefix: `owner-lines-${name}-` }),
    (root) =>
      fs.remove(root, { recursive: true, force: true }).pipe(
        Effect.retry({ times: 20, schedule: Schedule.spaced("500 millis") }),
        Effect.catch(() => Effect.logWarning(`Could not remove ${root}.`)),
      ),
  );
});

const runTurn = Effect.fn("ownerLines.runTurn")(function* (desk: Desk, { broken, line }: Turn) {
  const started = yield* Clock.currentTimeMillis;
  desk.begin(line.number, broken);
  const ended = yield* driven("The check could not finish", () => line.check(desk)).pipe(
    Effect.timeoutOrElse({
      duration: LINE_LIMIT,
      orElse: () =>
        Effect.fail(
          new OwnerLinesError({
            message: `The check did not end within ${Duration.toSeconds(LINE_LIMIT)} seconds.`,
          }),
        ),
    }),
    Effect.as(true),
    Effect.catchTags({
      OwnerLinesError: ({ message }) =>
        driven("Take a picture", () =>
          desk.problem("the check ends", message.split("\n")[0] ?? ""),
        ).pipe(Effect.ignore, Effect.as(false)),
    }),
  );
  const seconds = ((yield* Clock.currentTimeMillis) - started) / 1000;
  return {
    ended,
    result: { number: line.number, broken, seconds, ...desk.found() } satisfies Result,
  };
});

/** Runs the lines of one group in one app; after a check that did not end, in a new one. */
const runGroup = Effect.fn("ownerLines.runGroup")(function* (input: {
  readonly repository: string;
  readonly artifacts: string;
  readonly group: OwnerLine["group"];
  readonly turns: ReadonlyArray<Turn>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { artifacts, group, repository, turns } = input;
  const root = yield* makeRoot(group);
  const home = path.join(root, "first");
  const other = path.join(root, "second");
  const hasMachine = turns.some(({ line }) => MACHINE_LINES.includes(line));
  const [seeded] = yield* Effect.all(
    [
      makeHome({ repository, root: home, machine: "first" }),
      hasMachine ? makeHome({ repository, root: other, machine: "second" }) : Effect.void,
    ],
    { concurrency: 2 },
  );
  const machine = hasMachine ? yield* startMachine({ repository, home: other }) : null;
  const storage = yield* themeStorage(repository);
  const results: Array<Result> = [];
  while (results.length < turns.length) {
    const before = results.length;
    yield* Effect.gen(function* () {
      const app = yield* startApp({ repository, home });
      const desk = makeDesk({ app, seeded, artifacts, repository, machine, storage });
      for (const turn of turns.slice(results.length)) {
        const { ended, result } = yield* runTurn(desk, turn);
        results.push(result);
        yield* Console.log(
          `line ${result.number}${result.broken === null ? "" : " broken on purpose"}: ${result.problems.length === 0 ? "nothing found" : `${result.problems.length} found`}, ${result.seconds.toFixed(0)} s`,
        );
        if (!ended) {
          yield* fs.writeFileString(
            path.join(artifacts, `line-${turn.line.number}-app.log`),
            yield* app.log,
          );
          return;
        }
      }
    }).pipe(Effect.scoped);
    if (results.length === before)
      return yield* new OwnerLinesError({ message: "The app ran no check." });
  }
  return results;
});

const noticed = (result: Result, asItIs: Result | undefined) =>
  result.problems.some(
    ({ measured, part }) =>
      part === result.broken?.part &&
      !asItIs?.problems.some((known) => known.part === part && known.measured === measured),
  );

const report = (results: ReadonlyArray<Result>, seconds: number, artifacts: string) => {
  const says = new Map<number, string>(
    [...LINES, PROGRAM_LINE].map((line) => [line.number, line.says]),
  );
  const asItIs = results.filter(({ broken }) => broken === null);
  const rows = asItIs.flatMap(({ notHere, number, problems, seconds: took }) => [
    `${String(number).padStart(4)}  ${problems.length > 0 ? "FAILED" : "passed"}  ${took.toFixed(0).padStart(4)} s  ${says.get(number)}`,
    ...problems.map(
      ({ measured, part, picture }) =>
        `                    - ${part}: ${measured}${picture === null ? "" : `\n                      ${picture}`}`,
    ),
    ...notHere.map((reason) => `                    NOT CHECKED HERE: ${reason}`),
  ]);
  const proofs = results.flatMap((result) => {
    if (result.broken === null) return [];
    const isNoticed = noticed(
      result,
      asItIs.find(({ number }) => number === result.number),
    );
    return [
      `${String(result.number).padStart(4)}  ${isNoticed ? "noticed" : "NOT NOTICED"}  ${result.seconds.toFixed(0)} s  ${result.broken.how}`,
      ...(isNoticed
        ? []
        : result.problems.map(({ measured, part }) => `        - ${part}: ${measured}`)),
    ];
  });
  const failed = asItIs.filter(({ problems }) => problems.length > 0).length;
  return [
    "Line  Result    Time  What the owner wants",
    ...rows,
    ...(proofs.length === 0 ? [] : ["", "Broken on purpose:", ...proofs]),
    "",
    `${asItIs.length - failed} passed, ${failed} failed, in ${seconds.toFixed(0)} s.${
      failed === 0 ? "" : ` Pictures: ${artifacts}`
    }`,
  ].join("\n");
};

const checkOwnerLines = Effect.fn("checkOwnerLines")(function* (input: {
  readonly line: Option.Option<string>;
  readonly artifactsDir: Option.Option<string>;
  readonly prove: boolean;
  readonly saveSettings: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repository = yield* RepoRoot;
  const started = yield* Clock.currentTimeMillis;
  const artifacts = Option.isSome(input.artifactsDir)
    ? path.resolve(input.artifactsDir.value)
    : yield* fs.makeTempDirectory({ prefix: "owner-lines-pictures-" });
  yield* fs.makeDirectory(artifacts, { recursive: true });

  if (input.saveSettings) {
    const root = path.join(yield* makeRoot("settings"), "first");
    const seeded = yield* makeHome({ repository, root, machine: "first" });
    const app = yield* startApp({ repository, home: root });
    const desk = makeDesk({
      app,
      seeded,
      artifacts,
      repository,
      machine: null,
      storage: yield* themeStorage(repository),
    });
    const { settings } = yield* driven("Read the settings", async () => {
      await desk.fresh();
      return settingsOf(desk);
    });
    yield* fs.writeFileString(
      path.join(repository, "scripts/owner-lines/settings.json"),
      `[\n${settings.map((each) => `  "${each}"`).join(",\n")}\n]\n`,
    );
    return yield* Console.log(`${settings.length} settings saved.`);
  }

  const known = [...LINES.map(({ number }) => number), PROGRAM_LINE.number];
  const wanted = Option.isNone(input.line)
    ? known
    : input.line.value.split(",").map((part) => Number(part.trim()));
  const unknown = wanted.filter((number) => !known.includes(number));
  if (unknown.length > 0)
    return yield* new OwnerLinesError({ message: `There is no line ${unknown.join(", ")}.` });

  const turns = LINES.filter(({ number }) => wanted.includes(number)).flatMap(
    (line): ReadonlyArray<Turn> =>
      [null, ...(input.prove ? line.breaks : [])].map((broken) => ({ line, broken })),
  );
  const groups = Map.groupBy(turns, ({ line }) => line.group);
  const results = (yield* Effect.forEach(
    groups,
    ([group, ofGroup]) =>
      runGroup({ repository, artifacts, group, turns: ofGroup }).pipe(
        Effect.scoped,
        Effect.catch((error) =>
          Effect.succeed(
            ofGroup.map(({ broken, line }): Result => ({
              number: line.number,
              broken,
              seconds: 0,
              problems: [{ part: "the app starts", measured: error.message, picture: null }],
              notHere: [],
            })),
          ),
        ),
      ),
    { concurrency: "unbounded" },
  )).flat();
  if (wanted.includes(PROGRAM_LINE.number))
    for (const broken of [null, ...(input.prove ? PROGRAM_LINE.breaks : [])])
      results.push({
        number: PROGRAM_LINE.number,
        broken,
        seconds: 0,
        ...(yield* checkProgram(repository, broken)),
      });

  const inOrder = results.toSorted((a, b) => a.number - b.number);
  const seconds = ((yield* Clock.currentTimeMillis) - started) / 1000;
  yield* Console.log(report(inOrder, seconds, artifacts));
  const isBroken = inOrder.some(({ broken, problems }) => broken === null && problems.length > 0);
  const isBlind = inOrder.some(
    (result) =>
      result.broken !== null &&
      !noticed(
        result,
        inOrder.find(({ broken, number }) => broken === null && number === result.number),
      ),
  );
  if (isBroken || isBlind)
    yield* Effect.sync(() => {
      process.exitCode = 1;
    });
});

const command = Command.make(
  "check-owner-lines",
  {
    line: Flag.String("line").pipe(
      Flag.withDescription("Only these lines, such as 1,6."),
      Flag.optional,
    ),
    artifactsDir: Flag.String("artifacts-dir").pipe(
      Flag.withDescription("Where the pictures of failures go."),
      Flag.optional,
    ),
    prove: Flag.Boolean("prove").pipe(
      Flag.withDescription("Also break the app on purpose and see that each check notices."),
      Flag.withDefault(false),
    ),
    saveSettings: Flag.Boolean("save-settings").pipe(
      Flag.withDescription("Write the settings this app shows to owner-lines/settings.json."),
      Flag.withDefault(false),
    ),
  },
  checkOwnerLines,
).pipe(Command.withDescription("Check in the built app what the owner wants to stay as it is."));

if (import.meta.main)
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.scoped,
    Effect.provide(Layer.provideMerge(Net.layer, NodeServices.layer)),
    NodeRuntime.runMain,
  );
