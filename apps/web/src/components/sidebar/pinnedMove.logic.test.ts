import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { sortPinnedEntries } from "@t3tools/client-runtime/state/thread-groups";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { pinnedGroupsOf } from "../../groupPins";
import { makeThreadFixture } from "../../test-fixtures";
import { planPinnedEntryMove, planPinnedMemberMove } from "./pinnedMove.logic";

const group = { id: "G", name: "G" };
const asleep = { snoozedUntil: "2999-01-01T00:00:00.000Z" };
/** `second` is when it was pinned. */
const pin = (
  id: string,
  pinOrderKey: string | null,
  second = 0,
  more: Partial<EnvironmentThreadShell> = {},
) =>
  makeThreadFixture({
    environmentId: EnvironmentId.make("here"),
    id: ThreadId.make(id),
    pinnedAt: pinOrderKey === null ? null : `2026-01-01T00:00:0${second}.000Z`,
    pinOrderKey,
    ...more,
  });
const keyOf = ({ environmentId, id }: EnvironmentThreadShell) => `${environmentId}:${id}`;

function view(threads: readonly EnvironmentThreadShell[]) {
  const groups = pinnedGroupsOf(threads, null);
  const listed = sortPinnedEntries(
    threads.filter((thread) => thread.snoozedUntil === null),
    new Map([...groups].map(([id, { orderKey }]) => [id, orderKey])),
  );
  const held = groups.get(group.id);
  const entries = [...new Set(listed.map((thread) => thread.group?.id ?? thread.id))].map((id) => {
    const members = listed.filter((thread) => (thread.group?.id ?? thread.id) === id);
    const isGroup = id === group.id;
    const away = isGroup ? (held?.pinned.filter((thread) => !listed.includes(thread)) ?? []) : [];
    return {
      id,
      place: isGroup ? (held?.orderKey ?? null) : (members[0]!.pinOrderKey ?? null),
      holder: isGroup && held?.holder ? keyOf(held.holder) : null,
      members: [...members, ...away].map((thread) => ({
        key: keyOf(thread),
        orderKey: thread.pinOrderKey ?? null,
        listed: listed.includes(thread),
      })),
    };
  });
  return { entries, listed: listed.map(({ id }) => id), order: entries.map(({ id }) => id) };
}
const move = (
  threads: readonly EnvironmentThreadShell[],
  moved: string,
  over: string,
  plan = planPinnedEntryMove,
) =>
  plan({
    entries: view(threads).entries,
    moved,
    over,
    takenKeys: new Set(threads.flatMap(({ pinOrderKey }) => pinOrderKey ?? [])),
    writable: new Set(threads.filter(({ title }) => title !== "offline").map(keyOf)),
  });
const written = (
  threads: readonly EnvironmentThreadShell[],
  writes: readonly { readonly id: string; readonly orderKey: string }[],
) =>
  threads.map((thread) => {
    const write = writes.find(({ id }) => id === keyOf(thread));
    return write
      ? {
          ...thread,
          pinnedAt: thread.pinnedAt ?? "2026-02-01T00:00:00.000Z",
          pinOrderKey: write.orderKey,
        }
      : thread;
  });

const there = EnvironmentId.make("there");
const around = [pin("top", "f"), pin("end", "zz")];

it.each([
  ["of one machine", [pin("a", "ak", 0, { group }), pin("b", "af", 1, { group })]],
  ["of two", [pin("a", "n", 1, { group }), pin("b", "m", 0, { group, environmentId: there })]],
  ["split by an older move", [pin("a", "ak", 0, { group }), pin("b", "zzn", 1, { group })]],
  [
    "with its place put away",
    [pin("a", "m", 0, { group, ...asleep }), pin("b", "n", 1, { group })],
  ],
  ["with sessions nobody pinned", [pin("a", null, 0, { group }), pin("b", "m", 0, { group })]],
])("shows a group %s at its old or its new place, whichever writes arrive", (_, members) => {
  const threads = [...around, ...members];
  const { order } = view(threads);
  for (const over of ["top", "end"].filter((id) => order.indexOf(id) !== order.indexOf("G"))) {
    const plan = move(threads, "G", over)!;
    const wanted = order.toSpliced(order.indexOf("G"), 1).toSpliced(order.indexOf(over), 0, "G");
    expect(view(written(threads, plan.assignments)).listed).toEqual(
      plan.order.map((key) => key.slice(key.indexOf(":") + 1)),
    );
    for (let some = 0; some < 2 ** plan.assignments.length; some += 1) {
      const arrived = plan.assignments.filter((_write, index) => (some & (2 ** index)) !== 0);
      const shown = view(written(threads, arrived)).order;
      expect([order, wanted]).toContainEqual(shown);
      // The first one decides alone.
      expect(shown).toEqual(arrived.includes(plan.assignments[0]!) ? wanted : order);
    }
  }
});

it("moves a session in its group without moving the group, also in a split one", () => {
  for (const keys of [
    ["m", "n", "p"],
    ["m", "zzz", "b"],
    ["m", null, null],
  ] as const) {
    const threads = [...around, ...keys.map((key, at) => pin(`g${at}`, key, at, { group }))];
    const [first, , last] = view(threads).listed.filter((id) => id.startsWith("g"));
    const plan = move(threads, `here:${first}`, `here:${last}`, planPinnedMemberMove)!;
    const after = view(written(threads, plan.assignments));
    expect(after.order).toEqual(["top", "G", "end"]);
    expect(after.listed.filter((id) => id.startsWith("g")).at(-1)).toBe(first);
  }
});

it("gives entries without a key one, and refuses a move it cannot write", () => {
  const old = (id: string, hour: number) =>
    ({ ...pin(id, "x"), pinOrderKey: null, createdAt: `2026-01-01T0${hour}:00:00.000Z` }) as const;
  const keyless = [old("new", 3), old("mid", 2), old("old", 1)];
  const plan = move(keyless, "old", "new")!;
  expect(view(written(keyless, plan.assignments)).order).toEqual(["old", "new", "mid"]);
  const offline = pin("a", "m", 0, { group, title: "offline" });
  expect(move([...around, offline, pin("b", "n", 1, { group })], "G", "end")).toBeNull();
  // Others move past it all the same.
  expect(move([...around, offline], "end", "top")?.assignments).toHaveLength(1);
});
