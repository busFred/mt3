// oxlint-disable effecttsgo/node-builtin-import -- a stop between two steps is made by failing the file calls themselves
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { SkillPack, SkillSyncAsk, SkillSyncState } from "@t3tools/contracts/skillSync";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import * as WorkspaceEntries from "../workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as AgentFiles from "./AgentFiles.ts";
import * as SkillSend from "./SkillSend.ts";
import * as SkillSync from "./SkillSync.ts";
import { pathNotOnWindows, versionIn } from "./skillVersions.ts";

const layerWorkspaceFiles = WorkspaceFileSystem.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      WorkspacePaths.layer,
      WorkspaceEntries.layer.pipe(Layer.provide(WorkspacePaths.layer)),
      Layer.succeed(
        KnownWorkspaces.KnownWorkspaces,
        KnownWorkspaces.KnownWorkspaces.of({
          contains: () => Effect.succeed(false),
          assertContains: (cwd) => Effect.fail(new KnownWorkspaces.UnknownWorkspaceError({ cwd })),
        }),
      ),
    ),
  ),
);

const ADDRESS = "https://me:secret@example.com/me/tools.git?token=hidden";
const ONE = "plugins/alpha/skills/one/SKILL.md";
const THREE = "plugins/beta/skills/three/SKILL.md";
const OWN = ".agents/.t3-code-skills";
/** Where a person would edit it. */
const LINKED = ".claude/skills/alpha";
const LINKED_ONE = `${LINKED}/skills/one/SKILL.md`;

/** A machine with a repository, its remote and four agents. */
const makeHome = Effect.fn(function* (accounts: ReadonlyArray<string>, platform: NodeJS.Platform) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { run } = yield* ProcessRunner.make();
  const ownPlatform = yield* HostProcess.Platform;
  /** How long each look at the remote may take. */
  const limits: Array<number> = [];
  const runner = ProcessRunner.ProcessRunner.of({
    run: (input) => {
      if (input.args[0] === "fetch") limits.push(Duration.toMillis(input.timeout ?? 0));
      // Git is the one of this machine.
      return run(input).pipe(Effect.provideService(HostProcess.Platform, ownPlatform));
    },
  });
  const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "skill-sync-" }));
  const at = (file: string) => path.join(home, file);
  const put = (file: string, contents: string) =>
    fs
      .makeDirectory(path.dirname(at(file)), { recursive: true })
      .pipe(Effect.andThen(fs.writeFileString(at(file), contents)), Effect.orDie);
  const host = yield* HostProcess.Environment;
  const environment = {
    // The runner adds what this process has, such as the homes of its own agents.
    ...Object.fromEntries(Object.keys(process.env).map((name) => [name, undefined])),
    PATH: `${at("bin")}:${host.PATH}`,
    HOME: home,
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const gitIn = (folder: string) =>
    Effect.fn(function* (...args: ReadonlyArray<string>) {
      const output = yield* runner
        .run({
          command: "git",
          args: ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
          cwd: at(folder),
          env: environment,
        })
        .pipe(Effect.orDie);
      assert.strictEqual(Number(output.code), 0, output.stderr);
      return output.stdout.trim();
    });
  const git = gitIn("repo");
  const list = (...names: ReadonlyArray<string>) =>
    put(
      "repo/.claude-plugin/marketplace.json",
      JSON.stringify({
        name: "tools",
        plugins: names.map((name) => ({ name, source: `./plugins/${name}` })),
      }),
    );
  const push = git("add", "--all").pipe(
    Effect.andThen(git("commit", "--quiet", "--message=change")),
    Effect.andThen(git("push", "--quiet", "--force", "--set-upstream", "origin", "HEAD")),
  );

  for (const folder of [
    "t3",
    "repo",
    ...accounts,
    ".claude",
    ".codex",
    ".config/muse",
    ".gemini",
  ]) {
    yield* fs.makeDirectory(at(folder), { recursive: true });
  }
  // An address as the user has one, without a network.
  yield* put(
    ".gitconfig",
    `[init]\n\tdefaultBranch = main\n[url "${at("remote.git")}"]\n\tinsteadOf = ${ADDRESS}\n[protocol "file"]\n\tallow = always\n`,
  );
  yield* git("init", "--quiet", "--bare", at("remote.git"));
  yield* git("init", "--quiet");
  yield* git("remote", "add", "origin", ADDRESS);
  yield* list("alpha", "beta");
  for (const name of ["alpha", "beta"]) {
    yield* put(
      `repo/plugins/${name}/.claude-plugin/plugin.json`,
      JSON.stringify({ name, version: "1.0.0" }),
    );
  }
  yield* put(`repo/${ONE}`, "one 1\n");
  yield* put("repo/plugins/alpha/skills/two/SKILL.md", "two 1\n");
  yield* put("repo/plugins/alpha/word", "one 1\n");
  yield* put("repo/plugins/alpha/run.sh", "echo\n");
  yield* fs.chmod(at("repo/plugins/alpha/run.sh"), 0o755);
  yield* put(`repo/${THREE}`, "three 1\n");
  yield* push;

  const drivers = ["claudeAgent", "codex", "muse", "antigravity"];
  const settings = Layer.mergeAll(
    ServerSettings.layerTest({
      providerInstances: Object.fromEntries([
        ...drivers.map((driver) => [
          ProviderInstanceId.make(driver),
          { driver: ProviderDriverKind.make(driver), enabled: true },
        ]),
        ...accounts.map((folder) => [
          ProviderInstanceId.make(folder),
          {
            driver: ProviderDriverKind.make("claudeAgent"),
            enabled: true,
            environment: [{ name: "CLAUDE_CONFIG_DIR", value: at(folder), sensitive: false }],
          },
        ]),
      ]),
    }),
    ServerConfig.layerTest(home, at("t3")),
  );
  const layer = SkillSync.layer.pipe(
    Layer.provide(SkillSend.layer),
    Layer.provideMerge(AgentFiles.layer.pipe(Layer.provide(layerWorkspaceFiles))),
    Layer.provide(Layer.succeed(ProcessRunner.ProcessRunner, runner)),
    Layer.provide(settings),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(HostProcess.HomeDirectory, home),
        Layer.succeed(HostProcess.Environment, environment),
        Layer.succeed(HostProcess.Platform, platform),
      ),
    ),
  );
  /** What the app does: asks the source, and brings a machine what it lacks. */
  const round = Effect.gen(function* () {
    const sync = yield* SkillSync.SkillSync;
    const folder = at("repo");
    yield* Effect.ignore((yield* AgentFiles.AgentFiles).linkRepository({ folder }));
    const wanted = yield* sync.source({ folder });
    const first = yield* sync.apply({ wanted });
    if (first.needs.length === 0) return { wanted, state: first };
    const { commit } = wanted;
    const pack = yield* sync.pack({ folder, commit, trees: first.needs });
    return { wanted, state: yield* sync.apply({ wanted, pack }) };
  });
  /** What the button of a line does. */
  const answer = Effect.fn(function* (
    { wanted, state }: Pick<Effect.Success<typeof round>, "wanted" | "state">,
    kind: SkillSyncAsk["kind"],
    change: (pack: SkillPack) => SkillPack = (pack) => pack,
  ) {
    const question = state.asks.find((ask) => ask.kind === kind)?.question ?? "";
    const sync = yield* SkillSync.SkillSync;
    const trees = wanted.plugins.map(({ tree }) => tree);
    const pack = yield* sync.pack({ folder: at("repo"), commit: wanted.commit, trees });
    const after = yield* sync.apply({ wanted, question, pack: change(pack) });
    return { state: after, keptAt: after.keptAt };
  });
  return {
    round,
    answer,
    git,
    limits,
    fs,
    at,
    put,
    list,
    push,
    layer,
    text: (file: string) =>
      fs.readFileString(path.isAbsolute(file) ? file : at(file)).pipe(Effect.orDie),
    linksTo: (file: string) =>
      fs.readLink(at(file)).pipe(
        Effect.map((target) => path.relative(home, target)),
        Effect.orElseSucceed(() => null),
      ),
    link: Effect.fn(function* (target: string, file: string) {
      yield* fs.makeDirectory(path.dirname(at(file)), { recursive: true });
      yield* fs.symlink(at(target), at(file));
    }),
    /** Every file below a folder with its text. */
    allIn: Effect.fn(function* (folder: string) {
      const files: Record<string, string> = {};
      for (const file of yield* fs.readDirectory(at(folder), { recursive: true })) {
        const info = yield* fs.stat(path.join(at(folder), file));
        if (info.type === "File") {
          files[file] = yield* fs.readFileString(path.join(at(folder), file));
        }
      }
      return files;
    }),
  };
});
type Home = Effect.Success<ReturnType<typeof makeHome>>;

const withHome = <A, E>(
  use: (home: Home) => Effect.Effect<A, E, SkillSync.SkillSync | AgentFiles.AgentFiles>,
  accounts: ReadonlyArray<string> = [],
) =>
  Effect.gen(function* () {
    const home = yield* makeHome(accounts, yield* HostProcess.Platform);
    return yield* use(home).pipe(Effect.provide(home.layer));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const states = ({ copies }: SkillSyncState, plugin: string) =>
  copies.filter((copy) => copy.plugin === plugin).map(({ agent, state }) => `${agent} ${state}`);
const allAre = (state: string) => [
  `claude ${state}`,
  `codex ${state}`,
  `muse ${state}`,
  "antigravity unsupported",
];
const asks = ({ asks: open }: SkillSyncState) => open.map(({ kind, name }) => `${kind} ${name}`);

const isRefused = <A, E, R>(running: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(running), Exit.isFailure);

type FileCall = (...args: ReadonlyArray<unknown>) => Promise<unknown>;
type Calls = Record<string, FileCall>;
/** The modules themselves, of which an import can't be changed. */
const FILE_CALLS = process.getBuiltinModule("node:fs/promises") as unknown as Calls;
const TIMER_CALLS = process.getBuiltinModule("node:timers/promises") as unknown as Calls;
/** Has the calls in `names` replaced for as long as `run` takes. */
const withCalls = <A, E, R>(
  module: Calls,
  names: ReadonlyArray<string>,
  replace: (name: string, call: FileCall) => FileCall,
  run: Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const before = names.map((name) => [name, module[name]] as const);
      for (const [name, call] of before) {
        if (call !== undefined) module[name] = replace(name, call);
      }
      NodeModule.syncBuiltinESMExports();
      return Object.fromEntries(before);
    }),
    () => run,
    (before) =>
      Effect.sync(() => {
        Object.assign(module, before);
        NodeModule.syncBuiltinESMExports();
      }),
  );
const CHANGING = ["mkdir", "writeFile", "rename", "rmdir", "symlink", "unlink", "utimes"];
/** Has `on` called before each change of a file, for as long as `run` takes. */
const beforeChanges = <A, E, R>(
  on: (name: string, args: ReadonlyArray<unknown>) => Promise<void>,
  run: Effect.Effect<A, E, R>,
) =>
  withCalls(
    FILE_CALLS,
    CHANGING,
    (name, call) =>
      async (...args) => {
        await on(name, args);
        return call(...args);
      },
    run,
  );

const fails = (code: string) => Object.assign(new Error(`${code}: refused`), { code });
/** Below these is another drive. */
const DRIVES = ["repo", "second"];
const PLACING = ["mkdir", "writeFile", "rename", "rmdir", "symlink", "unlink", "utimes", "rm"];
const READING = ["lstat", "stat", "readlink", "readdir", "readFile", "realpath"];

interface Windows {
  /** Places that programs hold open. */
  readonly open: Set<string>;
  /** Folders that are on another computer. */
  readonly shared: Set<string>;
  /** Called when a junction is still an ordinary folder. */
  halfway: (place: string) => Promise<void>;
}

/** A machine whose file calls refuse what those of Windows refuse. */
const withWindowsHome = <A, E>(
  use: (
    home: Home,
    windows: Windows,
  ) => Effect.Effect<A, E, SkillSync.SkillSync | AgentFiles.AgentFiles>,
) =>
  Effect.gen(function* () {
    const home = yield* makeHome(["second"], "win32");
    const root = home.at(".");
    const windows: Windows = { open: new Set(), shared: new Set(), halfway: async () => {} };
    const driveOf = (place: string) =>
      DRIVES.find((name) => place.startsWith(`${home.at(name)}/`)) ?? "";
    /** Capitals make no other name there. */
    const stored = (place: string) => {
      if (!place.startsWith(`${root}/`)) return place;
      let found = root;
      for (const name of place.slice(root.length + 1).split("/")) {
        const there = NodeFS.existsSync(found) ? NodeFS.readdirSync(found) : [];
        const same = there.find((one) => one.toLowerCase() === name.toLowerCase());
        found = NodePath.join(found, there.includes(name) ? name : (same ?? name));
      }
      return found;
    };
    const change = (name: string, call: FileCall): FileCall => {
      return async (...args) => {
        const paths = args.map((arg) => (typeof arg === "string" ? stored(arg) : arg));
        const [from, to] = paths.map(String);
        const isHeld = (place: string | undefined) =>
          [...windows.open].some((one) => one === place || one.startsWith(`${place}/`));
        if (from === undefined) return call(...args);
        if (name === "unlink" && isHeld(from)) throw fails("EBUSY");
        if (name === "rename" && to !== undefined) {
          const there = await NodeFSP.lstat(to).catch(() => null);
          if (there !== null && !there.isFile()) throw fails("EPERM");
          if (isHeld(from) || windows.open.has(to)) throw fails("EBUSY");
          if (driveOf(from) !== driveOf(to)) throw fails("EXDEV");
          return call(from, to);
        }
        if (name === "symlink" && to !== undefined) {
          if (args[2] !== "junction") throw fails("EPERM");
          if (!NodePath.isAbsolute(from)) throw fails("EINVAL");
          NodeFS.mkdirSync(to);
          await windows.halfway(to);
          NodeFS.rmdirSync(to);
          return call(args[0], to);
        }
        return call(from, ...args.slice(1));
      };
    };
    const read =
      (name: string, call: FileCall): FileCall =>
      async (place, ...rest) => {
        const found = await call(typeof place === "string" ? stored(place) : place, ...rest);
        // Files there never say that they are programs.
        if (name === "stat") (found as { mode: number }).mode &= ~0o111;
        const isShared = [...windows.shared].some((one) => String(found).startsWith(one));
        return name === "realpath" && isShared ? `/${String(found)}` : found;
      };
    const run = use(home, windows).pipe(Effect.provide(home.layer));
    // Nobody lets go of a file while a test waits.
    return yield* withCalls(
      TIMER_CALLS,
      ["setTimeout"],
      () => () => Promise.resolve(),
      withCalls(FILE_CALLS, READING, read, withCalls(FILE_CALLS, PLACING, change, run)),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

it.live("every agent has the pushed version, and an update reaches it through the same links", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      const first = yield* home.round;
      assert.deepStrictEqual(states(first.state, "alpha"), allAre("current"));
      assert.deepStrictEqual(first.state.asks, []);
      const links = {
        [LINKED]: `${OWN}/live/plugins/alpha`,
        ".agents/skills/beta": `${OWN}/live/plugins/beta`,
        ".config/muse/skills/two": `${OWN}/live/skills/two`,
      };
      for (const [link, target] of Object.entries(links)) {
        assert.strictEqual(yield* home.linksTo(link), target);
      }
      assert.strictEqual(yield* home.text(".config/muse/skills/two/SKILL.md"), "two 1\n");
      const { mode } = yield* home.fs.stat(home.at(`${LINKED}/run.sh`));
      assert.strictEqual(mode & 0o111, 0o111);
      // No sign-in leaves the machine it is on.
      assert.notInclude(JSON.stringify(first), "secret");

      // What programs leave there by themselves is no change, and no version.
      yield* home.put(`${LINKED}/__pycache__/run.pyc`, "");
      yield* home.put(`${LINKED}/skills/desktop.ini`, "");
      yield* home.put(`${OWN}/versions/Thumbs.db`, "");
      for (const folder of ["versions/alpha", "live/plugins", "live/skills"]) {
        yield* home.put(`${OWN}/${folder}/.DS_Store`, "");
      }
      // Nor is what the user put beside it something to tidy up.
      yield* home.put(`${OWN}/new-notes/mine.txt`, "mine\n");
      yield* home.put(`${OWN}/unfinished/t3-code-new-notes/mine.txt`, "mine\n");
      yield* home.put(`repo/${ONE}`, "one 2\n");
      yield* home.fs.remove(home.at("repo/plugins/alpha/skills/two"), { recursive: true });
      yield* home.push;
      const second = yield* home.round;
      assert.deepStrictEqual(states(second.state, "alpha"), allAre("current"));
      assert.deepStrictEqual(second.state.asks, []);
      assert.isNull(second.state.error);
      for (const folder of ["new-notes", "unfinished/t3-code-new-notes"]) {
        assert.strictEqual(yield* home.text(`${OWN}/${folder}/mine.txt`), "mine\n");
      }
      assert.strictEqual(yield* home.text(LINKED_ONE), "one 2\n");
      assert.strictEqual(yield* home.text(".config/muse/skills/one/SKILL.md"), "one 2\n");
      for (const [link, target] of Object.entries(links)) {
        assert.strictEqual(yield* home.linksTo(link), target);
      }
      assert.isFalse(yield* home.fs.exists(home.at(".config/muse/skills/two")));
      // They come with the repository, so they are no skills of the user's own.
      const { ownSkills } = yield* (yield* AgentFiles.AgentFiles).skills;
      assert.deepStrictEqual(ownSkills, []);

      const folder = home.at("repo");
      const sync = yield* SkillSync.SkillSync;
      yield* sync.source({ folder, isBackground: true });
      assert.deepStrictEqual(home.limits.slice(-2), [120_000, 15_000]);

      // Only plugins of the commit that was offered go to another machine.
      const { commit } = second.wanted;
      const packs = (tree: string, of = commit) => sync.pack({ folder, commit: of, trees: [tree] });
      const alpha = yield* home.git("rev-parse", "HEAD:plugins/alpha");
      const old = yield* home.git("rev-parse", "HEAD~:plugins/alpha");
      assert.isFalse(yield* isRefused(packs(alpha)));
      assert.isTrue(yield* isRefused(packs(yield* home.git("rev-parse", "HEAD:plugins"))));
      assert.isTrue(yield* isRefused(packs(old)));
      assert.isTrue(yield* isRefused(packs(alpha, first.wanted.commit)));

      yield* (yield* AgentFiles.AgentFiles).unlinkRepository({ folder });
      assert.isTrue(yield* isRefused(sync.source({ folder })));
      assert.isTrue(yield* isRefused(sync.pack({ folder, commit, trees: [] })));
    }),
  ),
);

/** What a user can do with a plugin. */
const CHANGES: ReadonlyArray<
  readonly [
    way: string,
    change: (home: Home) => Effect.Effect<unknown, PlatformError.PlatformError>,
  ]
> = [
  ["edited", ({ put }) => put(LINKED_ONE, "mine\n")],
  ["deleted", ({ fs, at }) => fs.remove(at(LINKED_ONE))],
  ["new", ({ put }) => put(`${LINKED}/notes.txt`, "mine\n")],
  ["made a program", ({ fs, at }) => fs.chmod(at(LINKED_ONE), 0o755)],
];

it.live("a plugin the user changed stays as it is until they say so, and the others go on", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.round;
      for (const [count, [way, change]] of CHANGES.entries()) {
        yield* change(home);
        const mine = yield* home.allIn(LINKED);
        // Without an update there is something to say as well.
        assert.deepStrictEqual(asks((yield* home.round).state), ["changed alpha"], way);
        yield* home.put(`repo/${ONE}`, `one of ${count}\n`);
        yield* home.put(`repo/${THREE}`, `three of ${count}\n`);
        if (count > 0) yield* home.push;

        const left = yield* home.round;
        assert.deepStrictEqual(asks(left.state), ["changed alpha"], way);
        assert.deepStrictEqual(states(left.state, "alpha"), allAre("edited"), way);
        assert.deepStrictEqual(states(left.state, "beta"), allAre("current"), way);
        assert.deepStrictEqual(yield* home.allIn(LINKED), mine, way);

        const replaced = yield* home.answer(left, "changed");
        assert.deepStrictEqual(replaced.state.asks, [], way);
        assert.deepStrictEqual(states(replaced.state, "alpha"), allAre("current"), way);
        const text = count > 0 ? `one of ${count}\n` : "one 1\n";
        assert.strictEqual(yield* home.text(LINKED_ONE), text, way);
        const kept = (replaced.keptAt ?? "").replace(home.at("./"), "");
        assert.match(kept, /\/kept\/alpha \d{4}-\d\d-\d\d \d\d-\d\d-\d\d(-\d+)?$/, way);
        assert.deepStrictEqual(yield* home.allIn(kept), mine, way);
      }
    }),
  ),
);

it.live("a file that Mac or Windows wrote is part of the version if the repository has it", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      const names = [".DS_Store", "Thumbs.db", "desktop.ini"];
      for (const name of names) yield* home.put(`repo/plugins/alpha/skills/${name}`, "pushed\n");
      yield* home.push;
      const first = yield* home.round;
      assert.deepStrictEqual(states(first.state, "alpha"), allAre("current"));
      assert.deepStrictEqual(asks(first.state), []);
      for (const name of names) {
        const file = `${LINKED}/skills/${name}`;
        assert.strictEqual(yield* home.text(file), "pushed\n");
        yield* home.put(file, "mine\n");
        assert.deepStrictEqual(asks((yield* home.round).state), ["changed alpha"], name);
        yield* home.put(file, "pushed\n");
      }
      assert.deepStrictEqual(asks((yield* home.round).state), []);

      // One that comes changed is no version.
      yield* home.put(LINKED_ONE, "mine\n");
      const spoil = ({ plugins }: SkillPack) => ({
        plugins: plugins.map(({ tree, files }) => ({
          tree,
          files: files.map((file) =>
            file.path.endsWith("desktop.ini") ? { ...file, data: "bm8=" } : file,
          ),
        })),
      });
      const asked = yield* home.round;
      assert.isTrue(yield* isRefused(home.answer(asked, "changed", spoil)));
      const { state } = yield* home.answer(asked, "changed");
      assert.deepStrictEqual(states(state, "alpha"), allAre("current"));
    }),
  ),
);

it.live("a change that lands while the version is switched is kept and told", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.round;
      // An agent that is running knows the folder behind the links.
      const old = yield* home.fs.realPath(home.at(LINKED));
      // It was in use for long.
      yield* home.fs.utimes(old, 1, 1);
      yield* home.put(`repo/${ONE}`, "one 2\n");
      yield* home.push;
      let isDone = false;
      const { state, wanted } = yield* beforeChanges(async (name, [, to]) => {
        if (isDone || name !== "rename" || to !== home.at(`${OWN}/live/plugins/alpha`)) return;
        isDone = true;
        await NodeFSP.appendFile(`${old}/skills/one/SKILL.md`, "mine\n");
      }, home.round);
      assert.isTrue(isDone);
      assert.deepStrictEqual(asks(state), ["changedOld alpha"]);
      assert.deepStrictEqual(states(state, "alpha"), allAre("current"));
      assert.strictEqual(yield* home.text(LINKED_ONE), "one 2\n");

      // The same version again is made anew, not taken from the changed folder.
      yield* home.put(`repo/${ONE}`, "one 1\n");
      yield* home.push;
      const back = yield* home.round;
      assert.strictEqual(yield* home.text(LINKED_ONE), "one 1\n");
      const { keptAt, state: after } = yield* home.answer(back, "changedOld");
      assert.deepStrictEqual(asks(after), []);
      assert.strictEqual(yield* home.text(`${keptAt}/skills/one/SKILL.md`), "one 1\nmine\n");
      assert.notStrictEqual(back.wanted.commit, wanted.commit);
    }),
  ),
);

it.live("refuses an answer about something else than what is there now", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.round;
      yield* home.put(LINKED_ONE, "mine\n");
      const asked = yield* home.round;
      yield* home.put(LINKED_ONE, "newer\n");
      assert.isTrue(yield* isRefused(home.answer(asked, "changed")));

      yield* home.put(`repo/${ONE}`, "one 2\n");
      yield* home.push;
      const before = yield* home.round;
      yield* home.put(`repo/${ONE}`, "one 3\n");
      yield* home.push;
      const now = yield* home.round;
      // The yes was to the version of that line, not to the next one.
      const { wanted } = now;
      assert.isTrue(yield* isRefused(home.answer({ wanted, state: before.state }, "changed")));
      assert.strictEqual(yield* home.text(LINKED_ONE), "newer\n");
      const spoiled: ReadonlyArray<(pack: SkillPack) => SkillPack> = [
        () => ({ plugins: [] }),
        // What is overlooked in a version that is here is not overlooked in one that comes.
        ({ plugins }) => ({
          plugins: plugins.map(({ tree, files }) => ({
            tree,
            files: [...files, { path: "__pycache__/x.pyc", isProgram: false, data: "bm8=" }],
          })),
        }),
        ({ plugins }) => ({
          plugins: plugins.map(({ tree, files }) => ({
            tree,
            files: files.map((file) => ({ ...file, data: "bm8=" })),
          })),
        }),
      ];
      for (const spoil of spoiled) {
        assert.isTrue(yield* isRefused(home.answer(now, "changed", spoil)));
        assert.strictEqual(yield* home.text(LINKED_ONE), "newer\n");
      }
    }),
  ),
);

it.live("leaves an agent alone that has a plugin or skill of that name already", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.put(".agents/skills/one/SKILL.md", "a copy of one skill\n");
      yield* home.put(
        ".claude/plugins/installed_plugins.json",
        JSON.stringify({ plugins: { "beta@tools": [{ scope: "user" }] } }),
      );
      // To a clone made by hand.
      yield* home.link("repo/plugins/alpha", LINKED);
      yield* home.link("my/three", ".config/muse/skills/three");
      const { state } = yield* home.round;
      assert.deepStrictEqual(asks(state), []);
      const others = ["antigravity unsupported"];
      assert.deepStrictEqual(states(state, "alpha"), [
        "claude own",
        "codex own",
        "muse current",
        ...others,
      ]);
      assert.deepStrictEqual(states(state, "beta"), [
        "claude own",
        "codex current",
        "muse own",
        ...others,
      ]);
      const list = (folder: string) =>
        Effect.map(home.fs.readDirectory(home.at(folder)), (all) => all.sort());
      assert.deepStrictEqual(yield* list(".claude/skills"), ["alpha"]);
      assert.deepStrictEqual(yield* list(".agents/skills"), ["beta", "one"]);
      assert.deepStrictEqual(yield* list(".config/muse/skills"), ["one", "three", "two"]);
      assert.strictEqual(yield* home.linksTo(LINKED), "repo/plugins/alpha");
      assert.strictEqual(yield* home.linksTo(".config/muse/skills/three"), "my/three");

      yield* home.fs.remove(home.at(".agents/skills/one"), { recursive: true });
      assert.include(states((yield* home.round).state, "alpha"), "codex current");

      // Not knowing what an agent has is not the same as knowing that it has nothing.
      yield* home.put(".claude/plugins/installed_plugins.json", "{");
      const unread = yield* home.round;
      assert.include(states(unread.state, "beta"), "claude unknown");
      assert.isNotNull(unread.state.error);
      assert.isNull(yield* home.linksTo(".claude/skills/beta"));

      // Nor is not knowing what is in the version in use. The others go on.
      yield* home.fs.chmod(home.at(".agents/skills/beta/skills/three/SKILL.md"), 0);
      const lost = yield* home.round;
      assert.include(states(lost.state, "beta"), "codex unknown");
      assert.include(states(lost.state, "alpha"), "codex current");
      assert.isNotNull(lost.state.error);
    }),
  ),
);

it.live("never writes over what is put there while it makes a link", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      const place = home.at(LINKED);
      const { state } = yield* beforeChanges(async (name, [, to]) => {
        if (name === "symlink" && to === place) await NodeFSP.mkdir(place);
      }, home.round);
      assert.include(states(state, "alpha"), "claude own");
      assert.include(states(state, "alpha"), "codex current");
      assert.isNull(yield* home.linksTo(LINKED));
    }),
  ),
);

it.live("a plugin that leaves the repository stays as it was until the user removes it", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.round;
      // Another plugin takes over the name of its skill.
      yield* home.list("alpha");
      yield* home.fs.remove(home.at("repo/plugins/beta"), { recursive: true });
      yield* home.put("repo/plugins/alpha/skills/three/SKILL.md", "of alpha\n");
      yield* home.push;
      const left = yield* home.round;
      assert.deepStrictEqual(asks(left.state), ["left beta"]);
      for (const file of [".claude/skills/beta/skills/three", ".config/muse/skills/three"]) {
        assert.strictEqual(yield* home.text(`${file}/SKILL.md`), "three 1\n");
      }
      assert.include(states(left.state, "alpha"), "claude current");
      assert.include(states(left.state, "alpha"), "muse unsupported");

      yield* home.put(".claude/skills/beta/notes.txt", "mine\n");
      assert.isTrue(yield* isRefused(home.answer(left, "left")));
      const { state, keptAt } = yield* home.answer(yield* home.round, "left");
      assert.deepStrictEqual(state.asks, []);
      assert.strictEqual(yield* home.text(`${keptAt}/notes.txt`), "mine\n");
      assert.isFalse(yield* home.fs.exists(home.at(".claude/skills/beta")));
      assert.deepStrictEqual(states(state, "alpha"), allAre("current"));
      assert.strictEqual(yield* home.text(".config/muse/skills/three/SKILL.md"), "of alpha\n");

      // Also the last one.
      yield* home.list();
      yield* home.push;
      const last = yield* home.round;
      assert.deepStrictEqual(asks(last.state), ["left alpha"]);
      const removed = yield* home.answer(last, "left");
      assert.deepStrictEqual(removed.state.asks, []);
      assert.isNull(removed.keptAt);
      assert.isFalse(yield* home.fs.exists(home.at(LINKED)));
    }),
  ),
);

it.live("judges a folder once for all accounts that read it", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.fs.makeDirectory(home.at(".agents/skills"), { recursive: true });
      for (const folder of [".claude", "second", ".config/muse"]) {
        yield* home.link(".agents/skills", `${folder}/skills`);
      }
      // Only the second account has it.
      yield* home.put(
        "second/plugins/installed_plugins.json",
        JSON.stringify({ plugins: { "alpha@tools": [{ scope: "user" }] } }),
      );
      const { state } = yield* home.round;
      const all = (word: string) => [
        `claude ${word}`,
        `claude ${word}`,
        `codex ${word}`,
        "muse unsupported",
        "antigravity unsupported",
      ];
      assert.deepStrictEqual(states(state, "alpha"), all("own"));
      assert.deepStrictEqual(states(state, "beta"), all("current"));
      assert.deepStrictEqual(yield* home.fs.readDirectory(home.at(".agents/skills")), ["beta"]);
    }),
    ["second"],
  ),
);

const stopsAnywhere = (isWindows: boolean) =>
  Effect.fnUntraced(function* (home: Home) {
    const sync = yield* SkillSync.SkillSync;
    const pushed = Effect.fn(function* (text: string) {
      yield* home.put(`repo/${ONE}`, text);
      yield* home.put("repo/plugins/alpha/word", text);
      yield* home.push;
      const { wanted } = yield* home.round;
      const trees = wanted.plugins.map(({ tree }) => tree);
      const folder = home.at("repo");
      const pack = yield* sync.pack({ folder, commit: wanted.commit, trees });
      return { text, wanted, pack };
    });
    let [now, next] = [yield* pushed("text a\n"), yield* pushed("text b\n")];
    [now, next] = [next, now];
    for (let step = 1, isWhole = false; !isWhole; step += 1) {
      assert.isBelow(step, 60);
      const { text, ...input } = next;
      const { tree } = next.wanted.plugins[0]!;
      yield* home.fs.remove(home.at(`${OWN}/versions/alpha/${tree}`), { recursive: true });
      let count = 0;
      yield* Effect.exit(
        beforeChanges(async () => {
          count += 1;
          if (count >= step) throw new Error("stopped");
        }, sync.apply(input)),
      );
      isWhole = count < step;
      // Windows takes a link away before the new one is there.
      const read = (file: string) =>
        Effect.gen(function* () {
          const isGone = isWindows && !(yield* home.fs.exists(home.at(file)));
          return isGone ? null : yield* home.text(file);
        });
      const [one, word] = [yield* read(LINKED_ONE), yield* read(`${LINKED}/word`)];
      assert.strictEqual(one, word, `step ${step}`);
      const muse = yield* read(".config/muse/skills/one/SKILL.md");
      for (const found of [one, muse]) {
        if (found !== null) assert.include([now.text, text], found, `step ${step}`);
      }

      // Only looking, it does not call up to date what is not switched yet.
      const seen = states(yield* sync.state(input.wanted), "alpha");
      if (one !== text) assert.notInclude(seen, "claude current", `step ${step}`);
      if (muse !== text) assert.notInclude(seen, "muse current", `step ${step}`);

      const state = yield* sync.apply(input);
      assert.deepStrictEqual(asks(state), [], `step ${step}`);
      const right = isWindows ? ON_WINDOWS : allAre("current");
      assert.deepStrictEqual(states(state, "alpha"), right, `step ${step}`);
      assert.strictEqual(yield* home.text(LINKED_ONE), text, `step ${step}`);
      const own = yield* home.fs.readDirectory(home.at(OWN), { recursive: true });
      const others = own.filter((name) => !/^(?:live|lock|programs|versions)\b/.test(name));
      assert.include([[], ["unfinished"]].map(String), String(others), `step ${step}`);
      [now, next] = [next, now];
    }
  });

it.live("a stop at any step leaves whole versions, and the next round finishes", () =>
  withHome(stopsAnywhere(false)),
);

it.live("on Windows a stop at any step can leave no version, and the next round finishes", () =>
  withWindowsHome(stopsAnywhere(true)),
);

it.live("changes nothing while another T3 Code changes the skills here, nor through a link", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.fs.makeDirectory(home.at("elsewhere"));
      yield* home.link("elsewhere", OWN);
      assert.isTrue(yield* isRefused(home.round));
      assert.deepStrictEqual(yield* home.fs.readDirectory(home.at("elsewhere")), []);
      yield* home.fs.remove(home.at(OWN));

      yield* home.fs.makeDirectory(home.at(OWN), { recursive: true });
      const lock = new NodeSqlite.DatabaseSync(home.at(`${OWN}/lock`));
      lock.exec("BEGIN EXCLUSIVE");
      assert.isTrue(yield* isRefused(home.round));
      assert.isFalse(yield* home.fs.exists(home.at(".claude/skills")));
      lock.close();

      yield* home.put(`${OWN}/lock`, "no database at all\n".repeat(100));
      const damaged = String(yield* Effect.flip(home.round));
      assert.include(damaged, "lock is damaged. Delete it");
      yield* home.fs.remove(home.at(`${OWN}/lock`));
      yield* home.fs.makeDirectory(home.at(`${OWN}/lock`));
      assert.include(String(yield* Effect.flip(home.round)), "can't open or write");
      yield* home.fs.remove(home.at(`${OWN}/lock`), { recursive: true });
      assert.deepStrictEqual(states((yield* home.round).state, "alpha"), allAre("current"));
    }),
  ),
);

const ON_WINDOWS = [
  "claude current",
  "claude current",
  "codex current",
  "muse current",
  "antigravity unsupported",
];

it.live(
  "on Windows the agents get junctions, also from another drive, and never the user's own",
  () =>
    withWindowsHome(
      Effect.fnUntraced(function* (home) {
        // A folder and a broken link of the user, in the places of links.
        yield* home.put(".claude/skills/beta/SKILL.md", "mine\n");
        yield* home.link("gone", ".agents/skills/beta");
        const first = yield* home.round;
        assert.isNull(first.state.error);
        assert.deepStrictEqual(states(first.state, "alpha"), ON_WINDOWS);
        const beta = ["claude own", "claude current", "codex own", ...ON_WINDOWS.slice(3)];
        assert.deepStrictEqual(states(first.state, "beta"), beta);

        yield* home.put(`repo/${ONE}`, "one 2\n");
        yield* home.push;
        const second = yield* home.round;
        assert.isNull(second.state.error);
        assert.deepStrictEqual(second.state.asks, []);
        assert.deepStrictEqual(states(second.state, "alpha"), ON_WINDOWS);
        for (const folder of [".claude", ".agents", "second"]) {
          const link = `${folder}/skills/alpha`;
          assert.strictEqual(yield* home.linksTo(link), `${OWN}/live/plugins/alpha`);
          assert.strictEqual(yield* home.text(`${link}/skills/one/SKILL.md`), "one 2\n");
        }
        assert.strictEqual(yield* home.text(".claude/skills/beta/SKILL.md"), "mine\n");
        assert.strictEqual(yield* home.linksTo(".agents/skills/beta"), "gone");
        assert.strictEqual(
          yield* home.linksTo(".config/muse/skills/one"),
          `${OWN}/live/skills/one`,
        );
        assert.strictEqual(yield* home.text(".config/muse/skills/one/SKILL.md"), "one 2\n");
        // Only what is the user's own is called that.
        const { ownSkills } = yield* (yield* AgentFiles.AgentFiles).skills;
        assert.deepStrictEqual(
          ownSkills.map(({ name }) => name),
          ["beta", "beta"],
        );

        yield* home.list("alpha");
        yield* home.push;
        const { state } = yield* home.answer(yield* home.round, "left");
        assert.deepStrictEqual(state.asks, []);
        assert.isFalse(yield* home.fs.exists(home.at("second/skills/beta")));
        assert.strictEqual(yield* home.text(".claude/skills/beta/SKILL.md"), "mine\n");
      }),
    ),
);

it.live("on Windows what a program holds open stays, and the user hears why", () =>
  withWindowsHome(
    Effect.fnUntraced(function* (home, { open }) {
      const { wanted } = yield* home.round;
      yield* home.put(`repo/${ONE}`, "one 2\n");
      yield* home.push;
      const live = home.at(`${OWN}/live/plugins/alpha`);
      open.add(live);
      const held = yield* home.round;
      assert.include(held.state.error ?? "", "did not let T3 Code change");
      assert.include(states(held.state, "alpha"), "claude behind");
      assert.include(states(held.state, "beta"), "claude current");
      assert.strictEqual(yield* home.text(LINKED_ONE), "one 1\n");

      open.clear();
      yield* home.put(LINKED_ONE, "mine\n");
      const place = home.at(`${OWN}/versions/alpha/${wanted.plugins[0]!.tree}`);
      open.add(`${place}/skills/one/SKILL.md`);
      const refusal = yield* Effect.flip(home.answer(yield* home.round, "changed"));
      assert.include(String(refusal), `It is still in ${place}`);
      assert.strictEqual(yield* home.text(`${place}/skills/one/SKILL.md`), "mine\n");
      assert.strictEqual(yield* home.text(LINKED_ONE), "one 2\n");

      open.clear();
      const { state, keptAt } = yield* home.answer(yield* home.round, "changedOld");
      assert.deepStrictEqual(state.asks, []);
      assert.strictEqual(yield* home.text(`${keptAt}/skills/one/SKILL.md`), "mine\n");

      yield* home.list("alpha");
      yield* home.push;
      const left = yield* home.round;
      open.add(home.at(`${OWN}/live/plugins/beta`));
      const kept = yield* Effect.flip(home.answer(left, "left"));
      assert.include(String(kept), "did not let T3 Code change");
      open.clear();
      assert.deepStrictEqual(asks((yield* home.answer(left, "left")).state), []);
    }),
  ),
);

it.live("on Windows a stop while the first links are made leaves nothing in the way", () =>
  withWindowsHome(
    Effect.fnUntraced(function* (home, windows) {
      const sync = yield* SkillSync.SkillSync;
      const { wanted } = yield* home.round;
      const trees = wanted.plugins.map(({ tree }) => tree);
      const pack = yield* sync.pack({ folder: home.at("repo"), commit: wanted.commit, trees });
      const folders = [".claude", ".agents", "second", ".config/muse"];
      for (let step = 1, isWhole = false; !isWhole; step += 1) {
        assert.isBelow(step, 60);
        for (const folder of [OWN, ...folders.map((name) => `${name}/skills`)]) {
          yield* home.fs.remove(home.at(folder), { recursive: true });
        }
        let count = 0;
        const stop = async () => {
          count += 1;
          if (count >= step) throw new Error("stopped");
        };
        windows.halfway = stop;
        const changes = async (name: string) => {
          if (["rename", "unlink"].includes(name) || count >= step) await stop();
        };
        yield* Effect.exit(beforeChanges(changes, sync.apply({ wanted, pack })));
        windows.halfway = async () => {};
        isWhole = count < step;

        const state = yield* sync.apply({ wanted, pack });
        assert.isNull(state.error, `step ${step}`);
        for (const plugin of ["alpha", "beta"]) {
          assert.deepStrictEqual(states(state, plugin), ON_WINDOWS, `step ${step}`);
        }
        for (const folder of folders) {
          const left = yield* home.fs.exists(home.at(`${folder}/.t3-code-skill-links`));
          assert.isFalse(left, `step ${step}`);
        }
      }
    }),
  ),
);

it.live("on Windows a link never takes the place of what is put there while it is made", () =>
  withWindowsHome(
    Effect.fnUntraced(function* (home, windows) {
      // What T3 Code did not make stays, also in its own folder for links.
      const mine = ["t3-code-new-01234567-89ab-4cde-8f01-23456789abcd/mine.txt", "notes/mine.txt"];
      for (const file of mine) yield* home.put(`second/.t3-code-skill-links/${file}`, "mine\n");
      const [folder, file] = [home.at(LINKED), home.at(".agents/skills/alpha")];
      windows.halfway = async (place) => {
        if (place.startsWith(home.at(".agents/.t3-code-skill-links"))) {
          await NodeFSP.writeFile(file, "mine\n", { flag: "a" });
        }
      };
      const { state } = yield* beforeChanges(async (name, [, to]) => {
        if (name === "rename" && to === folder) await NodeFSP.mkdir(folder, { recursive: true });
      }, home.round);
      const own = ["claude own", "claude current", "codex own", ...ON_WINDOWS.slice(3)];
      assert.deepStrictEqual(states(state, "alpha"), own);
      assert.isNull(state.error);
      assert.isNull(yield* home.linksTo(LINKED));
      assert.include(yield* home.text(".agents/skills/alpha"), "mine\n");
      for (const one of mine) {
        assert.strictEqual(yield* home.text(`second/.t3-code-skill-links/${one}`), "mine\n");
      }
    }),
  ),
);

it.live("on Windows names that differ only in capitals are one name", () =>
  withWindowsHome(
    Effect.fnUntraced(function* (home) {
      const manifest = JSON.stringify({ name: "Alpha", version: "1.0.0" });
      yield* home.put("repo/plugins/Alpha/.claude-plugin/plugin.json", manifest);
      yield* home.put("repo/plugins/Alpha/skills/four/SKILL.md", "four\n");
      yield* home.put("repo/plugins/beta/skills/ONE/SKILL.md", "of beta\n");
      yield* home.list("alpha", "Alpha", "beta");
      yield* home.push;
      const first = yield* home.round;
      assert.include(first.state.error ?? "", "can't tell the plugin Alpha from alpha");
      assert.include(
        String(first.state.notes),
        "can't tell the skill ONE of beta from one of alpha",
      );
      assert.deepStrictEqual(states(first.state, "alpha"), ON_WINDOWS);
      // Muse knows skills by their names alone, so it gets nothing of the second plugin.
      const withoutMuse = ON_WINDOWS.with(3, "muse unsupported");
      assert.deepStrictEqual(states(first.state, "beta"), withoutMuse);
      const forMuse = yield* home.fs.readDirectory(home.at(".config/muse/skills"));
      assert.deepStrictEqual(forMuse.sort(), ["one", "two"]);
      assert.include(states(first.state, "Alpha"), "claude missing");
      assert.strictEqual(yield* home.text(LINKED_ONE), "one 1\n");
      const versions = yield* home.fs.readDirectory(home.at(`${OWN}/versions`));
      assert.deepStrictEqual(versions.sort(), ["alpha", "beta"]);

      yield* home.list("Alpha", "beta");
      yield* home.push;
      const renamed = yield* home.round;
      assert.isNull(renamed.state.error);
      assert.deepStrictEqual(asks(renamed.state), []);
      assert.deepStrictEqual(states(renamed.state, "Alpha"), ON_WINDOWS);
      // The name is free now, and the link from before is still T3 Code's own.
      assert.deepStrictEqual(states(renamed.state, "beta"), ON_WINDOWS);
      assert.strictEqual(yield* home.linksTo(LINKED), `${OWN}/live/plugins/alpha`);
      const { ownSkills } = yield* (yield* AgentFiles.AgentFiles).skills;
      assert.deepStrictEqual(ownSkills, []);

      // Also when nothing but the capitals is new, which brings no new version.
      for (const file of [
        ".claude-plugin/plugin.json",
        "skills/three/SKILL.md",
        "skills/ONE/SKILL.md",
      ]) {
        yield* home.put(`repo/plugins/BETA/${file}`, yield* home.text(`repo/plugins/beta/${file}`));
      }
      yield* home.list("Alpha", "BETA");
      yield* home.push;
      const { state: same } = yield* home.round;
      assert.deepStrictEqual(asks(same), []);
      assert.deepStrictEqual(states(same, "BETA"), ON_WINDOWS);

      // Its folder keeps the old capitals, and the version in it is the one in use.
      const { tree } = renamed.wanted.plugins[0]!;
      yield* home.put(`${OWN}/versions/alpha/${tree}/skills/four/SKILL.md`, "mine\n");
      const edited = yield* home.round;
      assert.deepStrictEqual(asks(edited.state), ["changed Alpha"]);
      const { state, keptAt } = yield* home.answer(edited, "changed");
      assert.deepStrictEqual(asks(state), []);
      assert.deepStrictEqual(states(state, "Alpha"), ON_WINDOWS);
      assert.strictEqual(yield* home.text(`${keptAt}/skills/four/SKILL.md`), "mine\n");

      yield* home.put(
        ".claude/plugins/installed_plugins.json",
        JSON.stringify({ plugins: { "alpha@tools": [{ scope: "user" }] } }),
      );
      assert.include(states((yield* home.round).state, "Alpha"), "claude own");
    }),
  ),
);

it.live("never moves a version aside that came back into use", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.round;
      yield* home.put(LINKED_ONE, "mine\n");
      const place = yield* home.fs.realPath(home.at(LINKED));
      const live = home.at(`${OWN}/live/plugins/alpha`);
      const answer = home.answer(yield* home.round, "changed");
      const refusal = yield* Effect.flip(
        beforeChanges(async (name, [made]) => {
          if (name !== "mkdir" || made !== home.at(`${OWN}/kept`)) return;
          await NodeFSP.unlink(live);
          await NodeFSP.symlink(place, live);
        }, answer),
      );
      assert.include(String(refusal), `${place} is in use`);
      assert.strictEqual(yield* home.text(LINKED_ONE), "mine\n");
    }),
  ),
);

it.live("on Windows T3 Code's folder for links is left alone if it is a link itself", () =>
  withWindowsHome(
    Effect.fnUntraced(function* (home, { shared }) {
      const links = ".t3-code-skill-links";
      const empty = "t3-code-new-01234567-89ab-4cde-8f01-23456789abcd";
      const lists = Effect.forEach(["elsewhere", `second/${links}`], (folder) =>
        home.fs.readDirectory(home.at(folder)),
      );
      yield* home.fs.makeDirectory(home.at(`elsewhere/${empty}`), { recursive: true });
      yield* home.link("elsewhere", `.claude/${links}`);
      // Nothing is linked on another computer, so nothing is tidied up there.
      yield* home.fs.makeDirectory(home.at(`second/${links}/${empty}`), { recursive: true });
      yield* home.fs.makeDirectory(home.at("second/skills"));
      shared.add(home.at("second"));
      const { state } = yield* home.round;
      const others = ["claude unsupported", ...ON_WINDOWS.slice(2)];
      assert.deepStrictEqual(states(state, "alpha"), ["claude missing", ...others]);
      assert.include(state.error ?? "", `~/.claude/${links} is a link that T3 Code did not make`);
      assert.strictEqual(yield* home.linksTo(`.claude/${links}`), "elsewhere");
      assert.deepStrictEqual(yield* lists, [[empty], [empty]]);

      yield* home.fs.remove(home.at(`.claude/${links}`));
      const linked = yield* home.round;
      assert.deepStrictEqual(states(linked.state, "alpha"), ["claude current", ...others]);

      yield* home.fs.remove(home.at(`${OWN}/unfinished`), { recursive: true });
      yield* home.link("elsewhere", `${OWN}/unfinished`);
      const refusal = yield* Effect.flip(home.round);
      assert.include(String(refusal), "~/.agents/.t3-code-skills/unfinished is a link");
      assert.deepStrictEqual(yield* lists, [[empty], [empty]]);
    }),
  ),
);

it.live("on Windows a folder on another computer is left out, with the reason", () =>
  withWindowsHome(
    Effect.fnUntraced(function* (home, { shared }) {
      yield* home.fs.makeDirectory(home.at("second/skills"), { recursive: true });
      shared.add(home.at("second"));
      const { state } = yield* home.round;
      const left = ["claude current", "claude unsupported", ...ON_WINDOWS.slice(2)];
      assert.deepStrictEqual(states(state, "alpha"), left);
      assert.isNull(state.error);
      assert.include(String(state.notes), "second/skills is on another computer");

      shared.add(home.at(".agents"));
      const refusal = yield* Effect.flip(home.round);
      assert.include(String(refusal), ".agents is on another computer");
    }),
  ),
);

it("knows a version by its path, also beside other drives", () => {
  const versions = String.raw`C:\Users\me\.agents\.t3-code-skills\versions`;
  const at = (target: string) => versionIn(versions, target, NodePath.win32);
  const found = { plugin: "alpha", name: "1" };
  assert.deepStrictEqual(at(String.raw`${versions}\alpha\1\skills\one`), found);
  for (const target of [String.raw`D:\alpha\1`, String.raw`C:\alpha\1`, versions]) {
    assert.isNull(at(target), target);
  }
});

it("finds what Windows can't store", () => {
  for (const file of ["a/x:y", "a/con.md", "a./b", "Alpha/one", "alpha/ONE"]) {
    assert.strictEqual(pathNotOnWindows(["alpha/one", "alpha/two", file]), file);
  }
  assert.isUndefined(pathNotOnWindows(["alpha/one", "alpha/two", "beta/one", ".x/console"]));
});
