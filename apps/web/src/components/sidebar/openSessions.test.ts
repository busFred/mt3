import { expect, it, vi } from "vite-plus/test";

import { createOpenSessions } from "./openSessions";

const DAY_MS = 24 * 60 * 60 * 1000;

it("keeps what the user opened over a restart, each window for itself", () => {
  const app = createOpenSessions();
  expect(app.read(null, "one")).toBeUndefined();
  app.setOpen(null, "one", true);
  app.setGroupOpen(null, "one", "side-chats", true);
  app.setOpen("workspace", "one", true);
  app.setOpen("workspace", "one", false);
  app.setGroupOpen("workspace", "two", "section:Area leads", false);

  const restarted = createOpenSessions();
  expect(restarted.read(null, "one")).toMatchObject({ open: true, groups: { "side-chats": true } });
  expect(restarted.read("workspace", "one")).toBeUndefined();
  expect(restarted.read("workspace", "two")).toMatchObject({
    open: false,
    groups: { "section:Area leads": false },
  });
  expect(restarted.read(null, "two")).toBeUndefined();
});

it("closes and opens many sessions with one write, and keeps their groups and every other session", () => {
  const saved = new Map<string, string>();
  const setItem = vi.fn((key: string, value: string) => void saved.set(key, value));
  vi.stubGlobal("window", {
    localStorage: { getItem: (key: string) => saved.get(key) ?? null, setItem },
  });
  using _window = { [Symbol.dispose]: () => void vi.unstubAllGlobals() };
  const app = createOpenSessions();
  const keys = Array.from({ length: 300 }, (_, index) => `session-${index}`);
  for (const key of keys) app.setOpen("many", key, true);
  app.setGroupOpen("many", "session-7", "side-chats", true);
  app.setOpen("many", "elsewhere", true);
  setItem.mockClear();
  app.closeAll("many", [...keys, "never opened"]);
  expect(setItem).toHaveBeenCalledTimes(1);
  app.closeAll("many", keys);
  expect(setItem).toHaveBeenCalledTimes(1);

  const restarted = createOpenSessions();
  expect(restarted.read("many", "session-0")).toBeUndefined();
  expect(restarted.read("many", "session-7")).toMatchObject({
    open: false,
    groups: { "side-chats": true },
  });
  expect(restarted.read("many", "elsewhere")?.open).toBe(true);
  restarted.openAll("many", keys);
  expect(setItem).toHaveBeenCalledTimes(2);
  expect(restarted.read("many", "session-7")).toMatchObject({
    open: true,
    groups: { "side-chats": true },
  });
});

it("keeps what another browser tab saved meanwhile", () => {
  const one = createOpenSessions();
  const two = createOpenSessions();
  one.setOpen("tabs", "one", false);
  two.setOpen("tabs", "two", true);
  one.setOpen("tabs", "one", true);
  const restarted = createOpenSessions();
  expect(restarted.read("tabs", "one")?.open).toBe(true);
  expect(restarted.read("tabs", "two")?.open).toBe(true);
});

it("forgets a session no list showed for months, and keeps one that is still shown", () => {
  vi.useFakeTimers({ now: 0 });
  using _clock = { [Symbol.dispose]: () => void vi.useRealTimers() };
  const app = createOpenSessions();
  app.setOpen("old", "shown", true);
  app.setOpen("old", "gone", true);
  vi.setSystemTime(80 * DAY_MS);
  app.noteShown("old", "shown");
  vi.setSystemTime(100 * DAY_MS);
  app.setOpen("old", "another", true);

  const restarted = createOpenSessions();
  expect(restarted.read("old", "shown")?.open).toBe(true);
  expect(restarted.read("old", "gone")).toBeUndefined();
});
