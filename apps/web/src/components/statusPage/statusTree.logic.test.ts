import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BeadsWorkEntry } from "@t3tools/contracts/beadsWork";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { at, HERE, makeEntry, makeSession, THERE } from "./statusFixtures";
import {
  buildStatusTree,
  sessionsOfTree,
  shownBelow,
  type StatusNode,
  type StatusRoot,
} from "./statusTree.logic";

const keyOf = (id: string, machine = HERE) =>
  scopedThreadKey(scopeThreadRef(machine, ThreadId.make(id)));
const lead = { kind: "session", key: keyOf("lead") } as const;

const build = (
  threads: ReadonlyArray<EnvironmentThreadShell>,
  {
    root = lead,
    entries = [],
    connected = [HERE, THERE],
    waking = [],
  }: {
    readonly root?: StatusRoot;
    readonly entries?: ReadonlyArray<BeadsWorkEntry>;
    readonly connected?: ReadonlyArray<typeof HERE>;
    readonly waking?: ReadonlyArray<string>;
  } = {},
) =>
  buildStatusTree({
    root,
    tree: sessionsOfTree(root, threads),
    notes: { entries, sessions: [] },
    threads,
    connected: new Set(connected),
    waking: new Set(waking),
  });

/** `name state` of every row, with what stands below it. */
type Outline = string | readonly [string, ...Outline[]];
const outline = (node: StatusNode | null): Outline | null => {
  if (node === null) return null;
  const name =
    node.kind === "session"
      ? node.thread.title
      : node.kind === "entry"
        ? node.entry.title
        : node.group.name;
  const rows = [...node.below, ...node.finished].map((inner) => outline(inner)!);
  return rows.length === 0 ? `${name} ${node.state}` : [`${name} ${node.state}`, ...rows];
};
const find = (node: StatusNode | null, key: string): StatusNode | null =>
  node === null || node.key === key
    ? node
    : ([...node.below, ...node.finished].map((inner) => find(inner, key)).find(Boolean) ?? null);

it("puts each session below the one that started it, on any computer", () => {
  const { top, counts } = build([
    makeSession("lead"),
    makeSession("helper", { from: "lead", status: "running", began: 1 }),
    makeSession("deep", { from: "helper", status: "running", began: 2 }),
    makeSession("remote", { from: "lead", how: "linked", machine: THERE, began: 3 }),
    makeSession("own", { from: "remote", how: "helper", machine: THERE, status: "running" }),
    makeSession("launched", { from: "lead", how: "launched", status: "running", began: 4 }),
    makeSession("launched-there", { from: "lead", how: "launched", machine: THERE, began: 5 }),
    makeSession("users-fork", { from: "lead", how: "fork", status: "running" }),
    makeSession("side-chat", { from: "lead", how: "sideChat", status: "running" }),
    makeSession("stranger", { status: "running" }),
  ]);
  expect(outline(top)).toEqual([
    "lead waiting",
    ["helper working", "deep working"],
    ["remote waiting", "own working"],
    "launched working",
    "launched-there done",
  ]);
  expect(counts).toEqual({ needsYou: 0, stuck: 0, working: 4, waiting: 2, done: 1 });
  expect(top?.leaves).toEqual({ done: 1, total: 4 });
});

it("shows a session once, also when sessions started each other", () => {
  const a = makeSession("lead", { from: "b", how: "launched" });
  const b = makeSession("b", { from: "lead", how: "launched" });
  expect(outline(build([a, b]).top)).toEqual(["lead done", "b done"]);
  const group = { id: "team", name: "Team" };
  const members = [a, b].map((thread) => ({ ...thread, group }));
  expect(outline(build(members, { root: { kind: "group", group } }).top)).toEqual([
    "Team done",
    ["b done", "lead done"],
  ]);
});

it("has the members of a group below it, and each below the member that started it", () => {
  const group = { id: "team", name: "Team" };
  const inGroup = (thread: EnvironmentThreadShell) => ({ ...thread, group });
  const { top, counts } = build(
    [
      inGroup(makeSession("one", { began: 1 })),
      inGroup(makeSession("two", { from: "between", how: "launched", status: "running" })),
      makeSession("between", { from: "one" }),
      inGroup(makeSession("three", { machine: THERE, began: 2 })),
      makeSession("outside", { status: "running" }),
    ],
    { root: { kind: "group", group }, entries: [makeEntry("Nobody made this")] },
  );
  expect(outline(top)).toEqual([
    "Team working",
    ["one waiting", ["between waiting", "two working"]],
    "Nobody made this waiting",
    "three done",
  ]);
  expect(Object.values(counts).reduce((sum, count) => sum + count)).toBe(5);
});

it("goes on with the session that moved to another computer", () => {
  const moved = makeSession("lead", {
    handoff: {
      state: "departed",
      handoffId: "move",
      environmentId: THERE,
      label: "Server",
      threadId: ThreadId.make("lead-there"),
    },
  });
  const threads = [
    moved,
    makeSession("lead-there", { machine: THERE }),
    makeSession("helper", { from: "lead", status: "running" }),
  ];
  expect(outline(build(threads).top)).toEqual(["lead-there waiting", "helper working"]);
});

it("calls a session stuck only when nothing of its own goes on and its work is open", () => {
  const work = makeEntry("Search finds typos", { takenBy: "lead" });
  const state = (
    threads: ReadonlyArray<EnvironmentThreadShell>,
    options: Parameters<typeof build>[1] = {},
  ) => build(threads, { entries: [work], ...options }).top?.state;
  const idle = makeSession("lead");

  expect(state([idle])).toBe("stuck");
  expect(state([makeSession("lead", { status: "failed" })])).toBe("stuck");
  expect(state([idle], { entries: [{ ...work, status: "closed" }] })).toBe("done");
  expect(state([idle], { entries: [] })).toBe("done");
  expect(state([makeSession("lead", { status: "running" })])).toBe("working");
  expect(state([idle], { waking: [keyOf("lead")] })).toBe("waiting");
  expect(state([idle], { connected: [THERE] })).toBe("waiting");
  const helper = makeSession("helper", { from: "lead", status: "running" });
  expect(state([idle, helper])).toBe("waiting");
  expect(state([idle, makeSession("helper", { from: "lead" })])).toBe("stuck");
  // A stuck helper moves nothing on.
  const stuckHelper = build([idle, makeSession("helper", { from: "lead" })], {
    entries: [work, makeEntry("Index", { takenBy: "helper" })],
  });
  expect(outline(stuckHelper.top)).toEqual(["lead stuck", "helper stuck"]);
  // Nor does work that nobody took.
  const open = makeEntry("Later", { madeBy: "lead" });
  expect(state([idle], { entries: [work, open] })).toBe("stuck");
});

it("never takes a claim for work: only the session that made it tells", () => {
  const gone = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
  const claimed = (by: string) =>
    makeEntry("Index", { madeBy: "lead", claimedAs: by, status: "claimed" });
  const put = { settledOverride: "settled" } as const;
  const rowOf = (by: string, ...others: ReadonlyArray<EnvironmentThreadShell>) => {
    const { top } = build([makeSession("lead"), ...others], { entries: [claimed(by)] });
    return find(top, "book/Index");
  };
  expect(rowOf(gone)).toMatchObject({ state: "stuck", ended: "left", claimant: { kind: "gone" } });
  expect(rowOf("Sam")).toMatchObject({ state: "waiting", claimant: { name: "Sam" } });
  expect(rowOf("other", makeSession("other", { status: "running" }))).toMatchObject({
    state: "working",
    claimant: { title: "other" },
  });
  expect(rowOf("other", makeSession("other"))).toMatchObject({ state: "stuck", ended: "stopped" });
  expect(rowOf("other", makeSession("other", put))).toMatchObject({
    state: "stuck",
    ended: "left",
  });

  const inside = build([makeSession("lead", put)], {
    entries: [makeEntry("Index", { takenBy: "lead" })],
    waking: [keyOf("lead")],
  });
  expect(inside.top).toMatchObject({ state: "stuck", text: { kind: "work", ended: "left" } });
});

it("counts a question once, at the session that asks", () => {
  const { top, counts } = build([
    makeSession("lead", { status: "running" }),
    makeSession("helper", {
      from: "lead",
      status: "running",
      pendingRuntimeRequest: {
        id: RuntimeRequestId.make("question"),
        kind: "user_input",
        createdAt: DateTime.makeUnsafe(at(3)),
      },
    }),
  ]);
  expect(outline(top)).toEqual(["lead working", "helper needsYou"]);
  expect(counts).toMatchObject({ needsYou: 1, working: 1 });
  expect(find(top, keyOf("helper"))).toMatchObject({ since: at(3), text: { kind: "asks" } });
});

it("puts work that nobody took below the session that made it, with who it waits for", () => {
  const curve = makeEntry("Curve without jumps", { madeBy: "lead", takenBy: "helper" });
  const shop = makeEntry("Show the curve", {
    madeBy: "lead",
    waitsFor: [{ id: curve.id, title: curve.title }],
  });
  const { top } = build(
    [makeSession("lead"), makeSession("helper", { from: "lead", status: "running" })],
    {
      // Another machine that did not fetch yet still has it open.
      entries: [curve, shop, { ...curve, status: "open", takenBy: null, since: at(-9) }],
    },
  );
  expect(outline(top)).toEqual(["lead waiting", "helper working", "Show the curve waiting"]);
  expect(find(top, `book/${shop.id}`)).toMatchObject({
    waitsFor: [{ title: curve.title, session: { environmentId: HERE, threadId: "helper" } }],
  });
  expect(find(top, keyOf("helper"))).toMatchObject({ text: { kind: "work", title: curve.title } });
});

it("keeps a deep tree and one with very many helpers within its limits", () => {
  const chain = Array.from({ length: 40 }, (_, index) =>
    makeSession(index === 0 ? "lead" : `s${index}`, {
      from: index === 0 ? undefined : index === 1 ? "lead" : `s${index - 1}`,
      status: "running",
    }),
  );
  const deep = build(chain);
  expect(deep.counts.working).toBe(40);
  const depth = (node: StatusNode): number =>
    Math.max(0, ...node.below.map((inner) => 1 + depth(inner)));
  expect(depth(deep.top!)).toBe(8);

  const many = build([
    makeSession("lead"),
    ...Array.from({ length: 1_200 }, (_, index) => makeSession(`h${index}`, { from: "lead" })),
  ]);
  expect(many.isCut).toBe(true);
  expect(many.counts.done).toBe(1_000);
});

it("shows only the rows in a chosen state, with those above them", () => {
  const { top } = build([
    makeSession("lead"),
    makeSession("a", { from: "lead", began: 1 }),
    makeSession("a1", { from: "a", status: "running" }),
    makeSession("b", { from: "lead", status: "running", began: 2 }),
    makeSession("c", { from: "lead", began: 3 }),
  ]);
  const names = (only: "working" | "done" | null, folded: ReadonlyArray<string> = []) => {
    const view = { only, folded: new Set(folded), opened: new Set<string>() };
    const walk = (node: StatusNode): ReadonlyArray<string> => [
      node.key,
      ...shownBelow(node, view).below.flatMap(walk),
    ];
    return walk(top!);
  };
  expect(names(null)).toEqual(["lead", "a", "a1", "b"].map((id) => keyOf(id)));
  expect(names(null, [keyOf("a")])).toEqual(["lead", "a", "b"].map((id) => keyOf(id)));
  expect(names("working", [keyOf("a")])).toEqual(["lead", "a", "a1", "b"].map((id) => keyOf(id)));
  expect(names("done")).toEqual(["lead", "c"].map((id) => keyOf(id)));
  expect(shownBelow(top!, { only: null, folded: new Set(), opened: new Set() }).finished).toEqual({
    count: 1,
    rows: null,
  });
});
