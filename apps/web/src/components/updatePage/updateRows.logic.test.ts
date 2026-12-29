import { SessionUpdateId, type SessionUpdateRow } from "@t3tools/contracts/sessionUpdates";
import { expect, it } from "vite-plus/test";

import { groupUpdateRows, moveUpdateRow } from "./updateRows.logic";

const row = (id: string, values: Partial<SessionUpdateRow> = {}): SessionUpdateRow => ({
  id: SessionUpdateId.make(id),
  name: id,
  mark: null,
  isSettled: false,
  updatedAt: "2026-03-17T16:20:00.000Z",
  revision: 1,
  ...values,
});
const ids = (rows: readonly SessionUpdateRow[]) => rows.map(({ id }) => id);

it("counts what the owner has not seen among the open pages, and shows a move until the list says otherwise", () => {
  const rows = [
    row("memory", { mark: "changed" }),
    row("start"),
    row("laptops", { mark: "new" }),
    row("colors", { isSettled: true, mark: "changed" }),
  ];
  const { open, settled, unseen } = groupUpdateRows(rows, null);
  expect([ids(open), ids(settled), unseen]).toEqual([
    ["memory", "start", "laptops"],
    ["colors"],
    2,
  ]);

  const up = moveUpdateRow(open, row("laptops").id, "memory")!;
  expect(up.beforeId).toBe("memory");
  const last = moveUpdateRow(open, row("memory").id, "laptops")!;
  expect(last.beforeId).toBe(null);
  expect(moveUpdateRow(open, row("memory").id, -1)).toBe(null);

  const moved = { from: rows, open: up.open };
  expect(ids(groupUpdateRows(rows, moved).open)).toEqual(["laptops", "memory", "start"]);
  expect(ids(groupUpdateRows([...rows], moved).open)).toEqual(["memory", "start", "laptops"]);
});
