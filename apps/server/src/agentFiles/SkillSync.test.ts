import * as NodeSqlite from "node:sqlite";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { SkillSyncAsk, SkillSyncState } from "@t3tools/contracts/skillSync";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as HttpClient from "effect/http/HttpClient";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as AntigravityInstallation from "../provider/AntigravityInstallation.ts";
import * as CodexInstallation from "../provider/CodexInstallation.ts";
import * as ModelManifest from "../provider/ModelManifest.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as KnownWorkspaces from "../workspace/KnownWorkspaces.ts";
import * as WorkspaceEntries from "../workspace/WorkspaceEntries.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as AgentFiles from "./AgentFiles.ts";
import * as SkillSend from "./SkillSend.ts";
import * as SkillSync from "./SkillSync.ts";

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
const CLONE = ".agents/tools";
const CLONE_SHOWN = `~/${CLONE}`;
const RECORD = ".agents/.t3-code-skills";

/** A machine with a repository, its remote and four agents, whose own clone is made by the sync. */
const makeHome = Effect.fn(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.make();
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

  for (const command of ["claude", "codex", "muse", "agy"]) {
    yield* put(`bin/${command}`, "#!/bin/sh\necho 1.6.5\n");
    yield* fs.chmod(at(`bin/${command}`), 0o755);
  }
  for (const folder of ["t3", "repo"]) yield* fs.makeDirectory(at(folder));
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
  yield* put(`repo/${THREE}`, "three 1\n");
  yield* push;

  const drivers = ["claudeAgent", "codex", "muse", "antigravity"];
  const settings = Layer.mergeAll(
    ServerSettings.layerTest({
      providerInstances: Object.fromEntries(
        drivers.map((driver) => [
          ProviderInstanceId.make(driver),
          { driver: ProviderDriverKind.make(driver), enabled: true },
        ]),
      ),
    }),
    ServerConfig.layerTest(home, at("t3")),
  );
  const layer = SkillSync.layer.pipe(
    Layer.provide(SkillSend.layer),
    Layer.provideMerge(AgentFiles.layer.pipe(Layer.provide(layerWorkspaceFiles))),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(ProcessRunner.ProcessRunner, runner),
        Layer.mergeAll(
          CodexInstallation.CodexInstallation.layer,
          AntigravityInstallation.AntigravityInstallation.layer,
        ).pipe(
          Layer.provide(Layer.mergeAll(ModelManifest.layerTest, NodeCrypto.layer)),
          Layer.provide(
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("Nothing is downloaded here.")),
            ),
          ),
        ),
      ),
    ),
    Layer.provide(settings),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(HostProcess.HomeDirectory, home),
        Layer.succeed(HostProcess.Environment, environment),
      ),
    ),
  );
  /** What the app does: asks the source, and brings the pack to a machine that lacks it. */
  const round = Effect.gen(function* () {
    const sync = yield* SkillSync.SkillSync;
    const folder = at("repo");
    yield* (yield* AgentFiles.AgentFiles).linkRepository({ folder });
    const wanted = yield* sync.source({ folder, asksNow: true });
    const first = yield* sync.apply({ wanted });
    if (!first.state.needsPack) return { wanted, ...first };
    const pack = yield* sync.pack({ folder, commit: wanted.commit, have: first.state.head });
    return { wanted, ...(yield* sync.apply({ wanted, pack })) };
  });
  /** What the button of a line does. */
  const answer = Effect.fn(function* (
    { wanted, state }: Pick<Effect.Success<typeof round>, "wanted" | "state">,
    kind: SkillSyncAsk["kind"],
  ) {
    const question = state.asks.find((ask) => ask.kind === kind)?.question ?? "";
    const sync = yield* SkillSync.SkillSync;
    const pack = yield* sync.pack({ folder: at("repo"), commit: wanted.commit, have: null });
    return yield* sync.answer({ wanted, question, pack });
  });
  return {
    round,
    answer,
    fs,
    at,
    put,
    list,
    push,
    inClone: gitIn(CLONE),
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
    /** Every file below a folder with its text, but for what Git only adds to. */
    allIn: Effect.fn(function* (folder: string) {
      const files: Record<string, string> = {};
      for (const file of yield* fs.readDirectory(at(folder), { recursive: true })) {
        if (file.startsWith(".git/objects")) continue;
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
) =>
  Effect.gen(function* () {
    const home = yield* makeHome();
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

it.live("links every agent to one clone, and an update reaches them through it", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      const first = yield* home.round;
      assert.deepStrictEqual(states(first.state, "alpha"), allAre("current"));
      assert.deepStrictEqual(first.state.asks, []);
      assert.strictEqual(yield* home.linksTo(".claude/skills/alpha"), `${CLONE}/plugins/alpha`);
      assert.strictEqual(yield* home.linksTo(".agents/skills/beta"), `${CLONE}/plugins/beta`);
      assert.strictEqual(
        yield* home.linksTo(".config/muse/skills/two"),
        `${CLONE}/plugins/alpha/skills/two`,
      );
      // No sign-in leaves the machine it is on.
      const address = "https://example.com/me/tools.git";
      assert.strictEqual(first.wanted.address, address);
      assert.strictEqual(yield* home.inClone("config", "remote.origin.url"), address);
      // They come with the repository, so they are no skills of the user's own.
      const { ownSkills } = yield* (yield* AgentFiles.AgentFiles).skills;
      assert.deepStrictEqual(ownSkills, []);

      yield* home.put(`${CLONE}/.git/info/exclude`, "cache\n");
      yield* home.put(`${CLONE}/plugins/alpha/cache`, "of a script\n");
      yield* home.put(`${CLONE}/plugins/alpha/__pycache__/run.pyc`, "");
      yield* home.put(`repo/${ONE}`, "one 2\n");
      yield* home.fs.remove(home.at("repo/plugins/alpha/skills/two"), { recursive: true });
      yield* home.push;
      const second = yield* home.round;
      assert.isTrue(second.hasChanged);
      assert.deepStrictEqual(states(second.state, "alpha"), allAre("current"));
      assert.strictEqual(yield* home.text(".claude/skills/alpha/skills/one/SKILL.md"), "one 2\n");
      assert.strictEqual(yield* home.text(`${CLONE}/plugins/alpha/cache`), "of a script\n");
      assert.isNull(yield* home.linksTo(".config/muse/skills/two"));
      assert.isFalse((yield* home.round).hasChanged);

      const folder = home.at("repo");
      yield* (yield* AgentFiles.AgentFiles).unlinkRepository({ folder });
      const sync = yield* SkillSync.SkillSync;
      const { commit } = second.wanted;
      assert.isTrue(Exit.isFailure(yield* Effect.exit(sync.source({ folder }))));
      assert.isTrue(Exit.isFailure(yield* Effect.exit(sync.pack({ folder, commit, have: null }))));
    }),
  ),
);

/** What a user can do in the clone, and what the line about it names. */
const CHANGES: Record<
  string,
  ReadonlyArray<
    readonly [
      way: string,
      name: string,
      change: (home: Home) => Effect.Effect<unknown, PlatformError.PlatformError>,
    ]
  >
> = {
  "a file": [
    ["edited", "alpha", ({ put }) => put(`${CLONE}/${ONE}`, "mine\n")],
    ["edited outside a plugin", CLONE_SHOWN, ({ put }) => put(`${CLONE}/README.md`, "mine\n")],
    ["deleted", "alpha", ({ fs, at }) => fs.remove(at(`${CLONE}/${ONE}`))],
    ["new", "alpha", ({ put }) => put(`${CLONE}/plugins/alpha/notes.txt`, "mine\n")],
  ],
  "a file Git was told about": [
    [
      "staged, then edited again",
      "alpha",
      Effect.fnUntraced(function* ({ put, inClone }) {
        yield* put(`${CLONE}/${ONE}`, "mine\n");
        yield* inClone("add", ONE);
        yield* put(`${CLONE}/${ONE}`, "newer\n");
      }),
    ],
    [
      "edited where Git does not look",
      "alpha",
      Effect.fnUntraced(function* ({ put, inClone }) {
        yield* put(`${CLONE}/${ONE}`, "mine\n");
        yield* inClone("update-index", "--assume-unchanged", ONE);
      }),
    ],
    [
      "ignored, with the name of a new one",
      CLONE_SHOWN,
      Effect.fnUntraced(function* ({ put }) {
        yield* put(`${CLONE}/.git/info/exclude`, "added-*\n");
        yield* put(`${CLONE}/added-2/file/mine.txt`, "mine\n");
      }),
    ],
  ],
  "the repository": [
    ["another branch", CLONE_SHOWN, ({ inClone }) => inClone("switch", "--create", "my-review")],
    [
      "a commit",
      CLONE_SHOWN,
      Effect.fnUntraced(function* ({ put, inClone }) {
        yield* put(`${CLONE}/${ONE}`, "mine\n");
        yield* inClone("commit", "--quiet", "--all", "--message=mine");
      }),
    ],
    [
      "no repository",
      CLONE_SHOWN,
      ({ fs, at }) => fs.remove(at(`${CLONE}/.git`), { recursive: true }),
    ],
  ],
};

it.live.each(Object.entries(CHANGES))(
  "changes nothing until the user says so in a clone where they changed %s",
  ([, ways]) =>
    withHome(
      Effect.fnUntraced(function* (home) {
        yield* home.round;
        for (const [count, [way, name, change]] of ways.entries()) {
          yield* change(home);
          yield* home.put(`repo/${ONE}`, `one ${count}\n`);
          yield* home.put(`repo/added-${count}/file`, "theirs\n");
          yield* home.push;

          const before = yield* home.allIn(CLONE);
          const left = yield* home.round;
          assert.deepStrictEqual(asks(left.state), [`changed ${name}`], way);
          assert.isFalse(left.hasChanged, way);
          assert.deepStrictEqual(yield* home.allIn(CLONE), before, way);

          const replaced = yield* home.answer(left, "changed");
          assert.deepStrictEqual(replaced.state.asks, [], way);
          assert.deepStrictEqual(states(replaced.state, "alpha"), allAre("current"), way);
          assert.strictEqual(yield* home.text(`${CLONE}/${ONE}`), `one ${count}\n`, way);
          const aside = (replaced.keptAt ?? "").replace(home.at("./"), "");
          assert.match(aside, /^\.agents\/tools \d{4}-\d\d-\d\d \d\d-\d\d-\d\d( \(\d+\))?$/, way);
          assert.deepStrictEqual(yield* home.allIn(aside), before, way);
        }
      }),
    ),
);

it.live("refuses an answer about something else than what is there now", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.round;
      yield* home.put(`${CLONE}/${ONE}`, "mine\n");
      const asked = yield* home.round;
      yield* home.put(`${CLONE}/plugins/alpha/new.md`, "later\n");
      assert.isTrue(Exit.isFailure(yield* Effect.exit(home.answer(asked, "changed"))));

      const now = yield* home.round;
      const sync = yield* SkillSync.SkillSync;
      const question = now.state.asks[0]?.question ?? "";
      for (const pack of [{}, { pack: { data: "bm8gcGFjaw==" } }]) {
        const broken = yield* Effect.exit(sync.answer({ wanted: now.wanted, question, ...pack }));
        assert.isTrue(Exit.isFailure(broken));
      }
      assert.strictEqual(yield* home.text(`${CLONE}/${ONE}`), "mine\n");
      assert.strictEqual(yield* home.text(`${CLONE}/plugins/alpha/new.md`), "later\n");
    }),
  ),
);

it.live("never goes back to an older commit, and asks when the history was written anew", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      const old = yield* home.round;
      yield* home.put(`repo/${ONE}`, "one 2\n");
      yield* home.push;
      yield* home.round;
      const late = yield* (yield* SkillSync.SkillSync).apply({ wanted: old.wanted });
      assert.isFalse(late.hasChanged);
      assert.strictEqual(yield* home.text(`${CLONE}/${ONE}`), "one 2\n");

      yield* home.put(`repo/${ONE}`, "one 3\n");
      yield* home.inClone("--git-dir=../../repo/.git", "update-ref", "HEAD", "HEAD~1");
      yield* home.push;
      const rewritten = yield* home.round;
      assert.deepStrictEqual(asks(rewritten.state), ["rewritten ~/.agents/tools"]);
      assert.strictEqual(yield* home.text(`${CLONE}/${ONE}`), "one 2\n");
      const { state } = yield* home.answer(rewritten, "rewritten");
      assert.deepStrictEqual(states(state, "alpha"), allAre("current"));
      assert.strictEqual(yield* home.text(`${CLONE}/${ONE}`), "one 3\n");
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
      // Links of the user's, also when they lead to where ours would.
      yield* home.link(`${CLONE}/plugins/beta`, ".claude/skills/alpha");
      yield* home.link(`${CLONE}/plugins/gone`, ".claude/skills/mine");
      yield* home.link("my/three", ".config/muse/skills/three");
      const agents = {
        claude: ".claude/skills",
        codex: ".agents/skills",
        muse: ".config/muse/skills",
      };
      const list = (folder: string) =>
        Effect.map(home.fs.readDirectory(home.at(folder)), (all) => all.sort());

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
      assert.deepStrictEqual(yield* list(agents.claude), ["alpha", "mine"]);
      assert.deepStrictEqual(yield* list(agents.codex), ["beta", "one"]);
      assert.deepStrictEqual(yield* list(agents.muse), ["one", "three", "two"]);
      assert.strictEqual(yield* home.linksTo(".claude/skills/alpha"), `${CLONE}/plugins/beta`);
      assert.strictEqual(yield* home.linksTo(".config/muse/skills/three"), "my/three");

      yield* home.fs.remove(home.at(".agents/skills/one"), { recursive: true });
      assert.include(states((yield* home.round).state, "alpha"), "codex current");
    }),
  ),
);

it.live("a plugin that leaves the repository stays as it was until the user removes it", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.round;
      yield* home.put(`${CLONE}/.git/info/exclude`, "notes.txt\n");
      yield* home.put(`${CLONE}/plugins/beta/notes.txt`, "mine\n");
      // Its files stay in the repository and go on changing.
      yield* home.list("alpha");
      yield* home.put(`repo/${THREE}`, "three 2\n");
      yield* home.push;
      yield* home.round;
      yield* home.fs.remove(home.at("repo/plugins/beta"), { recursive: true });
      yield* home.push;
      const left = yield* home.round;
      assert.deepStrictEqual(asks(left.state), ["left beta"]);
      assert.strictEqual(yield* home.text(".claude/skills/beta/notes.txt"), "mine\n");
      for (const file of [".claude/skills/beta/skills/three", ".config/muse/skills/three"]) {
        assert.strictEqual(yield* home.text(`${file}/SKILL.md`), "three 1\n");
      }

      yield* home.fs.remove(home.at(".claude/skills/beta"));
      yield* home.link("my/skill", ".claude/skills/beta");
      assert.isTrue(Exit.isFailure(yield* Effect.exit(home.answer(left, "left"))));
      const removed = yield* home.answer(yield* home.round, "left");
      assert.deepStrictEqual(removed.state.asks, []);
      assert.strictEqual(yield* home.linksTo(".claude/skills/beta"), "my/skill");
      assert.isNull(yield* home.linksTo(".agents/skills/beta"));
      assert.isNull(yield* home.linksTo(".config/muse/skills/three"));
      assert.strictEqual(yield* home.text(`${CLONE}/plugins/beta/notes.txt`), "mine\n");
    }),
  ),
);

it.live("agents that share a folder get their links once", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.fs.makeDirectory(home.at(".agents/skills"), { recursive: true });
      yield* home.link(".agents/skills", ".claude/skills");
      yield* home.link(".agents/skills", ".config/muse/skills");
      const { state } = yield* home.round;
      assert.deepStrictEqual(states(state, "beta"), [
        "claude current",
        "codex current",
        "muse unsupported",
        "antigravity unsupported",
      ]);
      assert.deepStrictEqual((yield* home.fs.readDirectory(home.at(".agents/skills"))).sort(), [
        "alpha",
        "beta",
      ]);
      yield* home.list("alpha");
      yield* home.push;
      const { state: after } = yield* home.answer(yield* home.round, "left");
      assert.deepStrictEqual(after.asks, []);
      assert.isNull(yield* home.linksTo(".agents/skills/beta"));
    }),
  ),
);

it.live("after a stop on the way there is the old clone or the new one", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      const { fs, at } = home;
      const file = `${RECORD}/record.json`;
      const fresh = at(`${RECORD}/new-00000000-0000-4000-8000-000000000000`);
      /** As if the update to what is pushed was stopped. */
      const stopped = Effect.fn(function* (more: { readonly fresh?: string }) {
        const { commit, repository } = yield* (yield* SkillSync.SkillSync).source({
          folder: at("repo"),
          asksNow: true,
        });
        const record = JSON.parse(yield* home.text(file));
        record.clones[at(CLONE)].next = { repository, commit, ...more };
        yield* home.put(file, JSON.stringify(record));
      });
      const pushed = Effect.fn(function* (text: string) {
        yield* home.put(`repo/${ONE}`, text);
        yield* home.put(`repo/${THREE}`, text);
        yield* home.push;
      });
      const isNew = Effect.fn(function* (text: string) {
        const { state } = yield* home.round;
        assert.deepStrictEqual(asks(state), []);
        assert.deepStrictEqual(states(state, "alpha"), allAre("current"));
        assert.strictEqual(yield* home.text(`.claude/skills/alpha/skills/one/SKILL.md`), text);
        assert.deepStrictEqual((yield* fs.readDirectory(at(RECORD))).sort(), [
          "lock",
          "record.json",
        ]);
      });
      yield* home.round;

      // Git had written one of two files.
      yield* pushed("text 2\n");
      yield* home.inClone("fetch", "--quiet", at("repo"), "HEAD");
      yield* stopped({});
      yield* home.put(`${CLONE}/${ONE}`, "text 2\n");
      yield* home.put(`${CLONE}/.git/index.lock`, "");
      yield* fs.utimes(at(`${CLONE}/.git/index.lock`), 1, 1);
      yield* isNew("text 2\n");

      // The old one was moved aside, and the new one not yet in its place.
      yield* pushed("text 3\n");
      yield* stopped({ fresh });
      yield* fs.rename(at(CLONE), at(`${CLONE} before`));
      yield* fs.copy(at("repo"), fresh);
      yield* isNew("text 3\n");
      // Neither was moved yet.
      yield* pushed("text 4\n");
      yield* stopped({ fresh });
      yield* fs.makeDirectory(fresh);
      yield* isNew("text 4\n");

      // What the user changed meanwhile is not taken for a part of the update.
      yield* pushed("text 5\n");
      yield* home.inClone("fetch", "--quiet", at("repo"), "HEAD");
      yield* stopped({});
      yield* home.put(`${CLONE}/${ONE}`, "mine\n");
      const { state } = yield* home.round;
      assert.deepStrictEqual(asks(state), ["changed alpha"]);
      assert.strictEqual(yield* home.text(`${CLONE}/${ONE}`), "mine\n");
    }),
  ),
);

it.live("changes nothing while another T3 Code changes the skills here", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.fs.makeDirectory(home.at(RECORD), { recursive: true });
      const lock = new NodeSqlite.DatabaseSync(home.at(`${RECORD}/lock`));
      lock.exec("BEGIN EXCLUSIVE");
      assert.isTrue(Exit.isFailure(yield* Effect.exit(home.round)));
      assert.isFalse(yield* home.fs.exists(home.at(".claude/skills")));
      lock.close();
      assert.isTrue((yield* home.round).hasChanged);
    }),
  ),
);
