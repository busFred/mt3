import type { WorkspaceColor, WorkspacePin } from "@t3tools/shared/workspaces";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";

export type WorkspaceId = string;

export interface WorkspaceProject {
  /** `everywhereProjectKey`: the same for every copy of a repository. */
  readonly key: string;
  readonly name: string;
  /** Where it was last seen, for a project this computer cannot reach, or one whose key changed. */
  readonly copies: ReadonlyArray<{
    readonly machine: EnvironmentId;
    readonly label: string;
    readonly projectId: ProjectId;
  }>;
}

/** A named group of projects with a window of its own. It owns no threads. */
export interface Workspace {
  readonly id: WorkspaceId;
  readonly name: string;
  readonly color?: WorkspaceColor;
  readonly projects: ReadonlyArray<WorkspaceProject>;
  /** Single threads that belong to it, of any project or none, by scoped thread key. */
  readonly threads: ReadonlySet<string>;
  /** Threads left out of it, by scoped thread key. */
  readonly hidden: ReadonlySet<string>;
  /** What is pinned in its windows, by scoped thread key; see `WorkspaceRecord.pins`. */
  readonly pins: ReadonlyMap<string, WorkspacePin | null>;
  readonly copiesPinsBefore?: string | null;
}

export type WorkspaceInput = Pick<Workspace, "name" | "color" | "projects"> & {
  /** Scoped thread keys. */
  readonly threads?: ReadonlyArray<string>;
};

export type WorkspaceChange =
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "color"; readonly color: WorkspaceColor }
  | { readonly kind: "addProject"; readonly project: WorkspaceProject }
  | { readonly kind: "removeProject"; readonly key: string }
  | {
      readonly kind: "addThread" | "removeThread" | "hideThread" | "showThread";
      readonly threadKey: string;
    }
  | { readonly kind: "copiesPinsBefore"; readonly time: string }
  | {
      readonly kind: "pinThread";
      readonly threadKey: string;
      readonly orderKey: string | null;
      /** When the main window's pin was set, on a copy of it. */
      readonly copiedFrom?: string;
    }
  | { readonly kind: "unpinThread"; readonly threadKey: string; readonly keepsNote: boolean };
