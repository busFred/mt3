// oxlint-disable effecttsgo/node-builtin-import -- Effect has no incremental digest.
/** The official releases of `bd`, and the file of one on this machine. */
import * as NodeCrypto from "node:crypto";

import { BeadsError } from "@t3tools/contracts/beads";
import { homebrewOwnershipFromCommandPath } from "@t3tools/provider-core/server/maintenanceResolver";
import { cliArchiveTarCommand, parseChecksums } from "@t3tools/shared/cliRelease";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { gitEnvironment, runCommand } from "../agentFiles/runCommand.ts";
import * as ProcessRunner from "../processRunner.ts";

const API = "https://api.github.com/repos/gastownhall/beads";
const DOWNLOADS = "https://github.com/gastownhall/beads/releases/download";
/** An archive has about 60 MB. */
const MAX_ARCHIVE_BYTES = 400 * 1024 * 1024;
const ASKING_TIMEOUT = "20 seconds";

const Latest = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.Boolean,
  prerelease: Schema.Boolean,
});
const Names = Schema.Array(Schema.Struct({ name: Schema.String }));

const fail = (message: string, failure: BeadsError["failure"] = "failed") =>
  new BeadsError({ failure, message });

const isBeadsError = Schema.is(BeadsError);
/** What failed in a way nobody foresaw goes to the log, and the user reads `message`. */
export const orSay =
  (message: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, BeadsError, R> =>
    effect.pipe(
      Effect.tapError((cause) =>
        isBeadsError(cause) ? Effect.void : Effect.logWarning(message, { cause }),
      ),
      Effect.mapError((cause) => (isBeadsError(cause) ? cause : fail(message))),
    );

/** Releases that are not finished have more behind the number. */
export const isStable = (version: string) => /^\d+\.\d+\.\d+$/.test(version);

const askGitHub = Effect.fn("beads.askGitHub")(function* <A>(
  address: string,
  answer: Schema.Codec<A>,
) {
  const http = yield* HttpClient.HttpClient;
  const response = yield* http.execute(
    HttpClientRequest.get(address).pipe(
      HttpClientRequest.setHeader("Accept", "application/vnd.github+json"),
    ),
  );
  const ok = yield* HttpClientResponse.filterStatusOk(response);
  return yield* ok.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(answer)));
}, Effect.timeout(ASKING_TIMEOUT));

export const newestRelease = Effect.fn("beads.newestRelease")(
  function* () {
    const { tag_name, draft, prerelease } = yield* askGitHub(`${API}/releases/latest`, Latest);
    const version = tag_name.replace(/^v/, "");
    if (draft || prerelease || !isStable(version)) {
      return yield* fail("The newest release of bd is not a finished one.");
    }
    return version;
  },
  Effect.catch((cause) =>
    Effect.logDebug("the releases of bd could not be read", { cause }).pipe(
      Effect.andThen(fail("GitHub does not say which version of bd is the newest.", "unreachable")),
    ),
  ),
);

/**
 * How a release stores notes: the number of its last migration, by its own source. Null when it does
 * not say. The program itself says so too, but only once it is here.
 */
export const storageOfRelease = Effect.fn("beads.storageOfRelease")(
  function* (version: string) {
    const files = yield* askGitHub(
      `${API}/contents/internal/storage/schema/migrations?ref=v${version}`,
      Names,
    );
    const numbers = files.flatMap(({ name }) => {
      const number = /^(\d+)_.*\.up\.sql$/.exec(name)?.[1];
      return number === undefined ? [] : [Number(number)];
    });
    return numbers.length === 0 ? null : Math.max(...numbers);
  },
  Effect.catch((cause) =>
    Effect.as(Effect.logDebug("a release of bd does not say how it stores", { cause }), null),
  ),
);

/** Null where there is no release for this kind of machine. */
export const archiveName = (version: string, platform: NodeJS.Platform, arch: string) => {
  const system = { linux: "linux", darwin: "darwin", win32: "windows" }[platform as string];
  const processor = { x64: "amd64", arm64: "arm64" }[arch];
  return system === undefined || processor === undefined
    ? null
    : `beads_${version}_${system}_${processor}.${platform === "win32" ? "zip" : "tar.gz"}`;
};

const Answer = Schema.Struct({
  version: Schema.String,
  /** Absent before 1.4. */
  latest_schema_migration: Schema.optional(Schema.Number),
});
const decodeAnswer = Schema.decodeEffect(Schema.fromJsonString(Answer));

/** What a program says about itself; null when it does not run. `BdCli` asks only the one in use. */
export const askProgram = Effect.fn("beads.askProgram")(function* (program: string) {
  const runner = yield* ProcessRunner.ProcessRunner;
  const path = yield* Path.Path;
  const { code, stdout } = yield* runCommand(runner, {
    command: program,
    args: ["version", "--json"],
    cwd: path.dirname(program),
    env: { ...(yield* gitEnvironment()), BD_DISABLE_METRICS: "1", BD_NON_INTERACTIVE: "1" },
  });
  if (code !== 0) return null;
  return yield* decodeAnswer(stdout).pipe(
    Effect.map((answer) => ({
      version: answer.version,
      storage: answer.latest_schema_migration ?? null,
    })),
    Effect.orElseSucceed(() => null),
  );
});

/**
 * Brings a release into `folder` and gives its program, which has answered with the right version.
 * Nothing of it was started before its checksum was right.
 */
export const fetchRelease = Effect.fn("beads.fetchRelease")(function* (
  version: string,
  folder: string,
) {
  const http = yield* HttpClient.HttpClient;
  const runner = yield* ProcessRunner.ProcessRunner;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const name = archiveName(version, platform, yield* HostProcess.Architecture);
  if (name === null || !isStable(version)) {
    return yield* fail(`There is no finished release ${version} of bd for this machine.`);
  }
  const get = (file: string) =>
    http
      .execute(HttpClientRequest.get(`${DOWNLOADS}/v${version}/${file}`))
      .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
  const expected = parseChecksums(
    yield* get("checksums.txt").pipe(
      Effect.flatMap((response) => response.text),
      Effect.timeout(ASKING_TIMEOUT),
    ),
  ).get(name);
  if (expected === undefined) {
    return yield* fail(`The release ${version} of bd has no checksum for this machine.`);
  }

  const archive = path.join(folder, name);
  const hash = NodeCrypto.createHash("sha256");
  let bytes = 0;
  const response = yield* get(name);
  yield* response.stream.pipe(
    Stream.tap((chunk) => {
      bytes += chunk.byteLength;
      hash.update(chunk);
      return bytes > MAX_ARCHIVE_BYTES
        ? fail("The download of bd is far larger than a release.")
        : Effect.void;
    }),
    Stream.run(fs.sink(archive, { flag: "wx" })),
    Effect.timeout("30 minutes"),
  );
  if (hash.digest("hex") !== expected) {
    return yield* fail("The download of bd does not match its checksum. Nothing was installed.");
  }

  const tar = Effect.fnUntraced(function* (...args: ReadonlyArray<string>) {
    const { code, stdout } = yield* runCommand(runner, {
      command: cliArchiveTarCommand(platform, yield* HostProcess.Environment),
      args,
      cwd: folder,
      env: yield* gitEnvironment(),
      timeout: "5 minutes",
    });
    return code === 0 ? stdout : yield* fail("The download of bd could not be unpacked.");
  });
  const file = platform === "win32" ? "bd.exe" : "bd";
  // macOS archives name it "./bd".
  const entry = (yield* tar("-tf", archive))
    .split(/\r?\n/)
    .find((one) => one.replace(/^\.\//, "") === file);
  if (entry === undefined) return yield* fail("The download of bd has no program in it.");
  yield* tar("-xf", archive, "-C", folder, entry);
  yield* fs.remove(archive);
  const program = path.join(folder, file);
  yield* fs.chmod(program, 0o755);
  const answer = yield* askProgram(program);
  if (answer?.version !== version) {
    return yield* fail("The downloaded bd does not run on this machine. Nothing was installed.");
  }
  return { program, ...answer };
}, orSay("bd could not be downloaded. Look at the network and the room on the disk."));

const HOW_TO_GO = "go install -tags gms_pure_go github.com/steveyegge/beads/cmd/bd@latest";

/** Why mt3 leaves a program of the user alone and what to run instead; null when it may replace it. */
export const whyNotReplaced = Effect.fn("beads.whyNotReplaced")(function* (program: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const environment = yield* HostProcess.Environment;
  const folder = path.dirname(program);
  const orItself = (file: string) =>
    fs.realPath(file).pipe(Effect.orElseSucceed(() => path.resolve(file)));
  const real = yield* orItself(program);
  const theirs = (owner: string, command: string) =>
    `bd in ${program} was installed with ${owner}. Run there: ${command}`;

  const homebrew = homebrewOwnershipFromCommandPath(real);
  if (homebrew !== null) return theirs("Homebrew", `brew upgrade ${homebrew.name}`);

  const packageName = /[\\/]node_modules[\\/]@beads[\\/]bd[\\/]/;
  const besides = path.join(folder, "node_modules", "@beads", "bd");
  if (
    packageName.test(real) ||
    (yield* fs.exists(besides).pipe(Effect.orElseSucceed(() => false)))
  ) {
    return /[\\/]\.bun[\\/]/.test(real)
      ? theirs("bun", "bun install -g --trust @beads/bd")
      : /[\\/]pnpm[\\/]/i.test(real)
        ? theirs("pnpm", "pnpm add -g @beads/bd@latest")
        : theirs("npm", "npm update -g @beads/bd");
  }

  const home = environment.HOME ?? environment.USERPROFILE;
  const ofGo = [
    environment.GOBIN,
    environment.GOPATH && path.join(environment.GOPATH, "bin"),
    home && path.join(home, "go", "bin"),
  ];
  const realFolder = yield* orItself(folder);
  for (const one of ofGo) {
    if (one && (yield* orItself(one)) === realFolder) return theirs("Go", HOW_TO_GO);
  }

  const isOwnFile =
    real === path.join(realFolder, path.basename(program)) && !/\.(?:cmd|bat|ps1)$/i.test(program);
  if (!isOwnFile) {
    return `bd in ${program} only points to another file, ${real}. Update it the way it was installed.`;
  }
  const isWritable = yield* fs.access(folder, { writable: true }).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
  return isWritable
    ? null
    : `mt3 may not write to ${folder}, where bd is. Update it the way it was installed.`;
});

/**
 * Puts `ready` in place of `target`. The old one stays beside it until the new one has answered from
 * there, and comes back when it does not.
 */
export const replaceProgram = Effect.fn("beads.replaceProgram")(
  function* (ready: string, target: string, version: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    // Not `.old`, as somebody may have kept one there by hand.
    const next = `${target}.mt3-new`;
    const old = `${target}.mt3-old`;
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    const hasOld = yield* fs.exists(target);
    // Windows keeps one that still ran after the last update.
    if (hasOld) yield* fs.remove(old, { force: true });
    yield* Effect.gen(function* () {
      yield* fs.copyFile(ready, next);
      yield* fs.chmod(next, 0o755);
      if (hasOld) {
        // Windows lets a program that runs be renamed, not replaced. Elsewhere there is never a
        // moment without one, which an agent would notice.
        yield* platform === "win32"
          ? fs.rename(target, old)
          : fs.link(target, old).pipe(Effect.catch(() => fs.copyFile(target, old)));
      }
      const answer = yield* fs.rename(next, target).pipe(
        Effect.andThen(askProgram(target)),
        Effect.orElseSucceed(() => null),
      );
      if (answer?.version === version) return;
      yield* hasOld ? fs.rename(old, target) : fs.remove(target, { force: true });
      return yield* fail("The new bd did not answer, so the old one is back in its place.");
    }).pipe(
      Effect.ensuring(fs.remove(next, { force: true }).pipe(Effect.ignore)),
      Effect.uninterruptible,
    );
    yield* fs.remove(old, { force: true }).pipe(Effect.ignore);
  },
  (effect, _ready, target) =>
    effect.pipe(orSay(`bd could not be put in place. Look at ${target} first.`)),
);
