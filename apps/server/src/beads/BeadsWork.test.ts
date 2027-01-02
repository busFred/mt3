// oxlint-disable effecttsgo/node-builtin-import -- the test is skipped, before it runs, where bd is missing
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { BeadsWorkChange } from "@t3tools/contracts/beadsWork";
import { RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BeadsError, BeadsOwner } from "@t3tools/contracts/beads";
import { beadsBookId } from "@t3tools/shared/beadsBooks";
import { LIST_WORK, ListedWork } from "@t3tools/shared/beadsWork";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as BdCli from "./BdCli.ts";
import * as BeadsWork from "./BeadsWork.ts";
import { INIT_FLAGS } from "./parts.ts";

const isWindows = HostProcess.Platform.defaultValue() === "win32";
// The notes of whoever runs this are never opened: only the program is theirs.
const bd =
  NodeChildProcess.spawnSync(isWindows ? "where" : "which", ["bd"], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${process.env.PATH}:${NodeOS.homedir()}/.local/bin` },
  })
    .stdout?.split(/\r?\n/)[0]
    ?.trim() ?? "";

const lead = ThreadId.make("lead");
const helper = ThreadId.make("helper");
const owner: BeadsOwner = { kind: "group", id: "team", name: "Team" };
const book = { id: beadsBookId(owner), owner };
const input = { sessions: [lead], writers: [helper, lead], asking: [helper], groupId: null };

it.layer(NodeServices.layer)("BeadsWork", (it) => {
  it.effect.skipIf(bd === "")("sends who works on what, and later only what changed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const runner = yield* ProcessRunner.make();
      const home = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "beads-work-" }));
      const notes = path.join(home, "notes");
      yield* fs.makeDirectory(path.join(home, ".local", "bin"), { recursive: true });
      yield* fs.makeDirectory(notes);
      yield* fs.symlink(bd, path.join(home, ".local", "bin", "bd"));
      const environment: NodeJS.ProcessEnv = {
        ...Object.fromEntries(Object.keys(process.env).map((name) => [name, undefined])),
        PATH: (yield* HostProcess.Environment).PATH,
        HOME: home,
      };
      /** As a session's agent runs it. */
      const as = Effect.fn(function* (actor: string, ...args: Array<string>) {
        const { code, stdout, stderr } = yield* runner
          .run({
            command: bd,
            args,
            cwd: notes,
            env: { ...environment, BEADS_DIR: path.join(notes, ".beads"), BEADS_ACTOR: actor },
          })
          .pipe(Effect.orDie);
        assert.strictEqual(Number(code), 0, `${args.join(" ")}: ${stderr}`);
        return stdout.trim();
      });
      yield* as("setup", "init", ...INIT_FLAGS, "--prefix", "team", "--database", "team");
      const curve = yield* as(lead, "create", "Curve without jumps", "--silent");
      const shop = yield* as(lead, "create", "Show the curve", "--silent");
      yield* as(lead, "create", "Somebody else's", "--silent", "--actor", "stranger");
      yield* as(lead, "dep", "add", shop, curve);
      yield* as(helper, "update", curve, "--claim");

      const layer = BdCli.layer.pipe(
        Layer.provide(ProcessRunner.layer),
        Layer.provide(ServerConfig.ServerConfig.layerTest(home, path.join(home, "t3"))),
        Layer.provide(Layer.succeed(HostProcess.Environment, environment)),
      );
      yield* Effect.gen(function* () {
        const program = yield* BdCli.BdCli;
        let question = "Which curve?";
        const watch = yield* BeadsWork.makeWatch({
          readBook: () => program.read({ folder: notes, args: LIST_WORK }, ListedWork),
          bookOf: () => Effect.succeed(book),
          changes: Effect.succeed(Stream.never),
          // Both run and changed files, and only the helper has a claim.
          running: (ids) =>
            Effect.succeed(ids.map((id) => ({ id, runId: RunId.make(id), began: 0 }))),
          changedFiles: () => Effect.succeed(true),
          questionOf: () => Effect.sync(() => question),
        });
        const told = yield* Queue.unbounded<BeadsWorkChange, BeadsError>();
        yield* watch(input).pipe(
          Stream.runForEach((change) => Queue.offer(told, change)),
          Effect.catchCause((cause) => Queue.failCause(told, cause)),
          Effect.forkScoped,
        );
        const first = yield* Queue.take(told);
        assert.isNull(first.problem);
        assert.deepStrictEqual(first.sessions, [
          { threadId: helper, question: "Which curve?", isWithoutNote: false },
          { threadId: lead, question: null, isWithoutNote: true },
        ]);
        assert.deepStrictEqual(
          new Map(
            first.entries.map(({ id, title, status, madeBy, takenBy, claimedAs, waitsFor }) => [
              id,
              { title, status, madeBy, takenBy, claimedAs, waitsFor },
            ]),
          ),
          new Map([
            [
              curve,
              {
                title: "Curve without jumps",
                status: "claimed",
                madeBy: lead,
                takenBy: helper,
                claimedAs: helper,
                waitsFor: [],
              },
            ],
            [
              shop,
              {
                title: "Show the curve",
                status: "open",
                madeBy: lead,
                takenBy: null,
                claimedAs: null,
                waitsFor: [{ id: curve, title: "Curve without jumps" }],
              },
            ],
          ] as const),
        );

        yield* as(helper, "close", curve, "--reason", "Merged https://example.com/a/b/pull/7");
        yield* TestClock.adjust("14 seconds");
        assert.strictEqual(yield* Queue.size(told), 0);
        yield* TestClock.adjust("1 second");
        const next = yield* Queue.take(told);
        assert.deepStrictEqual(
          next.entries.map(({ id, status, waitsFor, proof }) => ({ id, status, waitsFor, proof })),
          [
            { id: shop, status: "open", waitsFor: [], proof: null },
            {
              id: curve,
              status: "closed",
              waitsFor: [],
              proof: { label: "#7", url: "https://example.com/a/b/pull/7" },
            },
          ],
        );
        // The helper closed its note in the turn that still runs.
        assert.isUndefined(next.sessions);

        question = "And which shop?";
        yield* TestClock.adjust("5 seconds");
        const asked = yield* Queue.take(told);
        assert.deepStrictEqual(asked.entries, []);
        assert.strictEqual(asked.sessions?.[0]?.question, "And which shop?");
      }).pipe(Effect.scoped, Effect.provide(layer));
    }).pipe(Effect.scoped),
  );
});
