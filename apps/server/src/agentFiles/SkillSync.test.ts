import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { SkillSyncAnswerInput, SkillSyncState } from "@t3tools/contracts/skillSync";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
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

const ADDRESS = "https://example.com/me/tools.git";
const ONE = "plugins/alpha/skills/one/SKILL.md";
const THREE = "plugins/beta/skills/three/SKILL.md";
const CLONE = ".agents/tools";
const KEPT = ".agents/tools-kept";
const CLAUDE_LIST = ".claude/plugins/installed_plugins.json";
/** Agents that are installed. This one also removes its plugins when it is told to. */
const FAKE_AGENT = `#!/bin/sh
[ "$2" = uninstall ] && echo '{"plugins":{}}' > "$HOME/${CLAUDE_LIST}" && rm -r "$HOME/.claude/plugins/cache"
echo 1.6.5
`;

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
    yield* put(`bin/${command}`, FAKE_AGENT);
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
    if (first.state.isHeld) return { wanted, ...first };
    const pack = yield* sync.pack({ folder, commit: wanted.commit, have: first.state.head });
    return { wanted, ...(yield* sync.apply({ wanted, pack })) };
  });
  const answer = Effect.fn(function* (
    { wanted, state }: Effect.Success<typeof round>,
    kind: string,
    given: SkillSyncAnswerInput["answer"],
  ) {
    const question = state.asks.find((ask) => ask.kind === kind)?.question ?? "";
    const sync = yield* SkillSync.SkillSync;
    return yield* sync.answer({ wanted, question, answer: given });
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
const asks = ({ asks: open }: SkillSyncState) =>
  open.map(({ kind, plugin, agent }) => [kind, plugin, agent].filter(Boolean).join(" "));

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

      // They come with the repository, so they are no skills of the user's own.
      assert.deepStrictEqual(
        (yield* (yield* AgentFiles.AgentFiles).skills).ownSkills.map(({ name }) => name),
        [],
      );

      yield* home.put(`repo/${ONE}`, "one 2\n");
      yield* home.fs.remove(home.at("repo/plugins/alpha/skills/two"), { recursive: true });
      yield* home.push;
      const second = yield* home.round;
      assert.isTrue(second.hasChanged);
      assert.deepStrictEqual(states(second.state, "alpha"), allAre("current"));
      assert.strictEqual(yield* home.text(".claude/skills/alpha/skills/one/SKILL.md"), "one 2\n");
      assert.isNull(yield* home.linksTo(".config/muse/skills/two"));
      assert.isFalse((yield* home.round).hasChanged);

      // Someone wrote the remote's history anew.
      yield* home.put(`repo/${ONE}`, "one 3\n");
      yield* home.inClone("--git-dir=../../repo/.git", "update-ref", "HEAD", "HEAD~1");
      yield* home.push;
      assert.deepStrictEqual(states((yield* home.round).state, "alpha"), allAre("current"));
      assert.strictEqual(yield* home.text(`${CLONE}/${ONE}`), "one 3\n");
    }),
  ),
);

it.live("never writes over a changed file in the clone without a click", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.round;
      yield* home.put(`${CLONE}/${ONE}`, "mine\n");
      yield* home.put(`${CLONE}/${THREE}`, "mine too\n");
      yield* home.put(`repo/${ONE}`, "one 2\n");
      yield* home.put(`repo/${THREE}`, "three 2\n");
      yield* home.push;

      const blocked = yield* home.round;
      assert.deepStrictEqual(asks(blocked.state), ["edited alpha", "edited beta"]);
      assert.strictEqual(yield* home.text(`${CLONE}/${ONE}`), "mine\n");
      assert.strictEqual(yield* home.text(`${CLONE}/${THREE}`), "mine too\n");

      const { state } = yield* home.answer(blocked, "edited", "keep");
      assert.deepStrictEqual(asks(state), ["edited beta"]);
      assert.strictEqual(yield* home.text(`${CLONE}/${ONE}`), "mine\n");

      const replaced = yield* home.answer({ ...blocked, state }, "edited", "replace");
      assert.deepStrictEqual(asks(replaced.state), []);
      assert.strictEqual(yield* home.text(`${CLONE}/${THREE}`), "three 2\n");
      assert.strictEqual(yield* home.text(`${replaced.keptAt}/${THREE}`), "mine too\n");
      // The rest moved on around the file that was kept.
      assert.strictEqual(replaced.state.head, blocked.wanted.commit);
      assert.strictEqual(yield* home.text(`${CLONE}/${ONE}`), "mine\n");
      assert.deepStrictEqual(states(replaced.state, "alpha"), allAre("edited"));

      yield* home.put(`repo/${ONE}`, "one 3\n");
      yield* home.push;
      const again = yield* home.round;
      assert.deepStrictEqual(asks(again.state), ["edited alpha"]);
      assert.strictEqual(yield* home.text(`${CLONE}/${ONE}`), "mine\n");
    }),
  ),
);

it.live("leaves a clone alone that has a file, a commit or a folder of the user's in the way", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      const { state } = yield* home.round;
      // Git writes over files it is told to ignore, unless it is asked not to.
      yield* home.put(`${CLONE}/.git/info/exclude`, "notes.txt\n");
      yield* home.put(`${CLONE}/notes.txt`, "mine\n");
      yield* home.put("repo/notes.txt", "theirs\n");
      yield* home.push;
      const ignored = yield* home.round;
      assert.include(ignored.state.error ?? "", "notes.txt");
      assert.strictEqual(ignored.state.head, state.head);
      assert.strictEqual(yield* home.text(`${CLONE}/notes.txt`), "mine\n");

      yield* home.fs.remove(home.at(`${CLONE}/notes.txt`));
      yield* home.put(`${CLONE}/${ONE}`, "mine\n");
      yield* home.inClone("commit", "--quiet", "--all", "--message=mine");
      const committed = yield* home.round;
      assert.include(committed.state.error ?? "", "not pushed");
      assert.strictEqual(yield* home.text(`${CLONE}/${ONE}`), "mine\n");

      yield* home.fs.remove(home.at(CLONE), { recursive: true });
      yield* home.put(`${CLONE}/diary.txt`, "mine\n");
      const other = yield* home.round;
      assert.include(other.state.error ?? "", "leaves it alone");
      assert.strictEqual(yield* home.text(`${CLONE}/diary.txt`), "mine\n");
    }),
  ),
);

it.live("asks before it takes the place of what an agent already has", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.put(".agents/skills/alpha/SKILL.md", "mine\n");
      yield* home.put(".claude/plugins/cache/tools/beta/SKILL.md", "installed\n");
      yield* home.put(
        CLAUDE_LIST,
        JSON.stringify({
          plugins: {
            "beta@tools": [
              { scope: "user", installPath: home.at(".claude/plugins/cache/tools/beta") },
            ],
          },
        }),
      );
      yield* home.put("my/three/SKILL.md", "my own three\n");
      yield* home.fs.makeDirectory(home.at(".config/muse/skills"), { recursive: true });
      yield* home.fs.symlink(home.at("my/three"), home.at(".config/muse/skills/three"));
      yield* home.fs.symlink(home.at("my/three"), home.at(".config/muse/skills/one"));

      const asked = yield* home.round;
      assert.deepStrictEqual(asks(asked.state), ["own beta claude", "own alpha codex"]);
      assert.strictEqual(yield* home.text(".agents/skills/alpha/SKILL.md"), "mine\n");
      assert.isNull(yield* home.linksTo(".claude/skills/beta"));
      assert.strictEqual(yield* home.linksTo(".config/muse/skills/three"), "my/three");
      // The skill beside the user's own link gets its link all the same.
      assert.include(states(asked.state, "alpha"), "muse own-link");
      assert.isNotNull(yield* home.linksTo(".config/muse/skills/two"));

      const claude = yield* home.answer(asked, "own", "replace");
      assert.strictEqual(yield* home.linksTo(".claude/skills/beta"), `${CLONE}/plugins/beta`);
      assert.strictEqual(
        yield* home.text(`${claude.keptAt}/claude/installed-1/beta/SKILL.md`),
        "installed\n",
      );
      const codex = yield* home.answer({ ...asked, state: claude.state }, "own", "replace");
      assert.deepStrictEqual(codex.state.asks, []);
      assert.strictEqual(yield* home.linksTo(".agents/skills/alpha"), `${CLONE}/plugins/alpha`);
      assert.strictEqual(yield* home.text(`${codex.keptAt}/codex/alpha/SKILL.md`), "mine\n");
      assert.strictEqual(yield* home.linksTo(".config/muse/skills/three"), "my/three");
      assert.isTrue(
        (yield* Effect.exit(home.answer(asked, "own", "replace")))._tag === "Failure",
        "an answer is done once",
      );
    }),
  ),
);

it.live("a plugin that leaves the repository stays with the agents until the user removes it", () =>
  withHome(
    Effect.fnUntraced(function* (home) {
      yield* home.round;
      yield* home.list("alpha");
      yield* home.fs.remove(home.at("repo/plugins/beta"), { recursive: true });
      yield* home.push;
      const left = yield* home.round;
      assert.deepStrictEqual(asks(left.state), ["left beta"]);
      for (const file of [
        ".claude/skills/beta/skills/three/SKILL.md",
        ".config/muse/skills/three/SKILL.md",
      ]) {
        assert.strictEqual(yield* home.text(file), "three 1\n");
      }
      const removed = yield* home.answer(left, "left", "remove");
      assert.deepStrictEqual(removed.state.asks, []);
      assert.isNull(yield* home.linksTo(".claude/skills/beta"));
      assert.isNull(yield* home.linksTo(".config/muse/skills/three"));
      assert.strictEqual(yield* home.text(`${removed.keptAt}/beta/${THREE}`), "three 1\n");
      assert.include(removed.keptAt ?? "", KEPT);
    }),
  ),
);
