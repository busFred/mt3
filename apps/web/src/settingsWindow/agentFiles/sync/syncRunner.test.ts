import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SkillSyncWanted } from "@t3tools/contracts/skillSync";
import { AgentFilesError, PluginName } from "@t3tools/contracts/agentFiles";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { toastManager } from "~/components/ui/toast";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { skillSyncEnvironment } from "~/state/skillSync";

import {
  NOTHING_SYNCED,
  type SkillSyncMemory,
  type SyncMachine,
  type SyncNeed,
} from "./skillSync.logic";
import { skillSyncStore, syncMachinesAtom } from "./skillSyncStore";
import { answerNeed, setSkillSync, syncSkills } from "./syncRunner";

const [desk, laptop] = [
  { id: EnvironmentId.make("desk"), label: "desk" },
  { id: EnvironmentId.make("laptop"), label: "laptop" },
];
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
const state = { about: "", needs: [], error: null, copies: [], asks: [], keptAt: null };
const failing = (message: string) =>
  Effect.fail(new AgentFilesError({ failure: "operation_failed", message }));

const NOBODY: { readonly [list in "ready" | "outdated" | "windows"]: ReadonlyArray<SyncMachine> } =
  {
    ready: [],
    outdated: [],
    windows: [],
  };
const machinesAtom = Atom.make(NOBODY).pipe(Atom.keepAlive);
const connect = (...ready: ReadonlyArray<SyncMachine>) => {
  appAtomRegistry.set(machinesAtom, { ...NOBODY, ready });
};
const { skills, source, pack, apply } = skillSyncEnvironment;
const asked = {
  skills: vi.spyOn(skills, "run"),
  source: vi.spyOn(source, "run"),
  pack: vi.spyOn(pack, "run"),
  apply: vi.spyOn(apply, "run"),
};
const tells = vi.spyOn(toastManager, "add");
const read = appAtomRegistry.get.bind(appAtomRegistry);
vi.spyOn(appAtomRegistry, "get").mockImplementation((atom) =>
  read(Object.is(atom, syncMachinesAtom) ? machinesAtom : atom),
);
beforeEach(() => {
  connect(desk, laptop);
  asked.source.mockReturnValue(Effect.succeed(wanted));
  asked.pack.mockReturnValue(Effect.succeed({ plugins: [] }));
  asked.apply.mockReturnValue(Effect.succeed(state));
});
afterEach(() => {
  vi.clearAllMocks();
});
const needOf = (kind: SyncNeed["kind"]): SyncNeed => ({
  key: kind,
  kind,
  name: "alpha",
  asks: [{ machine: desk, question: "d".repeat(64) }],
});

/** Has something happen while files arrive. Asking for none only asks whether they are offered. */
const whileFilesArrive = (meanwhile: Effect.Effect<void>) => {
  asked.pack.mockImplementation((_, { input }) =>
    Effect.as(input.trees.length === 0 ? Effect.void : meanwhile, { plugins: [] }),
  );
};
const filesAsked = () =>
  asked.pack.mock.calls.flatMap(([, { input }]) => (input.trees.length === 0 ? [] : [input]));

/** What went to each machine that changes it, with the plugins that came along. */
const changes = () =>
  asked.apply.mock.calls.map(([, { environmentId, input }]) =>
    [environmentId, ...(input.pack === undefined ? [] : ["with files"])].join(" "),
  );

it("moves nothing for a click on a line that is over", async () => {
  asked.apply.mockReturnValue(Effect.succeed({ ...state, keptAt: "~/kept" }));
  // Asked just now, so nothing asks it again after the click.
  const memory = { ...on, machines: { desk: { checkedAt: Number.MAX_SAFE_INTEGER, state } } };
  connect(desk);
  const click = async (
    kind: SyncNeed["kind"],
    now: ReturnType<typeof source.run>,
    onFor: string | null = wanted.repository,
  ) => {
    skillSyncStore.update(() => ({ ...memory, onFor }));
    asked.source.mockReturnValue(now);
    asked.apply.mockClear();
    tells.mockClear();
    await answerNeed(needOf(kind));
    return [asked.apply.mock.calls.length, ...tells.mock.calls.map(([toast]) => toast.description)];
  };
  const pushed = Effect.succeed(wanted);
  const changed = [0, "This changed in the meantime. Look again."];
  for (const kind of ["changed", "changedOld", "left"] as const) {
    expect(await click(kind, pushed, null)).toEqual(changed);
    const unlinked = "This repo is not linked here.";
    expect(await click(kind, failing(unlinked))).toEqual([0, unlinked]);
    const newer = Effect.succeed({ ...wanted, commit: "e".repeat(40) });
    expect(await click(kind, newer)).toEqual(changed);
    expect(await click(kind, pushed)).toEqual([1, "desk: ~/kept"]);
  }
  const input = { folder: "/repo", commit: wanted.commit, trees: [tree] };
  expect(filesAsked()).toEqual([input]);
});

it("shows a line as it is now after a click that was refused", async () => {
  skillSyncStore.update(() => on);
  connect(desk);
  asked.apply.mockReturnValueOnce(failing("This changed in the meantime. Look again."));
  await answerNeed(needOf("left"));
  await vi.waitFor(() => {
    expect(skillSyncStore.read().machines["desk"]).toMatchObject({ state });
  });
});

it("sends a machine only what every machine should have", async () => {
  skillSyncStore.update(() => on);
  asked.apply.mockReturnValue(Effect.succeed({ ...state, needs: ["f".repeat(40), tree] }));
  await syncSkills();
  expect(filesAsked().map(({ trees }) => trees)).toEqual([[tree]]);
  asked.pack.mockClear();
  asked.apply.mockReturnValue(Effect.succeed({ ...state, needs: ["f".repeat(40)] }));
  await syncSkills();
  expect(filesAsked()).toEqual([]);
});

it("sends nothing after the switch is off or the machine is gone", async () => {
  const needing = Effect.succeed({ ...state, needs: [tree] });
  const off = Effect.sync(() => setSkillSync(false));
  const gone = Effect.sync(() => {
    connect(desk);
  });
  const round = async (meanwhile: Effect.Effect<void>, at: "source" | "pack") => {
    connect(desk, laptop);
    skillSyncStore.update(() => on);
    asked.apply.mockClear();
    asked.apply.mockReturnValue(needing);
    asked.source.mockReturnValue(Effect.succeed(wanted));
    whileFilesArrive(at === "pack" ? meanwhile : Effect.void);
    if (at === "source") asked.source.mockReturnValue(Effect.as(meanwhile, wanted));
    await syncSkills();
    return changes();
  };
  expect(await round(off, "source")).toEqual([]);
  expect(await round(off, "pack")).toEqual(["desk", "laptop"]);
  expect(await round(gone, "source")).toEqual(["desk", "desk with files"]);
  expect(await round(gone, "pack")).toEqual(["desk", "laptop", "desk with files"]);
  // Nor when that is the machine with the repository, or the repository is unlinked there.
  const sourceGone = Effect.sync(() => connect(laptop));
  const unlinked = Effect.sync(() => {
    asked.pack.mockReturnValue(failing("This repo is not linked here."));
  });
  for (const over of [sourceGone, unlinked]) {
    expect(await round(over, "source")).toEqual([]);
    expect(await round(over, "pack")).toEqual(["desk", "laptop"]);
  }

  skillSyncStore.update(() => on);
  asked.pack.mockClear();
  asked.apply.mockReturnValue(Effect.as(off, { ...state, needs: [tree] }));
  await syncSkills();
  expect(filesAsked()).toEqual([]);

  // Asked just now, so nothing asks them again after the click.
  const now = { checkedAt: Number.MAX_SAFE_INTEGER, state };
  for (const over of [off, sourceGone, unlinked]) {
    connect(desk, laptop);
    skillSyncStore.update(() => ({ ...on, machines: { desk: now, laptop: now } }));
    asked.source.mockReturnValue(Effect.succeed(wanted));
    asked.apply.mockClear();
    whileFilesArrive(over);
    const { asks, ...need } = needOf("changed");
    await answerNeed({ ...need, asks: asks.map((one) => ({ ...one, machine: laptop })) });
    expect(changes()).toEqual([]);
  }
});

it("tells when the repository or the list of them could not be asked", async () => {
  asked.skills.mockReturnValue(failing("The list was not read."));
  asked.source.mockReturnValue(failing("The remote did not answer."));
  skillSyncStore.update(() => on);
  await syncSkills();
  const { onFor, error } = skillSyncStore.read();
  expect([onFor, error]).toEqual([on.onFor, "The remote did not answer."]);
  skillSyncStore.update(() => NOTHING_SYNCED);
  await syncSkills();
  expect(skillSyncStore.read().error).toBe("desk: The list was not read.");
  // One that was cut off said nothing either.
  const linked = { name: "tools", path: "/repo", location: "", editable: true, linked: true };
  const repositories = [{ ...linked, usedFromCopy: false, folders: [] }];
  asked.skills.mockReturnValue(Effect.succeed({ repositories, ownSkills: [], ownLocations: [] }));
  asked.source.mockReturnValue(Effect.interrupt);
  skillSyncStore.update(() => on);
  await syncSkills();
  expect(skillSyncStore.read().error).not.toBeNull();
});
