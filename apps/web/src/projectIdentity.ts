import { normalizeProjectPathForComparison } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type RepositoryIdentity, repositoryGroupingKeyOf } from "@t3tools/contracts/environment";
import type { ProjectIconColor, ProjectIconOverride } from "@t3tools/contracts/project";
import { projectMonogram } from "@t3tools/shared/projectMonogram";
import { PROJECT_ICON_COLORS, groupIconColor } from "./projectIconColors";

export interface ProjectIdentity {
  readonly monogram: string;
  readonly color: ProjectIconColor;
}

/** Each project's color by the keys of `projectColorKeys`. */
export type ProjectColors = Readonly<Record<string, ProjectIconColor>>;

const COLORS = PROJECT_ICON_COLORS.map(({ value }) => value).filter((value) => value !== "gray");

export function projectColorKey(projectName: string): string {
  return projectName.normalize("NFKC").trim().toLocaleLowerCase("en-US") || "project";
}

/** The color of the name alone, which the phone app shows too. */
function projectColor(projectName: string): ProjectIconColor {
  let index = 0;
  for (const glyph of projectColorKey(projectName)) {
    index = (index * 31 + (glyph.codePointAt(0) ?? 0)) % PROJECT_ICON_COLORS.length;
  }
  return PROJECT_ICON_COLORS[index]?.value ?? "blue";
}

export function deriveProjectIdentity(projectName: string): ProjectIdentity {
  return {
    monogram: projectMonogram(projectName),
    color: projectColor(projectName),
  };
}

interface ColoredProject {
  readonly title: string;
  readonly projectIcon?: ProjectIconOverride | null | undefined;
}

/** The free color least like the ones in use; the palette is a circle of hues. */
function freeColor(used: ReadonlySet<ProjectIconColor>): ProjectIconColor | undefined {
  const usedIndexes = COLORS.flatMap((color, index) => (used.has(color) ? [index] : []));
  const distance = (index: number) =>
    Math.min(
      ...usedIndexes.map((other) => {
        const steps = Math.abs(index - other);
        return Math.min(steps, COLORS.length - steps);
      }),
    );
  return COLORS.map((color, index) => ({ color, distance: distance(index) }))
    .filter(({ color }) => !used.has(color))
    .toSorted((a, b) => b.distance - a.distance)[0]?.color;
}

interface PlacedProject extends ColoredProject {
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
}
interface KnownProject extends PlacedProject {
  readonly createdAt: string;
  readonly repositoryIdentity?: RepositoryIdentity | null | undefined;
}

/** Between a name and what tells two projects with that name apart. */
const TWIN_SEPARATOR = "\0";
const nameOfKey = (key: string) => key.split(TWIN_SEPARATOR, 1)[0]!;
const folderIdentity = (project: PlacedProject) =>
  `folder:${normalizeProjectPathForComparison(project.workspaceRoot).replaceAll("\\", "/")}`;
const projectPlace = (project: Pick<PlacedProject, "environmentId" | "workspaceRoot">) =>
  JSON.stringify([project.environmentId, project.workspaceRoot]);

/** The repository of each project by `projectPlace`, as last heard. */
export type ProjectRepositories = Readonly<Record<string, string>>;

/**
 * A server that just started says for a moment that a project has no repository, so what it said
 * before stays while the project does. The places of a machine that is not in `connected` stay too.
 * Returns `saved` itself when nothing changed.
 */
export function rememberProjectRepositories(
  projects: ReadonlyArray<KnownProject>,
  saved: ProjectRepositories,
  connected: ReadonlySet<EnvironmentId>,
): ProjectRepositories {
  const heard = projects.flatMap((project) =>
    project.repositoryIdentity
      ? [[projectPlace(project), repositoryGroupingKeyOf(project.repositoryIdentity)] as const]
      : [],
  );
  const places = new Set(projects.map(projectPlace));
  const ofConnected = [...connected].map((id) => `[${JSON.stringify(id)},`);
  const gone = new Set(
    Object.keys(saved).filter(
      (place) => !places.has(place) && ofConnected.some((start) => place.startsWith(start)),
    ),
  );
  return gone.size === 0 && heard.every(([place, repository]) => saved[place] === repository)
    ? saved
    : Object.fromEntries([
        ...Object.entries(saved).filter(([place]) => !gone.has(place)),
        ...heard,
      ]);
}

/**
 * Where the color of each project stands, by `projectPlace`: under its name, or for different
 * projects that share a name under that and its repository, or without one its folder.
 */
export function projectColorKeys(
  projects: ReadonlyArray<KnownProject>,
  repositories: ProjectRepositories,
  saved: ProjectColors,
): ReadonlyMap<string, string> {
  const identities = new Map<string, Set<string>>();
  const placed = projects.map((project) => {
    const name = projectColorKey(project.title);
    const repository = repositories[projectPlace(project)];
    const identity = repository === undefined ? folderIdentity(project) : `git:${repository}`;
    identities.set(name, (identities.get(name) ?? new Set()).add(identity));
    return { project, name, identity };
  });
  // A folder whose repository was not known yet was never a project of its own.
  const outdated = new Set(
    placed.flatMap(({ project, name, identity }) =>
      identity === folderIdentity(project) ? [] : [name + TWIN_SEPARATOR + folderIdentity(project)],
    ),
  );
  for (const key of Object.keys(saved)) {
    const end = key.indexOf(TWIN_SEPARATOR);
    if (end >= 0 && !outdated.has(key)) identities.get(key.slice(0, end))?.add(key.slice(end + 1));
  }
  return new Map(
    placed.map(({ project, name, identity }) => [
      projectPlace(project),
      identities.get(name)!.size > 1 ? name + TWIN_SEPARATOR + identity : name,
    ]),
  );
}

/**
 * Gives each project a color no other has until all are used, then one no other of its name has. It
 * keeps the color in `saved`, also while its machine is away, unless the user gave that to another.
 * Of projects with one name the oldest has the name's color. Unchanged, `saved` itself comes back.
 */
export function assignProjectColors(
  projects: ReadonlyArray<KnownProject>,
  keys: ReadonlyMap<string, string>,
  saved: ProjectColors,
): ProjectColors {
  const chosen = new Map<string, ProjectIconColor>();
  const titles = new Map<string, string>();
  const oldestTwins = new Map<string, string>();
  for (const project of projects.toSorted(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.title.localeCompare(b.title),
  )) {
    const key = keys.get(projectPlace(project))!;
    const name = projectColorKey(project.title);
    titles.set(key, titles.get(key) ?? project.title);
    if (key !== name && !oldestTwins.has(name)) oldestTwins.set(name, key);
    const color = groupIconColor(project.projectIcon ?? undefined);
    if (color && !chosen.has(key)) chosen.set(key, color);
  }
  const savedColor = (key: string): ProjectIconColor | undefined => {
    if (saved[key]) return saved[key];
    const name = nameOfKey(key);
    const isTaken = Object.entries(saved).some(
      ([other, color]) => other.startsWith(name + TWIN_SEPARATOR) && color === saved[name],
    );
    return oldestTwins.get(name) === key && !isTaken ? saved[name] : undefined;
  };

  const next = new Map(chosen);
  const used = new Set(chosen.values());
  // Colors shared after all were used stay shared, as long as none is free.
  const counts = new Map<ProjectIconColor, number>();
  const take = (key: string, color: ProjectIconColor) => {
    next.set(key, color);
    used.add(color);
    counts.set(color, (counts.get(color) ?? 0) + 1);
  };
  const waiting: string[] = [];
  for (const key of titles.keys()) {
    if (chosen.has(key)) continue;
    const color = savedColor(key);
    if (color && !used.has(color)) take(key, color);
    else waiting.push(key);
  }
  const isOfShownName = (key: string) =>
    oldestTwins.has(key) || (key.includes(TWIN_SEPARATOR) && titles.has(nameOfKey(key)));
  const away = Object.entries(saved).filter(
    ([key, color]) => !titles.has(key) && !used.has(color) && !isOfShownName(key),
  );
  const usedOrAway = new Set([...used, ...away.map(([, color]) => color)]);
  for (const key of waiting) {
    const own = projectColor(titles.get(key)!);
    const twinColors = new Set(
      [...next, ...away].flatMap(([other, color]) =>
        nameOfKey(other) === nameOfKey(key) ? [color] : [],
      ),
    );
    const unlikeTwins = COLORS.filter((color) => !twinColors.has(color));
    const shareable = unlikeTwins.length > 0 ? unlikeTwins : COLORS;
    const color =
      (own !== "gray" && !usedOrAway.has(own) ? own : undefined) ??
      freeColor(usedOrAway) ??
      freeColor(used) ??
      shareable.find((color) => color === saved[key]) ??
      shareable.toSorted((a, b) => (counts.get(a) ?? 0) - (counts.get(b) ?? 0))[0]!;
    take(key, color);
    usedOrAway.add(color);
  }
  for (const [key, color] of away) if (!used.has(color)) next.set(key, color);
  for (const [name, key] of oldestTwins) next.set(name, saved[name] ?? next.get(key)!);

  const entries = [...next];
  return entries.length === Object.keys(saved).length &&
    entries.every(([key, color]) => saved[key] === color)
    ? saved
    : Object.fromEntries(entries);
}

/** The colors and, by `projectPlace`, where in them each project's stands. */
export interface KnownProjectColors {
  readonly colors: ProjectColors;
  readonly keys: ReadonlyMap<string, string>;
}

/** The color given to a project under the `title` it shows, or to another one with that name. */
export function projectColorOf(
  { colors, keys }: KnownProjectColors,
  title: string,
  project?: Pick<PlacedProject, "environmentId" | "workspaceRoot">,
): ProjectIconColor | undefined {
  const key = project && keys.get(projectPlace(project));
  return colors[key?.includes(TWIN_SEPARATOR) ? key : projectColorKey(title)];
}

/** The color of the first project with a colored icon, else the one the first project was given. */
export function projectAccentColor(
  projects: readonly [PlacedProject, ...ReadonlyArray<Omit<ColoredProject, "title">>],
  known: KnownProjectColors,
): ProjectIconColor {
  for (const project of projects) {
    const color = groupIconColor(project.projectIcon ?? undefined);
    if (color) return color;
  }
  const { title } = projects[0];
  return projectColorOf(known, title, projects[0]) ?? projectColor(title);
}
