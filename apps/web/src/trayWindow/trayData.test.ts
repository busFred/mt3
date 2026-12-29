import { describe, expect, it } from "vite-plus/test";

import { movePin, orderTrayWorkspaces } from "./trayData";

const workspace = (id: string, finished = 0, usedAt: string | null = null, waiting = 0) => ({
  id,
  name: id,
  waiting,
  finished,
  usedAt,
});

describe("the workspaces in the tray window", () => {
  it("puts asking ones first, then finished ones, then the pinned in their own order, then the ones used last", () => {
    const workspaces = [
      workspace("never-used"),
      workspace("used-today", 0, "2026-12-26T10:00:00.000Z"),
      workspace("used-before", 0, "2026-12-20T10:00:00.000Z"),
      workspace("pinned-second"),
      workspace("pinned-first"),
      workspace("finished", 1),
      workspace("finished-and-pinned", 2),
      workspace("asks", 0, null, 1),
    ];
    const pins = ["pinned-first", "finished-and-pinned", "pinned-second"];

    expect(orderTrayWorkspaces(workspaces, pins).map(({ id }) => id)).toEqual([
      "asks",
      "finished-and-pinned",
      "finished",
      "pinned-first",
      "pinned-second",
      "used-today",
      "used-before",
      "never-used",
    ]);
  });

  it("moves a pin to the place it is dropped on, both ways", () => {
    expect(movePin(["a", "b", "c", "d"], "a", "c")).toEqual(["b", "c", "a", "d"]);
    expect(movePin(["a", "b", "c", "d"], "d", "b")).toEqual(["a", "d", "b", "c"]);
  });
});
