import "~/index.css";

import { RegistryContext } from "@effect/atom-react";
import { PluginName } from "@t3tools/contracts/agentFiles";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { syncAbout } from "@t3tools/contracts/skillSync";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it } from "vite-plus/test";

import { render } from "../../../../test/render";
import { NOTHING_SYNCED } from "./skillSync.logic";
import { skillSyncStore, syncMachinesAtom } from "./skillSyncStore";
import { SkillSyncSection } from "./SkillSyncSection";

it("says on the page why a machine with Windows leaves an agent out", async () => {
  const laptop = { id: EnvironmentId.make("laptop"), label: "laptop" };
  const old = { id: EnvironmentId.make("old"), label: "old laptop" };
  const wanted = {
    repository: "a".repeat(64),
    commit: "b".repeat(40),
    plugins: [
      {
        name: PluginName.make("alpha"),
        version: "1.0.0",
        tree: "c".repeat(40),
        skills: [],
        agents: ["claude", "muse"] as const,
        hasScripts: false,
      },
    ],
  };
  const { name } = wanted.plugins[0]!;
  skillSyncStore.update(() => ({
    ...NOTHING_SYNCED,
    onFor: wanted.repository,
    wanted,
    source: { environmentId: laptop.id, folder: "/repo" },
    checkedAt: 1,
    machines: {
      laptop: {
        checkedAt: 1,
        state: {
          about: syncAbout(wanted),
          needs: [],
          error: null,
          copies: [
            { agent: "claude", plugin: name, state: "current" },
            { agent: "muse", plugin: name, state: "unsupported" },
          ],
          notes: ["Muse does not get the skills on Windows yet."],
          asks: [],
          keptAt: null,
        },
      },
    },
  }));
  const registry = AtomRegistry.make({
    initialValues: [[syncMachinesAtom, { ready: [laptop], outdated: [old] }]],
  });
  await using screen = await render(
    <RegistryContext.Provider value={registry}>
      <SkillSyncSection />
    </RegistryContext.Provider>,
  );
  await expect
    .element(screen.getByText("laptop: Muse does not get the skills on Windows yet."))
    .toBeVisible();
  await expect.element(screen.getByText("Everything is the same on 1 machine.")).toBeVisible();
  await expect.element(screen.getByText("Update T3 Code on old laptop")).toBeVisible();
});
