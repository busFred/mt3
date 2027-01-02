import { RegistryContext } from "@effect/atom-react";
import appCss from "../index.css?inline";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { sortSettledThreads } from "@t3tools/client-runtime/state/thread-sort";
import * as shelfHooks from "../state/olderSettledShelf";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { IssueTrackerKind } from "@t3tools/contracts/issue";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { resolveSidebarRowLayout } from "./sidebar/sidebarRowLayout";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { changeWorkspace } from "@t3tools/shared/workspaces";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useState } from "react";

import { act, fakeTimers, render, stubGlobal } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { addAppWindow, removeAppWindow } from "../lib/appWindows";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { makeThreadFixture } from "../test-fixtures";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useNowMinute } from "../hooks/useNowMinute";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { loadVscodeLayout } from "../vscodeLayout";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { I18nProvider } from "../i18n/I18nProvider";
import {
  readEnvironmentServerConfigLoaded,
  readThreadShell,
  readThreadShells,
  readVisibleThreadShells,
  useProjects,
  useQuietThreadShells,
  useServerConfigEnvironmentIds,
} from "../state/entities";
import { projectFaviconUrlAtom } from "../state/assets";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../state/environments";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { readLocalApi } from "../localApi";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useThreadRunningTerminalIds } from "../state/terminalSessions";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { useUiStateStore } from "../uiStateStore";
import type { Project } from "../types";
import { undoLatestThreadAction, useThreadUndoNotice } from "../hooks/showThreadUndoNotice";
import { EMPTY_COPY } from "../settingsWindow/everywhere/appCopy";
import { copyAtom, everywhereReadingAtom } from "../settingsWindow/everywhere/copyAtoms";
import { changeEverywhereEntries } from "../settingsWindow/everywhere/everywhereStore";
import {
  createWorkspace,
  editWorkspace,
  readPinnedGroups,
  readWorkspace,
} from "../workspaces/data";
import { withWorkspacePin } from "../workspaces/pins";
import { WorkspaceWindowContext } from "../workspaces/windows";
import Sidebar from "./Sidebar";
import { openThreadGroupDialog, ThreadGroupDialogHost } from "./ThreadGroupDialog";
import { toastManager } from "./ui/toast";
import { THREAD_JUMP_HINT_SHOW_DELAY_MS } from "./Sidebar.logic";
import { SortableThreadRow } from "./sidebar/SidebarThreadRow";
import { SharedTooltipProvider } from "./ui/shared-tooltip";
import { SidebarProvider } from "./ui/sidebar";

vi.mock(import("../state/olderSettledShelf"), async (original) => {
  const actual = await original();
  return { ...actual, useOlderSettledShelf: vi.fn(actual.useOlderSettledShelf) };
});
vi.mock("../state/assets", { spy: true });
vi.mock("@t3tools/client-runtime/state/thread-sort", { spy: true });
vi.mock("../state/entities", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useNowMinute", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("./sidebar/SidebarThreadRow", { spy: true });
// The layout also loads the chat pane and its editor. The sidebar only uses the session controls.
vi.mock(import("./ChatPaneHost"), () => ({}));
vi.mock("../state/session", { spy: true });
vi.mock("../state/use-orchestration-command", { spy: true });
vi.mock("../localApi", { spy: true });
vi.mock("../state/terminalSessions", { spy: true });
vi.mock(import("../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  // The desktop defaults: holding Mod alone already matches a thread jump.
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+1", command: "thread.jump.1" },
    { key: "mod+2", command: "thread.jump.2" },
    { key: "mod+shift+[", command: "thread.previous" },
  ]);
  return { ...(await original()), primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

function project(id: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title: id,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("sidebar header new thread", () => {
  it.each([
    { mode: "normal", count: 2, shift: false, picker: true },
    { mode: "boring", count: 1, shift: false, picker: false },
  ] as const)("$mode sidebar, $count projects, shift=$shift: picker=$picker", async (scenario) => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: scenario.mode === "boring",
    });
    const projects = [project("active"), project("idle")].slice(0, scenario.count);
    const currentProjectRef = {
      environmentId: projects[0]!.environmentId,
      projectId: projects[0]!.id,
    };
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: currentProjectRef,
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: null,
    });
    vi.mocked(openCommandPalette).mockClear();
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "New thread", exact: true }), {
      modifiers: scenario.shift ? ["Shift"] : [],
    });

    if (scenario.picker) {
      expect(openCommandPalette).toHaveBeenCalledExactlyOnceWith({ open: "new-thread-in" });
      expect(startThread).not.toHaveBeenCalled();
    } else {
      expect(openCommandPalette).not.toHaveBeenCalled();
      expect(startThread).toHaveBeenCalledExactlyOnceWith(currentProjectRef);
    }
  });
});

it("hides and restores an environment's threads and drafts from the project picker", async () => {
  using stack = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const ui = useUiStateStore.getState();
  const drafts = useComposerDraftStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  stack.defer(() => useComposerDraftStore.setState(drafts, true));
  useUiStateStore.setState({ sidebarProjectScopeKeys: [], sidebarExcludedEnvironmentIds: [] });
  const local = project("web");
  const remote = { ...project("api"), environmentId: EnvironmentId.make("remote") };
  vi.mocked(useEnvironmentIdentities).mockReturnValue([
    { environmentId: local.environmentId, label: "Laptop" },
    { environmentId: remote.environmentId, label: "Studio" },
  ]);
  vi.mocked(useProjects).mockReturnValue([local, remote]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(local.id, 0),
    { ...threadShell(remote.id, 1), environmentId: remote.environmentId },
  ]);
  stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
  stack.defer(() => vi.mocked(useProjects).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockRestore());
  const draftId = DraftId.make("studio-draft");
  drafts.setProjectDraftThreadId(scopeProjectRef(remote.environmentId, remote.id), draftId, {
    threadId: ThreadId.make("studio-thread"),
  });
  drafts.setPrompt(draftId, "Unsent on Studio");

  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const draft = screen.getByTestId("sidebar-draft-row");
  const remoteThread = screen.getByText("Thread 1").first();
  await expect.element(draft).toBeInTheDocument();
  await expect.element(remoteThread).toBeInTheDocument();
  await screen.getByRole("combobox", { name: "Projects", exact: true }).click();
  await page.getByRole("button", { name: "All environments" }).click();
  await page.getByRole("checkbox", { name: "Studio" }).click();
  await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
  await expect.element(remoteThread).not.toBeInTheDocument();
  await expect.element(draft).not.toBeInTheDocument();
  await page.getByRole("checkbox", { name: "All environments" }).click();
  await expect.element(remoteThread).toBeInTheDocument();
  await expect.element(draft).toBeInTheDocument();
});

it("offers a way back when the environment filter hides every thread", async () => {
  using stack = new DisposableStack();
  const ui = useUiStateStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  const local = project("web");
  const remote = { ...project("api"), environmentId: EnvironmentId.make("remote") };
  useUiStateStore.setState({
    sidebarProjectScopeKeys: [],
    sidebarExcludedEnvironmentIds: [local.environmentId],
  });
  vi.mocked(useEnvironmentIdentities).mockReturnValue([
    { environmentId: local.environmentId, label: "Laptop" },
    { environmentId: remote.environmentId, label: "Studio" },
  ]);
  vi.mocked(useProjects).mockReturnValue([local, remote]);
  vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(local.id, 0)]);
  stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
  stack.defer(() => vi.mocked(useProjects).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockRestore());

  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByText("No threads in the selected environments"))
    .toBeInTheDocument();
  await screen.getByRole("button", { name: "Show all environments" }).click();
  await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
  expect(useUiStateStore.getState().sidebarExcludedEnvironmentIds).toEqual([]);
});

// regression: #33251 opening a thread outside the project filter reset it to All projects
it("keeps unrelated projects filtered out when a thread outside the filter opens", async () => {
  using stack = new DisposableStack();
  const ui = useUiStateStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  const [filtered, opened, unrelated] = [project("web"), project("api"), project("docs")];
  useUiStateStore.setState({
    sidebarProjectScopeKeys: [`local:${filtered.workspaceRoot}`],
    sidebarExcludedEnvironmentIds: [],
  });
  const openedThread = threadShell(opened.id, 1);
  vi.mocked(useProjects).mockReturnValue([filtered, opened, unrelated]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(filtered.id, 0),
    openedThread,
    threadShell(unrelated.id, 2),
  ]);
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  stack.defer(() => vi.mocked(useProjects).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockRestore());
  stack.defer(() => vi.mocked(useThreadRouteTarget).mockRestore());
  const routeReveal = { observedKey: null, pendingKey: null };
  const sidebar = () => (
    <SidebarProvider>
      <Sidebar routeReveal={routeReveal} />
    </SidebarProvider>
  );

  await using screen = await render(sidebar());
  await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
  await expect.element(screen.getByText("Thread 1")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Thread 2")).not.toBeInTheDocument();

  vi.mocked(useThreadRouteTarget).mockReturnValue({
    kind: "server",
    threadRef: scopeThreadRef(openedThread.environmentId, openedThread.id),
  });
  await screen.rerender(sidebar());
  await expect.element(screen.getByText("Thread 1").first()).toBeInTheDocument();
  expect(useUiStateStore.getState().sidebarProjectScopeKeys).not.toEqual([]);
  await expect.element(screen.getByText("Thread 2")).not.toBeInTheDocument();
});

// regression: #38623 unsent drafts are listed above threads but mod+1..9 skipped them
describe("sidebar numbered jumps", () => {
  it("numbers the unsent draft at the top before the threads below it", async () => {
    const initial = useComposerDraftStore.getState();
    using stack = new DisposableStack();
    stack.defer(() => useComposerDraftStore.setState(initial, true));
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const web = project("web");
    vi.mocked(useProjects).mockReturnValue([web]);
    const thread = threadShell(web.id, 0);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    const draftId = DraftId.make("unsent-draft");
    initial.setProjectDraftThreadId(scopeProjectRef(web.environmentId, web.id), draftId, {
      threadId: ThreadId.make("unsent-draft-thread"),
      createdAt: "2026-01-02T00:00:00.000Z",
    });
    initial.setPrompt(draftId, "Unsent prompt");

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const draftRow = screen.getByTestId("sidebar-draft-row");
    await expect.element(draftRow).toBeInTheDocument();
    await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
    await userEvent.keyboard("{Control>}");
    await expect.element(screen.getByText("Ctrl+1")).toBeVisible();
    await expect.element(draftRow.getByText("Ctrl+1")).toBeVisible();
    await expect.element(screen.getByText("Ctrl+2")).toBeVisible();
    await userEvent.keyboard("{/Control}");

    // Previous thread from the open thread steps up to the draft above it.
    await userEvent.keyboard("{Control>}{Shift>}{BracketLeft}{/Shift}{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}2{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).not.toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}1{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
  });
});

function appStyles(): Disposable {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  return { [Symbol.dispose]: () => style.remove() };
}

const STRONG_BLUE = "rgb(59, 97, 186)";
const LIGHT_BLUE = "rgb(183, 196, 238)";

/** The rows of the list that stand on this color, from top to bottom. */
const rowsIn = (container: HTMLElement, color: string) =>
  [...container.querySelectorAll<HTMLElement>("[data-sidebar-row]")].flatMap((row) => {
    const place = row.closest("li");
    const grounds = [row, ...(place ? [place, ...place.querySelectorAll(":scope > span")] : [])];
    return grounds.some((ground) => getComputedStyle(ground).backgroundColor === color)
      ? [row.dataset.sidebarRow]
      : [];
  });

function threadShell(projectId: ProjectId, index: number): EnvironmentThreadShell {
  return makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    id: ThreadId.make(`thread-${index}`),
    projectId,
    title: `Thread ${index}`,
  });
}

describe("sidebar render isolation", () => {
  it("only mounts the revealed session rows when a VS Code project folder toggles", async () => {
    using stack = new DisposableStack();
    const previous = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previous));
    stack.defer(() => localStorage.clear());
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, layoutMode: "vscode" });
    // The app loads the layout before its first VS Code-like paint; until then rows render natively.
    await loadVscodeLayout();
    const projects = [project("first"), project("second")];
    vi.mocked(useProjects).mockReturnValue(projects);
    const settled = (item: Project, index: number) => ({
      ...threadShell(item.id, index),
      settledOverride: "settled" as const,
      settledAt: "2026-01-01T00:00:00.000Z",
    });
    vi.mocked(useQuietThreadShells).mockReturnValue([
      ...projects.flatMap((item, index) =>
        Array.from({ length: 6 }, (_, i) => threadShell(item.id, index * 6 + i)),
      ),
      settled(projects[1]!, 20),
      settled(project("gone"), 21),
    ]);
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: projects[0]!.environmentId, projectId: projects[0]!.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });
    const list = () => (
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    );
    await using screen = await render(list());
    await expect.element(screen.getByText("Thread 0")).toBeInTheDocument();
    const folder = screen.getByRole("button", { name: /first/i }).first();
    const rows = vi.mocked(SortableThreadRow);
    rows.mockClear();
    await userEvent.click(folder);
    await expect.element(screen.getByText("Thread 0")).not.toBeInTheDocument();
    expect(rows).not.toHaveBeenCalled();
    await userEvent.click(folder);
    await expect.element(screen.getByText("Thread 0")).toBeInTheDocument();
    expect(rows).toHaveBeenCalledTimes(6);

    // Projects folds as a whole, and a link to a session inside leaves it folded.
    const projectsHeading = screen.getByRole("button", { name: /^Projects/ });
    await userEvent.click(projectsHeading);
    await expect.element(folder).not.toBeInTheDocument();
    await expect.element(projectsHeading).toHaveAttribute("aria-expanded", "false");
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: scopeThreadRef(projects[1]!.environmentId, ThreadId.make("thread-7")),
    });
    await screen.rerender(list());
    await expect.element(projectsHeading).toHaveAttribute("aria-current", "true");
    await expect.element(projectsHeading).toHaveAttribute("aria-expanded", "false");
    await expect.element(screen.getByText("Thread 7")).not.toBeInTheDocument();
    await userEvent.click(projectsHeading);
    await expect.element(screen.getByText("Thread 7")).toBeVisible();

    // Its settled session is inside the project; one whose project is gone stays at the bottom.
    await expect.element(screen.getByText("Thread 20")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /^Settled/ }).first());
    await expect.element(screen.getByText("Thread 20")).toBeVisible();
    await expect.element(screen.getByTestId("sidebar-settled-shelf-toggle")).toBeVisible();
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      layoutMode: "vscode",
      sessionShelvesPlace: "bottom",
    });
    await screen.rerender(list());
    await expect.element(screen.getByText("Thread 20")).not.toBeInTheDocument();
  });

  it("opens a session with sections only by its arrow, wherever its row stands", async () => {
    using stack = new DisposableStack();
    const previous = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previous));
    stack.defer(() => localStorage.clear());
    stack.use(appStyles());
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, layoutMode: "vscode" });
    await loadVscodeLayout();
    const item = project("first");
    const tagged = (index: number, tag: string, waits = false) => {
      const shell = threadShell(item.id, index);
      return {
        ...shell,
        source: {
          ...shell.source,
          tags: [tag],
          ...(waits ? { pendingRequestKind: "user_input" as const } : {}),
        },
        ...(waits ? { hasPendingUserInput: true } : {}),
      } as EnvironmentThreadShell;
    };
    const threads = (waits: boolean) => [
      tagged(0, "section:area", waits),
      tagged(1, "section:area/Area leads"),
    ];
    const lead = scopeThreadRef(item.environmentId, ThreadId.make("thread-1"));
    vi.mocked(useProjects).mockReturnValue([item]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads(false));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: lead });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: item.environmentId, projectId: item.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });
    const list = (key: string) => (
      <SidebarProvider key={key}>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    );
    await using screen = await render(list("first"));
    const row = screen.getByRole("button", { name: /^Thread 0/ });
    // The chat on screen is inside: the closed session says so and stays closed.
    await expect.element(row).toHaveAccessibleName(/The open chat is in its sections/);
    await expect.element(screen.getByText("Thread 1")).not.toBeInTheDocument();
    expect(rowsIn(screen.container, LIGHT_BLUE)).toEqual(["local:thread-0"]);

    await screen.getByRole("button", { name: /^Show items/ }).click();
    await expect.element(screen.getByText("Thread 1")).toBeVisible();
    expect(rowsIn(screen.container, LIGHT_BLUE)).toEqual(["local:thread-1"]);
    const section = screen.getByRole("button", { name: /^Area leads/ });
    await section.click();
    await expect.element(screen.getByText("Thread 1")).not.toBeInTheDocument();
    expect(rowsIn(screen.container, LIGHT_BLUE)).toEqual([
      "local:thread-0:group:section:Area leads",
    ]);
    await section.click();
    await expect.element(screen.getByText("Thread 1")).toBeVisible();
    await expect.element(row).not.toHaveAccessibleName(/The open chat is in its sections/);

    for (const waits of [true, false]) {
      vi.mocked(useQuietThreadShells).mockReturnValue(threads(waits));
      await screen.rerender(list(`waits ${waits}`));
      await expect.element(screen.getByText("Thread 1")).toBeVisible();
    }
    await screen.getByRole("button", { name: /^Hide items/ }).click();
    vi.mocked(useQuietThreadShells).mockReturnValue(threads(true));
    await screen.rerender(list("closed and waits"));
    await expect.element(row).toBeVisible();
    await expect.element(screen.getByText("Thread 1")).not.toBeInTheDocument();
  });

  // regression: #33100 Cmd+J re-rendered every sidebar row, which took hundreds of ms with many threads
  it("does not re-render thread rows when a quick Mod shortcut opens and focuses the terminal", async () => {
    using stack = new DisposableStack();
    const activeProject = project("active");
    const threads = Array.from({ length: 5 }, (_, index) => threadShell(activeProject.id, index));
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    threads.unshift(threadShell(activeProject.id, 100));
    // A real wall-clock minute tick mid-test re-renders every row and reads as a leak.
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    const terminal = document.createElement("div");
    terminal.dataset.terminalOwner = "drawer";
    const terminalInput = document.createElement("textarea");
    terminal.append(terminalInput);
    document.body.append(terminal);
    stack.defer(() => terminal.remove());
    stack.defer(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, false));
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 4").first()).toBeInTheDocument();
    const rowRenders = () => vi.mocked(SortableThreadRow).mock.calls.length;

    using _timers = fakeTimers();
    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    const beforeShortcut = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, true));
    await act(() => terminalInput.focus());
    await userEvent.keyboard(`{/${modifier}}`);
    await act(() => terminalInput.blur());
    expect(
      rowRenders() - beforeShortcut,
      "thread rows re-rendered while opening the terminal with a quick Mod shortcut",
    ).toBe(0);

    const jumpLabelsSince = (start: number) =>
      vi
        .mocked(SortableThreadRow)
        .mock.calls.slice(start)
        .map(([props]) => props.jumpLabel)
        .filter((label) => label !== null);
    const beforeHold = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => vi.advanceTimersByTime(THREAD_JUMP_HINT_SHOW_DELAY_MS));
    expect(jumpLabelsSince(beforeHold), "holding Mod showed no jump hints").toHaveLength(2);
    expect(rowRenders() - beforeHold, "rows without a jump hint re-rendered").toBe(2);
    const beforeRelease = rowRenders();
    await userEvent.keyboard(`{/${modifier}}`);
    expect(rowRenders()).toBeGreaterThan(beforeRelease);
    expect(jumpLabelsSince(beforeRelease)).toEqual([]);
  });

  it("reuses the sorted Settled shelf while only an active thread changes", async () => {
    const activeProject = project("active");
    const active = threadShell(activeProject.id, 0);
    const settled = Array.from({ length: 40 }, (_, index) => ({
      ...threadShell(activeProject.id, index + 1),
      settledOverride: "settled" as const,
      settledAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    }));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([active, ...settled]);
    await using _restore = {
      [Symbol.asyncDispose]: async () => {
        vi.mocked(useNowMinute).mockReset();
        vi.mocked(useProjects).mockReset();
        vi.mocked(useQuietThreadShells).mockReset();
      },
    };
    const ui = () => (
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    );
    await using screen = await render(ui());
    await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();

    const sortsBefore = vi.mocked(sortSettledThreads).mock.calls.length;
    const readsBefore = vi.mocked(useQuietThreadShells).mock.calls.length;
    for (let tick = 1; tick <= 5; tick += 1) {
      vi.mocked(useQuietThreadShells).mockReturnValue([
        { ...active, runningSubagentCount: tick },
        ...settled,
      ]);
      await screen.rerender(ui());
    }
    expect(vi.mocked(useQuietThreadShells).mock.calls.length - readsBefore).toBeGreaterThan(4);
    expect(
      vi.mocked(sortSettledThreads).mock.calls.length - sortsBefore,
      "redundant settled sorts while only an active thread changed",
    ).toBe(0);

    const resettled = { ...settled[0]!, settledAt: "2026-01-02T00:00:00.000Z" };
    vi.mocked(useQuietThreadShells).mockReturnValue([active, resettled, ...settled.slice(1)]);
    await screen.rerender(ui());
    const resorts = vi.mocked(sortSettledThreads).mock.results.slice(sortsBefore);
    expect(resorts).toHaveLength(1);
    expect(resorts[0]?.value[0]).toBe(resettled);
  });

  it("virtualizes a large projects menu, isolates thread rows, and defers offscreen and flyby favicons", async () => {
    using stack = new DisposableStack();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());

    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarProjectSortOrder: "manual" });

    const previousScopeKeys = useUiStateStore.getState().sidebarProjectScopeKeys;
    useUiStateStore.getState().setSidebarProjectScopeKeys([]);
    stack.defer(() => useUiStateStore.getState().setSidebarProjectScopeKeys(previousScopeKeys));

    const projects = Array.from({ length: 120 }, (_, index) =>
      project(`project-${String(index).padStart(3, "0")}`),
    );
    const threads = Array.from({ length: 4 }, (_, index) => threadShell(projects[0]!.id, index));
    const routeThreadRef: ScopedThreadRef = {
      environmentId: projects[0]!.environmentId,
      threadId: threads[0]!.id,
    };

    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: projects[0]!.environmentId,
        projectId: projects[0]!.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    vi.mocked(projectFaviconUrlAtom).mockClear();
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useThreadRouteTarget).mockReset();
      vi.mocked(useHandleNewThread).mockReset();
    });

    await using screen = await render(
      <SidebarProvider>
        <div className="flex h-[640px] w-72 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 3").first()).toBeInTheDocument();

    const requestedMenuProjectCwds = () =>
      new Set(
        vi
          .mocked(projectFaviconUrlAtom)
          .mock.calls.map(([target]) => target.cwd)
          .filter((cwd) => cwd !== projects[0]!.workspaceRoot),
      );
    expect(requestedMenuProjectCwds().size).toBe(0);

    const rowRenders = () => vi.mocked(SortableThreadRow).mock.calls.length;
    const beforeOpen = rowRenders();
    await userEvent.click(screen.getByRole("combobox", { name: "Projects", exact: true }));
    const searchInput = page.getByPlaceholder("Search projects...");
    await expect.element(searchInput).toBeVisible();

    await vi.waitFor(() => {
      const items = document.querySelectorAll('[data-slot="combobox-item"]');
      expect(items.length).toBeGreaterThan(0);
      expect(items.length).toBeLessThan(35);
      expect(requestedMenuProjectCwds().size).toBeGreaterThan(0);
    });
    expect(rowRenders() - beforeOpen, "opening Projects menu re-rendered thread rows").toBe(0);

    const mountedOnOpen = document.querySelectorAll('[data-slot="combobox-item"]');
    expect(mountedOnOpen[0]?.getAttribute("aria-setsize")).toBe("122");
    expect(requestedMenuProjectCwds().size).toBeLessThan(mountedOnOpen.length);

    // Highlight an early option via keyboard before manually scrolling far away;
    // aria-activedescendant must keep resolving to that same mounted option.
    const searchInputEl = searchInput.element() as HTMLInputElement;
    await userEvent.keyboard("{ArrowDown}");
    let activeIdBeforeScroll = "";
    await vi.waitFor(() => {
      const activeId = searchInputEl.getAttribute("aria-activedescendant");
      expect(activeId).toBeTruthy();
      const activeOption = document.getElementById(activeId!);
      expect(activeOption?.textContent).toContain("project-000");
      activeIdBeforeScroll = activeId!;
    });

    // Jumping past middle rows settles on the destination without fetching skipped rows.
    const listRoot = document.querySelector<HTMLElement>('[data-slot="combobox-list"]')!;
    const scrollEl = Array.from(listRoot.querySelectorAll<HTMLElement>("*")).find(
      (element) => element.scrollHeight > element.clientHeight,
    )!;
    await act(() => {
      scrollEl.scrollTop = 960;
      scrollEl.dispatchEvent(new Event("scroll"));
      scrollEl.scrollTop = 2560;
      scrollEl.dispatchEvent(new Event("scroll"));
    });

    await vi.waitFor(() => {
      const hasDeepLoaded = Array.from(requestedMenuProjectCwds()).some((cwd) => {
        const match = /^\/projects\/project-(\d+)$/.exec(cwd);
        return match !== null && Number(match[1]) >= 65;
      });
      expect(hasDeepLoaded).toBe(true);
    });
    expect(requestedMenuProjectCwds().has("/projects/project-030")).toBe(false);
    expect(searchInputEl.getAttribute("aria-activedescendant")).toBe(activeIdBeforeScroll);
    const activeOptionAfterScroll = document.getElementById(activeIdBeforeScroll);
    expect(activeOptionAfterScroll).not.toBeNull();
    expect(activeOptionAfterScroll?.textContent).toContain("project-000");
    // Only the active row stays pinned offscreen; neighboring top rows still unmount.
    expect(
      Array.from(document.querySelectorAll('[data-slot="combobox-item"]')).some((item) =>
        item.textContent?.includes("project-002"),
      ),
    ).toBe(false);

    // Search stays isolated from thread rows, commits via Enter, and deep reopen skips row 0..5.
    const beforeSearch = rowRenders();
    await userEvent.type(searchInput, "project-095");
    await expect.element(page.getByText("project-095")).toBeVisible();
    expect(rowRenders() - beforeSearch, "searching projects re-rendered thread rows").toBe(0);
    await userEvent.keyboard("{Enter}");
    await expect.element(searchInput).not.toBeInTheDocument();
    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([
      "local:/projects/project-095",
    ]);

    vi.mocked(projectFaviconUrlAtom).mockClear();
    await userEvent.click(screen.getByRole("combobox", { name: "Projects: project-095" }));
    const reopenedSearch = page.getByPlaceholder("Search projects...");
    await expect.element(page.getByText("project-095")).toBeVisible();
    await vi.waitFor(() => expect(requestedMenuProjectCwds().size).toBeGreaterThan(0));
    expect(requestedMenuProjectCwds().has("/projects/project-002")).toBe(false);

    await userEvent.type(reopenedSearch, "project-001");
    await expect.element(page.getByText("project-001")).toBeVisible();
    await userEvent.clear(reopenedSearch);
    await expect.element(page.getByText("project-095")).toBeVisible();

    await userEvent.keyboard("{ArrowDown}{Shift>}{Enter}{/Shift}");
    await vi.waitFor(() =>
      expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([
        "local:/projects/project-095",
        "local:/projects/project-096",
      ]),
    );
    await expect.element(reopenedSearch).toBeVisible();
  });

  it("only re-renders affected thread rows when switching threads", async () => {
    // Keep visibility subscriptions fixed while counting route-driven renders.
    using _observer = stubGlobal("IntersectionObserver", undefined);
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });

    const activeProject = project("active");
    const threads = ["aa", "ba", "ca", "da"].map((activeOrderKey, index) => ({
      ...threadShell(activeProject.id, index),
      activeOrderKey,
    }));
    const keys = threads.map((thread) =>
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    );
    const settledThread = threads[1]!;
    const selection = useThreadSelectionStore.getState();
    selection.clearSelection();
    stack.defer(() => selection.clearSelection());
    stack.defer(() => ThreadUndo.invalidate("settle", keys[1]!));

    const settle = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReset();
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    vi.mocked(readThreadShell).mockImplementation((ref) =>
      ref.threadId === settledThread.id && settle.mock.calls.length > 0
        ? { ...settledThread, settledOverride: "settled", settledAt: settledThread.createdAt }
        : (threads.find((thread) => thread.id === ref.threadId) ?? null),
    );
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useServerConfigEnvironmentIds).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
      vi.mocked(readThreadShell).mockReset();
    });

    const root = createRootRoute({
      component: () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/" }),
        createRoute({ getParentRoute: () => root, path: "/$environmentId/$threadId" }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/local/thread-0"] }),
      disableGlobalCatchBoundary: true,
    });
    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await using screen = await render(
      <I18nProvider>
        <RouterProvider router={router} />
      </I18nProvider>,
      {
        // The sidebar needs real route params for each navigation.
        router: false,
      },
    );
    const row = (index: number) =>
      page.elementLocator(screen.container.querySelector(`[data-sidebar-row="${keys[index]}"]`)!);
    const unaffectedRowRenders = () =>
      vi.mocked(useThreadRunningTerminalIds).mock.calls.filter(([ref]) => {
        return ref.threadId === threads[2]!.id || ref.threadId === threads[3]!.id;
      }).length;
    await expect.element(row(0)).toHaveAttribute("aria-current", "page");
    const beforeSwitch = unaffectedRowRenders();
    expect(beforeSwitch).toBeGreaterThan(0);

    await userEvent.click(screen.getByText("Thread 1", { exact: true }));
    await expect.element(row(1)).toHaveAttribute("aria-current", "page");
    expect(unaffectedRowRenders() - beforeSwitch, "unaffected row renders").toBe(0);

    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    await userEvent.click(screen.getByText("Thread 3", { exact: true }), { modifiers: [modifier] });
    expect(useThreadSelectionStore.getState().selectedThreadKeys).toEqual(
      new Set([keys[1], keys[3]]),
    );
    expect(router.state.location.pathname).toBe("/local/thread-1");

    await act(() => selection.clearSelection());
    await userEvent.click(row(1).getByRole("button", { name: "Settle thread", exact: true }));
    expect(settle).toHaveBeenCalledExactlyOnceWith({
      environmentId: settledThread.environmentId,
      input: { threadId: settledThread.id },
    });
    await expect.element(row(2)).toHaveAttribute("aria-current", "page");
  });

  it("only re-renders the search results whose highlight changes", async () => {
    // Keep visibility subscriptions fixed while counting highlight-driven renders.
    using _observer = stubGlobal("IntersectionObserver", undefined);
    using stack = new DisposableStack();
    const activeProject = project("active");
    const threads = Array.from({ length: 6 }, (_, index) => threadShell(activeProject.id, index));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    using _timers = fakeTimers();
    const search = screen.getByRole("combobox", { name: "Search threads" });
    await userEvent.fill(search, "Threa");
    const results = screen
      .getByRole("listbox", { name: "Thread search results" })
      .getByRole("option");
    await expect.element(results).toHaveLength(6);
    await expect.element(results.nth(0)).toHaveAttribute("aria-selected", "true");
    // The message search debounce renders the sidebar once; polling assertions advance fake
    // timers, so finish it before counting.
    vi.advanceTimersByTime(1_000);
    const untouched = new Set(threads.slice(4).map((thread) => thread.id));
    const rendersOfUntouched = () =>
      vi
        .mocked(useThreadRunningTerminalIds)
        .mock.calls.filter(([ref]) => ref.threadId !== null && untouched.has(ref.threadId)).length;

    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(results.nth(1)).toHaveAttribute("aria-selected", "true");
    // The first move renders the sidebar once, to lock the message order.
    vi.mocked(useQuietThreadShells).mockClear();
    await userEvent.hover(results.nth(2));
    await expect.element(results.nth(2)).toHaveAttribute("aria-selected", "true");
    expect(
      rendersOfUntouched(),
      "redundant search result renders while the highlight moved between other rows",
    ).toBe(0);

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(results.nth(3)).toHaveAttribute("aria-selected", "true");
    expect(useQuietThreadShells, "sidebar renders while the highlight moved").toHaveBeenCalledTimes(
      0,
    );

    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await userEvent.fill(search, "Thread");
    await expect.element(results.nth(0)).toHaveAttribute("aria-selected", "true");
    expect(rendersOfUntouched(), "redundant search result renders while typing").toBe(0);
  });
});

describe("sidebar settle sweep", () => {
  // regression: #53960 dragging off the Settle button into the chat pane settled every row the cursor's y crossed
  it("settles nothing when the press is released outside the sidebar", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });

    const activeProject = project("active");
    const threads = ["aa", "ba", "ca", "da"].map((activeOrderKey, index) => ({
      ...threadShell(activeProject.id, index),
      activeOrderKey,
    }));
    const keys = threads.map((thread) =>
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    );
    stack.defer(() => {
      for (const key of keys) ThreadUndo.invalidate("settle", key);
    });
    const settle = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    stack.defer(() => {
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useServerConfigEnvironmentIds).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/" },
    );
    const rowAt = (index: number) =>
      screen.container.querySelector<HTMLElement>(`[data-sidebar-row="${keys[index]}"]`)!;
    await expect.element(page.elementLocator(rowAt(3))).toBeInTheDocument();
    const button = rowAt(0).querySelector<HTMLElement>('button[aria-label="Settle thread"]')!;
    const start = button.getBoundingClientRect();
    const outsideX = rowAt(0).getBoundingClientRect().right + 400;
    const pointer = (type: string, x: number, y: number, buttons: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        pointerId: 1,
        button: 0,
        buttons,
        clientX: x,
        clientY: y,
      });

    await act(() => {
      button.dispatchEvent(pointer("pointerdown", start.x + 4, start.y + 4, 1));
      document.dispatchEvent(pointer("pointermove", outsideX, start.y + 4, 1));
      const below = rowAt(2).getBoundingClientRect();
      document.dispatchEvent(pointer("pointermove", outsideX, below.y + 10, 1));
      document.dispatchEvent(pointer("pointerup", outsideX, below.y + 10, 0));
    });

    expect(settle).not.toHaveBeenCalled();
  });
});

describe("sidebar thread click", () => {
  // regression: #40715 macOS counts quick clicks on different rows, so the next row got detail 2 and was ignored
  it("opens another thread when the click arrives with a double-click count", async () => {
    const activeProject = project("active");
    const threads = [threadShell(activeProject.id, 0), threadShell(activeProject.id, 1)];
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/local/thread-0" },
    );
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);

    const openRow = screen.getByText("Thread 0").first().element();
    await act(() => {
      openRow.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }),
      );
    });
    expect(navigate).not.toHaveBeenCalled();

    const row = screen.getByText("Thread 1").first().element();
    await act(() => {
      row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
    });

    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ threadId: "thread-1" }) }),
    );
  });
});

describe("sidebar settled pagination", () => {
  it("retries a failed page without revealing another one", async () => {
    // Threads below `loaded` are listed; a page past them fails while `failing` is set.
    let loaded = 0;
    let failing = false;
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => {
      const [, setVersion] = useState(0);
      if (!failing) loaded = Math.max(loaded, input.visibleCount);
      return {
        ...originalShelf(input),
        isListed: (thread) => Number(thread.id.split("-")[1]) < loaded,
        failed: input.visibleCount > loaded,
        retry: () => {
          if (input.visibleCount <= loaded) return;
          failing = false;
          setVersion((version) => version + 1);
        },
      };
    });
    const activeProject = project("active");
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${String(index).padStart(2, "0")}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    const settledRows = () =>
      screen.container.querySelectorAll(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      ).length;
    const retryButton = screen.getByRole("button", {
      name: "Could not load older threads. Retry",
      exact: true,
    });
    const moreButton = screen.getByRole("button", { name: /^Show \d+ more$/ });

    await expect.element(moreButton).toBeInTheDocument();
    expect(settledRows()).toBe(10);

    failing = true;
    await act(() => (moreButton.element() as HTMLButtonElement).click());
    await expect.element(retryButton).toBeInTheDocument();
    expect(settledRows()).toBe(10);
    await act(() => (retryButton.element() as HTMLButtonElement).click());
    await expect.element(moreButton).toBeInTheDocument();
    expect(settledRows()).toBe(35);
  });

  // regression: #55393 one offline environment's failed page blocked revealing rows other environments already loaded
  it("reveals loaded rows while another environment's page has failed", async () => {
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => ({
      ...originalShelf(input),
      isListed: () => true,
      failed: true,
      retry: () => {},
    }));
    const activeProject = project("active");
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${String(index).padStart(2, "0")}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    const settledRows = () =>
      screen.container.querySelectorAll(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      ).length;
    const more = () =>
      screen.container.querySelector<HTMLButtonElement>('[data-sidebar-row="settled:more"]')!;
    await expect.poll(() => more()).not.toBeNull();
    expect(settledRows()).toBe(10);

    await act(() => more().click());

    await expect.poll(settledRows).toBe(35);
  });
});

describe("sidebar settled placement", () => {
  // regression: #57384 a settled thread showed in Active while its environment's config was missing
  it("keeps a settled thread in Settled while its environment's config has not loaded", async () => {
    const activeProject = project("active");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make("settled-thread"),
        title: "Settled thread",
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set());
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = () =>
      screen.container.querySelector<HTMLElement>('[data-sidebar-row="shelf:settled"]');
    await expect.poll(shelf).not.toBeNull();
    if (shelf()!.getAttribute("aria-expanded") === "false") await act(() => shelf()!.click());

    await expect
      .poll(
        () =>
          screen.container.querySelectorAll(
            '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
          ).length,
      )
      .toBe(1);
  });

  // regression: #61399 Settled rows drew the project icon after the layout hid it
  it("hides the project icon on a settled row when the layout hides it", async () => {
    const previousSettings = getClientSettings();
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      sidebarRowLayout: { hidden: ["projectIcon"] },
    });
    const activeProject = project("active");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make("settled-thread"),
        title: "Settled thread",
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    ]);
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await using _restore = {
      [Symbol.asyncDispose]: async () => __setClientSettingsForTests(previousSettings),
    };
    const shelf = () =>
      screen.container.querySelector<HTMLElement>('[data-sidebar-row="shelf:settled"]');
    await expect.poll(shelf).not.toBeNull();
    if (shelf()!.getAttribute("aria-expanded") === "false") await act(() => shelf()!.click());
    const settledRow = () =>
      screen.container.querySelector<HTMLElement>(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      );
    await expect.poll(settledRow).not.toBeNull();

    expect(settledRow()!.querySelector('[data-slot="project-monogram"]')).toBeNull();
  });
});

async function useDesktopViewport() {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

/** Elements that poke out of the card, which would paint over the card next to it. */
function overflowingParts(card: HTMLElement) {
  const box = card.getBoundingClientRect();
  return [...card.querySelectorAll<HTMLElement>("*")].flatMap((node) => {
    const rect = node.getBoundingClientRect();
    const past = Math.max(
      rect.right - box.right,
      box.left - rect.left,
      rect.bottom - box.bottom,
      box.top - rect.top,
    );
    return rect.width > 0 && rect.height > 0 && past > 0.5
      ? [`${Math.round(past)}px ${node.outerHTML.slice(0, 60)}`]
      : [];
  });
}

describe("sidebar thread card layout", () => {
  const states = ["plain", "long", "linked", "working", "pinned"] as const;
  const RUNNING_TERMINALS = ["term-1"];
  // Heights per thread state, in the order above, including the li's py-0.5.
  it.each([
    { name: "default", layout: {}, heights: [82, 82, 82, 82, 82] },
    // Heights are measured back at the 16px default, so the card must scale with its contents.
    {
      name: "default, 20px interface font",
      layout: {},
      fontSize: 20,
      heights: [82, 82, 82, 82, 82],
    },
    {
      name: "everything on one line",
      layout: {
        top: [
          "projectIcon",
          "projectName",
          "title",
          "branch",
          "terminals",
          "pullRequest",
          "issues",
          "agents",
          "spacer",
          "time",
        ],
        middle: [],
        bottom: [],
        hidden: ["environment"],
      },
      heights: [40, 40, 40, 40, 40],
    },
    {
      name: "fixed height",
      layout: {
        top: ["projectIcon", "projectName", "spacer"],
        middle: ["title"],
        bottom: ["branch", "spacer", "agents"],
        // An older layout that kept only one line still means a fixed height.
        keep: ["bottom"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // A kept line with nothing on it still folds.
      name: "fixed height, title on top, empty middle",
      layout: {
        top: ["projectIcon", "title", "time"],
        middle: [],
        bottom: ["branch", "spacer", "pullRequest", "agents"],
        hidden: ["projectName", "terminals", "issues"],
        keep: ["middle", "bottom"],
      },
      heights: [58, 58, 58, 58, 58],
    },
    {
      name: "fixed height with only the title",
      layout: {
        top: [],
        middle: ["title"],
        bottom: [],
        hidden: [
          "projectIcon",
          "projectName",
          "branch",
          "agents",
          "environment",
          "terminals",
          "subagents",
          "pullRequest",
          "issues",
        ],
        keep: ["middle", "bottom"],
      },
      heights: [64, 64, 64, 64, 64],
    },
    {
      name: "fixed height with only agents under the title",
      layout: {
        top: ["projectIcon", "projectName"],
        middle: ["title"],
        bottom: ["spacer", "agents"],
        hidden: ["branch", "terminals", "pullRequest", "issues", "time"],
        keep: ["middle", "bottom"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // The time keeps a sparse card's last line, so that line never folds.
      name: "time on the bottom line",
      layout: {
        top: ["projectIcon", "projectName"],
        middle: ["title"],
        bottom: ["branch", "spacer", "time"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // Under Fit, only the long title takes a second line; the hint stays at one line.
      name: "title wrapping onto two lines",
      layout: { middle: ["title:wrap"] },
      heights: [82, 102, 82, 82, 82],
      reserved: [82, 82, 82, 82, 82],
    },
    {
      // Same height reserves the second line on every card.
      name: "title wrapping, same height",
      layout: { middle: ["title:wrap"], keep: ["middle", "bottom"] },
      heights: [102, 102, 102, 102, 102],
    },
    {
      // On the top line hover controls narrow the title, so it reserves both lines to not jump.
      name: "title wrapping on the top line",
      layout: {
        top: ["projectIcon", "title:wrap", "time"],
        middle: [],
        bottom: ["environment:wide", "spacer", "pullRequest", "agents"],
        hidden: ["projectName"],
      },
      heights: [78, 78, 78, 78, 78],
    },
    {
      // With the time hidden, a status still shows, at the end of the top line.
      name: "time hidden",
      layout: {
        top: ["projectIcon", "projectName", "spacer"],
        middle: ["title"],
        bottom: ["branch", "spacer", "terminals", "pullRequest", "issues", "agents"],
        hidden: ["time"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // A time that ends the top line sits in the status slot, even after agents fold into it.
      name: "title on top, agents folding into its line",
      layout: {
        top: ["projectIcon", "title", "time"],
        middle: [],
        bottom: ["branch", "agents"],
        hidden: ["projectName", "terminals", "pullRequest", "issues", "environment"],
      },
      heights: [40, 58, 58, 58, 58],
    },
    {
      name: "compact forms",
      layout: {
        top: ["projectIcon", "projectName", "branch:compact", "spacer", "time"],
        middle: ["title", "environment:compact"],
        bottom: ["terminals", "pullRequest", "issues", "spacer", "agents"],
      },
      heights: [64, 64, 82, 64, 64],
    },
    {
      name: "empty middle, title on the bottom line",
      layout: {
        top: ["projectIcon", "projectName", "spacer", "time"],
        middle: [],
        bottom: ["title", "branch", "pullRequest", "issues", "agents"],
      },
      heights: [62, 62, 62, 62, 62],
    },
    // Threads on two machines show the environment; the long thread lives on the second one.
    {
      name: "two environments, wide environment on the bottom line",
      layout: {
        top: ["projectIcon", "projectName", "spacer", "time"],
        middle: ["title"],
        bottom: ["environment:wide", "branch", "spacer", "pullRequest", "issues", "agents"],
      },
      heights: [82, 82, 82, 82, 82],
      environments: 2,
    },
    {
      name: "two environments, wide environment crowding the title's line",
      layout: {
        top: ["projectIcon", "title", "environment:wide", "spacer", "time"],
        middle: [],
        bottom: ["branch", "spacer", "pullRequest", "agents"],
      },
      heights: [40, 58, 58, 58, 58],
      environments: 2,
    },
  ])("$name: every card fits the height it reserves", async (row) => {
    const { layout, heights } = row;
    const environments = "environments" in row ? row.environments : 1;
    const scale = ("fontSize" in row ? row.fontSize : 16) / 16;
    await using _viewport = await useDesktopViewport();
    using stack = new DisposableStack();
    const root = document.documentElement;
    const previousFontSize = root.style.fontSize;
    root.style.fontSize = `${16 * scale}px`;
    stack.defer(() => {
      root.style.fontSize = previousFontSize;
    });
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarRowLayout: layout });
    const shortProject = project("web");
    const longName = "a-project-name-long-enough-to-crowd-any-line-it-is-placed-on";
    const remoteId = EnvironmentId.make("remote");
    const remoteLabel = "Studio Mac mini in the back office";
    const longProject = {
      ...project("long"),
      title: longName,
      ...(environments === 2 && { environmentId: remoteId }),
    };
    const environmentId = shortProject.environmentId;
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId, label: "This Mac" },
      ...(environments === 2 ? [{ environmentId: remoteId, label: remoteLabel }] : []),
    ]);
    stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
    const thread = (state: (typeof states)[number]) =>
      makeThreadFixture({
        environmentId: state === "long" ? longProject.environmentId : environmentId,
        id: ThreadId.make(`thread-${state}`),
        projectId: state === "long" ? longProject.id : shortProject.id,
        title:
          state === "long"
            ? "A thread title long enough that it can never fit on one sidebar line at all"
            : `Thread ${state}`,
        branch:
          state === "long"
            ? "feature/a-branch-name-long-enough-to-crowd-the-line-it-sits-on-too"
            : state === "plain"
              ? null
              : "fix/login",
        pinnedAt: state === "pinned" ? "2026-01-01T00:00:00.000Z" : null,
        ...(state === "working" && {
          runtime: {
            status: "running" as const,
            activeRunId: null,
            providerInstanceId: ProviderInstanceId.make("codex"),
            providerName: "Codex",
            lastError: null,
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        }),
        ...(state === "linked" && {
          pullRequests: [
            {
              host: "github.com",
              repository: "pingdotgg/t3code",
              number: 4242,
              url: "https://github.com/pingdotgg/t3code/pull/4242",
              source: "manual" as const,
              linkedAt: "2026-01-01T00:00:00.000Z",
              snapshot: null,
              stack: null,
            },
          ],
          issues: [
            {
              tracker: IssueTrackerKind.make("linear"),
              host: "linear.app",
              scope: "example",
              key: "ABCDE-1234",
              projectId: shortProject.id,
              url: "https://linear.app/example/issue/ABCDE-1234",
              source: "manual" as const,
              linkedAt: "2026-01-01T00:00:00.000Z",
              displayKey: "ABCDE-1234",
              title: "Login redirect loops",
            },
          ],
        }),
      });
    vi.mocked(useThreadRunningTerminalIds).mockImplementation(({ threadId }) =>
      threadId === ThreadId.make("thread-linked") ? RUNNING_TERMINALS : [],
    );
    stack.defer(() => vi.mocked(useThreadRunningTerminalIds).mockRestore());
    // A server config is what lets rows show linked pull requests and issues.
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([environmentId, remoteId]));
    vi.mocked(useProjects).mockReturnValue([shortProject, longProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(states.map(thread));
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId, projectId: shortProject.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });
    await using screen = await render(
      <SidebarProvider>
        {/* The app sidebar's width, so crowded lines have to fit it. */}
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );
    const working = screen.getByRole("button", { name: "Working 1" });
    if (working.element().getAttribute("aria-expanded") !== "true") await userEvent.click(working);
    for (const state of states) {
      await expect.element(screen.getByText(thread(state).title).first()).toBeVisible();
    }
    if (!("hidden" in layout && layout.hidden.includes("pullRequest"))) {
      await expect.element(screen.getByRole("link", { name: /PR #4242/ })).toBeInTheDocument();
    }
    for (const [index, state] of states.entries()) {
      const item = screen.container.querySelector<HTMLElement>(
        `[data-thread-item$="thread-${state}"]`,
      )!;
      const card = item.querySelector<HTMLElement>("[data-testid=sidebar-row-card] > div")!;
      const reserved =
        Number.parseFloat(getComputedStyle(item).containIntrinsicSize.replace("auto ", "")) / scale;
      expect(Math.round(item.getBoundingClientRect().height / scale), state).toBe(heights[index]);
      expect(reserved + 4, `${state} reserved`).toBe(
        ("reserved" in row ? row.reserved : heights)[index],
      );
      expect(overflowingParts(card), state).toEqual([]);
      const issueKey = card.querySelector<HTMLElement>(
        '[aria-label^="Issue ABCDE-1234"] span > span',
      );
      if (issueKey) {
        const button = issueKey.closest("button")!;
        const siblings = [...button.parentElement!.children].filter((child) => child !== button);
        // Past its old 64px cap (78px with the icon) the key takes only room the line's other
        // text leaves over.
        const grown = button.getBoundingClientRect().width / scale - 78;
        const clippedText = siblings.filter(
          (child) =>
            child.classList.contains("basis-0") &&
            [child, ...child.querySelectorAll("*")].some(
              (node) => node.scrollWidth > node.clientWidth,
            ),
        );
        if (clippedText.length > 0)
          expect(grown, `${state}: issue key took a label's room`).toBeLessThan(1.5);
        // And it is clipped only when it got at least the spacers' share of that room.
        if (issueKey.scrollWidth > issueKey.clientWidth) {
          const freeRoom = siblings
            .filter((child) => child.classList.contains("flex-1"))
            .reduce((sum, child) => sum + child.getBoundingClientRect().width / scale, 0);
          expect(freeRoom, `${state}: issue key clipped beside free room`).toBeLessThanOrEqual(
            Math.max(grown, 0) + 1,
          );
        }
      }
      if ("top" in layout && layout.top.at(-1) === "time") {
        const inlineTime = card.querySelector(":scope > div:first-child > .tabular-nums");
        expect(inlineTime, `${state}: time outside the status slot`).toBeNull();
      }
      if (state === "working") {
        // The status takes the time's place: on its line, or the top line when the time is hidden.
        const timeLine =
          (["middle", "bottom"] as const).find(
            (line) =>
              line in layout && (layout as Record<string, string[]>)[line]!.includes("time"),
          ) ?? "top";
        const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        let working: Node | null = null;
        while (working === null && walker.nextNode()) {
          if (walker.currentNode.textContent === "Working") working = walker.currentNode;
        }
        const lines = [...card.children];
        const statusLine = lines.findIndex((line) => line.contains(working));
        expect(statusLine, "working: line holding the status").toBe(
          timeLine === "top" ? 0 : timeLine === "bottom" ? lines.length - 1 : 1,
        );
      }
      // The environment shows wherever the layout places it, as on main, even with one machine.
      const resolved = resolveSidebarRowLayout(layout);
      const placesEnvironment = (["top", "middle", "bottom"] as const).some((line) =>
        resolved[line].some((token) => token.id === "environment"),
      );
      const environmentLabel = state === "long" && environments === 2 ? remoteLabel : "This Mac";
      const showsEnvironment =
        card.querySelector(`[aria-label="${environmentLabel}"]`) !== null ||
        card.textContent?.includes(environmentLabel) === true;
      expect(showsEnvironment, `${state}: environment shown`).toBe(placesEnvironment);
      const title = screen.getByText(thread(state).title, { exact: true }).first().element();
      expect(title.getBoundingClientRect().width, state).toBeGreaterThan(0);
      // Hover swaps the status label for the row's controls.
      await userEvent.hover(card);
      expect(overflowingParts(card), `${state} hovered`).toEqual([]);
    }
  });

  it("shows the running subagents badge on a Working thread with no pending background tasks", async () => {
    await using _viewport = await useDesktopViewport();
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    const proj = project("t3code");
    const workingWithSubagents = makeThreadFixture({
      environmentId: proj.environmentId,
      id: ThreadId.make("thread-working-subagents"),
      projectId: proj.id,
      title: "J: Three-Tier Telemetry Privacy Audit",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-active"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-06-20T00:05:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-active"),
        status: "running",
        requestedAt: "2026-06-20T00:00:00.000Z",
        startedAt: "2026-06-20T00:00:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      pendingBackgroundTasks: [],
      runningSubagentCount: 4,
    });
    const workingWithoutSubagents = makeThreadFixture({
      environmentId: proj.environmentId,
      id: ThreadId.make("thread-working-solo"),
      projectId: proj.id,
      title: "Solo working thread",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-solo"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-06-20T00:05:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-solo"),
        status: "running",
        requestedAt: "2026-06-20T00:00:00.000Z",
        startedAt: "2026-06-20T00:00:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      pendingBackgroundTasks: [],
    });

    vi.mocked(useProjects).mockReturnValue([proj]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      workingWithSubagents,
      workingWithoutSubagents,
    ]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: proj.environmentId, projectId: proj.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    await using screen = await render(
      <SidebarProvider>
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );

    const workingToggle = screen.getByRole("button", { name: /^Working\s*2$/ });
    if (workingToggle.element().getAttribute("aria-expanded") !== "true") {
      await userEvent.click(workingToggle);
    }

    await expect.element(screen.getByText(workingWithSubagents.title)).toBeVisible();
    await expect.element(screen.getByText(workingWithoutSubagents.title)).toBeVisible();

    const withBadgeRow = screen.container.querySelector<HTMLElement>(
      '[data-thread-item$="thread-working-subagents"]',
    )!;
    const withoutBadgeRow = screen.container.querySelector<HTMLElement>(
      '[data-thread-item$="thread-working-solo"]',
    )!;

    const badge = withBadgeRow.querySelector('[role="img"][aria-label="4 subagents running"]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("4");
    expect(withoutBadgeRow.querySelector('[role="img"][aria-label*="subagent"]')).toBeNull();
  });
});

describe("sidebar thread group collapse", () => {
  // regression: #51884 toggling a group in Snoozed collapsed the same group in Active above it
  it("expands a group in Snoozed without collapsing it in Active", async () => {
    using stack = new DisposableStack();
    for (const key of ["t3code:sidebar:collapsed-groups", "t3code:sidebar:snoozed-expanded"]) {
      const previous = window.localStorage.getItem(key);
      stack.defer(() =>
        previous === null
          ? window.localStorage.removeItem(key)
          : window.localStorage.setItem(key, previous),
      );
    }
    window.localStorage.removeItem("t3code:sidebar:collapsed-groups");
    window.localStorage.setItem("t3code:sidebar:snoozed-expanded", "true");

    const proj = project("t3code");
    const group = { id: "shared-group", name: "Shared Group" };
    const thread = (id: string, snoozed: boolean) =>
      makeThreadFixture({
        environmentId: proj.environmentId,
        id: ThreadId.make(id),
        projectId: proj.id,
        title: id,
        group,
        ...(snoozed
          ? { snoozedAt: "2026-01-01T00:00:00.000Z", snoozedUntil: "2099-01-01T00:00:00.000Z" }
          : {}),
      });

    vi.mocked(useProjects).mockReturnValue([proj]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      thread("active-1", false),
      thread("active-2", false),
      thread("snoozed-1", true),
      thread("snoozed-2", true),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([proj.environmentId]));
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: proj.environmentId, projectId: proj.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    await using screen = await render(
      <SidebarProvider>
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );

    const heading = (section: string) =>
      screen.container.querySelector<HTMLButtonElement>(
        `button[data-sidebar-row="group:${section}:shared-group"]`,
      )!;
    await expect.element(heading("snoozed")).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(heading("snoozed"));
    await expect.element(heading("snoozed")).toHaveAttribute("aria-expanded", "true");
    expect(heading("active").getAttribute("aria-expanded")).toBe("true");
  });
});

describe("session groups in the VS Code-like layout", () => {
  const PINNED = "2026-01-01T00:00:00.000Z";
  const shop = { id: "shop", name: "Shop launch" };
  const [store, paper] = [project("online-store"), project("paper")];
  const session = (id: string, where: Project, more: Partial<EnvironmentThreadShell> = {}) =>
    makeThreadFixture({
      environmentId: where.environmentId,
      id: ThreadId.make(id),
      projectId: where.id,
      title: id,
      ...more,
    });
  const sessions = (pinned: readonly string[]) =>
    [
      session("Checkout", store, { group: shop }),
      session("Cart", store, { group: shop }),
      session("Start page", paper, { group: shop }),
      session("Test run", store),
      session("First figure", paper, { pinnedAt: PINNED, pinOrderKey: "h" }),
    ].map((thread, index) => ({
      ...thread,
      latestUserMessageAt: `2025-12-0${9 - index}T00:00:00.000Z`,
      ...(pinned.includes(thread.id) && { pinnedAt: PINNED, pinOrderKey: "m" }),
    }));
  const show = (threads: EnvironmentThreadShell[]) => {
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(readVisibleThreadShells).mockReturnValue(threads);
    vi.mocked(readThreadShells).mockReturnValue(threads);
    vi.mocked(readThreadShell).mockImplementation(
      (ref) => threads.find((thread) => thread.id === ref.threadId) ?? null,
    );
  };
  async function groupList(threads: EnvironmentThreadShell[]) {
    const stack = new DisposableStack();
    const previous = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previous));
    stack.defer(() => localStorage.clear());
    stack.defer(() => appAtomRegistry.set(copyAtom, EMPTY_COPY));
    localStorage.setItem("t3code:sidebar:collapsed-groups", JSON.stringify([shop.id]));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      layoutMode: "vscode",
      confirmThreadUnpin: true,
      sidebarWorkingShelfEnabled: false,
    });
    await loadVscodeLayout();
    vi.mocked(useProjects).mockReturnValue([store, paper]);
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([store.environmentId]));
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: store.environmentId, projectId: store.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });
    stack.defer(() => {
      vi.mocked(useProjects).mockReset();
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useThreadRouteTarget).mockReset();
      vi.mocked(useServerConfigEnvironmentIds).mockReset();
      vi.mocked(useConnectedEnvironmentIds).mockReset();
      vi.mocked(useEnvironmentsWithScope).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(readEnvironmentScope).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(readVisibleThreadShells).mockReset();
      vi.mocked(readThreadShells).mockReset();
      vi.mocked(readThreadShell).mockReset();
    });
    show(threads);
    return stack;
  }
  const newList = () => (
    <RegistryContext value={appAtomRegistry}>
      <SharedTooltipProvider>
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      </SharedTooltipProvider>
    </RegistryContext>
  );
  const list = newList();
  /** Every heading and session of the list, from top to bottom. */
  const rows = (container: HTMLElement) =>
    [...container.querySelectorAll<HTMLElement>("[data-sidebar-row]")].map(
      (row) =>
        /First figure|Test run|Checkout|Cart|Start page|Shop launch|^\D+ ?\d/.exec(
          row.textContent,
        )?.[0],
    );

  it("lists a group's sessions only below its row, in Groups or as one entry of Pinned", async () => {
    using _setup = await groupList(sessions([]));
    await using screen = await render(list);
    const group = screen.getByRole("button", { name: /^Shop launch/ });
    await expect.element(group).toHaveAttribute("aria-expanded", "false");
    const projects = ["Projects1", "OSonline-store1", "Test run"];
    expect(rows(screen.container)).toEqual([
      "Pinned1",
      "First figure",
      "Groups1",
      "Shop launch",
      ...projects,
    ]);

    await group.click();
    await expect.element(screen.getByText("Start page")).toBeVisible();
    const opened = ["Shop launch", "Checkout", "Cart", "Start page"];
    expect(rows(screen.container)).toEqual([
      "Pinned1",
      "First figure",
      "Groups1",
      ...opened,
      ...projects,
    ]);

    show(sessions(["Checkout"]));
    keepPin("m");
    await screen.rerender(<div>{list}</div>);
    await expect.element(group).toBeVisible();
    expect(rows(screen.container)).toEqual(["Pinned2", "First figure", ...opened, ...projects]);

    keepPin(null);
    show(
      sessions([]).map((thread) =>
        thread.id === "Cart" ? { ...thread, hasPendingUserInput: true } : thread,
      ),
    );
    await screen.rerender(list);
    await expect.element(group).toHaveAccessibleName(/3 sessions/);
    expect(rows(screen.container)).toEqual([
      "Needs attention1",
      "Cart",
      "Pinned1",
      "First figure",
      "Groups1",
      "Shop launch",
      "Checkout",
      "Start page",
      ...projects,
    ]);
  });

  it("has one button per section, which closes everything while something is open and opens it else", async () => {
    using _setup = await groupList(
      sessions([]).map((thread) =>
        thread.id === "First figure"
          ? { ...thread, source: { ...thread.source, todoProgress: { done: 1, total: 2 } } }
          : thread,
      ),
    );
    await using screen = await render(list);
    const row = (name: RegExp) => screen.getByRole("button", { name });
    const group = row(/^Shop launch/);
    const button = (name: string) => screen.getByRole("button", { name, exact: true });
    const isOnly = async (shown: string, other: string) => {
      await expect.element(button(shown)).toBeVisible();
      await expect.element(button(other)).not.toBeInTheDocument();
    };
    await isOnly("Expand all groups", "Collapse all groups");
    await button("Expand all groups").click();
    await expect.element(group).toHaveAttribute("aria-expanded", "true");
    await isOnly("Collapse all groups", "Expand all groups");

    // Each button goes by its own section.
    await isOnly("Expand all pinned", "Collapse all pinned");
    await button("Expand all pinned").click();
    await isOnly("Collapse all pinned", "Expand all pinned");
    await button("Collapse all pinned").click();
    await isOnly("Expand all pinned", "Collapse all pinned");
    await expect.element(group).toHaveAttribute("aria-expanded", "true");

    // Closed by hand, it opens again.
    await group.click();
    await isOnly("Expand all groups", "Collapse all groups");

    await isOnly("Collapse all", "Expand all");
    await button("Collapse all").click();
    await isOnly("Expand all", "Collapse all");
    await button("Expand all").click();
    await isOnly("Collapse all", "Expand all");
    await expect.element(group).toHaveAttribute("aria-expanded", "true");

    // A folded section shows nothing open, and opens too.
    await row(/^Groups/).click();
    await isOnly("Expand all groups", "Collapse all groups");
    await button("Expand all groups").click();
    await expect.element(group).toHaveAttribute("aria-expanded", "true");
  });

  const open = (id: string | null) =>
    vi
      .mocked(useThreadRouteTarget)
      .mockReturnValue(
        id === null
          ? null
          : { kind: "server", threadRef: scopeThreadRef(store.environmentId, ThreadId.make(id)) },
      );

  it("makes the open session strong blue by a click on its row, until a click elsewhere", async () => {
    using stack = new DisposableStack();
    stack.use(await groupList(sessions([])));
    stack.use(appStyles());
    open("Test run");
    const view = () => (
      <div className="w-80">
        {newList()}
        <button type="button">Elsewhere</button>
        <textarea aria-label="Message" />
      </div>
    );
    await using screen = await render(view());
    const row = screen.getByRole("button", { name: /^Test run/ });
    const isStrong = () =>
      vi.waitFor(() => expect(rowsIn(screen.container, STRONG_BLUE)).toEqual(["local:Test run"]));
    const isLight = () =>
      vi.waitFor(() => {
        expect(rowsIn(screen.container, LIGHT_BLUE)).toEqual(["local:Test run"]);
        expect(rowsIn(screen.container, STRONG_BLUE)).toEqual([]);
      });
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    await expect.element(row).toBeVisible();
    await isLight();

    await row.click();
    await isStrong();
    // Neither the focus in the message box nor the menu of a row is a click elsewhere.
    (screen.getByRole("textbox", { name: "Message" }).element() as HTMLElement).focus();
    await userEvent.keyboard("Hello");
    await row.click({ button: "right" });
    await expect.element(page.getByRole("menu").first()).toBeVisible();
    await isStrong();
    await userEvent.keyboard("{Escape}");
    // The menu can cover the row before the button is released, which then ends over both.
    document.body.dispatchEvent(
      new PointerEvent("auxclick", { bubbles: true, button: 2, detail: 1 }),
    );
    await isStrong();

    const rendered = vi.mocked(useThreadRunningTerminalIds);
    rendered.mockClear();
    await elsewhere.click();
    await isLight();
    expect(new Set(rendered.mock.calls.map(([ref]) => ref.threadId))).toEqual(
      new Set(["Test run"]),
    );

    (row.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await isStrong();
    await screen.getByRole("button", { name: /^Shop launch/ }).click();
    await isLight();

    // A click in another window of the app.
    const other = document.createElement("iframe");
    document.body.append(other);
    stack.defer(() => other.remove());
    addAppWindow(other.contentWindow!);
    stack.defer(() => removeAppWindow(other.contentWindow!));
    await row.click();
    await isStrong();
    other.contentDocument!.body.dispatchEvent(
      new MouseEvent("click", { bubbles: true, detail: 1 }),
    );
    await isLight();

    // Left and opened again by something else than a click in the list.
    await row.click();
    await isStrong();
    open("First figure");
    await screen.rerender(view());
    await vi.waitFor(() =>
      expect(rowsIn(screen.container, LIGHT_BLUE)).toEqual(["local:First figure"]),
    );
    open("Test run");
    await screen.rerender(view());
    await isLight();
  });

  it("lists no open session below what is folded, and colors the outermost folded row", async () => {
    using stack = new DisposableStack();
    const put = { settledOverride: "settled" as const, settledAt: PINNED };
    const threads = [...sessions([]), session("Old notes", store, put)];
    stack.use(await groupList(threads));
    stack.use(appStyles());
    open("Checkout");
    await using screen = await render(<div className="w-80">{list}</div>);
    const button = (name: RegExp) => screen.getByRole("button", { name }).first();
    const colored = (...keys: string[]) =>
      vi.waitFor(() => {
        expect(rowsIn(screen.container, LIGHT_BLUE)).toEqual(keys);
        expect(rowsIn(screen.container, STRONG_BLUE)).toEqual([]);
      });
    const show = async (id: string) => {
      open(id);
      await screen.rerender(<div className="w-80">{newList()}</div>);
    };
    const group = "group:active:shop";
    const folder = [...screen.container.querySelectorAll<HTMLElement>("[data-project-folder]")].map(
      (row) => row.dataset.sidebarRow!,
    )[0]!;
    const isListed = (title: string) => expect.element(screen.getByText(title)).toBeVisible();
    const isGone = (title: string) =>
      expect.element(screen.getByText(title)).not.toBeInTheDocument();

    // A group, and the section around it.
    await colored(group);
    await isGone("Checkout");
    await button(/^Groups/).click();
    await colored("top:groups");
    await button(/^Groups/).click();
    await colored(group);
    await button(/^Shop launch/).click();
    await isListed("Checkout");
    await colored("local:Checkout");

    await show("First figure");
    await colored("local:First figure");
    await button(/^Pinned/).click();
    await isGone("First figure");
    await colored("top:pinned");

    // A project, and all of them. Opened elsewhere, a session leaves them folded.
    await show("Test run");
    await colored("local:Test run");
    await button(/^online-store/).click();
    await isGone("Test run");
    await colored(folder);
    await show("First figure");
    await show("Test run");
    await isGone("Test run");
    await colored(folder);
    await button(/^Projects/).click();
    await colored("projects");
    await show("First figure");
    await colored("top:pinned");
    await show("Test run");
    await colored("projects");
    await expect.element(button(/^Projects/)).toHaveAttribute("aria-expanded", "false");

    // A line at the end of a project.
    await show("Old notes");
    await colored("projects");
    await button(/^Projects/).click();
    await colored(folder);
    await button(/^online-store/).click();
    await isGone("Old notes");
    await colored(folder.replace("folder:", "project-shelf:settled:"));
    await button(/^Settled/).click();
    await isListed("Old notes");
    await colored("local:Old notes");
  });

  it("colors the folded headings of the waiting and the working sessions", async () => {
    using stack = new DisposableStack();
    const waits = { hasPendingUserInput: true };
    const runs = session("Test run", store, {
      runtime: {
        status: "running",
        activeRunId: RunId.make("run"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: PINNED,
      },
      latestRun: {
        runId: RunId.make("run"),
        status: "running",
        requestedAt: PINNED,
        startedAt: PINNED,
        completedAt: null,
        assistantMessageId: null,
      },
    });
    stack.use(await groupList([session("Checkout", store, { group: shop, ...waits }), runs]));
    stack.use(appStyles());
    __setClientSettingsForTests({ ...getClientSettings(), sidebarWorkingShelfEnabled: true });
    open("Checkout");
    await using screen = await render(<div className="w-80">{list}</div>);
    const heading = screen.getByRole("button", { name: /^Needs attention/ });
    await expect.element(screen.getByText("Checkout")).toBeVisible();
    // The waiting row keeps its yellow, and its closed group is not colored for it.
    expect(rowsIn(screen.container, LIGHT_BLUE)).toEqual([]);
    await heading.click();
    await expect.element(screen.getByText("Checkout")).not.toBeInTheDocument();
    expect(rowsIn(screen.container, LIGHT_BLUE)).toEqual(["top:needs-you"]);

    open("Test run");
    await screen.rerender(<div className="w-80">{newList()}</div>);
    await expect.element(screen.getByTestId("sidebar-working-shelf-toggle")).toBeVisible();
    await expect.element(screen.getByText("Test run")).not.toBeInTheDocument();
    expect(rowsIn(screen.container, LIGHT_BLUE)).toEqual(["shelf:working"]);
    await screen.getByTestId("sidebar-working-shelf-toggle").click();
    await expect.element(screen.getByText("Test run")).toBeVisible();
    expect(rowsIn(screen.container, LIGHT_BLUE)).toEqual(["local:Test run"]);
  });

  it("steps on from the open session's own place while its group is folded", async () => {
    using _setup = await groupList(sessions([]));
    open("Checkout");
    await using screen = await render(list);
    await expect
      .element(screen.getByRole("button", { name: /^Shop launch/ }))
      .toHaveAttribute("aria-expanded", "false");
    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    await userEvent.keyboard(`{${modifier}>}{Shift>}[BracketLeft]{/Shift}{/${modifier}}`);
    await vi.waitFor(() =>
      expect(decodeURIComponent(screen.router!.state.location.pathname)).toBe(
        "/local/First figure",
      ),
    );
  });

  const done = async () => AsyncResult.success(undefined) as never;
  type Sent = { input: { threadId: string; orderKey?: string } };
  /** The commands the list sends, each answered as `answer` says. */
  function commands(answer: () => Promise<never> = done) {
    const sent = {
      pin: vi.fn((_: Sent) => answer()),
      unpin: vi.fn((_: Sent) => answer()),
      reorderPin: vi.fn((_: Sent) => answer()),
      setGroup: vi.fn((_: Sent) => answer()),
    };
    vi.mocked(useOrchestrationCommand).mockImplementation((command) => {
      const [name] = Object.keys(sent).filter(
        (key) => threadEnvironment[key as keyof typeof sent] === (command as unknown),
      );
      return name ? (sent[name as keyof typeof sent] as never) : vi.fn(done);
    });
    return sent;
  }
  /** What a window keeps about the group: its place there, or that it is unpinned. */
  const keepPin = (orderKey: string | null, windowId = "main") =>
    changeEverywhereEntries((entries, now) =>
      changeWorkspace(
        entries,
        windowId,
        orderKey === null
          ? { kind: "unpin", item: "group/shop", keepsNote: true }
          : { kind: "pin", item: "group/shop", orderKey },
        now,
      ),
    );
  const placeOfGroup = () => readPinnedGroups(null).get("shop");
  const heading = (screen: { getByRole: typeof page.getByRole }, name: RegExp) =>
    expect.element(screen.getByRole("button", { name }));

  it("pins and unpins a group as one, from its row and from a session in it", async () => {
    using _setup = await groupList(sessions([]));
    const { pin, unpin } = commands();
    using confirm = vi.spyOn(readLocalApi()!.dialogs, "confirm").mockResolvedValue(true);
    await using screen = await render(list);
    const group = screen.getByRole("button", { name: /^Shop launch/ });
    (group.element() as HTMLElement).focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await userEvent.keyboard("{Escape}");
    await expect.element(group).toHaveFocus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await page.getByRole("menuitem", { name: "Pin group" }).click();
    await vi.waitFor(() => expect(pin).toHaveBeenCalledTimes(3));
    const orderKeys = new Map(
      pin.mock.calls.map(([{ input }]) => [input.threadId, input.orderKey!]),
    );
    expect([...orderKeys].toSorted(([, a], [, b]) => (a < b ? -1 : 1)).map(([id]) => id)).toEqual([
      "Checkout",
      "Cart",
      "Start page",
    ]);
    // Above the pin that was there.
    expect(placeOfGroup()! < "h").toBe(true);
    await heading(screen, /^Groups/).not.toBeInTheDocument();

    show(sessions(["Cart", "Start page"]));
    await screen.rerender(<div>{newList()}</div>);
    await group.click();
    await userEvent.click(screen.getByText("Checkout"), { button: "right" });
    await page.getByRole("menuitem", { name: "Unpin group" }).click();
    await vi.waitFor(() => expect(unpin).toHaveBeenCalledTimes(2));
    await heading(screen, /^Groups/).toBeVisible();
    expect(confirm).toHaveBeenCalledOnce();
    expect(unpin.mock.calls.map(([{ input }]) => input.threadId)).toEqual(["Cart", "Start page"]);
  });

  it("offers one way back for a group that only was pinned itself", async () => {
    using _setup = await groupList(sessions([]));
    const { unpin } = commands();
    using _confirm = vi.spyOn(readLocalApi()!.dialogs, "confirm").mockResolvedValue(true);
    keepPin("m");
    await using screen = await render(list);
    const unpinIt = async () => {
      await userEvent.click(screen.getByRole("button", { name: /^Shop launch/ }), {
        button: "right",
      });
      await page.getByRole("menuitem", { name: "Unpin group" }).click();
      await heading(screen, /^Groups/).toBeVisible();
    };
    await unpinIt();
    expect(unpin).not.toHaveBeenCalled();
    expect(useThreadUndoNotice.getState().notice).toMatchObject({ action: "Unpinned", count: 3 });
    await act(() => void undoLatestThreadAction());
    await heading(screen, /^Groups/).not.toBeInTheDocument();
    expect([placeOfGroup(), useThreadUndoNotice.getState().notice]).toEqual(["m", null]);

    // Another computer pinned it elsewhere since.
    await unpinIt();
    await act(() => void keepPin("c"));
    await act(() => void undoLatestThreadAction());
    expect(placeOfGroup()).toBe("c");
  });

  it("unpins a selection with one question and one way back", async () => {
    using _setup = await groupList(sessions(["Cart"]));
    const { unpin } = commands();
    using confirm = vi.spyOn(readLocalApi()!.dialogs, "confirm").mockResolvedValue(true);
    keepPin("m");
    using _selection = {
      [Symbol.dispose]: () => useThreadSelectionStore.getState().clearSelection(),
    };
    await using screen = await render(list);
    await screen.getByRole("button", { name: /^Shop launch/ }).click();
    await act(() =>
      useThreadSelectionStore.setState({
        selectedThreadKeys: new Set(["local:Checkout", "local:Cart", "local:First figure"]),
      }),
    );
    await userEvent.click(screen.getByText("Checkout"), { button: "right" });
    await page.getByRole("menuitem", { name: "Unpin (4)" }).click();
    await heading(screen, /^Groups/).toBeVisible();
    await vi.waitFor(() =>
      expect(unpin.mock.calls.map(([{ input }]) => input.threadId)).toEqual([
        "Cart",
        "First figure",
      ]),
    );
    expect(confirm).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(useThreadUndoNotice.getState().notice?.count).toBe(4));
  });

  it("changes nothing when there is no room for the pin of a group", async () => {
    using _setup = await groupList(sessions([]));
    const { pin } = commands();
    appAtomRegistry.set(copyAtom, {
      ...EMPTY_COPY,
      entries: Object.fromEntries(
        Array.from({ length: 900 }, (_, index) => [
          `workspace.one.hidden@item:local/${index}`,
          { value: true, setAt: PINNED },
        ]),
      ),
    });
    using toast = vi.spyOn(toastManager, "add");
    await using screen = await render(list);
    await userEvent.click(screen.getByRole("button", { name: /^Shop launch/ }), {
      button: "right",
    });
    await page.getByRole("menuitem", { name: "Pin group" }).click();
    await vi.waitFor(() => expect(toast).toHaveBeenCalledOnce());
    expect(toast.mock.calls[0]?.[0]).toMatchObject({ title: "Your workspaces are full" });
    expect(pin).not.toHaveBeenCalled();
    await heading(screen, /^Groups/).toBeVisible();
  });

  it("pins a group in a workspace with that workspace's own pins", async () => {
    using _setup = await groupList(sessions(["Cart"]));
    const threads = ["local:Checkout", "local:Cart"];
    const id = createWorkspace({ name: "Launch", projects: [], threads });
    const other = createWorkspace({ name: "Other", projects: [], threads });
    await using screen = await render(
      <WorkspaceWindowContext value={id}>{list}</WorkspaceWindowContext>,
    );
    const pinned = () => [...(readWorkspace(id)?.pins.keys() ?? [])].toSorted();
    const group = screen.getByRole("button", { name: /^Shop launch/ });
    await userEvent.click(group, { button: "right" });
    await page.getByRole("menuitem", { name: "Pin group" }).click();
    await vi.waitFor(() => expect(pinned()).toEqual(expect.arrayContaining(threads)));
    expect(readWorkspace(other)?.pins.size).toBe(0);
    await heading(screen, /^Pinned/).toBeVisible();
    await heading(screen, /^Groups/).not.toBeInTheDocument();

    // An agent adds a session, and another one is taken out of the workspace with its pin.
    await act(() =>
      editWorkspace(
        id,
        { kind: "addThread", threadKey: "local:Start page" },
        { kind: "hideThread", threadKey: "local:Cart" },
      ),
    );
    await expect.element(group).toHaveAccessibleName(/2 sessions/);
    await heading(screen, /^Groups/).not.toBeInTheDocument();
    using _confirm = vi.spyOn(readLocalApi()!.dialogs, "confirm").mockResolvedValue(true);
    await userEvent.click(group, { button: "right" });
    await page.getByRole("menuitem", { name: "Unpin group" }).click();
    await heading(screen, /^Groups/).toBeVisible();
    await act(() => editWorkspace(id, { kind: "showThread", threadKey: "local:Cart" }));
    await expect.element(group).toHaveAccessibleName(/3 sessions/);
    await heading(screen, /^Groups/).toBeVisible();
  });

  it("makes a group where its pinned session stands, and forgets the pin when it is dissolved", async () => {
    using _setup = await groupList(sessions([]));
    const placed: unknown[] = [];
    const { setGroup } = commands(async () => {
      placed.push([...readPinnedGroups(null).values()]);
      return done();
    });
    const [checkout, , , , figure] = readThreadShells() as EnvironmentThreadShell[];
    await using _dialog = await render(<ThreadGroupDialogHost />);
    await act(() =>
      openThreadGroupDialog({ kind: "add", threads: [figure!, { ...checkout!, group: null }] }),
    );
    await page.getByRole("textbox", { name: "Group name" }).fill("Figures");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(setGroup).toHaveBeenCalledTimes(2));
    expect(placed).toEqual([["h"], ["h"]]);

    await act(() => void keepPin("m"));
    await act(() => openThreadGroupDialog({ kind: "dissolve", threads: [], group: shop }));
    const ungroup = page.getByRole("button", { name: "Ungroup threads" });
    await expect.element(ungroup).toBeVisible();
    act(() => (ungroup.element() as HTMLElement).focus());
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(placeOfGroup()).toBeUndefined());
  });

  it("gives a group made inside a workspace the place its session has in each window", async () => {
    using _setup = await groupList(sessions([]));
    commands(async () => done());
    const threads = ["local:First figure", "local:Test run"];
    const id = createWorkspace({ name: "Launch", projects: [], threads });
    editWorkspace(id, { kind: "pinThread", threadKey: "local:Test run", orderKey: "c" });
    await using _dialog = await render(<ThreadGroupDialogHost />);
    const places = async (title: string) => {
      const thread = readThreadShells().find((entry) => entry.title === title)!;
      const inWorkspace = withWorkspacePin(readWorkspace(id)!, thread as EnvironmentThreadShell);
      await act(() => openThreadGroupDialog({ kind: "add", threads: [inWorkspace] }));
      const name = page.getByRole("textbox", { name: "Group name" });
      await name.fill(title);
      await userEvent.keyboard("{Enter}");
      await expect.element(name).not.toBeInTheDocument();
      return [null, id].map((window) => [...readPinnedGroups(window).values()]);
    };
    expect(await places("Test run")).toEqual([[], ["c"]]);
    expect(await places("First figure")).toEqual([["h"], ["c"]]);
  });

  it("draws no list while it cannot know which groups are pinned", async () => {
    using _setup = await groupList(sessions([]));
    using _reading = { [Symbol.dispose]: () => appAtomRegistry.set(everywhereReadingAtom, false) };
    appAtomRegistry.set(everywhereReadingAtom, true);
    await using screen = await render(list);
    expect(rows(screen.container)).toEqual([]);
    await act(() => appAtomRegistry.set(everywhereReadingAtom, false));
    await heading(screen, /^Shop launch/).toBeVisible();
  });

  /** A group of two sessions between two pinned ones, pinned at the same time. */
  const pinnedGroup = (
    checkout: Partial<EnvironmentThreadShell>,
    cart: Partial<EnvironmentThreadShell> = {},
  ) => [
    session("Checkout", store, { group: shop, pinnedAt: PINNED, pinOrderKey: "m", ...checkout }),
    session("Cart", store, { group: shop, pinnedAt: PINNED, pinOrderKey: "n", ...cart }),
    session("First figure", paper, { pinnedAt: PINNED, pinOrderKey: "h" }),
    session("Test run", store, { pinnedAt: PINNED, pinOrderKey: "s" }),
  ];
  const unpinned = { pinnedAt: null, pinOrderKey: null };
  const snoozed = { snoozedAt: PINNED, snoozedUntil: "2999-01-01T00:00:00.000Z" };
  const between = ["First figure", "Shop launch", "Test run"];
  const below = ["First figure", "Test run", "Shop launch"];
  const listed = (container: HTMLElement) =>
    rows(container).filter((name) => between.includes(name ?? ""));

  it.each([
    ["an agent pins a session of it at the top", pinnedGroup({}, { pinOrderKey: "b" })],
    [
      "a session joins that was pinned before",
      pinnedGroup({}, { pinOrderKey: "b", pinnedAt: "2020-01-01T00:00:00.000Z" }),
    ],
    ["its pinned sessions settled or archived themselves", pinnedGroup(unpinned, unpinned)],
    ["the last pinned one is snoozed", pinnedGroup(snoozed, unpinned)],
  ])("keeps a pinned group in place after %s", async (_, threads) => {
    using _setup = await groupList(threads);
    keepPin("m");
    await using screen = await render(list);
    await heading(screen, /^Shop launch/).toBeVisible();
    expect(listed(screen.container)).toEqual(between);
    await heading(screen, /^Groups/).not.toBeInTheDocument();
  });

  it("moves a group when another computer took it over at another place", async () => {
    using _setup = await groupList(pinnedGroup({}));
    // Computers date what they take over the same.
    const takenOver = (orderKey: string) =>
      appAtomRegistry.set(copyAtom, {
        ...EMPTY_COPY,
        entries: changeWorkspace({}, "main", { kind: "pin", item: "group/shop", orderKey }, 0),
      });
    takenOver("m");
    await using screen = await render(list);
    await vi.waitFor(() => expect(listed(screen.container)).toEqual(between));
    await act(() => takenOver("z"));
    expect(listed(screen.container)).toEqual(below);
  });

  it.each([
    ["was unpinned, and a session comes back from the archive with its old pin", true],
    ["never was pinned, and a pinned session joins", false],
  ])("keeps a group out of Pinned that %s", async (_, wasPinned) => {
    using _setup = await groupList(pinnedGroup(unpinned));
    if (wasPinned) keepPin(null);
    await using screen = await render(list);
    await heading(screen, /^Groups/).toBeVisible();
    expect(listed(screen.container)).toEqual(below);
  });

  /** Moves a row down by its menu. */
  async function moveDown(screen: { getByRole: typeof page.getByRole }, name: RegExp) {
    await userEvent.click(screen.getByRole("button", { name }), { button: "right" });
    await page.getByRole("menuitem", { name: "Move down" }).click();
  }
  const canWrite = () => {
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([store.environmentId]);
    vi.mocked(useEnvironmentsWithScope).mockReturnValue(new Set([store.environmentId]));
  };

  it.each([
    [
      "whose sessions' own writes get lost",
      pinnedGroup({ pinOrderKey: "n" }, { pinOrderKey: "m" }),
    ],
    // Snoozed is folded, so its session is in no list.
    ["with a snoozed session", pinnedGroup(snoozed)],
  ])("moves a pinned group with one write, %s", async (_, threads) => {
    using _setup = await groupList(threads);
    canWrite();
    commands(async () => AsyncResult.failure(Cause.fail(new Error("offline"))) as never);
    keepPin("m");
    using toast = vi.spyOn(toastManager, "add");
    await using screen = await render(list);
    await moveDown(screen, /^Shop launch/);
    await vi.waitFor(() => expect(listed(screen.container)).toEqual(below));
    await vi.waitFor(() => expect(toast).toHaveBeenCalledOnce());
    // Only one of the two sessions was moved on its machine, by an app that knew no more.
    show(threads.map((t) => (t.id === "Cart" ? { ...t, pinOrderKey: "w" } : t)));
    await screen.rerender(<div>{newList()}</div>);
    await vi.waitFor(() => expect(listed(screen.container)).toEqual(below));
  });

  it("counts a pinned session that waits at the top when it moves another one", async () => {
    const pinnedAlone = (id: string, where: Project, pinOrderKey: string) =>
      session(id, where, { pinnedAt: PINNED, pinOrderKey });
    using _setup = await groupList([
      pinnedAlone("First figure", paper, "d"),
      pinnedAlone("Test run", store, "f"),
      { ...pinnedAlone("Cart", store, "g"), hasPendingUserInput: true },
    ]);
    canWrite();
    const { reorderPin } = commands();
    await using screen = await render(list);
    await moveDown(screen, /^First figure/);
    await vi.waitFor(() => expect(reorderPin).toHaveBeenCalledOnce());
    expect(reorderPin.mock.calls[0]?.[0].input.orderKey).toBe("fn");
  });
});

describe("sidebar thread group rows", () => {
  // regression: #62559 grouped rows drew the project icon after the layout hid it
  it("hides the project icon on a grouped row when the layout hides it", async () => {
    const previousSettings = getClientSettings();
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      sidebarRowLayout: { hidden: ["projectIcon"] },
    });
    await using _restore = {
      [Symbol.asyncDispose]: async () => __setClientSettingsForTests(previousSettings),
    };
    const activeProject = project("active");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make("grouped-thread"),
        title: "Grouped thread",
        group: { id: "icon-group", name: "Icon group" },
      }),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const groupedRow = () =>
      screen.container.querySelector<HTMLElement>('[data-testid="sidebar-row-outline"]');
    await expect.poll(groupedRow).not.toBeNull();

    expect(groupedRow()!.querySelector('[data-slot="project-monogram"]')).toBeNull();
  });
});

describe("sidebar thread hover card", () => {
  it("lays a right-to-left machine name out right to left", async () => {
    using stack = new DisposableStack();
    const activeProject = project("active");
    const machineName = "حاسوب المكتب الرئيسي في الطابق الثاني";
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(activeProject.id, 0)]);
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId: activeProject.environmentId, label: machineName },
    ]);
    stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
    await using screen = await render(
      <SharedTooltipProvider>
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      </SharedTooltipProvider>,
    );

    await userEvent.hover(screen.getByText("Thread 0").first());

    const cardLine = () =>
      Array.from(document.querySelectorAll('[data-slot="tooltip-popup"] .truncate')).find(
        (element) => element.textContent === machineName,
      );
    await expect.poll(() => cardLine()?.getAttribute("dir")).toBe("rtl");
  });
});

describe("sidebar thread project name", () => {
  // regression: #57096 a thread in a repository's subfolder project showed the repository's name
  it("names a subfolder project, not its repository group, on the thread row", async () => {
    const repositoryIdentity = {
      canonicalKey: "github.com/example-org/demo-repo",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/example-org/demo-repo.git",
      },
      provider: SourceControlProviderKind.make("github"),
      owner: "example-org",
      name: "demo-repo",
      displayName: "example-org/demo-repo",
      rootPath: "/projects/demo-repo",
    };
    const root = {
      ...project("demo-repo"),
      workspaceRoot: "/projects/demo-repo",
      repositoryIdentity,
    };
    const storefront = {
      ...project("storefront"),
      workspaceRoot: "/projects/demo-repo/apps/storefront",
      repositoryIdentity,
    };
    vi.mocked(useProjects).mockReturnValue([root, storefront]);
    vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(storefront.id, 0)]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await expect.element(screen.getByText("Thread 0").first()).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Thread 0, storefront" }))
      .toBeInTheDocument();
  });
});
