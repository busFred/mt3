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
