import {
  type EverywhereSettings,
  MAX_WORKSPACE_ENTRIES,
} from "@t3tools/contracts/everywhereSettings";
import { expect, it } from "vite-plus/test";

import { mergeEverywhere, withoutSpentEntries } from "./everywhereSettings.ts";
import {
  areGroupPinsTakenOver,
  forgetGroup,
  MAIN_WINDOW,
  placeGroups,
  placeNewGroup,
  readGroupPins,
  takeOverGroupPins,
  unpinGroup,
} from "./groupPins.ts";
import { changeWorkspace, readWorkspaceRecords, threadsPinnedInWorkspaces } from "./workspaces.ts";

const NOW = Date.parse("2027-01-01T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1_000;
const PINNED = "2026-12-20T00:00:00.000Z";
const shop = { id: "shop" };
const session = (id: string, pinOrderKey: string | null, more: object = {}) => ({
  id,
  environmentId: "desk",
  group: shop as { readonly id: string } | null,
  pinnedAt: pinOrderKey === null ? null : PINNED,
  pinOrderKey,
  ...more,
});
const main = (entries: EverywhereSettings) => [...readGroupPins(entries, MAIN_WINDOW)];
const pinned = (orderKey: string, now = NOW) =>
  placeGroups({}, MAIN_WINDOW, new Map([["shop", orderKey]]), now);
/** What two copies hold after each got the other's, in both orders. */
const met = (first: EverywhereSettings, second: EverywhereSettings) => {
  const both = [
    mergeEverywhere(first, second, NOW + DAY),
    mergeEverywhere(second, first, NOW + DAY),
  ];
  expect(both[0]).toEqual(both[1]);
  return both[0]!;
};

it("ends equal on two computers that changed the same group apart", () => {
  const before = pinned("m");
  const moved = placeGroups(before, MAIN_WINDOW, new Map([["shop", "s"]]), NOW + 1);
  const unpinned = unpinGroup(before, MAIN_WINDOW, "shop", NOW + 2);
  expect(main(met(moved, unpinned))).toEqual([]);
  expect(
    main(met(placeGroups(before, MAIN_WINDOW, new Map([["shop", "c"]]), NOW + 1), moved)),
  ).toEqual([["shop", "s"]]);
  // A clock that is behind still dates a change after the one it replaces.
  expect(main(met(before, unpinGroup(before, MAIN_WINDOW, "shop", NOW - DAY)))).toEqual([]);
});

it("keeps a group unpinned when a computer that was off for long comes back", () => {
  const old = pinned("m");
  const now = NOW + 200 * DAY;
  const unpinned = withoutSpentEntries(unpinGroup(old, MAIN_WINDOW, "shop", NOW + 1), now);
  expect(main(mergeEverywhere(unpinned, old, now))).toEqual([]);
});

const inMain = (...sessions: ReadonlyArray<ReturnType<typeof session>>) =>
  new Map([[MAIN_WINDOW, sessions]]);
const workspace = (pins: Record<string, string>) =>
  Object.entries(pins).reduce(
    (entries, [item, orderKey]) =>
      changeWorkspace(entries, "one", { kind: "pin", item, orderKey }, NOW),
    changeWorkspace({}, "one", { kind: "name", name: "One" }, NOW),
  );

it("starts a new group where the first of its sessions is pinned, in each window", () => {
  const entries = workspace({ "desk/a": "k", "desk/b": "c", "desk/other": "a" });
  const placed = placeNewGroup(entries, "shop", [session("a", "s"), session("b", null)], NOW);
  expect(main(placed)).toEqual([["shop", "s"]]);
  expect([...readGroupPins(placed, "one")]).toEqual([["shop", "c"]]);
  expect(placeNewGroup({}, "shop", [session("a", null)], NOW)).toEqual({});
  // The group is no session that the automatic settling has to spare.
  expect([...threadsPinnedInWorkspaces(placed)].toSorted()).toEqual(["a", "b", "other"]);
  // An older version lists no workspace for it.
  expect(readWorkspaceRecords(placed).map(({ id }) => id)).toEqual(["one"]);
});

it("takes over the groups of a machine once, at the place they had", () => {
  const sessions = [
    session("first", "ak"),
    session("alone", "b", { group: null }),
    session("away", "c", { group: { id: "away" }, environmentId: "laptop" }),
    session("late", "zzn"),
    session("fork", null),
    session("keyless", null, { group: { id: "old" }, pinnedAt: PINNED }),
  ];
  const windows = new Map([
    [MAIN_WINDOW, sessions],
    ["one", [session("fork", "k"), session("first", "x")]],
  ]);
  const taken = takeOverGroupPins({}, ["desk"], windows);
  expect(main(taken)).toEqual([
    ["shop", "ak"],
    ["old", null],
  ]);
  expect([...readGroupPins(taken, "one")]).toEqual([["shop", "k"]]);
  expect([areGroupPinsTakenOver(taken, "desk"), areGroupPinsTakenOver(taken, "laptop")]).toEqual([
    true,
    false,
  ]);
  // One that was off has its turn when it shows up. A session pinned on the other one since does not
  // bring its group along, whichever computer looks.
  const open = { group: { id: "open" } };
  const later = new Map([
    [
      MAIN_WINDOW,
      [
        session("open", "a", open),
        ...sessions,
        session("its-fork", null, { ...open, environmentId: "laptop" }),
      ],
    ],
  ]);
  const both = takeOverGroupPins(taken, ["desk", "laptop"], later);
  expect(main(both)).toEqual([...main(taken), ["away", "c"]]);
  expect(takeOverGroupPins(both, ["desk", "laptop"], later)).toBe(both);
});

it("never takes over what a person decided, whoever hears of it first", () => {
  const taken = takeOverGroupPins({}, ["desk"], inMain(session("a", "m")));
  const old = Date.parse(PINNED) - 365 * DAY;
  expect(main(met(pinned("s", old), taken))).toEqual([["shop", "s"]]);
  expect(main(met(unpinGroup({}, MAIN_WINDOW, "shop", old), taken))).toEqual([]);
  // Two computers that each knew other sessions of it agree on one place.
  met(taken, takeOverGroupPins({}, ["desk"], inMain(session("b", "c"), session("a", "m"))));
  // A machine with a session of a dissolved group, seen for the first time after that.
  const dissolved = forgetGroup(workspace({ "desk/a": "k" }), "shop", NOW);
  const back = takeOverGroupPins(dissolved, ["desk"], inMain(session("a", "m")));
  expect([...main(back), ...readGroupPins(back, "one")]).toEqual([]);
});

it("forgets a dissolved group also where there is no room for more", () => {
  const full = {
    ...pinned("m"),
    ...Object.fromEntries(
      Array.from({ length: MAX_WORKSPACE_ENTRIES - 1 }, (_, index) => [
        `workspace.one.hidden@item:desk/${index}`,
        { value: true, setAt: PINNED },
      ]),
    ),
  };
  const forgotten = forgetGroup(full, "shop", NOW);
  expect(main(forgotten)).toEqual([]);
  expect(Object.keys(forgotten)).toHaveLength(MAX_WORKSPACE_ENTRIES);
});
