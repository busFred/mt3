import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { groupPinOf, groupToJoin, pinnedGroupsOf, withGroupPin } from "./groupPins";
import { makeThreadFixture } from "./test-fixtures";
import { groupPinKey, groupPinsToAdd } from "./workspaces/pins";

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

const group = { id: "shop", name: "Shop launch" };
const pin = (at: string, orderKey: string | null, by = "x") => ({
  ...group,
  pin: { at, by, orderKey },
});
const place = (...threads: EnvironmentThreadShell[]) => pinnedGroupsOf(threads, null).get("shop");

it("goes by the newest pin among the sessions, also over a clock that is ahead", () => {
  const ahead = session("a", { group: pin("2030-01-01T00:00:00.000Z", "m") });
  const other = session("b", { environmentId: EnvironmentId.make("there"), group: ahead.group });
  const moved = { ...other, group: withGroupPin(group, "s", [ahead, other]) };
  expect([place(ahead, moved), place(moved, ahead)]).toEqual(["s", "s"]);
  // Unpinned there while the machine of the other one is off, which then comes back.
  const unpinned = { ...other, group: withGroupPin(group, null, [ahead, moved]) };
  expect([place(unpinned), place(ahead, unpinned)]).toEqual([undefined, undefined]);
  // Two changes at the same time count the same on every screen, whatever their keys are.
  const [first, second] = [session("c", { group: pin(PINNED, "a", "y") }), ahead];
  const same = { ...second, group: pin(PINNED, "z", "x") };
  expect([place(first, same), place(same, first)]).toEqual(["a", "a"]);
});

it("gives a joining session the group's pin, and a new group that of its session", () => {
  const member = session("a", { group: pin(PINNED, "m") });
  const alone = session("b", { group: null, pinnedAt: PINNED, pinOrderKey: "b" });
  expect(groupToJoin(group, [alone], [member, alone]).pin).toEqual(member.group!.pin);
  const fresh = groupToJoin({ id: "new", name: "New" }, [alone], [member, alone]);
  expect(fresh.pin?.orderKey).toBe("b");
  // One that is not pinned stays so.
  expect(groupToJoin(group, [alone], [session("c"), alone])).toEqual(group);
});

it("gives a group in a workspace the pin of its session, which the session then may take along", () => {
  const entry = { orderKey: "k", pinnedAt: PINNED };
  const pins = new Map([["here:a", entry]]);
  const [alone, forked, fork] = [session("a", { group: null }), session("a"), session("b")];
  expect(groupPinsToAdd({ pins }, [alone])).toEqual([]);
  const added = groupPinsToAdd({ pins }, [forked, fork]);
  expect(added).toEqual([
    { kind: "pinThread", threadKey: groupPinKey("shop"), orderKey: "k", copiedFrom: PINNED },
  ]);
  const after = { pins: new Map([...pins, [groupPinKey("shop"), entry]]) };
  expect(groupPinsToAdd(after, [forked, fork])).toEqual([]);
  expect(pinnedGroupsOf([fork], after).get("shop")).toBe("k");
});
