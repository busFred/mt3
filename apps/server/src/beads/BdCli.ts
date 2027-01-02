/** Runs the user's `bd` on one list of notes. */
import { type BeadsCounts, BeadsError, type BeadsProgram } from "@t3tools/contracts/beads";
import { NonNegativeInt } from "@t3tools/contracts/baseSchemas";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { mergePathEntries, resolveCommandPath } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { gitEnvironment, runCommand, shownOutput } from "../agentFiles/runCommand.ts";
import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";

/** One that waits for another to finish writing is not stuck yet. */
const READ_TIMEOUT = Duration.seconds(20);
const WRITE_TIMEOUT = Duration.minutes(2);

/** A shell's own would win over the list's folder, and two of them allow changing its storage. */
const OF_BD = /^(?:BEADS|BD)_/i;

const decodeVersion = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
);
const Status = Schema.Struct({ summary: Schema.Struct({ total_issues: NonNegativeInt }) });
/** Beside the facts stands a number, the version of this answer. */
const Facts = Schema.Record(Schema.String, Schema.Unknown);

export interface BdCall {
  /** The folder that holds `.beads`. */
  readonly folder: string;
  readonly args: ReadonlyArray<string>;
  readonly timeout?: Duration.Input;
  /** Such as a new key, which must be on no command line. */
  readonly env?: Readonly<Record<string, string>>;
}

export class BdCli extends Context.Service<
  BdCli,
  {
    /** The user's own before the one mt3 installed; null without any. */
    readonly find: Effect.Effect<BeadsProgram | null>;
    /** Where mt3 puts the one it installs. */
    readonly ownPath: string;
    /** Changes a list. */
    readonly write: (call: BdCall) => Effect.Effect<string, BeadsError>;
    /** Never changes one, also not when it is of an older version. */
    readonly read: <S extends Schema.Decoder<unknown>>(
      call: BdCall,
      answer: S,
    ) => Effect.Effect<S["Type"], BeadsError>;
    readonly counts: (folder: string) => Effect.Effect<BeadsCounts, BeadsError>;
  }
>()("t3/beads/BdCli") {}

const failed = (message: string) => new BeadsError({ failure: "failed", message });

const make = Effect.gen(function* () {
  const runner = yield* ProcessRunner.ProcessRunner;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const platform = yield* HostProcess.Platform;
  const ownPath = path.join(
    config.baseDir,
    "tools",
    "beads",
    platform === "win32" ? "bd.exe" : "bd",
  );
  const versions = new Map<string, string>();

  // Inside the span of the call it is for.
  const environment = Effect.fnUntraced(function* (own: Readonly<Record<string, string>>) {
    const base = yield* gitEnvironment();
    const cleaned = Object.fromEntries(
      Object.entries(base).map(([name, value]) => [name, OF_BD.test(name) ? undefined : value]),
    );
    return {
      ...cleaned,
      BD_DISABLE_METRICS: "1",
      BD_NON_INTERACTIVE: "1",
      BD_NO_REMOTE_ADOPT: "1",
      ...own,
    } satisfies NodeJS.ProcessEnv;
  });

  const find: BdCli["Service"]["find"] = Effect.gen(function* () {
    const env = yield* HostProcess.Environment;
    const home = platform === "win32" ? env.USERPROFILE : env.HOME;
    // Where bd's installers put it, which a server started without a login shell may not search.
    const installed =
      platform === "win32"
        ? env.LOCALAPPDATA && [path.join(env.LOCALAPPDATA, "Programs", "bd")]
        : [
            ...(home ? [path.join(home, ".local", "bin")] : []),
            "/usr/local/bin",
            "/opt/homebrew/bin",
          ];
    const searched = mergePathEntries(
      env.PATH ?? env.Path,
      (installed || []).join(platform === "win32" ? ";" : ":"),
      platform,
    );
    const theirs = yield* resolveCommandPath("bd", {
      env: { ...env, ...(searched === undefined ? {} : { PATH: searched }) },
    });
    const program = theirs ?? ((yield* fs.exists(ownPath)) ? ownPath : null);
    if (program === null) return null;
    const { mtime, size } = yield* fs.stat(program);
    const known = `${program}\0${size}\0${Option.getOrUndefined(mtime)?.getTime()}`;
    let version = versions.get(known);
    if (version === undefined) {
      const { code, stdout } = yield* runCommand(runner, {
        command: program,
        args: ["version", "--json"],
        cwd: config.baseDir,
        env: yield* environment({}),
        timeout: READ_TIMEOUT,
      });
      if (code !== 0) return null;
      ({ version } = yield* decodeVersion(stdout));
      versions.set(known, version);
    }
    return { version, path: program, isOurs: program === ownPath };
  }).pipe(
    Effect.catch((cause) => Effect.as(Effect.logDebug("bd could not be asked", { cause }), null)),
    Effect.provideContext(files),
    Effect.withSpan("BdCli.find"),
  );

  const run = Effect.fn("BdCli.run")(function* (call: BdCall, more: ReadonlyArray<string>) {
    const program = yield* find;
    if (program === null) {
      return yield* new BeadsError({
        failure: "no_bd",
        message: "The program bd (beads) is not on this machine.",
      });
    }
    const { code, stdout, stderr } = yield* runCommand(runner, {
      command: program.path,
      args: [...more, ...call.args],
      cwd: call.folder,
      // Named, or bd looks in the folders above too.
      env: yield* environment({ ...call.env, BEADS_DIR: path.join(call.folder, ".beads") }),
      timeout: call.timeout ?? READ_TIMEOUT,
    });
    if (code === 0) return stdout;
    if (stderr.includes("unknown flag: --no-adopt")) {
      return yield* failed(
        "This machine's bd is too old to set up notes. Update it under Version and updates.",
      );
    }
    if (`${stderr}${stdout}`.includes("binary knows up to")) {
      return yield* failed(
        "These notes need a newer bd than the one on this machine. Update it under Version and updates.",
      );
    }
    const said = shownOutput(stderr || stdout);
    return yield* failed(
      said === "" ? "bd did not answer in time." : `bd says: ${said.replace(/^Error: /, "")}`,
    );
  });

  const read: BdCli["Service"]["read"] = (call, answer) =>
    run(call, ["--readonly", "--json"]).pipe(
      Effect.flatMap((text) =>
        Schema.decodeEffect(Schema.fromJsonString(answer))(text).pipe(
          Effect.mapError(() => failed("bd gave an answer that this version cannot read.")),
        ),
      ),
    );

  return BdCli.of({
    find,
    ownPath,
    read,
    write: Effect.fn("BdCli.write")((call) =>
      run({ timeout: WRITE_TIMEOUT, ...call }, ["--actor", "mt3"]),
    ),
    counts: Effect.fn("BdCli.counts")(function* (folder) {
      const status = yield* read({ folder, args: ["status"] }, Status);
      const facts = yield* read({ folder, args: ["memories"] }, Facts);
      return {
        entries: status.summary.total_issues,
        facts: Object.values(facts).filter((value) => typeof value === "string").length,
      };
    }),
  });
});

export const layer = Layer.effect(BdCli, make);
