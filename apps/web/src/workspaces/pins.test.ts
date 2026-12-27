import { expect, it } from "vite-plus/test";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { isCopiedPin, pinsToCopy, pinsToDrop } from "./pins";

const BEFORE = "2026-12-20T00:00:00.000Z";
const UPDATED = "2026-12-26T00:00:00.000Z";
const LATER = "2026-12-28T00:00:00.000Z";
const thread = (id: string, pinnedAt: string | null) =>
  ({
    id,
    environmentId: "here",
    projectId: "app",
    pinnedAt,
    pinOrderKey: "a0",
    lineage: { parentThreadId: null },
  }) as unknown as EnvironmentThreadShell;
const workspace = {
  id: "one",
  name: "One",
  projects: [],
  threads: new Set(["here:old", "here:offline", "here:late"]),
  hidden: new Set<string>(),
  pins: new Map(),
};
const threads = [thread("old", BEFORE), thread("late", LATER), thread("elsewhere", BEFORE)];

it("copies the main window's pins from before the update once, and none after it", () => {
  expect(pinsToCopy(workspace, threads, [], UPDATED)).toEqual([
    { kind: "copiesPinsBefore", time: UPDATED },
    { kind: "pinThread", threadKey: "here:old", orderKey: "a0", copiedFrom: BEFORE },
  ]);
  // Unpinned there since: the note keeps the older pin from coming back.
  const later = { ...workspace, copiesPinsBefore: UPDATED, pins: new Map([["here:old", null]]) };
  expect(pinsToCopy(later, threads, [], LATER)).toEqual([]);
  // A machine that was off.
  expect(pinsToCopy(later, [...threads, thread("offline", BEFORE)], [], LATER)).toMatchObject([
    { kind: "pinThread", threadKey: "here:offline" },
  ]);
  expect(pinsToCopy({ ...workspace, copiesPinsBefore: null }, threads, [], LATER)).toEqual([]);
});

it("notes an unpin of a session it cannot read, whose older pin may come back", () => {
  expect(isCopiedPin({ copiesPinsBefore: UPDATED }, null)).toBe(true);
  expect(isCopiedPin({ copiesPinsBefore: null }, null)).toBe(false);
});

it("drops the pin of a session that was taken out, and no other", () => {
  const pin = { orderKey: "a0", pinnedAt: UPDATED };
  const before = {
    ...workspace,
    copiesPinsBefore: null,
    pins: new Map([
      ["here:old", pin],
      ["here:late", pin],
      ["here:offline", pin],
      ["here:offline-by-project", pin],
    ]),
  };
  const after = { ...before, threads: new Set(["here:late"]) };
  expect(pinsToDrop(before, after, threads, [])).toEqual([
    { kind: "unpinThread", threadKey: "here:old", keepsNote: false },
    { kind: "unpinThread", threadKey: "here:offline", keepsNote: false },
  ]);
});
