import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { openEntryOnly, sessionEntries } from "./sessionEntries.logic";

const session = (id: string, group?: string, machine = "here") => ({
  environmentId: EnvironmentId.make(machine),
  id: ThreadId.make(id),
  ...(group && { group: { id: group, name: group } }),
});
const ids = (entries: ReturnType<typeof sessionEntries>) =>
  entries.map(({ group, threads, shown }) => [
    group ? "group" : "session",
    threads.map(({ id }) => id).join(),
    shown.map(({ id }) => id).join(),
  ]);
const threads = [
  session("first", "shop"),
  session("alone"),
  session("second", "shop", "there"),
  session("waits"),
];

it("lists a group once, where its first session stands, and keeps its place while that one waits", () => {
  expect(ids(sessionEntries(threads, new Set(["here:first", "here:waits"])))).toEqual([
    ["group", "first,second", "second"],
    ["session", "alone", "alone"],
  ]);
  const all = new Set(["here:first", "there:second", "here:waits"]);
  expect(ids(sessionEntries(threads, all))).toEqual([
    ["group", "first,second", ""],
    ["session", "alone", "alone"],
  ]);
});

it("keeps only the open session of a folded section, with its group", () => {
  const entries = sessionEntries(threads, new Set());
  expect(ids(openEntryOnly(entries, "there:second"))).toEqual([
    ["group", "first,second", "second"],
  ]);
  expect(openEntryOnly(entries, "here:second")).toEqual([]);
  expect(openEntryOnly(entries, null)).toEqual([]);
});
