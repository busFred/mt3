// The home the checks run on, about as large as the owner's: ten projects, some sixty open
// sessions and three hundred settled ones, two workspaces and a second machine.
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { writeWorkspace } from "@t3tools/shared/workspaces";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { run } from "../scenarios/shell.ts";
import { cleanEnvironment } from "./app.ts";

const Session = Schema.Struct({
  name: Schema.String,
  id: Schema.String,
  title: Schema.String,
  project: Schema.String,
  pinned: Schema.Boolean,
  asks: Schema.Boolean,
  parent: Schema.optional(Schema.String),
  kind: Schema.optional(Schema.Literals(["side-chat", "helper"])),
});
export type Session = typeof Session.Type;

const Seeded = Schema.Struct({
  projects: Schema.Array(Schema.Struct({ title: Schema.String, id: Schema.String })),
  sessions: Schema.Array(Session),
});
export type Seeded = typeof Seeded.Type;

const decodeSeeded = Schema.decodeUnknownEffect(Schema.fromJsonString(Seeded));
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const FIRST_MACHINE = "00000000-0000-4000-8000-000000000001";
const SECOND_MACHINE = "00000000-0000-4000-8000-000000000002";
export const MACHINES = { first: FIRST_MACHINE, second: SECOND_MACHINE } as const;

/** Every program that could reach a paid model is off, and Codex is a command that only fails. */
const REAL_PROVIDERS = [
  "codex",
  "claudeAgent",
  "cursor",
  "githubCopilot",
  "muse",
  "pi",
  "opencode",
  "antigravity",
];

const CLIENT_SETTINGS = {
  appearanceDefaultsVersion: 2,
  layoutMode: "vscode",
  notificationMode: "off",
  inAppNotificationsEnabled: false,
  // The rows for a file of one's own show only with these.
  notifyNeedsYouSound: "own",
  notifyFinishedSound: "own",
  panelAnimationDurationMs: 0,
  confirmQuit: "direct",
  onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  githubStarPromptDismissed: true,
  loadBalancingEnabled: false,
  autoAddLinkedEnvironments: true,
  sidebarProjectGroupingMode: "repository",
  timestampFormat: "24-hour",
  language: "en",
};

const WORKSPACES = [
  {
    id: "paper-week",
    name: "Paper week",
    color: "teal",
    projects: ["paper-draft", "weather-station"],
  },
  {
    id: "shop-launch",
    name: "Shop launch",
    color: "clay",
    projects: ["online-store", "photo-library"],
  },
] as const;

const makeFolders = Effect.fn("ownerLines.makeFolders")(function* (
  root: string,
  names: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* Effect.forEach(
    names,
    Effect.fnUntraced(function* (name) {
      const folder = path.join(root, name);
      yield* fs.makeDirectory(path.join(folder, "src"), { recursive: true });
      yield* fs.writeFileString(path.join(folder, "README.md"), `# ${name}\n`);
      yield* fs.writeFileString(path.join(folder, "src/main.ts"), "export const start = 1;\n");
      const git = (...args: ReadonlyArray<string>) => run("git", ["-C", folder, ...args]);
      yield* git("init", "--quiet", "--initial-branch=main");
      yield* git("add", "--all");
      yield* git(
        "-c",
        "user.name=Example",
        "-c",
        "user.email=example@example.invalid",
        "commit",
        "--quiet",
        "--message",
        "Start",
      );
      yield* git("remote", "add", "origin", `https://git.example.invalid/example/${name}.git`);
    }),
    { concurrency: 4, discard: true },
  );
});

/** Makes one machine's home below `root` and returns what is in it. */
export const makeHome = Effect.fn("ownerLines.makeHome")(function* (input: {
  readonly repository: string;
  readonly root: string;
  readonly machine: "first" | "second";
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const node = yield* HostProcess.ExecutablePath;
  const now = yield* Clock.currentTimeMillis;
  const { machine, root, repository } = input;
  const t3 = path.join(root, "t3");
  const data = path.join(t3, "userdata");
  const folders = path.join(root, "code");
  yield* fs.makeDirectory(data, { recursive: true });
  yield* fs.makeDirectory(path.join(root, "run"), { mode: 0o700 });
  yield* run(
    node,
    [
      path.join(repository, "apps/server/scripts/seed-owner-lines.ts"),
      "--base-dir",
      t3,
      "--projects-dir",
      folders,
      "--machine",
      machine,
    ],
    { env: yield* cleanEnvironment(root), cwd: repository },
  );
  const seeded = yield* fs
    .readFileString(path.join(t3, "owner-lines.json"))
    .pipe(Effect.flatMap(decodeSeeded));
  yield* makeFolders(
    folders,
    seeded.projects.map(({ title }) => title),
  );
  const projectId = (title: string) => seeded.projects.find((each) => each.title === title)?.id;
  const everywhere =
    machine === "second"
      ? {}
      : WORKSPACES.reduce(
          (entries, workspace) =>
            writeWorkspace(
              entries,
              {
                id: workspace.id,
                name: workspace.name,
                color: workspace.color,
                projects: workspace.projects.map((name) => ({
                  key: `git.example.invalid/example/${name}`,
                  name,
                  copies: [
                    {
                      machine: EnvironmentId.make(FIRST_MACHINE),
                      label: "Workstation",
                      projectId: ProjectId.make(projectId(name) ?? name),
                    },
                  ],
                })),
                threads: new Set(),
                hidden: new Set(),
                pins: new Map(),
                copiesPinsBefore: null,
              },
              now,
            ),
          {},
        );
  const replayAgent = path.join(repository, "apps/server/scripts/dev-replay-agent.ts");
  const noModel = path.join(root, "no-model");
  yield* fs.writeFileString(noModel, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  yield* fs.writeFileString(path.join(data, "environment-id"), `${MACHINES[machine]}\n`);
  yield* fs.writeFileString(
    path.join(data, "settings.json"),
    yield* encodeJson({
      githubStarPromptDismissed: true,
      defaultModelSelection: { instanceId: "devReplay", model: "showcase" },
      everywhere,
      providerInstances: {
        ...Object.fromEntries(
          REAL_PROVIDERS.map((driver) => [
            driver,
            {
              driver,
              enabled: false,
              ...(driver === "codex" ? { config: { binaryPath: noModel } } : {}),
            },
          ]),
        ),
        devReplay: {
          displayName: "Replay (dev)",
          driver: "acpRegistry",
          config: { source: "local", commandPath: node, commandArgs: [replayAgent] },
        },
      },
    }),
  );
  yield* fs.writeFileString(
    path.join(data, "client-settings.json"),
    yield* encodeJson(CLIENT_SETTINGS),
  );
  return seeded;
});
