// oxlint-disable effecttsgo/node-builtin-import -- Effect has no incremental digest.
/** The program Dolt: the database server that books on a server are in, and the way to ask one. */
import * as NodeCrypto from "node:crypto";
import * as EffectNodeStream from "@effect/platform-node/NodeStream";
import { BeadsError } from "@t3tools/contracts/beads";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Tar from "tar";

import { runCommand, shownOutput } from "../agentFiles/runCommand.ts";
import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import { openZipArchive } from "../zipArchive.ts";
import type { Report } from "./parts.ts";

/** Before 2.8.3 a server on Windows could hang at its start (dolthub/dolt#12890). */
export const DOLT_VERSION = "2.9.1";

interface Archive {
  readonly name: string;
  readonly bytes: number;
  readonly sha256: string;
}
const WINDOWS: Archive = {
  name: "dolt-windows-amd64",
  bytes: 40_784_251,
  sha256: "bd4eda2b2cbef0f07ab1387ebf41f878f1063068613980fa9dc52ccd9eae7f00",
};
const ARCHIVES: Readonly<Partial<Record<`${NodeJS.Platform}-${string}`, Archive>>> = {
  "linux-x64": {
    name: "dolt-linux-amd64",
    bytes: 44_720_407,
    sha256: "1fec77161092096c88d5e8cc3be777316041c1c45bd9f12df974829cdd64fe73",
  },
  "linux-arm64": {
    name: "dolt-linux-arm64",
    bytes: 41_383_631,
    sha256: "47e97a089555bc77241ebd03562b1617d529dc60d8b45dfe1f94fc69b0ec13ef",
  },
  "darwin-x64": {
    name: "dolt-darwin-amd64",
    bytes: 44_362_203,
    sha256: "a43a4f09ceb8bd1dacd5b46727c5eb5f20e15f63b7620a26bb4120bb1e0669f6",
  },
  "darwin-arm64": {
    name: "dolt-darwin-arm64",
    bytes: 41_782_429,
    sha256: "9774d944d6a36cafba581b5a34657985da1833e1e85888bee37dee534421c1e0",
  },
  "win32-x64": WINDOWS,
  // There is none for Windows on ARM, which runs this one.
  "win32-arm64": WINDOWS,
};
const MAX_PROGRAM_BYTES = 512 * 1024 * 1024;

export interface DoltLogin {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly key: Redacted.Redacted;
}

const Answer = Schema.fromJsonString(
  Schema.Struct({
    rows: Schema.optional(Schema.Array(Schema.Record(Schema.String, Schema.Unknown))),
  }),
);
const decodeAnswer = Schema.decodeEffect(Answer);
export type DoltRow = Readonly<Record<string, unknown>>;

export class Dolt extends Context.Service<
  Dolt,
  {
    /** The pinned program, fetched and checked first when it is not here yet. */
    readonly install: (report: Report) => Effect.Effect<string, BeadsError>;
    /**
     * Runs statements on a server, which answers the rows of each. Neither a key nor a statement
     * stands on a command line or in an error.
     */
    readonly ask: (
      login: DoltLogin,
      statements: ReadonlyArray<string>,
      options?: {
        readonly timeout?: Duration.Input;
        /** The one they are about, where it matters. */
        readonly database?: string;
      },
    ) => Effect.Effect<ReadonlyArray<ReadonlyArray<DoltRow>>, BeadsError>;
    /** All of what the program may see of this machine's environment. */
    readonly environment: Effect.Effect<Record<string, string>>;
  }
>()("t3/beads/Dolt") {}

/** A text in a statement. */
export const quoted = (text: string) => `'${text.replaceAll("\\", "\\\\").replaceAll("'", "''")}'`;
/** A name of a database or table in a statement. */
export const named = (name: string) => `\`${name.replaceAll("`", "``")}\``;

/** Only what comes after the statement, which Dolt repeats and which can hold a new key. */
const REFUSED = /Error (\d+) \(\w+\): (.+)/;

const failed = (message: string, failure: BeadsError["failure"] = "failed") =>
  new BeadsError({ failure, message });
const notInstalled = (detail: string) => failed(`Dolt could not be installed: ${detail}`);

const ACCESS_DENIED = "1045";
const PASSED_ON = /^(?:PATH|SYSTEMROOT|WINDIR|TEMP|TMP|TMPDIR|TZ)$/i;

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const runner = yield* ProcessRunner.ProcessRunner;
  const config = yield* ServerConfig.ServerConfig;
  const platform = yield* HostProcess.Platform;
  const archive = ARCHIVES[`${platform}-${yield* HostProcess.Architecture}`];
  const isZip = platform === "win32";
  const programName = isZip ? "dolt.exe" : "dolt";
  const tools = path.join(config.baseDir, "tools", "dolt");
  const folder = path.join(tools, DOLT_VERSION);
  const program = path.join(folder, programName);
  const home = path.join(tools, "home");
  const installing = yield* Semaphore.make(1);

  const environment = Effect.map(HostProcess.Environment, (server) => ({
    ...Object.fromEntries(
      Object.entries(server).filter(
        (entry): entry is [string, string] => PASSED_ON.test(entry[0]) && entry[1] !== undefined,
      ),
    ),
    // Without one of its own it reads and writes the user's.
    HOME: home,
    USERPROFILE: home,
    DOLT_ROOT_PATH: home,
    DOLT_DISABLE_EVENT_FLUSH: "1",
  }));

  const download = Effect.fn("Dolt.download")(
    function* ({ name, bytes, sha256 }: Archive, file: string) {
      const url = `https://github.com/dolthub/dolt/releases/download/v${DOLT_VERSION}/${name}`;
      const response = yield* http
        .execute(HttpClientRequest.get(`${url}${isZip ? ".zip" : ".tar.gz"}`))
        .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
      const hash = NodeCrypto.createHash("sha256");
      let received = 0;
      const wrong = notInstalled("the download is not the file that is expected.");
      yield* response.stream.pipe(
        Stream.tap((chunk) =>
          Effect.suspend(() => {
            received += chunk.byteLength;
            hash.update(chunk);
            return received > bytes ? Effect.fail(wrong) : Effect.void;
          }),
        ),
        Stream.run(fs.sink(file, { flag: "wx", mode: 0o600 })),
      );
      if (received !== bytes || hash.digest("hex") !== sha256) return yield* wrong;
    },
    Effect.timeout("10 minutes"),
    Effect.mapError((cause) =>
      cause._tag === "BeadsError" ? cause : notInstalled("github.com could not be reached."),
    ),
  );

  /** Takes only the program out of the archive. */
  const unpack = Effect.fn("Dolt.unpack")(function* (name: string, file: string, to: string) {
    const broken = notInstalled("its archive could not be unpacked.");
    const wanted = `${name}/bin/${programName}`;
    if (!isZip) {
      yield* Effect.tryPromise({
        try: () =>
          Tar.extract({
            cwd: path.dirname(to),
            file,
            strict: true,
            preserveOwner: false,
            strip: 2,
            filter: (entry, { size }) => entry === wanted && size < MAX_PROGRAM_BYTES,
          }),
        catch: () => broken,
      });
      return;
    }
    const zip = yield* openZipArchive(file, () => broken);
    for (;;) {
      const entry = yield* zip.next;
      if (entry === null) return yield* broken;
      if (entry.fileName !== wanted) continue;
      if (entry.uncompressedSize > MAX_PROGRAM_BYTES) return yield* broken;
      const readable = yield* zip.streamEntry(entry);
      return yield* EffectNodeStream.fromReadable<Uint8Array, BeadsError>({
        evaluate: () => readable,
        onError: () => broken,
      }).pipe(Stream.run(fs.sink(to, { flag: "wx", mode: 0o700 })));
    }
  }, Effect.scoped);

  const install: Dolt["Service"]["install"] = Effect.fn("Dolt.install")(
    function* (report) {
      if (yield* fs.exists(program)) return program;
      if (archive === undefined) {
        return yield* notInstalled("there is none for this kind of machine.");
      }
      yield* fs.makeDirectory(tools, { recursive: true });
      // Beside its place, so that only a whole and checked program gets there.
      const draft = yield* fs.makeTempDirectoryScoped({ directory: tools, prefix: ".install-" });
      const file = path.join(draft, "archive");
      const unpacked = path.join(draft, "program");
      yield* report("downloading");
      yield* download(archive, file);
      yield* report("installing");
      yield* fs.makeDirectory(unpacked);
      yield* unpack(archive.name, file, path.join(unpacked, programName));
      yield* fs.chmod(path.join(unpacked, programName), 0o700);
      yield* fs.remove(folder, { recursive: true, force: true });
      yield* fs.rename(unpacked, folder);
      return program;
    },
    Effect.scoped,
    Effect.mapError((cause) =>
      cause._tag === "BeadsError" ? cause : notInstalled("its files could not be written."),
    ),
    installing.withPermits(1),
  );

  const ask: Dolt["Service"]["ask"] = Effect.fn("Dolt.ask")(function* (login, statements, options) {
    const command = yield* install(() => Effect.void);
    yield* fs.makeDirectory(home, { recursive: true }).pipe(Effect.ignore);
    const server = yield* HostProcess.Environment;
    const { code, stdout, stderr } = yield* runCommand(runner, {
      command,
      args: [
        `--host=${login.host}`,
        `--port=${login.port}`,
        `--user=${login.user}`,
        ...(options?.database === undefined ? [] : [`--use-db=${options.database}`]),
        "--no-tls",
        "sql",
        "--result-format=json",
      ],
      cwd: home,
      env: {
        // The runner adds the server's own to it.
        ...Object.fromEntries(Object.keys(server).map((name) => [name, undefined])),
        ...(yield* environment),
        DOLT_CLI_PASSWORD: Redacted.value(login.key),
      },
      stdin: statements.map((statement) => `${statement};\n`).join(""),
      timeout: options?.timeout ?? "20 seconds",
    });
    if (code !== 0) {
      const at = `${login.host}:${login.port}`;
      const [, number, said] = REFUSED.exec(stderr || stdout) ?? [];
      if (number === ACCESS_DENIED) return yield* failed(`${at} does not take this key.`);
      return yield* said === undefined
        ? failed(`The server at ${at} does not answer.`, "unreachable")
        : failed(`The server at ${at} says: ${shownOutput(said)}`);
    }
    return yield* Effect.forEach(
      stdout.split("\n").filter((line) => line.trim() !== ""),
      (line) => Effect.map(decodeAnswer(line), ({ rows }) => rows ?? []),
    ).pipe(Effect.mapError(() => failed("The server gave an answer that cannot be read.")));
  });

  return Dolt.of({ install, ask, environment });
});

export const layer = Layer.effect(Dolt, make);
