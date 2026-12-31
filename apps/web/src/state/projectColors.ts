import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { ProjectIconColor } from "@t3tools/contracts/project";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";

import { readLocalStorageValue, writeLocalStorageValue } from "../hooks/useLocalStorage";
import { useClientSettings } from "../hooks/useSettings";
import {
  assignProjectColors,
  type KnownProjectColors,
  projectColorKeys,
  projectColorOf,
  type ProjectColors,
  type ProjectRepositories,
  rememberProjectRepositories,
} from "../projectIdentity";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentProjects } from "./projects";
import { liveShellEnvironmentIdsAtom } from "./shell";

const STORAGE_KEY = "t3code:project-colors:v1";
const SavedColors = Schema.Record(Schema.String, ProjectIconColor);
const NO_COLORS: ProjectColors = {};
const REPOSITORIES_STORAGE_KEY = "t3code:project-repositories:v1";
const SavedRepositories = Schema.Record(Schema.String, Schema.String);
const NO_REPOSITORIES: ProjectRepositories = {};

/** Kept on this computer, so a project's color stays when others come and go. */
const projectColorsAtom = Atom.make((get): KnownProjectColors => {
  const saved = readLocalStorageValue(STORAGE_KEY, NO_COLORS, SavedColors);
  const projects = get(environmentProjects.projectsAtom).filter(
    (project) => project.isScratch !== true,
  );
  const heard = readLocalStorageValue(REPOSITORIES_STORAGE_KEY, NO_REPOSITORIES, SavedRepositories);
  const repositories = rememberProjectRepositories(
    projects,
    heard,
    get(liveShellEnvironmentIdsAtom),
  );
  if (repositories !== heard)
    writeLocalStorageValue(
      REPOSITORIES_STORAGE_KEY,
      repositories,
      NO_REPOSITORIES,
      SavedRepositories,
    );
  if (projects.length === 0) return { colors: saved, keys: new Map() };
  const keys = projectColorKeys(projects, repositories, saved);
  const colors = assignProjectColors(projects, keys, saved);
  if (colors !== saved) writeLocalStorageValue(STORAGE_KEY, colors, NO_COLORS, SavedColors);
  return { colors, keys };
}).pipe(Atom.keepAlive, Atom.withLabel("web-project-colors"));

type Place = Pick<EnvironmentProject, "environmentId" | "workspaceRoot">;

/** The color a project without a colored icon of its own shows; null for any other name. */
export const readProjectColor = (title: string, project?: Place): ProjectIconColor | null =>
  projectColorOf(appAtomRegistry.get(projectColorsAtom), title, project) ?? null;

/** As `readProjectColor`, gray when the user wants no project colors. */
export function useProjectIconColor(title: string, project?: Place): ProjectIconColor | null {
  const color = useAtomValue(projectColorsAtom, (known) => projectColorOf(known, title, project));
  const mode = useClientSettings((settings) => settings.projectColorMode);
  return mode === "none" ? "gray" : (color ?? null);
}

/** Every project's color when session rows show it, else null. */
export function useProjectRowColors(): KnownProjectColors | null {
  const known = useAtomValue(projectColorsAtom);
  const mode = useClientSettings((settings) => settings.projectColorMode);
  return mode === "icon-and-row" ? known : null;
}
