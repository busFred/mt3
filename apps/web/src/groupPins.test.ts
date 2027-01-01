import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { groupChangePins, groupPinOf } from "./groupPins";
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
const pinOf = (id: string, threads: readonly EnvironmentThreadShell[]) => {
  const pin = groupPinOf({ environmentId, threadId: ThreadId.make(id) }, threads, isListed);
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
  // The group stays pinned while the session that holds its pin is put away.
  expect(pinOf("a", threads)).toEqual({ isPinned: true, listed: ["a", "b"], pinned: ["away"] });
  expect(pinOf("a", [...threads, session("c", { pinnedAt: PINNED })])).toEqual({
    isPinned: true,
    listed: ["a", "b", "c"],
    pinned: ["away", "c"],
  });
  expect(pinOf("alone", threads)).toBeNull();
  expect(pinOf("away", threads)).toBeNull();
});

it("keeps a pinned group pinned when its sessions change groups", () => {
  const group = { id: "shop", name: "Shop launch" };
  const pinned = session("a", { pinnedAt: PINNED, pinOrderKey: "n" });
  const left = session("b");
  const threads = [pinned, left];
  const pins = (...changes: Parameters<typeof groupChangePins>[0]) => {
    const { before, after } = groupChangePins(changes, threads);
    return [before, after].map((list) => list.map(({ thread, orderKey }) => [thread.id, orderKey]));
  };
  expect(pins({ thread: pinned, group: null })).toEqual([[["b", "nan"]], []]);
  // Dissolved, nothing is left to pin.
  expect(pins({ thread: pinned, group: null }, { thread: left, group: null })).toEqual([[], []]);
  expect(pins({ thread: left, group: null })).toEqual([[], []]);
  // The server of another machine does not know that the group is pinned.
  const there = session("c", { environmentId: EnvironmentId.make("there"), group: null });
  expect(pins({ thread: there, group })).toEqual([[], [["c", "nan"]]]);
  expect(pins({ thread: session("d", { group: null }), group })).toEqual([[], []]);
});
