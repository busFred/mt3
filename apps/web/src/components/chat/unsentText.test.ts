import { describe, expect, it } from "vite-plus/test";

import { nextUnsentStep } from "./unsentText.logic";

const synced = { revision: 3, content: "mine" };
const remote = (revision: number, isEmpty = false, writer = "laptop") => ({
  revision,
  writer,
  isEmpty,
  updatedAt: "2026-01-01T00:00:00.000Z",
});
const step = (box: string, other: ReturnType<typeof remote> | null, from = synced) =>
  nextUnsentStep({ synced: from, box, remote: other, writer: "desktop" });

describe("nextUnsentStep", () => {
  it("never replaces what was typed here", () => {
    expect(step("changed here", remote(4))).toBe("offer");
    expect(step("changed here", remote(4, true))).toBe("adopt");
    expect(step("typed first", remote(1), { revision: 0, content: "" })).toBe("offer");
  });

  it("follows another computer in a box that is empty or not changed here", () => {
    expect(step("mine", remote(4))).toBe("take");
    expect(step("", remote(4))).toBe("take");
    expect(step("mine", remote(4, true))).toBe("empty");
    expect(step("", remote(4, true), { revision: 0, content: "" })).toBe("none");
  });

  it("saves only what changed here, and leaves its own saves alone", () => {
    expect(step("mine", remote(3))).toBe("none");
    expect(step("mine", null)).toBe("none");
    expect(step("changed here", remote(3))).toBe("save");
    expect(step("", remote(3))).toBe("save");
    expect(step("changed here", remote(4, false, "desktop"))).toBe("save");
    // An undo brought the box back to before its last save.
    expect(step("mine", remote(4, true, "desktop"))).toBe("save");
    expect(step("", remote(4, true, "desktop"))).toBe("none");
  });
});
