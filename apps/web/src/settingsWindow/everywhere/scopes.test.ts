import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  changesForPart,
  changesForPlaces,
  type EverywhereMachine,
  placesOfPart,
  type SettingPart,
  type SettingPlaces,
  settingPlaces,
  valuesInUse,
} from "./scopes";

const SETTING = "laterMessageHoldMinutes";
const setAt = "2026-12-24T12:00:00.000Z";

const machine = (
  id: string,
  minutes: number | null,
  keepsEverywhere = true,
): EverywhereMachine => ({
  id: EnvironmentId.make(id),
  label: id,
  settings:
    minutes === null
      ? null
      : ({ ...DEFAULT_SERVER_SETTINGS, laterMessageHoldMinutes: minutes } as ServerSettings),
  keepsEverywhere,
});

const differing = ({ machines }: SettingPlaces) =>
  machines.filter(({ value }) => value !== undefined).map(({ label }) => label);

describe("settingPlaces", () => {
  it.each([
    {
      name: "before anyone set it, the common value counts and others differ",
      entries: {},
      machines: [machine("a", 10), machine("b", 5), machine("c", 5), machine("off", null)],
      everywhere: 5,
      differentFor: ["a"],
    },
    {
      name: "in a tie this computer's value counts",
      entries: {},
      machines: [machine("a", 10), machine("here", 5)],
      everywhere: 5,
      differentFor: ["a"],
    },
    {
      name: "once set, only chosen differences and older versions differ",
      entries: {
        [SETTING]: { value: 20, setAt },
        [`${SETTING}@machine:off`]: { value: 30, setAt },
        [`${SETTING}@machine:b`]: { setAt },
      },
      machines: [machine("a", 5), machine("b", 5), machine("old", 5, false), machine("off", null)],
      everywhere: 20,
      differentFor: ["old", "off"],
    },
    {
      name: "a single machine never differs from itself",
      entries: {
        [SETTING]: { value: 20, setAt },
        [`${SETTING}@machine:here`]: { value: 30, setAt },
      },
      machines: [machine("here", 30)],
      everywhere: 30,
      differentFor: [],
    },
  ])("$name", ({ entries, machines, everywhere, differentFor }) => {
    const places = settingPlaces({
      setting: SETTING,
      entries,
      machines,
      projects: [],
      hereId: "here",
    });
    expect(places.everywhere).toBe(everywhere);
    expect(differing(places)).toEqual(differentFor);
  });

  it("shows a value from t3.json as the project's until the project gets its own", () => {
    const project = { key: "p", label: "comsipp", own: { value: "local", fromFile: true } };
    const places = (entries: Parameters<typeof settingPlaces>[0]["entries"]) =>
      settingPlaces({
        setting: "defaultThreadEnvMode",
        entries,
        machines: [machine("here", 5)],
        projects: [project],
        hereId: "here",
      }).projects[0];
    expect(places({})).toMatchObject({ value: "local", fromFile: true });
    expect(
      places({ "defaultThreadEnvMode@project:p": { value: "worktree", setAt } }),
    ).toMatchObject({ value: "worktree", fromFile: false });
  });
});

describe("a part of a setting", () => {
  type Style = { mode: string; templates: boolean };
  const templates: SettingPart = {
    read: (whole) => (whole as Style).templates,
    write: (whole, value) => ({ ...(whole as Style), templates: value }) as Style,
  };
  const everywhere = { mode: "repo", templates: false };
  const places: SettingPlaces = {
    everywhere,
    machines: [
      { ...machine("mode", 5), value: { mode: "custom", templates: false } },
      { ...machine("both", 5), value: { mode: "custom", templates: true } },
      { ...machine("templates", 5), value: { mode: "repo", templates: true } },
    ],
    projects: [],
  };
  const scope = (id: string) => ({ kind: "machine", id }) as const;

  it("differs only where that part does", () => {
    const seen = placesOfPart(places, templates);
    expect(seen.everywhere).toBe(false);
    expect(differing(seen)).toEqual(["both", "templates"]);
  });

  it("keeps the other parts when it is set everywhere or made the same", () => {
    expect(changesForPart(places, templates, { kind: "everywhere" }, true)).toEqual([
      { scope: { kind: "everywhere" }, value: { mode: "repo", templates: true } },
      { scope: scope("mode"), value: { mode: "custom", templates: true } },
    ]);
    expect(changesForPart(places, templates, scope("both"), undefined)).toEqual([
      { scope: scope("both"), value: { mode: "custom", templates: false } },
    ]);
    expect(changesForPart(places, templates, scope("templates"), undefined)).toEqual([
      { scope: scope("templates"), value: undefined },
    ]);
  });
});

describe("changesForPlaces", () => {
  const scope = (id: string) => ({ kind: "machine", id }) as const;
  const everywhere = { kind: "everywhere" } as const;
  const places: SettingPlaces = {
    everywhere: 13,
    machines: [
      { ...machine("a", 5), value: undefined },
      { ...machine("off", null), value: undefined },
      { ...machine("b", 5), value: 15 },
    ],
    projects: [
      { key: "own", label: "own", value: 15, fromFile: false },
      { key: "follows", label: "follows", value: undefined, fromFile: false },
    ],
  };

  it.each([
    {
      name: "another value for new machines leaves every machine its own",
      scopes: [everywhere],
      value: 15,
      changes: [
        { scope: everywhere, value: 15 },
        { scope: scope("a"), value: 13 },
        { scope: scope("off"), value: 13 },
        { scope: scope("b"), value: undefined },
      ],
    },
    {
      // Also one that seems to have it: it may be off with another value.
      name: "one value for all is said to each machine, and projects keep theirs",
      scopes: [everywhere, scope("a"), scope("off"), scope("b")],
      value: 13,
      changes: [
        { scope: everywhere, value: 13 },
        { scope: scope("a"), value: undefined },
        { scope: scope("off"), value: undefined },
        { scope: scope("b"), value: undefined },
      ],
    },
    {
      name: "null is a value",
      scopes: [scope("a")],
      value: null,
      changes: [{ scope: scope("a"), value: null }],
    },
    {
      name: "a project goes by its machine again",
      scopes: [{ kind: "project", key: "own" } as const],
      value: undefined,
      changes: [{ scope: { kind: "project", key: "own" }, value: undefined }],
    },
  ])("$name", ({ scopes, value, changes }) => {
    expect(changesForPlaces(places, undefined, scopes, value)).toEqual(changes);
  });

  it("gives the only machine what new machines get", () => {
    const alone: SettingPlaces = {
      everywhere: 30,
      machines: [{ ...machine("a", 30), value: undefined }],
      projects: [],
    };
    expect(changesForPlaces(alone, undefined, [everywhere], 15)).toEqual([
      { scope: everywhere, value: 15 },
      { scope: scope("a"), value: undefined },
    ]);
  });

  it("leaves a project alone unless every machine changes, and always one with a t3.json", () => {
    const orLocal: SettingPart = {
      read: (whole) => whole ?? "local",
      write: (_, value) => value,
    };
    const start: SettingPlaces = {
      everywhere: "worktree",
      machines: [
        { ...machine("a", 5), value: undefined },
        { ...machine("b", 5), value: undefined },
      ],
      projects: [
        { key: "file", label: "file", value: "worktree", fromFile: true },
        { key: "own", label: "own", value: "worktree", fromFile: false },
      ],
    };
    const changed = (scopes: Parameters<typeof changesForPlaces>[2]) =>
      changesForPlaces(start, orLocal, scopes, "local").flatMap(({ scope }) =>
        scope.kind === "project" ? [scope.key] : [],
      );
    expect(changed([everywhere])).toEqual([]);
    expect(changed([everywhere, scope("a"), scope("b")])).toEqual(["own"]);
  });

  it("keeps the other parts of each machine, and copies a value only a machine can name", () => {
    type Colors = { scheme: string; size: number };
    const scheme: SettingPart = {
      read: (whole) => (whole as Colors).scheme,
      write: (whole, value) =>
        value === "own" ? whole : ({ ...(whole as Colors), scheme: value } as Colors),
    };
    const colors: SettingPlaces = {
      everywhere: { scheme: "blue", size: 1 },
      machines: [
        { ...machine("size", 5), value: { scheme: "blue", size: 2 } },
        { ...machine("own", 5), value: { scheme: "own", size: 3 } },
      ],
      projects: [],
    };
    expect(changesForPlaces(colors, scheme, [everywhere], "red")).toEqual([
      { scope: everywhere, value: { scheme: "red", size: 1 } },
    ]);
    expect(changesForPlaces(colors, scheme, [scope("size")], "own")).toEqual([
      { scope: scope("size"), value: { scheme: "own", size: 3 } },
    ]);
  });
});

it("counts which value holds where, and says nothing while it is one", () => {
  const places = (values: ReadonlyArray<number | undefined>): SettingPlaces => ({
    everywhere: 13,
    machines: values.map((value, index) => ({ ...machine(`m${index}`, 5), value })),
    projects: [],
  });
  expect(valuesInUse(places([undefined, 13]))).toBeNull();
  expect(valuesInUse(places([15, undefined, undefined]))).toEqual({
    machines: [
      { value: 13, count: 2 },
      { value: 15, count: 1 },
    ],
    onlyNew: false,
    projects: [],
  });
  expect(valuesInUse(places([15, 15]))).toMatchObject({ onlyNew: true });
});
