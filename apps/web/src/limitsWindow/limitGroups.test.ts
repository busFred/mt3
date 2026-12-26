import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ServerProvider } from "@t3tools/contracts/server";
import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import { mSource } from "gt-react";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { collectLimitGroups } from "./limitGroups";

const now = Date.parse("2026-12-24T12:00:00.000Z");
const decodeProvider = Schema.decodeUnknownSync(ServerProvider);
const provider = (driver: string, instanceId: string, fields: Record<string, unknown>) =>
  decodeProvider({
    driver,
    instanceId,
    displayName: instanceId,
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated", email: `${instanceId}@example.com` },
    checkedAt: "2026-12-24T11:00:00.000Z",
    models: [],
    ...fields,
  });
const limits = (windows: readonly Record<string, unknown>[], more = {}) => ({
  usageLimits: { checkedAt: "2026-12-24T11:00:00.000Z", windows, ...more },
});
const window = (id: string, kind: string, label: string, usedPercent: number, hours = 5) => ({
  id,
  kind,
  label,
  usedPercent,
  resetsAt: new Date(now + hours * 3_600_000).toISOString(),
});

it("lists every account once, with a reason where there is no number", () => {
  const claude = provider(
    "claudeAgent",
    "claude-1",
    limits([window("seven_day", "weekly", "Weekly", 46, 50)]),
  );
  const unread = provider(
    "claudeAgent",
    "claude-2",
    limits([], { unavailable: { reason: "probeFailed", message: "Sign in again." } }),
  );
  const bare = provider("pi", "pi", limits([], { unavailable: { reason: "unsupported" } }));
  const antigravity = provider(
    "antigravity",
    "antigravity",
    limits([
      window("gemini-5h", "session", "Session", 0),
      window("gemini-weekly", "weekly", "Weekly", 98),
      window("3p-weekly", "weekly", "Claude and GPT weekly", 50),
    ]),
  );
  const presentations: LimitPresentations = new Map(
    [
      [claude, unread, bare],
      [claude, unread, antigravity],
    ].map((providers, index) => [
      EnvironmentId.make(`machine-${index}`),
      { entry: { target: { label: `Machine ${index}` } }, serverConfig: { providers } },
    ]),
  );
  const groups = collectLimitGroups(presentations, now, String, mSource);
  expect(
    groups.map(({ label, heads, lines }) => [
      label,
      heads.map((head) => [head.family, head.label].filter(Boolean).join(": ")),
      lines.map(({ name, account, cells }) => [
        name ?? account?.email,
        ...cells.map((c) => c.remaining ?? c.reason),
      ]),
    ]),
  ).toEqual([
    [
      "claudeAgent",
      ["Week"],
      [
        ["claude-1", 54],
        ["claude-2", "Sign in again."],
      ],
    ],
    [
      "antigravity",
      ["Gemini: Session", "Gemini: Week", "Claude and GPT: Week"],
      [["antigravity@example.com", 100, 2, 50]],
    ],
  ]);
  expect(groups[0]?.lines[1]?.account?.environments).toHaveLength(2);
});

const groupsOf = (...providers: ReturnType<typeof provider>[]) =>
  collectLimitGroups(
    new Map([
      [
        EnvironmentId.make("machine"),
        { entry: { target: { label: "Machine" } }, serverConfig: { providers } },
      ],
    ]),
    now,
    String,
    mSource,
  );

it("has a line for each Antigravity account and its model families as columns", () => {
  const login = (
    email: string,
    displayName: string,
    windows: readonly Record<string, unknown>[],
  ) => ({
    ...provider("antigravity", displayName, limits(windows)),
    displayName,
    auth: { status: "authenticated", email } as const,
  });
  const [group] = groupsOf(
    login("a@example.com", "Antigravity", [
      { ...window("gemini-5h", "session", "Session", 37, 1), windowDurationMins: 300 },
      window("gemini-weekly", "weekly", "Weekly", 59),
      window("3p-weekly", "weekly", "Claude and GPT weekly", 92),
    ]),
    login("b@example.com", "Work", [window("gemini-weekly", "weekly", "Weekly", 10)]),
  );
  expect(group?.heads).toEqual([
    { label: "5 hours", family: "Gemini" },
    { label: "Week", family: "Gemini" },
    { label: "Week", family: "Claude and GPT" },
  ]);
  expect(
    group?.lines.map(({ name, account, rename, cells }) => [
      name ?? account?.email,
      rename !== undefined,
      ...cells.map(({ remaining }) => remaining),
    ]),
  ).toEqual([
    ["a@example.com", true, 63, 41, 8],
    ["Work", true, null, 90, null],
  ]);
});

it("has a column for a limit one account of the provider has, with the even pace where it is known", () => {
  const session = (usedPercent: number, hours: number) => ({
    ...window("five_hour", "session", "Session", usedPercent, hours),
    windowDurationMins: 300,
  });
  const weekly = window("seven_day", "weekly", "Weekly", 65, 50);
  const [group] = groupsOf(
    provider("claudeAgent", "one", limits([session(12, 3), weekly])),
    provider("claudeAgent", "two", limits([weekly])),
    provider("claudeAgent", "three", limits([session(0, 5), weekly])),
  );
  expect(group?.heads).toEqual([{ label: "5 hours" }, { label: "Week" }]);
  expect(
    Object.fromEntries(
      group!.lines.map(({ account, cells }) => [
        account?.displayName,
        cells.map(({ remaining, evenPace }) => [remaining, evenPace]),
      ]),
    ),
  ).toEqual({
    one: [
      [88, 60],
      [35, null],
    ],
    two: [
      [null, undefined],
      [35, null],
    ],
    // Just begun and unused.
    three: [
      [100, null],
      [35, null],
    ],
  });
});
