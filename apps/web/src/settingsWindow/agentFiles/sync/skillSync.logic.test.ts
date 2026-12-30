import { PluginName } from "@t3tools/contracts/agentFiles";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SkillSyncAsk, SkillSyncCopy } from "@t3tools/contracts/skillSync";
import { expect, it } from "vite-plus/test";

import {
  isOnNow,
  isUnfinished,
  needsOf,
  NOTHING_SYNCED,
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
          isHeld: true,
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
    { kind: "left", plugin: "gone", question: "left" },
    { kind: "edited", plugin: "alpha", question: "edited" },
    { kind: "own", plugin: "alpha", agent: "codex", question: "own" },
  ];
  const memory = memoryOf({ desk: { copies: [], asks }, laptop: { copies: [], asks } });
  expect(
    needsOf(memory, machines).map((need) =>
      [need.kind, ...need.asks.map(({ machine }) => machine.label)].join(" "),
    ),
  ).toEqual(["edited desk", "edited laptop", "own desk", "own laptop", "left desk laptop"]);

  // Another repository starts switched off.
  const wanted = { ...memory.wanted!, repository: "c".repeat(64) };
  expect(isOnNow({ ...memory, wanted })).toBe(false);
  expect(needsOf({ ...memory, wanted }, machines)).toEqual([]);
});

it("counts only what is known about the wanted version", () => {
  const memory = memoryOf({
    desk: {
      copies: [
        copy("claude", "current"),
        copy("codex", "own-link"),
        copy("muse", "unknown"),
        copy("antigravity", "unsupported"),
      ],
    },
    laptop: { copies: [copy("claude", "behind"), copy("codex", "current")] },
    attic: { copies: [copy("claude", "current")] },
  });
  expect(rowsOf(memory, machines)[0]?.cells).toEqual([
    { agent: "claude", right: 1, total: 2, isUnsupported: false },
    { agent: "codex", right: 1, total: 1, isUnsupported: false },
    { agent: "muse", right: 0, total: 0, isUnsupported: false },
    { agent: "antigravity", right: 0, total: 0, isUnsupported: true },
  ]);
  expect(isUnfinished(memory, [desk!])).toBe(true);
  const next = { ...memory, wanted: { ...memory.wanted!, commit: "d".repeat(40) } };
  expect(rowsOf(next, [desk!])[0]?.machines[0]?.copies).toBeNull();
});
