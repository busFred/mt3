import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SkillSyncWanted } from "@t3tools/contracts/skillSync";
import { AgentFilesError, PluginName } from "@t3tools/contracts/agentFiles";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";

import { toastManager } from "~/components/ui/toast";
import { skillSyncEnvironment } from "~/state/skillSync";

import { NOTHING_SYNCED, type SkillSyncMemory, type SyncNeed } from "./skillSync.logic";
import { skillSyncStore } from "./skillSyncStore";
import { answerNeed } from "./syncRunner";

const desk = { id: EnvironmentId.make("desk"), label: "desk" };
const tree = "c".repeat(40);
const wanted: SkillSyncWanted = {
  repository: "a".repeat(64),
  commit: "b".repeat(40),
  plugins: [
    {
      name: PluginName.make("alpha"),
      version: "1.1.0",
      tree,
      skills: [],
      agents: ["claude"],
      hasScripts: false,
    },
  ],
};
const on: SkillSyncMemory = {
  ...NOTHING_SYNCED,
  onFor: wanted.repository,
  source: { environmentId: desk.id, folder: "/repo" },
  wanted,
};
const needOf = (kind: SyncNeed["kind"]): SyncNeed => ({
  key: kind,
  kind,
  name: "alpha",
  asks: [{ machine: desk, question: "d".repeat(64) }],
});

it("moves nothing for a click on a line that is over", async () => {
  const state = { about: "", needs: [], error: null, copies: [], asks: [], keptAt: "~/kept" };
  const { source: asksSource, pack: asksPack, apply: asksMachine } = skillSyncEnvironment;
  using source = vi.spyOn(asksSource, "run");
  using pack = vi.spyOn(asksPack, "run").mockReturnValue(Effect.succeed({ plugins: [] }));
  using apply = vi.spyOn(asksMachine, "run").mockReturnValue(Effect.succeed(state));
  using tells = vi.spyOn(toastManager, "add");
  const click = async (
    kind: SyncNeed["kind"],
    memory: SkillSyncMemory,
    now: ReturnType<typeof asksSource.run>,
  ) => {
    skillSyncStore.update(() => memory);
    source.mockReturnValue(now);
    apply.mockClear();
    tells.mockClear();
    await answerNeed(needOf(kind));
    return [apply.mock.calls.length, ...tells.mock.calls.map(([toast]) => toast.description)];
  };
  const pushed = Effect.succeed(wanted);
  const changed = [0, "This changed in the meantime. Look again."];
  for (const kind of ["changed", "changedOld", "left"] as const) {
    expect(await click(kind, { ...on, onFor: null }, pushed)).toEqual(changed);
    const unlinked = Effect.fail(
      new AgentFilesError({
        failure: "operation_failed",
        message: "This repo is not linked here.",
      }),
    );
    expect(await click(kind, on, unlinked)).toEqual([0, "This repo is not linked here."]);
    const newer = Effect.succeed({ ...wanted, commit: "e".repeat(40) });
    expect(await click(kind, on, newer)).toEqual(changed);
    expect(await click(kind, on, pushed)).toEqual([1, "desk: ~/kept"]);
  }
  const input = { folder: "/repo", trees: [tree] };
  expect(pack.mock.calls.map(([, call]) => call.input)).toEqual([input]);
});
