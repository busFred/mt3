import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { groupPinOf } from "./groupPins";
import { makeThreadFixture } from "./test-fixtures";

const environmentId = EnvironmentId.make("here");
const PINNED = "2026-12-20T00:00:00.000Z";
const session = (id: string, more: Partial<EnvironmentThreadShell> = {}) =>
  makeThreadFixture({
    environmentId,
    id: ThreadId.make(id),
    group: { id: "shop", name: "Shop launch" },
    ...more,
  });
const isListed = (thread: EnvironmentThreadShell) => thread.settledOverride !== "settled";
const pinOf = (id: string, threads: readonly EnvironmentThreadShell[], pinned = true) => {
  const pin = groupPinOf(
    { environmentId, threadId: ThreadId.make(id) },
    threads,
    isListed,
    new Map(pinned ? [["shop", "m"]] : []),
  );
  return (
    pin && {
      isPinned: pin.isPinned,
      listed: pin.listed.map((thread) => thread.id).toSorted(),
      pinned: pin.pinned.map((thread) => thread.id).toSorted(),
    }
  );
};

it("pins a group by one of its sessions, and unpins the ones put away along with it", () => {
  const away = session("away", { settledOverride: "settled", pinnedAt: PINNED });
  const threads = [session("a"), session("b"), away, session("alone", { group: null })];
  expect(pinOf("a", threads)).toEqual({ isPinned: true, listed: ["a", "b"], pinned: ["away"] });
  // Only its own pin counts.
  expect(pinOf("a", [...threads, session("c", { pinnedAt: PINNED })], false)).toEqual({
    isPinned: false,
    listed: ["a", "b", "c"],
    pinned: ["away", "c"],
  });
  expect(pinOf("alone", threads)).toBeNull();
  expect(pinOf("away", threads)).toBeNull();
});
