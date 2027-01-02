// oxlint-disable effecttsgo/node-builtin-import -- what stands for a release is made before any test runs
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as EffectNodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { BeadsBook, BeadsPlace } from "@t3tools/contracts/beads";
import { beadsBookId, noteBook } from "@t3tools/shared/beadsBooks";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import { archiveName } from "./bdRelease.ts";
import * as BdCli from "./BdCli.ts";
import * as BeadsBooks from "./BeadsBooks.ts";
import * as BeadsGit from "./BeadsGit.ts";
import * as BeadsUpdates from "./BeadsUpdates.ts";
import * as PrivateRepositories from "./PrivateRepositories.ts";

const platform = HostProcess.Platform.defaultValue();
const isWindows = platform === "win32";
const NOW = Date.parse("2027-01-01T00:00:00.000Z");
const quiet = () => Effect.void;

/** As an installer does it: a program that still runs cannot be written over. */
const putProgram = Effect.fnUntraced(function* (from: string, to: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.copyFile(from, `${to}.new`);
  yield* fs.rename(`${to}.new`, to);
});

/** The real one, and an older official release that whoever runs this names. Only copies are used. */
const real = (process.env.PATH ?? "")
  .split(NodePath.delimiter)
  .concat(NodePath.join(NodeOS.homedir(), ".local", "bin"))
  .map((folder) => NodePath.join(folder, isWindows ? "bd.exe" : "bd"))
  .find((file) => NodeFS.existsSync(file));
const older = process.env.TEST_OLDER_BD;

/** Stands for `bd`. One that is broken starts, and answers nothing once it is in its place. */
const script = (version: string, storage: number, isBroken = false) =>
  `#!/bin/sh
${isBroken ? 'case "$0" in */.new-*) ;; *) exit 1;; esac' : ""}
echo '{"version":"${version}","latest_schema_migration":${storage}}'
`;

const packed = (folder: string, file: string) =>
  new Uint8Array(
    NodeChildProcess.execFileSync("tar", ["-chf", "-", "-C", folder, file], {
      maxBuffer: 512 * 1024 ** 2,
    }),
  );
const archiveOf = (program: string) => {
  const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "bd-release-"));
  NodeFS.writeFileSync(NodePath.join(folder, "bd"), program, { mode: 0o755 });
  const archive = packed(folder, "./bd");
  NodeFS.rmSync(folder, { recursive: true });
  return archive;
};

interface Release {
  readonly version: string;
  readonly storage: number;
  readonly archive: Uint8Array<ArrayBuffer>;
  readonly checksum?: string;
}

/** GitHub with this release as the newest; `asked` are the addresses it got. */
const releases = ({ version, storage, archive, checksum }: Release, asked: Array<string>) =>
  Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const name = archiveName(version, platform, yield* HostProcess.Architecture);
      const sum = checksum ?? NodeCrypto.createHash("sha256").update(archive).digest("hex");
      const answers: Record<string, () => Response> = {
        latest: () => Response.json({ tag_name: `v${version}`, draft: false, prerelease: false }),
        migrations: () =>
          Response.json([{ name: `00${storage}_more.up.sql` }, { name: "ignored" }]),
        "checksums.txt": () => new Response(`${sum}  ${name}\n`),
        [name ?? ""]: () => new Response(archive),
      };
      return HttpClient.make((request) => {
        asked.push(request.url);
        const last = new URL(request.url).pathname.split("/").at(-1) ?? "";
        const answer = answers[last]?.() ?? new Response(null, { status: 404 });
        return Effect.succeed(HttpClientResponse.fromWeb(request, answer));
      });
    }),
  );

const makeMachine = Effect.fn(function* (
  release: Release,
  { turns = 0 }: { readonly turns?: number } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "beads-" }));
  const at = (...names: ReadonlyArray<string>) => path.join(home, ...names);
  yield* fs.makeDirectory(at("bin"));
  const host = yield* HostProcess.Environment;
  // Never the one of whoever runs this: a test that went wrong would replace it.
  const others = (host.PATH ?? "")
    .split(NodePath.delimiter)
    .filter(
      (folder) => !["bd", "bd.exe"].some((name) => NodeFS.existsSync(path.join(folder, name))),
    );
  const environment: NodeJS.ProcessEnv = {
    ...Object.fromEntries(Object.keys(process.env).map((name) => [name, undefined])),
    PATH: [at("bin"), ...others].join(NodePath.delimiter),
    HOME: home,
  };
  const asked: Array<string> = [];
  const layerProjections = Layer.effect(
    ProjectionStore.ProjectionStoreV2,
    Effect.gen(function* () {
      const store = yield* ProjectionStore.ProjectionStoreV2;
      return ProjectionStore.ProjectionStoreV2.of({
        ...store,
        getShellSnapshot: (options) =>
          Effect.map(store.getShellSnapshot(options), (snapshot) => ({
            ...snapshot,
            threads: Array.from(
              { length: turns },
              () => ({ activityRunStatus: "running" }) as (typeof snapshot.threads)[number],
            ),
          })),
      });
    }),
  ).pipe(Layer.provide(ProjectionStore.layer));
  const layer = Layer.effect(BeadsUpdates.BeadsUpdates, BeadsUpdates.make).pipe(
    Layer.provideMerge(BeadsGit.layer),
    Layer.provideMerge(Layer.mergeAll(BeadsBooks.layer, BdCli.layer)),
    Layer.provideMerge(
      Layer.mergeAll(
        releases(release, asked),
        ServerSettings.ServerSettingsService.layerTest(),
        ProcessRunner.layer,
        Layer.succeed(PrivateRepositories.PrivateRepositories, {
          check: () => Effect.void,
          make: Effect.succeed,
        }),
        ServerEnvironment.layerIdentity,
        RepositoryIdentityResolver.layer.pipe(Layer.provide(ProcessRunner.layer)),
        Layer.merge(ProjectStore.layer, layerProjections).pipe(
          Layer.provide(EffectNodeCrypto.layerDigest),
          Layer.provideMerge(SqlitePersistence.layerMemory),
        ),
      ).pipe(
        Layer.provide(EffectNodeCrypto.layerSecureRandom),
        Layer.provideMerge(ServerConfig.ServerConfig.layerTest(home, at("t3"))),
        Layer.provideMerge(Layer.succeed(HostProcess.Environment, environment)),
      ),
    ),
  );
  return { at, asked, layer, own: at("bin", isWindows ? "bd.exe" : "bd") };
});

/** Notes a group of this name keeps, as the app enters them, and bd's folder for them. */
const addBook = Effect.fn(function* (name: string, placeOf: (machine: string) => BeadsPlace) {
  const books = yield* BeadsBooks.BeadsBooks;
  const settings = yield* ServerSettings.ServerSettingsService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const owner = { kind: "group", id: name, name } as const;
  const place = placeOf(yield* books.machineId);
  const book: BeadsBook = { owner, database: name, prefix: name, place };
  const { everywhere } = yield* settings.getSettings;
  yield* settings.updateSettings({ everywhere: noteBook(everywhere, book, NOW) });
  const folder = path.join(books.notesFolder, name);
  yield* fs.makeDirectory(folder, { recursive: true });
  const record = yield* books.get(beadsBookId(owner));
  yield* books.keepFolder(record.id, folder);
  return { folder, record };
});
/** In a list that mt3 set up, bd's own address is the mirror, and it does not know the repository. */
const asMadeByUs = Effect.fn(function* (folder: string) {
  const bd = yield* BdCli.BdCli;
  const remotes = yield* bd.read(
    { folder, args: ["dolt", "remote", "list"] },
    Schema.Array(Schema.Struct({ url: Schema.String })),
  );
  yield* bd.write({ folder, args: ["dolt", "remote", "add", "origin", remotes[0]!.url] });
});
const decodeProgram = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ version: Schema.String, latest_schema_migration: Schema.Number }),
  ),
);
const INIT = ["init", "--stealth", "--skip-agents", "--skip-hooks", "--non-interactive"];

const next: Release = { version: "9.2.0", storage: 92, archive: new Uint8Array() };

it.layer(NodeServices.layer, { excludeTestServices: true })("BeadsUpdates", (it) => {
  it.effect.skipIf(isWindows)("replaces the user's own bd only when asked, by a checked one", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const archive = archiveOf(script("9.2.0", 92));
      const machine = yield* makeMachine({ ...next, archive });
      yield* fs.writeFileString(machine.own, script("9.1.0", 91), { mode: 0o755 });
      yield* Effect.gen(function* () {
        const updates = yield* BeadsUpdates.BeadsUpdates;
        const bd = yield* BdCli.BdCli;
        const seen = yield* updates.versions({ look: false });
        assert.deepStrictEqual(seen.newest, { version: "9.2.0", changesStorage: true });
        assert.strictEqual((yield* bd.find)?.version, "9.1.0");
        const asked = machine.asked.length;
        yield* updates.versions({ look: false });
        assert.strictEqual(machine.asked.length, asked, "asks GitHub once, not at each look");

        // Somebody kept one by hand.
        yield* fs.writeFileString(`${machine.own}.old`, "mine");
        yield* updates.install({ version: "9.2.0" }, quiet);
        assert.strictEqual(yield* fs.readFileString(`${machine.own}.old`), "mine");
        yield* fs.remove(`${machine.own}.old`);
        assert.deepStrictEqual(yield* bd.find, {
          version: "9.2.0",
          path: machine.own,
          isOurs: false,
        });
        assert.deepStrictEqual(yield* fs.readDirectory(machine.at("bin")), ["bd"]);
        assert.deepStrictEqual(yield* fs.readDirectory(machine.at("t3", "tools", "beads")), []);
      }).pipe(Effect.provide(machine.layer));
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(isWindows)("leaves the old bd where a new one is wrong or not wanted", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const before = script("9.1.0", 91);
      const good = archiveOf(script("9.2.0", 92));
      const cases = [
        { release: { ...next, archive: good, checksum: "0".repeat(64) }, says: /checksum/ },
        { release: { ...next, archive: archiveOf(script("9.1.9", 92)) }, says: /does not run/ },
        {
          release: { ...next, archive: archiveOf(script("9.2.0", 92, true)) },
          says: /old one is back/,
        },
        { release: { ...next, archive: good }, turns: 1, says: /working on this machine/ },
        { release: { ...next, archive: good }, cellar: true, says: /brew upgrade beads$/ },
      ];
      for (const { release, turns = 0, cellar = false, says } of cases) {
        const machine = yield* makeMachine(release, { turns });
        const file = cellar ? machine.at("Cellar", "beads", "9.1.0", "bin", "bd") : machine.own;
        yield* fs.makeDirectory(NodePath.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, before, { mode: 0o755 });
        if (cellar) yield* fs.symlink(file, machine.own);
        yield* Effect.gen(function* () {
          const updates = yield* BeadsUpdates.BeadsUpdates;
          const error = yield* Effect.flip(updates.install({ version: "9.2.0" }, quiet));
          assert.match(error.message, says);
          assert.strictEqual(yield* fs.readFileString(machine.own), before);
          assert.deepStrictEqual(yield* fs.readDirectory(machine.at("bin")), ["bd"]);
          yield* updates.versions({ look: true });
          const { newest } = yield* updates.versions({ look: false });
          assert.strictEqual(newest?.version, cellar ? "9.1.0" : "9.2.0");
        }).pipe(Effect.provide(machine.layer));
      }
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(real === undefined)("tells and changes whether bd sends usage counts", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const machine = yield* makeMachine(next);
      yield* fs.copyFile(real!, machine.own);
      yield* Effect.gen(function* () {
        const updates = yield* BeadsUpdates.BeadsUpdates;
        const bd = yield* BdCli.BdCli;
        const { folder } = yield* addBook("beans", (own) => ({
          kind: "machine",
          machine: own as never,
        }));
        yield* bd.write({ folder, args: [...INIT, "--database", "beans", "--prefix", "beans"] });
        const first = yield* updates.versions({ look: false });
        assert.isTrue(first.sendsCounts);
        assert.deepStrictEqual(first.toChange, []);
        yield* updates.setCounts(false);
        assert.isFalse((yield* updates.versions({ look: false })).sendsCounts);
        yield* updates.setCounts(true);
        assert.isTrue((yield* updates.versions({ look: false })).sendsCounts);
      }).pipe(Effect.provide(machine.layer));
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(real === undefined || older === undefined)(
    "changes the notes of an older bd once, with a copy only where the user wants one",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { stdout } = NodeChildProcess.spawnSync(real!, ["version", "--json"], {
          encoding: "utf8",
          env: { HOME: NodeOS.tmpdir(), BD_DISABLE_METRICS: "1" },
        });
        const newer = decodeProgram(stdout);
        const first = yield* makeMachine(next);
        const second = yield* makeMachine({
          version: newer.version,
          storage: newer.latest_schema_migration,
          archive: packed(path.dirname(real!), path.basename(real!)),
        });
        const third = yield* makeMachine(next);
        for (const { own } of [first, second, third]) yield* putProgram(older!, own);
        const git = (...args: ReadonlyArray<string>) =>
          NodeChildProcess.execFileSync("git", args, { stdio: "ignore" });
        const remote = first.at("remote.git");
        git("init", "--quiet", "--bare", remote);
        git("init", "--quiet", first.at("start"));
        const names = ["-c", "user.name=Test", "-c", "user.email=test@example.com"];
        git("-C", first.at("start"), ...names, "commit", "--allow-empty", "--message=start");
        git("-C", first.at("start"), "push", "--quiet", remote, "HEAD:main");
        const url = `git+file://${remote}`;

        const addAlone = addBook("alone", (own) => ({ kind: "machine", machine: own as never }));
        const addShared = addBook("shared", () => ({ kind: "git", url: `file://${remote}` }));
        const init = (name: string) => [...INIT, "--database", name, "--prefix", name];
        yield* Effect.gen(function* () {
          const bd = yield* BdCli.BdCli;
          for (const { folder, record } of [yield* addAlone, yield* addShared]) {
            yield* bd.write({ folder, args: init(record.database) });
            yield* bd.write({ folder, args: ["create", "Water the beans"] });
          }
          const { folder, record } = yield* addShared;
          yield* (yield* BeadsGit.BeadsGit).sync(record, folder, quiet);
          yield* asMadeByUs(folder);
        }).pipe(Effect.provide(first.layer));
        yield* Effect.gen(function* () {
          const bd = yield* BdCli.BdCli;
          const { folder, record } = yield* addShared;
          yield* bd.write({ folder, args: [...init("shared"), "--remote", url] });
          yield* (yield* BeadsGit.BeadsGit).sync(record, folder, quiet);
          yield* bd.write({ folder, args: ["dolt", "remote", "remove", "origin"] });
          yield* asMadeByUs(folder);
          yield* bd.write({ folder, args: ["create", "Never sent"] });
        }).pipe(Effect.provide(second.layer));
        yield* Effect.gen(function* () {
          const bd = yield* BdCli.BdCli;
          const { folder, record } = yield* addShared;
          yield* bd.write({ folder, args: [...init("shared"), "--remote", url] });
          yield* (yield* BeadsGit.BeadsGit).sync(record, folder, quiet);
          yield* bd.write({ folder, args: ["dolt", "remote", "remove", "origin"] });
          yield* asMadeByUs(folder);
        }).pipe(Effect.provide(third.layer));

        yield* Effect.gen(function* () {
          const updates = yield* BeadsUpdates.BeadsUpdates;
          const bd = yield* BdCli.BdCli;
          const alone = yield* addAlone;
          const shared = yield* addShared;
          assert.deepStrictEqual((yield* updates.versions({ look: false })).toChange, []);
          yield* putProgram(real!, first.own);
          const { toChange, copyBytes } = yield* updates.versions({ look: false });
          assert.sameMembers([...toChange], [alone.record.id, shared.record.id]);
          // The copy of a try that broke off, from before anything was changed.
          const { latest_schema_migration: before } = decodeProgram(
            NodeChildProcess.spawnSync(older!, ["version", "--json"], {
              encoding: "utf8",
              env: { HOME: NodeOS.tmpdir(), BD_DISABLE_METRICS: "1" },
            }).stdout,
          );
          const earlier = path.join(alone.folder, ".beads", `before-v${before}`);
          yield* fs.makeDirectory(earlier);
          yield* fs.writeFileString(path.join(earlier, "kept"), "first");
          yield* updates.changeStorage(alone.record, { copy: true }, quiet);
          assert.strictEqual(yield* fs.readFileString(path.join(earlier, "kept")), "first");
          yield* updates.deleteCopy({ bookId: alone.record.id, folder: earlier });
          yield* updates.changeStorage(shared.record, { copy: false }, quiet);
          assert.deepStrictEqual((yield* updates.versions({ look: false })).toChange, []);
          for (const one of [alone, shared]) {
            assert.strictEqual((yield* bd.counts(one.folder)).entries, 1);
          }

          const [copy, ...more] = yield* updates.copies;
          assert.deepStrictEqual(more, []);
          assert.isAbove(copyBytes, copy!.bytes);
          // The older one reads the copy, and refuses the notes themselves.
          const read = (notes: string) =>
            NodeChildProcess.spawnSync(older!, ["--readonly", "--json", "count"], {
              encoding: "utf8",
              env: { HOME: first.at(), BEADS_DIR: notes },
            });
          assert.match(read(copy!.folder).stdout, /"count": 1/);
          assert.notStrictEqual(read(path.join(alone.folder, ".beads")).status, 0);
          yield* updates.deleteCopy(copy!);
          assert.deepStrictEqual(yield* updates.copies, []);
        }).pipe(Effect.provide(first.layer));

        // Its old bd fetches the changed notes first, or what it never sent could go nowhere.
        yield* Effect.gen(function* () {
          const updates = yield* BeadsUpdates.BeadsUpdates;
          const bd = yield* BdCli.BdCli;
          const { folder, record } = yield* addShared;
          const { newest } = yield* updates.versions({ look: true });
          assert.deepStrictEqual(newest, { version: newer.version, changesStorage: true });
          yield* updates.install({ version: newer.version }, quiet);
          assert.strictEqual((yield* bd.find)?.version, newer.version);
          assert.deepStrictEqual((yield* updates.versions({ look: false })).toChange, []);
          yield* updates.changeStorage(record, { copy: false }, quiet);
          assert.strictEqual((yield* bd.counts(folder)).entries, 2);
        }).pipe(Effect.provide(second.layer));

        // Updated outside mt3, so nothing was fetched right before.
        yield* Effect.gen(function* () {
          const updates = yield* BeadsUpdates.BeadsUpdates;
          const bd = yield* BdCli.BdCli;
          const { folder, record } = yield* addShared;
          yield* putProgram(real!, third.own);
          yield* updates.changeStorage(record, { copy: false }, quiet);
          assert.strictEqual((yield* bd.counts(folder)).entries, 2);
        }).pipe(Effect.provide(third.layer));
      }).pipe(Effect.scoped),
  );
});
