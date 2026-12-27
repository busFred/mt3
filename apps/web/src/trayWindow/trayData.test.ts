import { describe, expect, it } from "vite-plus/test";

import { movePin, orderTrayWorkspaces } from "./trayData";

const workspace = (id: string, waiting = 0, usedAt: string | null = null) => ({
  id,
  name: id,
  waiting,
  usedAt,
});

describe("the workspaces in the tray window", () => {
  it("puts waiting ones first, then the pinned in their own order, then the ones used last", () => {
    const workspaces = [
      workspace("never-used"),
      workspace("used-today", 0, "2026-12-26T10:00:00.000Z"),
      workspace("used-before", 0, "2026-12-20T10:00:00.000Z"),
      workspace("pinned-second"),
      workspace("pinned-first"),
      workspace("waiting", 1),
      workspace("waiting-and-pinned", 2),
    ];
    const pins = ["pinned-first", "waiting-and-pinned", "pinned-second"];

    expect(orderTrayWorkspaces(workspaces, pins).map(({ id }) => id)).toEqual([
      "waiting-and-pinned",
      "waiting",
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
