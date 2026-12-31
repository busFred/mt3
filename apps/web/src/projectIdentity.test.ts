import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RepositoryIdentity } from "@t3tools/contracts/environment";
import { expect, it } from "vite-plus/test";

import {
  assignProjectColors as assign,
  projectColorKey,
  projectColorKeys,
  projectColorOf,
  type ProjectColors,
  rememberProjectRepositories,
} from "./projectIdentity";

const project = (title: string, day = 1, folder = `/work/${title}`, machine = "one") => ({
  title,
  environmentId: EnvironmentId.make(machine),
  workspaceRoot: folder,
  createdAt: `2026-01-${String(day).padStart(2, "0")}T00:00:00.000Z`,
});
type Known = Parameters<typeof assign>[0][number];

const assignProjectColors = (projects: ReadonlyArray<Known>, saved: ProjectColors) =>
  assign(projects, projectColorKeys(projects, {}, saved), saved);

it("gives 17 projects 17 colors, and each keeps its own when others come and go", () => {
  const projects = Array.from({ length: 17 }, (_, index) => project(`p${index}`, index + 1));
  const colors = assignProjectColors(projects, {});
  expect(new Set(Object.values(colors)).size).toBe(17);
  expect(Object.values(colors)).not.toContain("gray");
  expect(assignProjectColors(projects.slice(5), colors)).toBe(colors);

  // Both names alone give pink.
  const pair = assignProjectColors([project("myt3code"), project("t3-vscode", 2)], {});
  expect(pair["myt3code"]).toBe("pink");
  expect(pair["t3-vscode"]).not.toBe("pink");

  // With none free, one more takes the color of a project that is away.
  const more = assignProjectColors([...projects.slice(1), project("new", 20)], colors);
  expect(more["new"]).toBe(colors["p0"]);
  expect(more["p0"]).toBeUndefined();
  const shared = assignProjectColors([...projects, project("new", 20)], colors);
  expect(shared).toMatchObject(colors);
  expect(assignProjectColors([...projects, project("new", 20)], shared)).toBe(shared);
});

it("moves a project off a color the user gives to another one", () => {
  const colors = assignProjectColors([project("myt3code"), project("other", 2)], {});
  const next = assignProjectColors(
    [
      project("myt3code"),
      { ...project("other", 2), projectIcon: { kind: "monogram", text: "OT", color: "pink" } },
    ],
    colors,
  );
  expect(next[projectColorKey("Other")]).toBe("pink");
  expect(next["myt3code"]).not.toBe("pink");
});

it("shares a used color with a project of another name first", () => {
  const twins = [project("test8", 1, "/a"), project("test8", 20, "/b")];
  const others = Array.from({ length: 16 }, (_, index) => project(`p${index}`, index + 2));
  const show = openColors();
  const [first, second] = show(...twins, ...others);
  expect(second).not.toBe(first);
  expect(show(...twins, ...others).slice(0, 2)).toEqual([first, second]);
});

/** The app over several starts, with what it saves. */
function openColors() {
  let saved: ProjectColors = {};
  let repositories = {};
  return (...projects: ReadonlyArray<Known>) => {
    repositories = rememberProjectRepositories(projects, repositories, new Set());
    const keys = projectColorKeys(projects, repositories, saved);
    saved = assign(projects, keys, saved);
    expect(assign(projects, projectColorKeys(projects, repositories, saved), saved)).toBe(saved);
    return projects.map((entry) => projectColorOf({ colors: saved, keys }, entry.title, entry));
  };
}
const inRepository = (entry: Known, name: string): Known => ({
  ...entry,
  repositoryIdentity: { canonicalKey: name } as RepositoryIdentity,
});

it("gives different projects with one name different colors, which stay", () => {
  const show = openColors();
  const app = inRepository(project("myt3code"), "a/myt3code");
  const appElsewhere = inRepository(project("myt3code", 3, "/home/x", "two"), "a/myt3code");
  const fork = inRepository(project("myt3code", 2, "/fork"), "b/myt3code");
  const notes = project("myt3code", 4, "/notes");
  expect(show(app, appElsewhere)).toEqual(["pink", "pink"]);

  const [own, elsewhere, forks, plain] = show(app, appElsewhere, fork, notes);
  expect([own, elsewhere]).toEqual(["pink", "pink"]);
  expect(new Set([own, forks, plain]).size).toBe(3);
  // In any order, and while the others are away.
  expect(show(notes, fork)).toEqual([plain, forks]);
  expect(show(fork, app, notes)).toEqual([forks, "pink", plain]);
});

it("keeps one color for a project whose server does not know its repository yet", () => {
  const starting = project("myt3code");
  const here = inRepository(starting, "a/myt3code");
  const there = inRepository(project("myt3code", 2, "/home/x", "two"), "a/myt3code");
  const show = openColors();
  show(starting, there);
  expect(show(here, there)).toEqual(["pink", "pink"]);
  expect(show(starting, there)).toEqual(["pink", "pink"]);
});

it("forgets the repository of a place its connected machine no longer has", () => {
  const app = inRepository(project("app", 1, "/app"), "a/app");
  const away = inRepository(project("app", 1, "/app", "two"), "a/app");
  const connected = new Set([app.environmentId]);
  const saved = rememberProjectRepositories([app, away], {}, connected);
  expect(Object.values(saved)).toHaveLength(2);

  const starting = project("app", 1, "/app");
  expect(rememberProjectRepositories([starting], saved, connected)).toBe(saved);
  expect(rememberProjectRepositories([], saved, new Set())).toBe(saved);
  expect(rememberProjectRepositories([], saved, connected)).toEqual(
    rememberProjectRepositories([away], {}, new Set()),
  );
});
