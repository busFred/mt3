import type { BeadsBook, BeadsOwner } from "@t3tools/contracts/beads";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { EverywhereSettings } from "@t3tools/contracts/everywhereSettings";
import { expect, it } from "vite-plus/test";

import {
  beadsBookId,
  bookOfSession,
  type BookSession,
  changeBook,
  dropBook,
  noteBook,
} from "./beadsBooks.ts";
import { isPowerEntry, mergeEverywhere } from "./everywhereSettings.ts";
import {
  changeWorkspace,
  NO_PROJECT_KEY,
  removeWorkspace,
  type WorkspaceRecord,
  writeWorkspace,
} from "./workspaces.ts";

const NOW = Date.parse("2027-01-01T12:00:00.000Z");
const desk = EnvironmentId.make("desk");
const copyOf = (projectId: string) => ({ machine: desk, projectId: ProjectId.make(projectId) });

const shopProject: BeadsOwner = {
  kind: "project",
  key: "example.com/me/shop",
  name: "shop",
  copies: [copyOf("shop-1")],
};
const spring: BeadsOwner = { kind: "group", id: "spring", name: "Spring work" };
const bothShops: BeadsOwner = { kind: "workspace", id: "both", name: "Shop and blog" };
const other: BeadsOwner = { kind: "workspace", id: "other", name: "Other" };

const book = (owner: BeadsOwner): BeadsBook => ({
  owner,
  database: owner.name,
  prefix: "x",
  place: { kind: "machine", machine: desk },
});
const withBooks = (entries: EverywhereSettings, ...owners: ReadonlyArray<BeadsOwner>) =>
  owners.reduce((current, owner) => noteBook(current, book(owner), NOW), entries);
const withWorkspace = (
  entries: EverywhereSettings,
  id: string,
  members: Partial<Pick<WorkspaceRecord, "projects" | "threads" | "hidden">>,
) =>
  writeWorkspace(
    entries,
    {
      id,
      name: id,
      projects: [],
      threads: new Set(),
      hidden: new Set(),
      pins: new Map(),
      ...members,
    },
    NOW,
  );
const shopEntry = { key: "example.com/me/shop", name: "shop", copies: [] };

const session: BookSession = {
  machineId: "desk",
  threadIds: ["child", "parent"],
  groupId: "spring",
  project: { key: "example.com/me/shop", projectId: "shop-1" },
};
const ownerNameOf = (entries: EverywhereSettings, of: Partial<BookSession> = {}) =>
  bookOfSession(entries, { ...session, ...of })?.owner.name ?? null;

const workspaces = withWorkspace({}, "both", { projects: [shopEntry] });
const all = withBooks(workspaces, shopProject, spring, bothShops);

it("gives a session its group's notes, else its workspace's, else its project's", () => {
  expect(ownerNameOf(all)).toBe("Spring work");
  expect(ownerNameOf(all, { groupId: null })).toBe("Shop and blog");
  expect(ownerNameOf(withBooks(workspaces, shopProject))).toBe("shop");
  expect(ownerNameOf(workspaces)).toBeNull();
});

it("leaves the notes of a group or workspace that is gone, and takes up a workspace brought back", () => {
  const ungrouped = changeBook(all, beadsBookId(spring), { fact: "gone", value: "ask" }, NOW + 1);
  expect(ownerNameOf(ungrouped)).toBe("Shop and blog");
  const deleted = removeWorkspace(ungrouped, "both", NOW + 2);
  expect(ownerNameOf(deleted)).toBe("shop");
  const again = withWorkspace(deleted, "both", { projects: [shopEntry] });
  expect(ownerNameOf(again)).toBe("Shop and blog");
  const given = changeBook(again, beadsBookId(bothShops), { fact: "gone", value: "given" }, NOW);
  expect(ownerNameOf(given)).toBe("shop");
});

it("takes the workspace a session was added to itself before one that has its project", () => {
  const both = withBooks(
    withWorkspace(workspaces, "other", { threads: new Set(["desk/parent"]) }),
    bothShops,
    other,
  );
  const alone = { groupId: null };
  expect(ownerNameOf(both, alone)).toBe("Other");
  const hidden = changeWorkspace(both, "other", { kind: "hidden", item: "desk/child" }, NOW);
  expect(ownerNameOf(hidden, alone)).toBe("Shop and blog");
});

it("knows a project that got a repository, and sessions without a project", () => {
  const entries = withBooks(
    withWorkspace({}, "other", {
      projects: [{ key: NO_PROJECT_KEY, name: "No project", copies: [] }],
    }),
    { ...shopProject, key: "folder/shop-1" },
    other,
  );
  expect(ownerNameOf(entries)).toBe("shop");
  expect(ownerNameOf(entries, { machineId: "laptop" })).toBeNull();
  expect(ownerNameOf(entries, { project: null })).toBe("Other");
});

it("travels to another copy, where the newer word wins, and only as what gives power", () => {
  const early = withBooks({}, shopProject);
  const stopped = dropBook(early, beadsBookId(shopProject), NOW + 1);
  expect(Object.keys(early).every(isPowerEntry)).toBe(true);
  expect(ownerNameOf(mergeEverywhere({}, early, NOW))).toBe("shop");
  expect(ownerNameOf(mergeEverywhere(stopped, early, NOW))).toBeNull();
  expect(ownerNameOf(mergeEverywhere(early, stopped, NOW))).toBeNull();
});
