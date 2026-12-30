import { PluginName } from "@t3tools/contracts/agentFiles";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SkillSyncAsk, SkillSyncCopy } from "@t3tools/contracts/skillSync";
import { expect, it } from "vite-plus/test";

import {
  isOnNow,
  isSameOn,
  needsOf,
  NOTHING_SYNCED,
  ownOf,
  progressOf,
  rowsOf,
  type SkillSyncMemory,
} from "./skillSync.logic";

const [desk, laptop] = ["desk", "laptop"].map((name) => ({
  id: EnvironmentId.make(name),
  label: name,
}));
const machines = [desk!, laptop!];
const alpha = PluginName.make("alpha");
const repository = "a".repeat(64);
const commit = "b".repeat(40);
const copy = (agent: SkillSyncCopy["agent"], state: SkillSyncCopy["state"]): SkillSyncCopy => ({
  agent,
  plugin: alpha,
  state,
});
const memoryOf = (
  said: Readonly<
    Record<
      string,
      { readonly copies: ReadonlyArray<SkillSyncCopy>; readonly asks?: ReadonlyArray<SkillSyncAsk> }
    >
  >,
): SkillSyncMemory => ({
  ...NOTHING_SYNCED,
  onFor: repository,
  wanted: {
    marketplace: PluginName.make("tools"),
    repository,
    address: "example.com/tools",
    commit,
    plugins: [
      {
        name: alpha,
        version: "1.1.0",
        folder: "plugins/alpha",
        tree: commit,
        skills: [],
        agents: ["claude", "codex", "muse"],
        hasScripts: false,
      },
    ],
  },
  machines: Object.fromEntries(
    Object.entries(said).map(([id, { copies, asks = [] }]) => [
      id,
      {
        checkedAt: 1,
        error: null,
        state: {
          about: `${repository} ${commit}`,
          head: commit,
          needsPack: false,
          error: null,
          copies,
          asks,
        },
      },
    ]),
  ),
});

it("sends an answer only to the machines its line is about", () => {
  const asks: ReadonlyArray<SkillSyncAsk> = [
    { kind: "left", name: "gone", question: "left" },
    { kind: "rewritten", name: "~/.agents/tools", question: "rewritten" },
    { kind: "changed", name: "alpha", question: "changed" },
  ];
  const memory = memoryOf({ desk: { copies: [], asks }, laptop: { copies: [], asks } });
  const lines = (now: SkillSyncMemory) =>
    needsOf(now, machines).map(({ kind, asks: from }) =>
      [kind, ...from.map(({ machine }) => machine.label)].join(" "),
    );
  expect(lines(memory)).toEqual([
    "changed desk",
    "changed laptop",
    "rewritten desk laptop",
    "left desk laptop",
  ]);

  // Another repository starts switched off.
  const wanted = { ...memory.wanted!, repository: "c".repeat(64) };
  expect(isOnNow({ ...memory, wanted })).toBe(false);
  expect(lines({ ...memory, wanted })).toEqual([]);
});

it("takes nothing for up to date that is not known to be", () => {
  const memory = memoryOf({
    desk: {
      copies: [
        copy("claude", "current"),
        copy("codex", "own"),
        copy("muse", "unknown"),
        copy("muse", "current"),
        copy("antigravity", "unsupported"),
      ],
    },
    laptop: { copies: [copy("claude", "current"), copy("codex", "current")] },
    attic: { copies: [copy("claude", "current")] },
  });
  const cells = (now: SkillSyncMemory) =>
    rowsOf(now, machines)[0]?.cells.map(({ right, total }) => `${right} of ${total}`);
  expect(cells(memory)).toEqual(["2 of 2", "1 of 2", "0 of 1", "0 of 0"]);
  expect(ownOf(memory, machines)).toEqual([{ agent: "codex", machine: desk, plugins: [alpha] }]);
  expect(machines.map((machine) => progressOf(memory, machine))).toEqual(["open", "done"]);

  const said = memory.machines["laptop"]!;
  const failed = {
    ...memory,
    machines: { ...memory.machines, laptop: { ...said, error: "It did not answer." } },
  };
  expect(cells(failed)).toEqual(["1 of 2", "0 of 2", "0 of 1", "0 of 0"]);
  expect(progressOf(failed, laptop!)).toBe("open");

  const next = { ...memory, wanted: { ...memory.wanted!, commit: "d".repeat(40) } };
  expect(rowsOf(next, [desk!])[0]?.machines[0]?.copies).toBeNull();
  expect(progressOf(next, laptop!)).toBe("open");
});

it("a changed clone waits for the user, a plugin that left does not", () => {
  const copies = [copy("claude", "behind")];
  const ask = (kind: SkillSyncAsk["kind"]) => [{ kind, name: "alpha", question: "q" }];
  const memory = memoryOf({
    desk: { copies, asks: ask("changed") },
    laptop: { copies: [copy("claude", "current")], asks: ask("left") },
  });
  expect(machines.map((machine) => progressOf(memory, machine))).toEqual(["stopped", "done"]);
  expect(machines.map((machine) => isSameOn(memory, machine))).toEqual([false, true]);
});
