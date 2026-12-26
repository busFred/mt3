import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { terminalMachines } from "./terminalMachines";

const project = (machine: string, workspaceRoot: string, repository: string | null) =>
  ({
    id: ProjectId.make(`project-${machine}-${workspaceRoot}`),
    environmentId: EnvironmentId.make(machine),
    title: "app",
    workspaceRoot,
    repositoryIdentity:
      repository === null
        ? null
        : {
            canonicalKey: repository,
            locator: { source: "git-remote", remoteName: "origin", remoteUrl: repository },
          },
    archivedAt: null,
  }) as unknown as EnvironmentProject;

const machine = (id: string, state: { connected?: boolean; allowed?: boolean } = {}) => ({
  environmentId: EnvironmentId.make(id),
  label: id,
  kind: "server" as const,
  connected: true,
  allowed: true,
  homeDirectory: `/home/${id}`,
  ...state,
});

const rows = (chat: EnvironmentProject | null) =>
  terminalMachines({
    machines: [
      machine("away", { connected: false }),
      machine("guest", { allowed: false }),
      machine("laptop"),
      machine("server"),
      machine("work"),
    ],
    projects: [
      project("laptop", "/src/other", "github.com/me/other"),
      project("laptop", "/src/app", "github.com/me/app"),
      // Without a repository, a folder of the same name can be anything.
      project("server", "/src/app", null),
      project("work", "/src/app", "github.com/me/app"),
    ],
    project: chat,
    chatEnvironmentId: chat?.environmentId ?? null,
    first: EnvironmentId.make("work"),
  }).map((row) => [row.environmentId, row.start, row.cwd]);

describe("terminalMachines", () => {
  it("starts in the chat's folder, in a copy of its project, or else at home, and never where it may not", () => {
    expect(rows(project("work", "/src/app", "github.com/me/app"))).toEqual([
      ["work", "chat", null],
      ["laptop", "project", "/src/app"],
      ["server", "home", "/home/server"],
      ["away", "offline", null],
      ["guest", "denied", null],
    ]);
    expect(rows(null).slice(0, 3)).toEqual([
      ["work", "home", "/home/work"],
      ["laptop", "home", "/home/laptop"],
      ["server", "home", "/home/server"],
    ]);
  });
});
