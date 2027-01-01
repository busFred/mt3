import { expect, it } from "vite-plus/test";

import { planPinnedMemberMove, planPinnedRowMove } from "./pinnedMove.logic";

const rows = [
  { id: "top", members: ["top"] },
  { id: "G", members: ["a", "b", "c"] },
  { id: "end", members: ["end"] },
];
const places = { top: "f", G: "m", end: "s" };
const writable = new Set(["top", "a", "b", "c", "end", "G"]);

it.each([
  ["with keys in order", { a: "m", b: "n", c: "p" }],
  ["with keys that an older move left elsewhere", { a: "d", b: "m", c: "zz" }],
  ["with sessions nobody pinned", { a: "m", b: null, c: null }],
])("moves a session in its group %s and keeps its key beside the group", (_, keys) => {
  const keysById = new Map(Object.entries({ ...places, ...keys }));
  const move = planPinnedMemberMove({ rows, moved: "a", over: "c", keysById, writable })!;
  expect(move.order).toEqual(["top", "b", "c", "a", "end"]);
  const after = new Map([
    ...keysById,
    ...move.assignments.map((to) => [to.id, to.orderKey] as const),
  ]);
  const [b, c, a] = ["b", "c", "a"].map((id) => after.get(id)!);
  expect(b! < c! && c! < a!).toBe(true);
  expect(move.assignments.every(({ orderKey }) => "f" < orderKey && orderKey < "s")).toBe(true);
});

it("moves a group by its one place, also where some of its sessions cannot be written", () => {
  const keysById = new Map(Object.entries({ ...places, a: "m", b: "n", c: null }));
  const move = (can: string[]) =>
    planPinnedRowMove({ rows, moved: "G", over: "end", keysById, writable: new Set(can) });
  expect(move(["G", "b"])).toMatchObject({
    order: ["top", "end", "a", "b", "c"],
    assignments: [{ id: "G" }],
    memberAssignments: [{ id: "b" }],
  });
  expect(move(["G"])).toMatchObject({ assignments: [{ id: "G" }], memberAssignments: [] });
});
