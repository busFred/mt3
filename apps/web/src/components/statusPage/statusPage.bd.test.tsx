// oxlint-disable effecttsgo/node-builtin-import -- the test is skipped, before it runs, where bd is missing
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { LIST_WORK, ListedWork, workOf } from "@t3tools/shared/beadsWork";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";

import { OwnerWindowContext } from "~/lib/ownerWindow";
import { HERE, makeSession } from "./statusFixtures";
import { StatusPageContent } from "./StatusPage";
import { buildStatusTree, sessionsOfTree } from "./statusTree.logic";

const isWindows = HostProcess.Platform.defaultValue() === "win32";
// The notes of whoever runs this are never opened: only the program is theirs.
const bd =
  NodeChildProcess.spawnSync(isWindows ? "where" : "which", ["bd"], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${process.env.PATH}:${NodeOS.homedir()}/.local/bin` },
  })
    .stdout?.split(/\r?\n/)[0]
    ?.trim() ?? "";
const readList = Schema.decodeUnknownSync(Schema.fromJsonString(ListedWork));

it.skipIf(bd === "")(
  "shows what a session claimed with bd, and not as work once it stopped",
  () => {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "status-page-"));
    try {
      const run = (actor: string, ...args: ReadonlyArray<string>) =>
        NodeChildProcess.execFileSync(bd, args, {
          cwd: home,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          env: {
            PATH: process.env.PATH,
            HOME: home,
            USERPROFILE: home,
            BEADS_DIR: NodePath.join(home, ".beads"),
            BEADS_ACTOR: actor,
            BD_DISABLE_METRICS: "1",
            BD_NON_INTERACTIVE: "1",
          },
        }).trim();
      run("setup", "init", "--stealth", "--skip-agents", "--skip-hooks", "--role", "maintainer");
      const id = run("lead", "create", "Curve without jumps", "--silent");
      run("helper", "update", id, "--claim");
      const listed = readList(run("reader", "--readonly", "--json", ...LIST_WORK));
      const entries = workOf("book", listed, new Set(["lead", "helper"]), false);

      const root = {
        kind: "session",
        key: scopedThreadKey(scopeThreadRef(HERE, ThreadId.make("lead"))),
      } as const;
      const router = createRouter({
        routeTree: createRootRoute(),
        history: createMemoryHistory({ initialEntries: ["/"] }),
      });
      const textWhile = (status: "running" | "completed") => {
        const threads = [makeSession("lead"), makeSession("helper", { from: "lead", status })];
        const tree = buildStatusTree({
          root,
          tree: sessionsOfTree(root, threads),
          notes: { entries, sessions: [] },
          connected: new Set([HERE]),
          waking: new Set(),
          threads,
        });
        const html = renderToStaticMarkup(
          // No row is clicked, so any window will do.
          <OwnerWindowContext value={{} as Window}>
            <RouterContextProvider router={router}>
              <StatusPageContent
                pageKey={status}
                title="lead"
                tree={tree}
                projects={new Map()}
                notices={[]}
              />
            </RouterContextProvider>
          </OwnerWindowContext>,
        );
        return html.replaceAll(/<[^>]*>/g, "");
      };
      expect(textWhile("running")).toContain("Curve without jumps");
      expect(textWhile("running")).not.toContain("stopped before it was done");
      expect(textWhile("completed")).toContain("Curve without jumps · stopped before it was done");
    } finally {
      NodeFS.rmSync(home, { recursive: true, force: true });
    }
  },
);
