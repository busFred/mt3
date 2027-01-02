import {
  scopeProjectRef,
  scopeThreadRef,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ProviderThread,
  type OrchestrationV2ThreadLaunchInput,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { CALM_HOST_PRESSURE } from "@t3tools/contracts/resourceTelemetry";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  type SessionDraft,
  SessionDraftError,
  SessionDraftId,
  type SessionDraftSaveInput,
  type SessionDraftSetTimeInput,
} from "@t3tools/contracts/sessionDrafts";
import {
  type ClientSettings,
  DEFAULT_CLIENT_SETTINGS,
  DEFAULT_SERVER_SETTINGS,
} from "@t3tools/contracts/settings";
import type { SettingsSecretCopyInput } from "@t3tools/contracts/settingsSecretCopy";
import { createModelCapabilities } from "@t3tools/shared/model";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  decodeComposerContextFragment,
} from "@t3tools/shared/composerContextClipboard";
import { openCommandPalette } from "~/commandPaletteBus";
import { refreshArchivedThreadsForEnvironment } from "~/lib/archivedThreadsState";
import { rememberCopiedComposerAttachments } from "~/lib/copiedComposerAttachments";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  PICTURE_WORDS_MAX_CHARS,
  formatComposerContextReference,
  replaceComposerContextReferences,
  threadContextRecord,
  toKindScopedComposerContextId,
} from "@t3tools/shared/composerContextReferences";
import { formatUpdateLink } from "@t3tools/shared/updateLinks";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";
import "~/components/ChatView";
import { deriveTimelineWorking } from "~/components/ChatView.logic";
import { environmentCatalog } from "~/connection/catalog";
import {
  __setClientSettingsForTests,
  getClientSettings,
  updateClientSettings,
} from "~/hooks/useSettings";
import { appAtomRegistry, AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { waitingTabKeysAtom } from "~/components/WaitingTabs";
import { environmentThreadDetails } from "~/state/threads";
import {
  composerFileNeedsReattach,
  DraftId,
  readComposerDraftPrompt,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { buildMessageContext } from "~/lib/composerContextRecords";
import { restoreMessageToDraft } from "~/components/chat/chatViewSend";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  forgetVoiceRecording,
  readVoiceRecording,
  saveVoiceRecording,
} from "~/lib/voiceRecordingStore";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  addPreparingComposerImages,
  removePreparingComposerImages,
} from "~/components/chat/preparingComposerImages";
import { buildAskAboutPullRequestHandoff } from "~/components/pullRequest/pullRequestDetail.logic";
import { writeHandoffToComposer } from "~/components/pullRequest/usePullRequestActions";
import {
  openThreadPopout,
  threadPopoutWindow,
  closeAllThreadPopouts,
  useThreadPopoutStore,
} from "~/threadPopoutStore";
import { trackPendingWorkspaceDefault } from "~/lib/draftWorkspaceDefaults";
import { createMemoryHistory } from "@tanstack/react-router";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  MACHINE_TERMINALS_THREAD_ID,
  type TerminalAttachInput,
  type TerminalCloseInput,
  type TerminalMetadataStreamEvent,
  type TerminalOpenInput,
} from "@t3tools/contracts/terminal";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import type { VcsStatusStreamEvent } from "@t3tools/contracts/git";
import { AppRoot } from "~/AppRoot";
import "~/components/DiffPanel";
import "~/components/files/FilePreviewPanel";
import "~/components/ThreadTerminalDrawer";
import appCss from "~/index.css?inline";
import { ToolTabView } from "~/components/toolTab/ToolTabView";
import { useThreadWorkspaceRevision, useWorkspaceVisit } from "~/hooks/useWorkspaceRevision";
import { registerOpenFavoriteEditorCommand } from "./chat/OpenInPickerShortcut";
import { dispatchMenuAction } from "~/shortcuts/dispatcher";
import { loadVscodeLayout } from "~/vscodeLayout";
import {
  chatPanes,
  chatTabKey,
  EMPTY_CHAT_PANE_LAYOUT,
  MAIN_PANE_WINDOW,
  openBesideChat,
  openChatTab,
  openPageBesideChat,
  openPaneWindow,
} from "~/chatPaneLayout.logic";
import { columnTabId } from "~/pageColumn.logic";
import { startPaneWindows } from "~/paneWindows";
import { useChatPaneStore } from "~/chatPaneStore";
import { useClosedViewStore } from "~/closedViewStore";
import { startWorkspaceFocus } from "~/lib/workspaceFocus";
import { getRouter } from "~/router";
import {
  moveDrawerTerminalToNewWindow,
  moveTabToNewWindow,
  moveTerminalToBar,
  showInTerminalBar,
  viewTerminalBar,
} from "~/chatPaneActions";
import { DRAFTS_OPEN_STORAGE_KEY } from "~/components/chat/DraftsControl";
import { openBranchRestoreConfirm } from "~/components/chat/ChatOverlayHosts";
import { dismissChatOverlays } from "~/components/chat/threadOverlayRetention";
import { useTerminalUiStateStore } from "~/terminalUiStateStore";
import { createWorkspace, deleteWorkspace, editWorkspace } from "~/workspaces/data";
import { openWorkspaceWindow } from "~/workspaces/windows";
import { screenItem } from "~/settingsWindow/accounts/accountRef";
import { settingsWindowLink } from "~/settingsWindow/link";
import { everywhereLoadedAtom } from "~/settingsWindow/everywhere/everywhereStore";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  dropConnection,
  installFakeEnvironment,
  pushThreadArchived,
  pushThreadEvent,
  rejectPendingCommand,
  replaceThreads,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { SessionUpdateId, SessionUpdateSectionId } from "@t3tools/contracts/sessionUpdates";
import { CITATION_HIGHLIGHT_NAME } from "./chat/citationHighlight";
import { askForSection } from "./updatePage/sectionJump";
import { installFakeUpdates, updateRow, updateSection } from "../../test/fakeSessionUpdates";
import { openApp } from "../../test/openApp";
import { act, stubGlobal, render } from "../../test/render";

// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  ),
  (char) => char.charCodeAt(0),
);

/** Accepts every attachment upload without sending its bytes, until disposed. */
function acceptAttachmentUploads(): Disposable {
  const mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  // Sending verifies each ready upload still exists on the server.
  const verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-1", expiresAt: 0 }),
  );
  const status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  const send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  return {
    [Symbol.dispose]: () => {
      send.mockRestore();
      status.mockRestore();
      mint[Symbol.dispose]();
      verify[Symbol.dispose]();
    },
  };
}

// One input event, where typing a key at a time takes seconds on a loaded CI runner.
const insertText = (text: string) => cdp().send("Input.insertText", { text });

/** Holds every call to `method` until `release`, then ends it with `end`, until disposed. */
class RequestRefused extends Schema.TaggedError<RequestRefused>()("RequestRefused", {}) {}

function holdRpc<Input>(method: string, end: Effect.Effect<never, Error>) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls: Input[] = [];
  const answer = answerRpc(method, (input: Input) => {
    calls.push(input);
    return Effect.promise(() => held).pipe(Effect.andThen(end));
  });
  return { calls, release, [Symbol.dispose]: () => answer[Symbol.dispose]() };
}

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

/** Connects a second machine, which serves the same projects, until disposed. */
async function connectMachine(environmentId: EnvironmentId, label: string) {
  const connectionId = `bearer:${environmentId}`;
  await runAtomCommand(
    appAtomRegistry,
    environmentCatalog.register,
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget({ environmentId, label, connectionId }),
      profile: new BearerConnectionProfile({
        connectionId,
        environmentId,
        label,
        httpBaseUrl: "http://other.test",
        wsBaseUrl: "ws://other.test",
      }),
      credential: new BearerConnectionCredential({ token: "token" }),
    }),
  );
  return {
    [Symbol.asyncDispose]: async () => {
      await runAtomCommand(appAtomRegistry, environmentCatalog.remove, environmentId);
    },
  };
}

const REPOSITORY_IDENTITY = {
  canonicalKey: "github.com/render/render",
  locator: {
    source: "git-remote",
    remoteName: "origin",
    remoteUrl: "https://github.com/render/render",
  },
} as const;

// Null runs the real compression; a test sets it to hold an image in preparation.
const compression = vi.hoisted(() => ({ gate: null as Promise<void> | null }));
vi.mock(import("~/lib/imageCompression"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    prepareImageForAttachment: async (...args) => {
      await compression.gate;
      return actual.prepareImageForAttachment(...args);
    },
  };
});

it("a new draft does not load its reserved thread before the server lists it", async () => {
  using _environment = installFakeEnvironment([]);
  using fetchSpy = vi.spyOn(globalThis, "fetch");
  const draftId = DraftId.make("draft-27443");
  const threadId = ThreadId.make("thread-27443");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, { threadId });

  await using _app = await openApp(`/draft/${draftId}`);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  // The shell snapshot has arrived once the sidebar lists the project, so the connection is up.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  const threadRequests = fetchSpy.mock.calls
    .map(([input]) => String(input instanceof Request ? input.url : input))
    .filter((url) => url.includes(`/api/orchestration/threads/${threadId}/`));
  // A 404 here marks the thread deleted, and the view never loads it once the send creates it.
  expect(threadRequests).toEqual([]);
});

it("a first New worktree send reaches launch while Git status is pending", async () => {
  using _environment = installFakeEnvironment([]);
  using _refs = answerRpc(WS_METHODS.vcsListRefs, () =>
    Effect.succeed({
      refs: [],
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 0,
    }),
  );
  using _layoutCommands = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  using launch = holdRpc<OrchestrationV2ThreadLaunchInput>(
    ORCHESTRATION_V2_WS_METHODS.launchThread,
    Effect.fail(new RequestRefused()),
  );
  const draftId = DraftId.make("draft-git-status-pending");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-git-status-pending"),
      envMode: "worktree",
      workspaceExplicit: true,
    });
  await using _app = await openApp(`/draft/${draftId}`);
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await userEvent.click(editor);
  await insertText("Start without waiting for status");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launch.calls).toHaveLength(1));
  expect(launch.calls[0]?.workspaceStrategy).toEqual({ type: "worktree" });
  const projectCheck = page.getByText("Check project and base branch", { exact: true }).first();
  await expect.element(projectCheck).toBeVisible();
  const setup = page.getByRole("region", { name: "Worktree setup" });
  await expect.element(setup.getByText("Check out files")).toBeVisible();
  await expect.element(setup.getByText("Start agent")).toBeVisible();
  await userEvent.click(setup.getByRole("button", { name: "Details" }));
  await expect.element(setup.getByText("Project", { exact: true })).toBeVisible();
  launch.release();
  await expect.element(projectCheck).not.toBeInTheDocument();
  await expect.element(editor).toHaveTextContent("Start without waiting for status");
});

it("reports a first send that stopped because the user left, and keeps the draft", async () => {
  using _environment = installFakeEnvironment([]);
  const workspace = Promise.withResolvers<{
    envMode: "local" | "worktree";
    startFromOrigin: boolean;
  }>();
  // A worktree launch waits for the project's layout commands.
  using _layoutCommands = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
    Effect.succeed({ commands: [] }),
  );
  const draftId = DraftId.make("draft-leave-after-send");
  const projectRef = scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID);
  const other = threadWithHistory("leave-after-send-other", 1);
  useComposerDraftStore.getState().setProjectDraftThreadId(projectRef, draftId, {
    threadId: ThreadId.make("thread-leave-after-send"),
    envMode: "local",
  });
  using _refs = answerRpc(WS_METHODS.vcsListRefs, () =>
    Effect.succeed({
      refs: [],
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      totalCount: 0,
    }),
  );
  const launch = vi.fn(() => Effect.never);
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, launch);
  await using app = await openApp(`/draft/${draftId}`);
  trackPendingWorkspaceDefault(
    draftId,
    projectRef,
    { envMode: "local", startFromOrigin: false },
    workspace.promise,
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await userEvent.click(editor);
  await insertText("send after leaving");
  await userEvent.keyboard("{Enter}");
  await app.router.navigate({ to: `/${ENVIRONMENT_ID}/${other.id}` });
  await vi.waitFor(() =>
    expect(app.router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${other.id}`),
  );
  workspace.resolve({ envMode: "worktree", startFromOrigin: false });
  await expect.element(page.getByText("Message not sent")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Open draft", exact: true }));
  await expect.element(editor).toHaveTextContent("send after leaving");
  expect(launch).not.toHaveBeenCalled();

  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launch).toHaveBeenCalledOnce());
  await expect.element(page.getByText("Message not sent")).not.toBeInTheDocument();
});

// One second, the default, is too short while other suites run on the same computer.
const SLOW_MACHINE = { timeout: 15_000 };

it("a waiting send follows Auto balance to another machine, but not a project switch", async () => {
  const other = EnvironmentId.make("environment-render-other");
  using _environment = installFakeEnvironment([], {
    extraProjects: [{ id: ProjectId.make("project-docs"), title: "docs" }],
    repositoryIdentity: REPOSITORY_IDENTITY,
  });
  let busy = other;
  let reading: Promise<unknown> = Promise.resolve();
  using _resources = answerRpc(WS_METHODS.serverGetHostResources, (_input, environmentId) =>
    Effect.promise(() => reading).pipe(
      Effect.as({
        sampledAt: 0,
        cpuUtilization: environmentId === busy ? 0.9 : 0.1,
        cpuCount: 8,
        availableMemoryBytes: 8_000,
        totalMemoryBytes: 16_000,
      }),
    ),
  );
  const launchedOn: EnvironmentId[] = [];
  using _launch = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (_input, environmentId) => {
    launchedOn.push(environmentId);
    return Effect.never;
  });
  const draftId = DraftId.make("draft-auto-moves");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-auto-moves"),
      envMode: "local",
      workspaceExplicit: true,
    });
  await using cleanup = new AsyncDisposableStack();
  await using app = await openApp(`/draft/${draftId}`);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    loadBalancingEnabled: true,
  });
  cleanup.use(await connectMachine(other, "Other"));
  const draft = () => useComposerDraftStore.getState().getDraftSession(draftId);
  await vi.waitFor(
    () => expect(draft()?.loadBalancedEnvironmentId).toBe(ENVIRONMENT_ID),
    SLOW_MACHINE,
  );
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await insertText("run where there is room");
  busy = ENVIRONMENT_ID;
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(launchedOn).toEqual([other]));
  expect(page.getByText("Message not sent").query()).toBeNull();

  using _files = answerRpc(WS_METHODS.projectsReadFile, () =>
    Effect.succeed({
      relativePath: "t3.json",
      contents: "",
      byteLength: 0,
      truncated: false,
      exists: false,
    }),
  );
  const projectRef = scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID);
  const store = useComposerDraftStore.getState();
  const changedNotice = page.getByText(/^Draft changed while preparing this message/);
  for (const wait of ["pick", "base"] as const) {
    const switched = DraftId.make(`draft-project-switch-${wait}`);
    const loaded = Promise.withResolvers<void>();
    store.setProjectDraftThreadId(projectRef, switched, {
      threadId: ThreadId.make(`thread-project-switch-${wait}`),
      envMode: "worktree",
      workspaceExplicit: true,
      environmentSelection: "auto",
      loadBalancedEnvironmentId: ENVIRONMENT_ID,
    });
    // A model picked by hand moves along, so the switch itself is no edit.
    store.setModelSelection(
      switched,
      { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
      { explicit: true },
    );
    const listRefs = vi.fn((_input: never, _environmentId: EnvironmentId) =>
      Effect.promise(() => loaded.promise).pipe(Effect.as({ refs: [] })),
    );
    using _refs = answerRpc(WS_METHODS.vcsListRefs, listRefs);
    if (wait === "pick") reading = loaded.promise;
    await app.router.navigate({ to: "/draft/$draftId", params: { draftId: switched } });
    await expect.element(editor).toHaveTextContent("");
    await userEvent.click(editor);
    await insertText("start in the right place");
    await userEvent.keyboard("{Enter}");
    if (wait === "base")
      await vi.waitFor(() => expect(listRefs).toHaveBeenCalledWith(expect.anything(), other));
    await userEvent.click(page.getByRole("combobox", { name: "render" }));
    await userEvent.click(page.getByRole("option", { name: "docs" }));
    await userEvent.click(page.getByRole("option", { name: /docs$/ }).nth(1));
    await vi.waitFor(() => expect(store.getDraftSession(switched)?.environmentId).toBe(other));
    loaded.resolve();
    // The message was meant for the first project, so nothing may start in the picked one.
    await expect.element(changedNotice).toBeVisible();
    expect(launchedOn).toEqual([other]);
  }
});

it.each(["image only", "text with an image"] as const)(
  "a failed first send (%s) keeps the new draft and lets the user copy any failed message text",
  async (kind) => {
    using _environment = installFakeEnvironment([]);
    const slug = kind.replaceAll(" ", "-");
    const draftId = DraftId.make(`draft-${slug}-refused`);
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
        threadId: ThreadId.make(`thread-${slug}-refused`),
      });
    // A refusal fails at once; an interrupted launch would wait for a reconnect and be resent.
    using launch = holdRpc(
      ORCHESTRATION_V2_WS_METHODS.launchThread,
      Effect.fail(new RequestRefused()),
    );
    await using _app = await openApp(`/draft/${draftId}`);
    using _uploads = acceptAttachmentUploads();
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    // The send needs the project, which arrives with the shell snapshot.
    await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

    // Each case starts blank, so the pasted image sits beside the text rather than inline.
    expect(editor.element().textContent).toBe("");
    await userEvent.click(editor);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
    if (kind === "text with an image") await insertText("Describe this");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(launch.calls).toHaveLength(1));
    await userEvent.keyboard("next draft");
    await expect.element(editor).toHaveTextContent("next draft");
    launch.release();

    await expect.element(page.getByText("Message not sent")).toBeVisible();
    await expect.element(editor).toHaveTextContent("next draft");
    if (kind === "image only") {
      // With no text there is nothing to copy.
      expect(page.getByText("Copy message", { exact: true }).query()).toBeNull();
      return;
    }

    const copied = new DataTransfer();
    using _copyText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockImplementation(async (text) => {
        copied.setData("text/plain", text);
      });
    using _copy = vi.spyOn(navigator.clipboard, "write").mockImplementation(async (items) => {
      for (const item of items) {
        for (const type of item.types) {
          const blob = await item.getType(type);
          if (type.startsWith("image/")) copied.items.add(new File([blob], "shot.png", { type }));
          else copied.setData(type, await blob.text());
        }
      }
    });
    await page.getByRole("button", { name: "Copy message", exact: true }).click();
    await vi.waitFor(() => expect(copied.getData("text/plain")).toContain("Describe this"));
    await editor.click();
    await act(() =>
      editor
        .element()
        .dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: copied, bubbles: true, cancelable: true }),
        ),
    );
    expect(editor.element().textContent).toContain("Describe this");
    await vi.waitFor(() =>
      expect(page.getByRole("img", { name: "shot.png" }).elements()).toHaveLength(1),
    );
  },
);

it.each(["new", "existing"] as const)(
  "Enter while an image compresses shows a cancellable banner, cancels on edit or Esc, and still sends after leaving a %s thread",
  async (kind) => {
    const thread = threadWithHistory(`upload-wait-${kind}`, 1);
    const other = threadWithHistory(`upload-wait-other-${kind}`, 1);
    using _environment = installFakeEnvironment(kind === "existing" ? [thread, other] : [other], {
      acceptCommands: true,
    });
    const draftId = DraftId.make(`draft-upload-wait-${kind}`);
    if (kind === "new") {
      useComposerDraftStore
        .getState()
        .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
          threadId: thread.id,
        });
    }
    using launch = holdRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, Effect.interrupt);
    await using app = await openApp(
      kind === "new" ? `/draft/${draftId}` : `/${ENVIRONMENT_ID}/${thread.id}`,
    );
    const compressed = Promise.withResolvers<void>();
    compression.gate = compressed.promise;
    using _compression = { [Symbol.dispose]: () => (compression.gate = null) };
    using _uploads = acceptAttachmentUploads();
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

    await userEvent.click(editor);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );

    // Enter arms the send and shows the banner plus a disabled spinner button.
    await userEvent.keyboard("check image{Enter}");
    await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
    const waitingButton = page.getByRole("button", { name: "Sending when ready", exact: true });
    await expect.element(waitingButton).toBeDisabled();
    await expect.element(waitingButton).toHaveAttribute("aria-busy", "true");

    // Typing disarms the queued send and keeps the edit.
    await userEvent.keyboard(" now");
    await expect.element(page.getByText("Sending once image is ready")).not.toBeInTheDocument();
    await expect.element(editor).toHaveTextContent("check image now");

    // Enter arms again; Esc cancels cleanly.
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText("Sending once image is ready")).not.toBeInTheDocument();

    // Enter arms again; leaving the thread still sends once the image is ready.
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Sending once image is ready")).toBeVisible();
    await app.router.navigate({ to: `/${ENVIRONMENT_ID}/${other.id}` });
    await expect.element(page.getByText(`Answer 0 for upload-wait-other-${kind}.`)).toBeVisible();

    compressed.resolve();
    await vi.waitFor(() => {
      if (kind === "new") {
        expect(launch.calls).toHaveLength(1);
      } else {
        expect(dispatchedCommands()).toContainEqual(
          expect.objectContaining({
            type: "message.dispatch",
            threadId: thread.id,
            attachments: [expect.objectContaining({ type: "image", id: "upload-1" })],
          }),
        );
      }
    });
    launch.release();
  },
);

it("a file picked after the phone composer collapses still attaches", async () => {
  const thread = threadWithHistory("thread-40993", 1);
  using _environment = installFakeEnvironment([thread]);
  await page.viewport(390, 844);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _uploads = acceptAttachmentUploads();
  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await userEvent.click(editor);
  await expect.element(page.getByRole("button", { name: "Attach files" })).toBeVisible();
  const input = document.querySelector<HTMLInputElement>(
    'form[data-chat-composer-form] input[type="file"]',
  );
  expect(input).not.toBeNull();

  // Opening the native picker blurs the editor, which collapses the phone composer.
  (editor.element() as HTMLElement).blur();
  await expect.element(page.getByRole("button", { name: "Attach files" })).not.toBeInTheDocument();
  const files = new DataTransfer();
  files.items.add(new File([PNG], "picked.png", { type: "image/png" }));
  input!.files = files.files;
  input!.dispatchEvent(new Event("change", { bubbles: true }));

  await expect.element(page.getByRole("img", { name: "picked.png" })).toBeVisible();
});

it("a stashed prompt ending in a file chip restores with the chip", async () => {
  using _environment = installFakeEnvironment([]);
  const draftId = DraftId.make("draft-28338");
  const drafts = useComposerDraftStore.getState();
  drafts.setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
    threadId: ThreadId.make("thread-28338"),
  });
  drafts.setPrompt(draftId, "Check [package.json](package.json) ");
  await using _app = await openApp(`/draft/${draftId}`);
  const chip = page.getByRole("button", { name: "Preview package.json" });
  await expect.element(chip).toBeVisible();
  // The stash shortcut is a no-op until the shell snapshot lists the project.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("{ControlOrMeta>}s{/ControlOrMeta}");
  await expect.element(chip).not.toBeInTheDocument();
  await userEvent.keyboard("{ControlOrMeta>}s{/ControlOrMeta}");

  await vi.waitFor(() => expect(editor.element().textContent).toContain("Check"));
  expect(editor.element().textContent).not.toContain("[package.json](package.json)");
  await expect.element(chip).toBeVisible();
});

// regression: #52584 "Ask a question" left the caret before the pull request chip, so `/` opened no menu
it("a draft opened with a pull request chip starts with the caret after the chip", async () => {
  using _environment = installFakeEnvironment([]);
  await using app = await openApp("/");
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();

  // Mirrors "Ask a question": open a new draft, then write the handoff once navigation resolves.
  const draftId = DraftId.make("draft-52584");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("thread-52584"),
    });
  await act(async () => {
    await app.router.navigate({ to: "/draft/$draftId", params: { draftId } });
    writeHandoffToComposer(
      draftId,
      buildAskAboutPullRequestHandoff({
        number: 7,
        title: "Change README",
        url: "https://github.com/acme/widgets/pull/7",
        headBranch: "feature",
        baseBranch: "main",
        state: "open",
        isDraft: false,
      }),
    );
  });
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor.getByRole("button", { name: /#7/ })).toBeVisible();
  await expect.element(editor).toHaveFocus();

  await insertText("/");
  // Typed text belongs after the chip; before it, `/` touches the chip's link and reads as a path.
  await vi.waitFor(() => expect(editor.element().textContent?.trimEnd().endsWith("/")).toBe(true));
});

it("a rejected send leaves the timeline when a new draft was typed meanwhile", async () => {
  const thread = threadWithHistory("rejected-send", 1);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "message.dispatch",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("Failed prompt{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("message.dispatch"),
  );
  await expect.element(page.getByText("Failed prompt")).toBeVisible();
  await userEvent.keyboard("Next draft");

  await rejectPendingCommand("Attachment 'sample.png' cannot be sent.");

  await expect.element(page.getByText("Attachment 'sample.png' cannot be sent.")).toBeVisible();
  await expect.element(page.getByText("Failed prompt")).not.toBeInTheDocument();
  expect(editor.element().textContent).toContain("Next draft");
});

it("the queue's menu shows how waiting messages go out, and saves another choice everywhere", async () => {
  using _styles = appStyles();
  await page.viewport(900, 640);
  const history = threadWithHistory("queue-join", 1);
  const queued = ["Use the new log for the chart", "Also add the wind speed"].map((text, index) => {
    const id = MessageId.make(`queued-${index}`);
    const run = {
      ...history.runs[0]!,
      id: RunId.make(`queued-run-${index}`),
      ordinal: index + 2,
      userMessageId: id,
      status: "queued" as const,
      startedAt: null,
      completedAt: null,
    };
    const message = {
      id,
      threadId: history.id,
      runId: run.id,
      nodeId: null,
      role: "user" as const,
      text,
      attachments: [],
      streaming: false,
      createdBy: "user" as const,
      creationSource: "web" as const,
      createdAt: run.requestedAt,
      updatedAt: run.requestedAt,
    };
    return { run, message };
  });
  const thread = {
    ...history,
    runs: [...history.runs, ...queued.map(({ run }) => run)],
    messages: queued.map(({ message }) => message),
  };
  const open = async () => {
    await userEvent.click(page.getByRole("button", { name: "More ways to send" }));
    await expect.element(page.getByRole("menuitem", { name: "Send all" })).toBeVisible();
  };
  const choices = () =>
    page
      .getByRole("menuitemradio")
      .elements()
      .map((item) => [item.textContent, item.getAttribute("aria-checked")]);
  {
    // A server from before the setting.
    using _older = installFakeEnvironment([thread], { queue: "send-together" });
    await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
    await open();
    expect(choices()).toEqual([]);
  }
  {
    using _managed = installFakeEnvironment([thread], {
      queue: "join",
      settings: { joinQueuedMessages: "all" },
      managedPolicy: { organization: "Example Corp", lockedSettings: ["joinQueuedMessages"] },
    });
    await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
    await open();
    const items = page.getByRole("menuitemradio").elements();
    expect(items.map((item) => item.getAttribute("aria-disabled"))).toEqual(
      Array.from({ length: 3 }, () => "true"),
    );
    await userEvent.hover(items[0]!, { force: true });
    await expect.element(page.getByText("Managed by Example Corp.")).toBeVisible();
  }
  using _environment = installFakeEnvironment([thread], {
    queue: "join",
    everywhereSettings: true,
    settings: { joinQueuedMessages: "mine" },
  });
  const saved: unknown[] = [];
  using _save = answerRpc(WS_METHODS.serverUpdateSettings, (input: unknown) => {
    saved.push(input);
    return Effect.succeed(DEFAULT_SERVER_SETTINGS);
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await open();
  // Only one kind waits.
  expect(page.getByRole("menuitem").elements()).toHaveLength(1);
  expect(choices()).toEqual([
    ["One by one", "false"],
    ["Mine as one", "true"],
    ["All as one", "false"],
  ]);
  await userEvent.click(page.getByRole("menuitemradio", { name: "All as one" }));
  await vi.waitFor(() =>
    expect(saved).toMatchObject([
      { patch: { everywhere: { joinQueuedMessages: { value: "all" } } } },
    ]),
  );
});

it("a send leaves a queued message alone that was opened for an edit before it ended", async () => {
  const history = threadWithHistory("rejected-send-edit", 1);
  const queuedRun = {
    ...history.runs[0]!,
    id: RunId.make("queued-run"),
    ordinal: 2,
    userMessageId: MessageId.make("queued-user"),
    status: "queued" as const,
    startedAt: null,
    completedAt: null,
  };
  const thread = { ...history, runs: [...history.runs, queuedRun] };
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "message.dispatch",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.keyboard("Failed prompt");
  // The send waits for this image, so it clears its draft after the edit opened.
  const image = { id: "image", name: "shot.png", file: new File([PNG], "shot.png"), hidden: false };
  const draftKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  addPreparingComposerImages(draftKey, [image]);
  await userEvent.keyboard("{Enter}");
  await userEvent.click(page.getByLabelText("Edit queued message"));
  // The placeholder of a queued run whose message is not loaded.
  await expect.element(editor).toHaveTextContent("Queued message");
  removePreparingComposerImages(draftKey, new Set([image.id]));
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("message.dispatch"),
  );

  await rejectPendingCommand("The message was refused.");
  await expect.element(page.getByText("The message was refused.")).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: "queued-run.edit", text: "Queued message" }),
    ),
  );
});

it("opens and changes the comment on a cited file in a queued message", async () => {
  const history = threadWithHistory("queued-comment", 1);
  const context = buildMessageContext({
    terminalContexts: [],
    previewAnnotations: [],
    attachments: [],
    reviewComments: [
      {
        id: "cited",
        sectionId: "file:notes.md",
        sectionTitle: "File comment",
        filePath: "notes.md",
        startIndex: 2,
        endIndex: 2,
        rangeLabel: "L3",
        text: "Why?",
        diff: "It uses less.",
      },
    ],
  })!;
  const queuedRun = {
    ...history.runs[0]!,
    id: RunId.make("queued-run"),
    ordinal: 2,
    userMessageId: MessageId.make("queued-user"),
    status: "queued" as const,
    startedAt: null,
    completedAt: null,
  };
  const at = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
  const message = {
    createdBy: "user" as const,
    creationSource: "web" as const,
    id: queuedRun.userMessageId,
    threadId: history.id,
    runId: queuedRun.id,
    nodeId: null,
    role: "user" as const,
    text: `[notes.md L3](t3-context://v1/review-comment/${context.records[0]!.contextId}) and wait`,
    context,
    attachments: [],
    streaming: false,
    createdAt: at,
    updatedAt: at,
  };
  using _environment = installFakeEnvironment(
    [{ ...history, runs: [...history.runs, queuedRun], messages: [message] }],
    { acceptCommands: true },
  );
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${history.id}`);
  await userEvent.click(page.getByLabelText("Edit queued message"));
  await userEvent.click(page.getByRole("button", { name: "Edit citation comment, notes.md L3" }));
  const comment = page.getByRole("textbox", { name: "Comment on selected text" });
  await expect.element(comment).toHaveTextContent("Why?");
  await userEvent.keyboard(" How?{Enter}");
  await expect.element(comment).not.toBeInTheDocument();
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "queued-run.edit",
        text: message.text,
        context: {
          version: 1,
          records: [expect.objectContaining({ filePath: "notes.md", text: "Why? How?" })],
        },
      }),
    ),
  );
});

it("Enter on an empty prompt resumes an interrupted thread", async () => {
  const history = threadWithHistory("interrupted", 1);
  const interruptedRun = { ...history.runs[0]!, status: "interrupted" as const };
  const thread = { ...history, runs: [interruptedRun] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Resume thread" })).toBeVisible();

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ manualContinuationOfRunId: interruptedRun.id }),
    ),
  );
});

it("a second Escape in the empty composer shows Stop as Stopping, like a click", async () => {
  const history = threadWithHistory("stopping", 1);
  const runningRun = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [runningRun] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByText("Press Escape again to stop")).toBeVisible();
  expect(dispatchedCommands().map(({ type }) => type)).not.toContain("thread.stop");
  await userEvent.keyboard("{Escape}");

  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({ type: expect.stringMatching(/^(thread\.stop|run\.interrupt)$/) }),
    ),
  );
  // The accepted interrupt's events never arrive, so the run stays active, as it does while
  // the provider is still stopping.
  await expect
    .element(page.getByRole("button", { name: "Stopping" }), { timeout: 2_000 })
    .toBeDisabled();
});

it("/side sends the draft's attachments and context, and keeps them when it does not start", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("side-attachments", 1);
  let holdFork = false;
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => holdFork && command.type === "thread.fork",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _uploads = acceptAttachmentUploads();
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  const image = page.getByRole("img", { name: "shot.png" });
  const sendImageToSideChat = async () => {
    await userEvent.click(editor);
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
    editor
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
    await expect.element(image).toBeVisible();
    await insertText("/side what is this?");
    await userEvent.keyboard("{Enter}");
    await expect.element(image).not.toBeInTheDocument();
  };
  // The tab opens once the start finished; until then `/side` refuses another side chat.
  const sideChatTabs = page.getByRole("button", { name: "Side chat", exact: true });
  const sentMessage = async (fields: Record<string, unknown>, openTabs: number) => {
    await vi.waitFor(() =>
      expect(dispatchedCommands()).toContainEqual(
        expect.objectContaining({ type: "message.dispatch", ...fields }),
      ),
    );
    await expect.element(sideChatTabs).toHaveLength(openTabs);
  };

  await sendImageToSideChat();
  await sentMessage(
    {
      text: "what is this?",
      attachments: [expect.objectContaining({ type: "image", id: "upload-1" })],
      context: {
        version: 1,
        records: [expect.objectContaining({ kind: "image", attachmentId: "upload-1" })],
      },
    },
    1,
  );

  // A reply alone is enough to send.
  await page.getByRole("button", { name: "Reply to this response" }).first().click();
  await userEvent.click(editor);
  await insertText("/side ");
  await userEvent.keyboard("{Enter}");
  await sentMessage(
    {
      context: expect.objectContaining({
        records: [expect.objectContaining({ kind: "response" })],
      }),
    },
    2,
  );

  // A failed start puts the message back after the draft typed meanwhile.
  holdFork = true;
  await sendImageToSideChat();
  await insertText("next draft");
  await vi.waitFor(() =>
    expect(dispatchedCommands().filter((command) => command.type === "thread.fork")).toHaveLength(
      3,
    ),
  );
  await rejectPendingCommand("Side chats are paused.");
  await expect.element(image).toBeVisible();
  await vi.waitFor(() =>
    expect((editor.element() as HTMLElement).innerText.split("\n").filter(Boolean)).toEqual([
      "next draft",
      "/side what is this?",
    ]),
  );
});

it("/fork from the command menu leaves a draft with an image alone, as sending /fork does", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("fork-attachments", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _uploads = acceptAttachmentUploads();
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  await userEvent.click(editor);
  const clipboardData = new DataTransfer();
  clipboardData.items.add(new File([PNG], "shot.png", { type: "image/png" }));
  editor
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
  await insertText("/fork");
  await userEvent.click(page.getByText("/fork", { exact: true }).last());

  await expect
    .poll(() => dispatchedCommands().filter((command) => command.type === "thread.fork"), {
      timeout: 1_000,
    })
    .toHaveLength(0);
  await expect.element(page.getByRole("img", { name: "shot.png" })).toBeVisible();
});

it("/side in a thread pop-out starts nothing and keeps the draft", async () => {
  const thread = threadWithHistory("side-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const prompt = "/side what is this?";
  useComposerDraftStore.getState().setPrompt(threadRef, prompt);

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(threadRef)!.document;
  const send = await vi.waitFor(() => {
    const button = popout.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(button?.disabled).toBe(false);
    return button!;
  });
  send.click();

  // The text once went to the thread as an ordinary message.
  await vi.waitFor(() =>
    expect(`${document.body.textContent}${popout.body.textContent}`).toContain(
      "Side chat not started",
    ),
  );
  expect(dispatchedCommands().map((sent) => sent.type)).not.toContain("message.dispatch");
  expect(readComposerDraftPrompt(threadRef)).toBe(prompt);
});

it("returns focus to the pop-out composer when one of its menus closes", async () => {
  const thread = threadWithHistory("menu-focus-popout", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popoutWindow = threadPopoutWindow(threadRef)!;
  const popout = popoutWindow.document;
  const trigger = await vi.waitFor(() => {
    const button = popout.querySelector<HTMLButtonElement>('button[aria-label="GPT-5.4"]');
    expect(button).not.toBeNull();
    return button!;
  });
  // The main window keeps focus on its own field while the user works in the pop-out.
  const mainInput = document.body.appendChild(document.createElement("input"));
  using _mainInput = { [Symbol.dispose]: () => mainInput.remove() };
  mainInput.focus();

  await act(async () => {
    trigger.focus();
    trigger.click();
  });
  await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("true"));
  const PopoutKeyboardEvent = (popoutWindow as typeof window).KeyboardEvent;
  await act(async () => {
    popout.activeElement?.dispatchEvent(
      new PopoutKeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });

  await vi.waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
  await vi.waitFor(() =>
    expect(popout.activeElement?.getAttribute("contenteditable")).toBe("true"),
  );
});

it("copies selected Markdown and user context chips in a thread pop-out", async () => {
  const baseThread = threadWithHistory("copy-popout", 1);
  const messageContext = buildMessageContext({
    terminalContexts: [
      {
        id: "term-popout-1",
        threadId: baseThread.id,
        createdAt: "2026-01-01T00:00:00.000Z",
        terminalId: "default",
        terminalLabel: "Terminal 1",
        lineStart: 1,
        lineEnd: 2,
        text: "echo popout-context-ok",
      },
    ],
    reviewComments: [],
    previewAnnotations: [],
  })!;
  const terminalRecord = messageContext.records[0]!;
  const userMessageText = `Check ${formatComposerContextReference(terminalRecord)} please`;
  const firstUserItem = baseThread.items[0]!;
  const thread = {
    ...baseThread,
    items: [
      firstUserItem.type === "user_message"
        ? { ...firstUserItem, text: userMessageText, context: messageContext }
        : firstUserItem,
      ...baseThread.items.slice(1),
    ],
  };
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const answer = `Answer 0 for ${thread.id}.`;
  await expect.element(page.getByText(answer)).toBeVisible();

  expect(await openThreadPopout(threadRef, () => import("./threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(threadRef)!.document;
  const paragraph = await vi.waitFor(() => {
    const match = [...popout.querySelectorAll("p")].find((p) => p.textContent === answer);
    expect(match).toBeDefined();
    return match!;
  });
  const range = popout.createRange();
  range.selectNodeContents(paragraph);
  const selection = popout.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  const clipboardData = new DataTransfer();
  paragraph.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, clipboardData }));

  // The handler once read the main window's selection and left the copy to the browser.
  expect(clipboardData.getData("text/plain")).toBe(answer);

  // Context chips were dropped because the handler read the main window's empty selection.
  window.getSelection()?.removeAllRanges();
  const userParagraph = await vi.waitFor(() => {
    const match = [...popout.querySelectorAll("p")].find(
      (p) => p.textContent?.includes("Check") && p.textContent?.includes("please"),
    );
    expect(match).toBeDefined();
    return match!;
  });
  const userRange = popout.createRange();
  userRange.selectNodeContents(userParagraph);
  selection.removeAllRanges();
  selection.addRange(userRange);
  const userClipboardData = new DataTransfer();
  userParagraph.dispatchEvent(
    new ClipboardEvent("copy", {
      bubbles: true,
      cancelable: true,
      clipboardData: userClipboardData,
    }),
  );

  expect(userClipboardData.getData("text/plain")).toBe(userMessageText);
  // Chips are buttons, which the rich text copy drops as controls.
  const pasted = new DOMParser().parseFromString(
    userClipboardData.getData("text/html"),
    "text/html",
  );
  expect(pasted.body.textContent).toBe(`Check ${terminalRecord.label} please`);
  expect(pasted.querySelector("button, svg")).toBeNull();
  expect(
    decodeComposerContextFragment(userClipboardData.getData(COMPOSER_CONTEXT_CLIPBOARD_MIME))
      ?.records,
  ).toEqual([terminalRecord]);
});

it("accepts a suggested prompt when clicking the Tab hint", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-desktop-suggestion", 1);
  using _environment = installFakeEnvironment([thread], {
    settings: { promptSuggestionsEnabled: true },
  });
  using _suggestion = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion, () =>
    Stream.make({ runId: thread.runs[0]!.id, text: "Run the checks" }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  await page.viewport(1280, 800);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();
  await expect.element(editor).toHaveTextContent("Run the checks");
});

it("shows and accepts a suggested prompt on touch-only iPad and collapsed phone composers", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-touch-suggestion", 1);
  const runId = thread.runs[0]!.id;
  using _environment = installFakeEnvironment([thread], {
    settings: { promptSuggestionsEnabled: true },
  });
  using _suggestion = answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribePromptSuggestion, () =>
    Stream.make({ runId, text: "Check the touch composer tests" }).pipe(
      Stream.concat(Stream.never),
    ),
  );
  const realMatchMedia = window.matchMedia.bind(window);
  using _touchOnly = vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    if (query === "(any-pointer: fine)" || query === "(pointer: coarse)") {
      return {
        matches: query === "(pointer: coarse)",
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      } as MediaQueryList;
    }
    return realMatchMedia(query);
  });
  await page.viewport(390, 844);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);

  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  // Collapsed phone composer surfaces the suggestion before expanding.
  await expect
    .element(page.getByRole("button", { name: "Expand composer" }))
    .toHaveTextContent("Check the touch composer tests");
  await page.getByRole("button", { name: "Expand composer" }).click();
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveTextContent("Check the touch composer tests");
  await userEvent.click(editor);
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}{Backspace}");
  await vi.waitFor(() => expect(editor.element().textContent).toBe(""));

  // At iPad width with no fine pointer, the expanded composer shows and accepts the suggestion.
  await page.viewport(820, 1180);
  await expect.element(page.getByText(/Check the touch composer tests/)).toBeVisible();
  await page.getByRole("button", { name: "Use suggested prompt" }).click();
  await expect.element(editor).toHaveTextContent("Check the touch composer tests");
});

it("pastes oversized local files as path chips in full access and keeps the limit error otherwise", async () => {
  const thread = threadWithHistory("oversized-local-paste", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const editor = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  await userEvent.click(editor);
  await insertText("extract this OLD please");
  await userEvent.keyboard(
    "{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}",
  );

  const archive = new File(["x"], "Fight Night Round 3 (USA).7z", {
    type: "application/x-7z-compressed",
  });
  Object.defineProperty(archive, "size", { value: 51 * 1024 * 1024 });
  const dispatchFilePaste = (files: File[], target = editor) => {
    const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        types: ["Files", "text/plain"],
        files,
        items: files.map((file) => ({
          kind: "file",
          type: file.type,
          getAsFile: () => file,
          webkitGetAsEntry: () => ({ isDirectory: false }),
        })),
        getData: (format: string) =>
          format === "text/plain" ? files.map((file) => file.name).join("\n") : "",
      },
    });
    target.element().dispatchEvent(event);
  };

  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
  }

  await expect
    .element(page.getByRole("button", { name: "Preview /tmp/Fight Night Round 3 (USA).7z" }))
    .toBeVisible();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        text: "extract this [Fight Night Round 3 (USA).7z](/tmp/Fight%20Night%20Round%203%20%28USA%29.7z) please",
      }),
    ),
  );

  // Mixed ordinary-file + oversized local paste mid-prompt keeps both chips together at the caret.
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  await userEvent.click(editor);
  await insertText("check this please");
  await userEvent.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}");
  const note = new File(["hello"], "note.txt", { type: "text/plain" });
  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([note, archive]);
    });
  }
  await vi.waitFor(() =>
    expect(readComposerDraftPrompt(threadRef)).toMatch(
      /^check this \[note\.txt\]\(t3-context:\/\/v1\/file\/[^)]+\) \[Fight Night Round 3 \(USA\)\.7z\]\(\/tmp\/Fight%20Night%20Round%203%20%28USA%29\.7z\) please$/,
    ),
  );
  await act(() => {
    useComposerDraftStore.getState().clearComposerContent(threadRef);
  });

  // In the comment on a quote the path stays there.
  await act(() => {
    useComposerDraftStore.getState().setPrompt(threadRef, `See ${quoteOf(threadRef)} `);
  });
  await userEvent.click(page.getByRole("button", { name: /to citation/ }));
  const comment = page.getByRole("textbox", { name: "Comment on selected text" });
  await expect.element(comment).toHaveFocus();
  await userEvent.keyboard("As in");
  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive], comment);
    });
  }
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(readComposerDraftPrompt(threadRef)).toBe(
      `See ${quoteOf(threadRef, "As in [Fight Night Round 3 (USA).7z](/tmp/Fight%20Night%20Round%203%20%28USA%29.7z)")} `,
    ),
  );
  await act(() => {
    useComposerDraftStore.getState().clearComposerContent(threadRef);
  });

  // On a WSL local backend, Windows paths convert before insertion.
  {
    const toLocalBackendPath = vi.fn(async (_backendId: string, windowsPath: string) =>
      windowsPath.replace(/^C:\\Users\\test\\/, "/mnt/c/Users/test/").replaceAll("\\", "/"),
    );
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [{ id: "primary", runningDistro: "Ubuntu" }],
      getPathForFile: (file: File) => `C:\\Users\\test\\${file.name}`,
      toLocalBackendPath,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
    expect(toLocalBackendPath).toHaveBeenCalledWith(
      "primary",
      "C:\\Users\\test\\Fight Night Round 3 (USA).7z",
    );
    await expect
      .element(
        page.getByRole("button", {
          name: "Preview /mnt/c/Users/test/Fight Night Round 3 (USA).7z",
        }),
      )
      .toBeVisible();
  }

  // Outside full access, the same local file still hits the attachment size limit error.
  await act(() => {
    useComposerDraftStore.getState().clearComposerContent(threadRef);
    useComposerDraftStore.getState().setRuntimeMode(threadRef, "approval-required");
  });
  {
    using _bridge = stubGlobal("desktopBridge", {
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getPathForFile: (file: File) => `/tmp/${file.name}`,
      getWindowZoomFactor: () => 1,
    });
    await act(() => {
      dispatchFilePaste([archive]);
    });
  }
  await expect.element(page.getByText(/exceeds the .* attachment limit\./)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Preview /tmp/Fight Night Round 3 (USA).7z" }))
    .not.toBeInTheDocument();
});

it("opening the right panel keeps the chat on screen", async () => {
  const thread = threadWithHistory("thread-panel", 1);
  using _environment = installFakeEnvironment([thread]);
  await page.viewport(1400, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();

  act(() => useRightPanelStore.getState().open(scopeThreadRef(ENVIRONMENT_ID, thread.id), "diff"));

  // The chat once rendered forever here, and the app's error screen replaced both.
  await vi.waitFor(() =>
    expect(document.querySelector("[data-active-tab='true']")).toHaveTextContent("Diff"),
  );
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
});

it("leaves a deleted thread's link when the environment has no other threads", async () => {
  const deleted = { ...threadWithHistory("thread-deleted", 1), deleted: true as const };
  using _environment = installFakeEnvironment([deleted]);
  await page.viewport(1400, 900);
  const deletedPath = `/${ENVIRONMENT_ID}/${deleted.id}`;
  const leftDeletedThread = Promise.withResolvers<string>();
  await using _app = await openApp(deletedPath, ({ history }) => {
    const unsubscribe = history.subscribe(() => {
      if (history.location.pathname === deletedPath) return;
      unsubscribe();
      leftDeletedThread.resolve(history.location.pathname);
    });
  });

  expect(await leftDeletedThread.promise).toBe("/");
});

it("a delegated thread names its source by the environment's current name in both places", async () => {
  // The source was renamed after it delegated, and this client is connected to it.
  const delegated = {
    ...threadWithHistory("thread-delegated", 1),
    linkOrigin: { sessionId: "session-source", label: "T3 Code · old-name", access: "full-access" },
    delegatedFrom: {
      environmentId: ENVIRONMENT_ID,
      threadId: ThreadId.make("parent"),
      title: "Parent",
    },
  } as const;
  using _environment = installFakeEnvironment([delegated]);
  await page.viewport(1400, 900);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${delegated.id}`);

  await expect.element(page.getByText("Subagent of")).toBeVisible();
  await userEvent.hover(page.getByRole("button", { name: /^Thread actions for/ }));
  await expect
    .element(page.getByText(/^Started by an agent on/), { timeout: 5_000 })
    .toHaveTextContent("Started by an agent on Render scenarios");
});

it.each([
  ["its file finishes uploading", true],
  ["the thread's earlier command is answered", false],
])("a sent message keeps its prompt in the saved draft until %s", async (_until, hasFile) => {
  const thread = threadWithHistory(hasFile ? "thread-56383" : "thread-behind-command", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "thread.visit",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  using _mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  // The upload never finishes, as on a slow link when the page reloads.
  using _send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(() => {});
  const editor = page.getByTestId("composer-editor");
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await userEvent.click(editor);
  if (hasFile) {
    const input = document.querySelector<HTMLInputElement>(
      'form[data-chat-composer-form] input[type="file"]',
    );
    const files = new DataTransfer();
    files.items.add(new File(["step 1 took 9s\n"], "build.log", { type: "text/plain" }));
    input!.files = files.files;
    input!.dispatchEvent(new Event("change", { bubbles: true }));
    await expect.element(page.getByText("build.log").first()).toBeVisible();
    await userEvent.click(editor);
  }
  await insertText("Summarise the slowest steps");
  await userEvent.keyboard("{Enter}");
  // The composer is empty again; a reload must still bring back the unsent prompt.
  await vi.waitFor(() => expect(readComposerDraftPrompt(threadRef)).toBe(""));
  expect(dispatchedCommands().map((sent) => sent.type)).not.toContain("message.dispatch");
  window.dispatchEvent(new Event("beforeunload"));
  await useComposerDraftStore.persist.rehydrate();
  expect(readComposerDraftPrompt(threadRef)).toContain("Summarise the slowest steps");
  if (hasFile) return;
  // Left waiting, it gives up minutes later, and says so on top of another test.
  await rejectPendingCommand("Not now.");
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((sent) => sent.type)).toContain("message.dispatch"),
  );
});

it("recovers a saved voice recording from IndexedDB when reloaded mid-upload", async () => {
  const thread = threadWithHistory("thread-voice-reload", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const recording = new File([new Uint8Array(32_044)], "recording-1700000000000.wav", {
    type: "audio/wav",
  });
  saveVoiceRecording(recording);
  using _cleanup = { [Symbol.dispose]: () => forgetVoiceRecording(recording.name) };
  await vi.waitFor(async () =>
    expect(
      await readVoiceRecording({ name: recording.name, sizeBytes: recording.size }),
    ).not.toBeNull(),
  );

  useComposerDraftStore.getState().addFiles(threadRef, [
    {
      type: "file",
      id: "voice-reload-1",
      name: recording.name,
      mimeType: "audio/wav",
      sizeBytes: recording.size,
      file: recording,
    },
  ]);
  window.dispatchEvent(new Event("beforeunload"));
  await useComposerDraftStore.persist.rehydrate();
  const hydrated = useComposerDraftStore.getState().getComposerDraft(threadRef)?.files[0];
  expect(hydrated && composerFileNeedsReattach(hydrated)).toBe(true);

  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();

  await vi.waitFor(() => {
    const recovered = useComposerDraftStore.getState().getComposerDraft(threadRef)?.files[0];
    expect(recovered?.file).toBeInstanceOf(File);
    expect(recovered?.uploadedAttachmentId).toBe("upload-1");
  });
  await expect.element(page.getByText("Attach again")).not.toBeInTheDocument();
});

// regression: #57058 clicking the open thread's sidebar row again left focus on the row
it("clicking the open thread's sidebar row again keeps the composer ready to type", async () => {
  await page.viewport(1400, 900);
  const alpha = threadWithHistory("refocus-alpha", 1);
  const beta = threadWithHistory("refocus-beta", 1);
  using _environment = installFakeEnvironment([alpha, beta]);
  await using app = await openApp(`/${ENVIRONMENT_ID}/${alpha.id}`);
  const betaKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, beta.id));
  const betaRow = page.elementLocator(
    await vi.waitFor(() => {
      const row = document.querySelector<HTMLElement>(
        `[role="button"][data-sidebar-row="${betaKey}"]`,
      );
      expect(row).not.toBeNull();
      return row!;
    }),
  );
  await expect.element(betaRow).toBeVisible();

  await userEvent.click(betaRow);
  await vi.waitFor(() => expect(app.router.state.location.pathname).toContain(beta.id));
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();

  await userEvent.click(betaRow);
  await expect.element(editor).toHaveFocus();
});

it("F2 right after clicking the open thread's sidebar row still starts its rename", async () => {
  await page.viewport(1400, 900);
  const alpha = threadWithHistory("rename-alpha", 1);
  const beta = threadWithHistory("rename-beta", 1);
  using _environment = installFakeEnvironment([alpha, beta]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${beta.id}`);
  const betaKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, beta.id));
  const betaRow = page.elementLocator(
    await vi.waitFor(() => {
      const row = document.querySelector<HTMLElement>(
        `[role="button"][data-sidebar-row="${betaKey}"]`,
      );
      expect(row).not.toBeNull();
      return row!;
    }),
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toHaveFocus();

  await userEvent.click(betaRow);
  await expect.element(editor).toHaveFocus();
  const focusedKeys: string[] = [];
  const recordKey = (event: Event) => {
    if (event instanceof KeyboardEvent) focusedKeys.push(event.key);
  };
  editor.element().addEventListener("keydown", recordKey);
  await userEvent.keyboard("{F2}");
  editor.element().removeEventListener("keydown", recordKey);
  await vi.waitFor(() =>
    expect(document.querySelector(`[data-sidebar-row="${betaKey}"] input`)).toHaveFocus(),
  );
  // The focused surface (a terminal, when one has focus) must not also receive the F2.
  expect(focusedKeys).toEqual([]);
});

// Highlighting and the terminal engine load on first use, which a loaded machine takes seconds for.
const FIRST_DRAW = { timeout: 10_000 };
const TOOL_TERMINAL_ID = "tool-terminal";
const TERMINAL_TAB = /^(Tool shell|tool-terminal)$/;
const TOOL_AT = "2026-03-17T19:12:28.000Z";
const TOOL_GIT_STATUS: VcsStatusStreamEvent = {
  _tag: "snapshot",
  local: {
    isRepo: true,
    hasPrimaryRemote: false,
    isDefaultRef: false,
    refName: "feature",
    headSha: "abc123",
    hasWorkingTreeChanges: true,
    workingTree: { files: [], insertions: 1, deletions: 0 },
  },
  remote: { hasUpstream: false, aheadCount: 0, behindCount: 0, pr: null },
};
const TOOL_DIFF = [
  "diff --git a/changed.ts b/changed.ts",
  "index 1111111..2222222 100644",
  "--- a/changed.ts",
  "+++ b/changed.ts",
  "@@ -1 +1 @@",
  "-const before = 1;",
  "+const after = 2;",
  "",
].join("\n");

/** Runs the app at `path` with one thread, its workspace, and counters for what must run once. */
async function openAppWithTools(
  thread: FakeThread,
  path: string,
  width = 1600,
  others: ReadonlyArray<FakeThread> = [],
  /** In groups, as most of these tests are about those. */
  toolsOpen: ClientSettings["updatePageClick"] = "tab",
  environment?: Parameters<typeof installFakeEnvironment>[1],
) {
  await using stack = new AsyncDisposableStack();
  useRightPanelStore.setState(useRightPanelStore.getInitialState());
  useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [], pageColumns: {} });
  useClosedViewStore.setState({ entries: [] });
  useTerminalUiStateStore.setState({ terminalUiStateByThreadKey: {} });
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const terminals: TerminalMetadataStreamEvent = {
    type: "snapshot",
    terminals: [
      {
        threadId: thread.id,
        terminalId: TOOL_TERMINAL_ID,
        cwd: "/workspace/render",
        worktreePath: null,
        status: "running",
        pid: 1,
        exitCode: null,
        exitSignal: null,
        hasRunningSubprocess: false,
        label: "Tool shell",
        updatedAt: TOOL_AT,
      },
    ],
  };
  const counts = { diffReads: 0, previewLists: 0, terminalReconciles: 0 };

  stack.use(
    installFakeEnvironment([thread, ...others], {
      serverBrowser: true,
      acceptCommands: true,
      repositoryIdentity: REPOSITORY_IDENTITY,
      ...environment,
    }),
  );
  stack.use(
    answerRpc(WS_METHODS.projectsReadFile, (input: { readonly relativePath: string }) => {
      const contents = "const fromThreadRef = true;\n";
      return Effect.succeed({
        relativePath: input.relativePath,
        contents,
        byteLength: contents.length,
        truncated: false,
      });
    }),
  );
  stack.use(
    answerRpc(WS_METHODS.filesystemGetMetadata, ({ paths }: { paths: ReadonlyArray<string> }) =>
      Effect.succeed({ entries: paths.map(() => ({ kind: "file" as const })) }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.subscribeVcsStatus, () =>
      Stream.concat(Stream.make(TOOL_GIT_STATUS), Stream.never),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.reviewGetDiffPreview, () =>
      Effect.sync(() => {
        counts.diffReads += 1;
        return {
          cwd: "/workspace/render",
          generatedAt: DateTime.makeUnsafe(TOOL_AT),
          sources: [
            {
              id: "branch",
              kind: "branch-range",
              title: "Branch changes",
              baseRef: "main",
              headRef: "feature",
              diff: TOOL_DIFF,
              diffHash: "diff-1",
              truncated: false,
            },
          ],
        };
      }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.previewList, () =>
      Effect.sync(() => {
        counts.previewLists += 1;
        return { sessions: [], serverEpoch: "epoch", revision: 0 };
      }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.subscribeTerminalMetadata, () =>
      Stream.concat(Stream.make(terminals), Stream.never),
    ),
  );
  const { reconcileTerminalSurfaces } = useRightPanelStore.getState();
  useRightPanelStore.setState({
    reconcileTerminalSurfaces: (...args) => {
      counts.terminalReconciles += 1;
      reconcileTerminalSurfaces(...args);
    },
  });
  stack.defer(() => {
    useRightPanelStore.setState({ reconcileTerminalSurfaces });
  });

  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    diffFilesCollapsed: false,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    updatePageClick: toolsOpen,
  });
  await page.viewport(width, (width * 5) / 8);
  const editor = stack.use(await openEditorWindow(path));
  return { app: stack.move(), editor, threadRef, counts };
}

/** One page load of the app at `path`, with the history state a reload keeps. */
async function openEditorWindow(path: string, state: { readonly chatPaneFocus?: string } = {}) {
  await using stack = new AsyncDisposableStack();
  const { layout } = await loadVscodeLayout();
  const history = createMemoryHistory({ initialEntries: [path] });
  history.replace(path, state);
  const router = getRouter(history);
  // The app starts both at startup (appInit).
  layout.installChatPaneNavigation(router);
  stack.defer(startWorkspaceFocus(router));
  await router.load();
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  const opened = stack.move();
  return { router, [Symbol.asyncDispose]: () => opened.disposeAsync() };
}

function renderToolTabs(threadRef: ScopedThreadRef, surfaceIds: ReadonlyArray<string>) {
  return render(
    <AppAtomRegistryProvider>
      <div style={{ position: "fixed", inset: 0, zIndex: 100 }}>
        {surfaceIds.map((surfaceId, index) => (
          <div
            key={`${surfaceId}:${String(index)}`}
            data-testid={`tool-${String(index)}`}
            style={{ display: "flex", flexDirection: "column", height: 300 }}
          >
            <ToolTabView
              threadRef={threadRef}
              surfaceId={surfaceId}
              visible
              focused={index === 0}
            />
          </div>
        ))}
      </div>
    </AppAtomRegistryProvider>,
  );
}

const shownCode = (root: ParentNode) =>
  Array.from(root.querySelectorAll("diffs-container"), (host) =>
    Array.from(
      host.shadowRoot?.querySelectorAll("[data-line], [data-title]") ?? [],
      (line) => line.textContent,
    ).join("\n"),
  ).join("\n");

it("draws a file, a diff and a terminal of a thread whose chat is not mounted", async () => {
  const thread = { ...threadWithHistory("thread-tool-only", 1), olderSettled: true as const };
  const { app, threadRef, counts } = await openAppWithTools(thread, "/settings/general");
  await using _app = app;
  const panel = useRightPanelStore.getState();
  panel.openFile(threadRef, "src/tool.ts");
  panel.open(threadRef, "diff");
  panel.openTerminal(threadRef, TOOL_TERMINAL_ID);

  await using screen = await renderToolTabs(threadRef, [
    "file:src/tool.ts",
    "diff",
    `terminal:${TOOL_TERMINAL_ID}`,
  ]);
  const [file, diff, terminal] = [0, 1, 2].map(
    (index) => screen.getByTestId(`tool-${String(index)}`).element() as HTMLElement,
  ) as [HTMLElement, HTMLElement, HTMLElement];

  await vi.waitFor(() => {
    expect(shownCode(file)).toContain("fromThreadRef");
    expect(shownCode(diff)).toContain("const after = 2;");
    expect(terminal.querySelector('[data-terminal-owner="right-panel"]')).not.toBeNull();
  }, FIRST_DRAW);
  expect(document.querySelector("[data-chat-column]")).toBeNull();
  expect(counts).toMatchObject({ previewLists: 1, terminalReconciles: 1 });

  // No composer is mounted, so the mention waits in the thread's draft.
  file.querySelector<HTMLElement>("button")!.focus();
  await userEvent.keyboard("{Alt>}k{/Alt}");
  await vi.waitFor(() =>
    expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toContain(
      "src/tool.ts",
    ),
  );
});

/**
 * Each group's tab names, the shown one in brackets, the focused group marked with `*`. The app
 * keeps its terminal list across tests, so a terminal shows its own label or only its id.
 */
const shownGroups = (doc: Document = document) =>
  Array.from(doc.querySelectorAll<HTMLElement>("[data-chat-pane]"), (group) => {
    const tabs = Array.from(tabsOf(group).querySelectorAll('[role="tab"]'), (tab) => {
      const shown = tab.cloneNode(true) as Element;
      // A project's initials are its icon.
      for (const icon of shown.querySelectorAll('[aria-hidden="true"]')) icon.remove();
      const name = shown.textContent.replace(TERMINAL_TAB, "Terminal");
      return tab.getAttribute("aria-selected") === "true" ? `[${name}]` : name;
    });
    return `${group.dataset.chatPaneFocused === "true" ? "*" : ""}${tabs.join(" ")}`;
  });
const group = (index: number) => document.querySelectorAll<HTMLElement>("[data-chat-pane]")[index]!;
/** A group's tabs, which are in the title bar for a group at the top edge. */
const tabsOf = (group: HTMLElement) =>
  group.ownerDocument.querySelector<HTMLElement>(
    `[data-chat-pane-tab-bar="${group.dataset.chatPane}"]`,
  )!;

const TABS_CHAT = "Thread thread-tabs";

/** The app's stylesheet for one test: groups have no place or size without it. */
function appStyles(): Disposable {
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  return { [Symbol.dispose]: () => style.remove() };
}

/** The app on a chat whose message links a file, sized so clicks reach every group. */
async function openChatWithFileLink(
  toolsOpen: ClientSettings["updatePageClick"] = "tab",
  environment?: Parameters<typeof installFakeEnvironment>[1],
) {
  await using stack = new AsyncDisposableStack();
  stack.use(appStyles());
  const history = threadWithHistory("thread-tabs", 1);
  const thread = {
    ...history,
    items: history.items.map((item) =>
      item.type === "assistant_message"
        ? { ...item, text: "See [tool.ts](src/tool.ts:1) for it." }
        : item,
    ),
  };
  const path = `/${ENVIRONMENT_ID}/${thread.id}`;
  // Clicks only reach what the test browser's own window shows.
  const opened = await openAppWithTools(thread, path, 1120, [], toolsOpen, environment);
  stack.use(opened.app);
  const link = page.getByRole("link", { name: /tool\.ts/ });
  await vi.waitFor(() => expect(link.query()).not.toBeNull(), FIRST_DRAW);
  expect(shownGroups()).toEqual([`*[${TABS_CHAT}]`]);
  return { ...opened, app: stack.move(), link, path };
}

it("opens tools as tabs beside the chat", async () => {
  const { app, link } = await openChatWithFileLink();
  await using _app = app;

  // An empty group lists what it can open, by letter too.
  await userEvent.click(page.getByRole("button", { name: "All tabs and layout" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Split right" }));
  await vi.waitFor(() => expect(group(1).contains(document.activeElement)).toBe(true));
  await userEvent.keyboard("f");
  await vi.waitFor(() => expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*[Files]"]));

  // The chat stays live beside it, and its link takes the place of the file list.
  await userEvent.click(link);
  await vi.waitFor(() => expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*[tool.ts]"]));
  await vi.waitFor(() => expect(shownCode(group(1))).toContain("fromThreadRef"), FIRST_DRAW);

  // The + menu opens in its own group, whichever has the focus.
  await userEvent.click(page.getByRole("button", { name: "Open in this group" }).first());
  await vi.waitFor(() => expect(document.activeElement?.closest('[role="menu"]')).toBeTruthy());
  await userEvent.keyboard("d");
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*${TABS_CHAT} [Diff]`, "[tool.ts]"]));
});

/** The tabs beside the chat in front, the shown one marked. */
const chatColumnTabs = () =>
  Array.from(
    document.querySelectorAll('[role="tablist"][aria-label="Tabs of this chat"] [role="tab"]'),
    (tab) =>
      `${tab.querySelector(".truncate")?.textContent}${tab.ariaSelected === "true" ? "*" : ""}`,
  );
const isInColumn = () =>
  document.activeElement?.closest("[data-chat-pages]") !== null &&
  document.activeElement !== document.body;

it("opens what belongs to a session beside its chat, out to the groups and back, and reopens it there", async () => {
  const { app, link } = await openChatWithFileLink("chat");
  await using _app = app;
  await page.viewport(1900, 900);
  const column = (...tabs: string[]) =>
    vi.waitFor(() => expect(chatColumnTabs()).toEqual(tabs), FIRST_DRAW);
  const chatAlone = () => expect(shownGroups()).toEqual([`*[${TABS_CHAT}]`]);
  await userEvent.click(link);
  await column("tool.ts*");
  chatAlone();
  const code = () => shownCode(document.querySelector<HTMLElement>("[data-chat-pages]")!);
  await vi.waitFor(() => expect(code()).toContain("fromThreadRef"), FIRST_DRAW);
  await vi.waitFor(() => expect(isInColumn()).toBe(true));
  await userEvent.click(page.getByRole("button", { name: "Open in this group" }));
  await vi.waitFor(() => expect(document.activeElement?.closest('[role="menu"]')).toBeTruthy());
  await userEvent.keyboard("d");
  await column("tool.ts", "Diff*");
  await userEvent.click(link);
  await column("tool.ts*", "Diff");
  chatAlone();

  const diffTab = page.getByRole("tab", { name: "Diff" });
  await userEvent.click(diffTab);
  await userEvent.click(page.getByRole("button", { name: "Open in new tab" }));
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*${TABS_CHAT} [Diff]`]));
  await userEvent.click(diffTab, { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "Back to its chat" }));
  await column("tool.ts", "Diff*");
  chatAlone();

  // The close key acts on the tab with the keyboard, and the tab comes back at its place.
  await userEvent.click(page.getByRole("tab", { name: "tool.ts" }));
  await userEvent.keyboard("{Control>}w{/Control}");
  await column("Diff*");
  await userEvent.keyboard("{Control>}{Shift>}t{/Shift}{/Control}");
  await column("tool.ts*", "Diff");
  chatAlone();
  await userEvent.click(page.getByRole("button", { name: "Close the column" }));
  await column();
});

it("leaves a group its own tools, and gives a chat its column back when the group beside it closes", async () => {
  const { app, link, threadRef } = await openChatWithFileLink("chat");
  await using _app = app;
  await page.viewport(1500, 900);
  await userEvent.click(link);
  await vi.waitFor(() => expect(chatColumnTabs()).toEqual(["tool.ts*"]), FIRST_DRAW);
  const chat = () => document.querySelector<HTMLElement>("[data-chat-canvas]")!;
  expect(chat().inert).toBe(false);
  await userEvent.click(page.getByRole("button", { name: "All tabs and layout" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Split right" }));
  await vi.waitFor(() => expect(group(1).contains(document.activeElement)).toBe(true));
  await userEvent.keyboard("d");
  await vi.waitFor(() => expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*[Diff]"]));
  await vi.waitFor(() => expect(chatColumnTabs()).toEqual(["Chat", "tool.ts*"]));
  await act(() => useRightPanelStore.getState().closeSurface(threadRef, "diff"));
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*[${TABS_CHAT}]`]));
  await vi.waitFor(() => expect(chatColumnTabs()).toEqual(["tool.ts*"]));
  expect(chat().inert).toBe(false);
});

it("has a Chat tab only while the column covers the chat", async () => {
  const { app, link, threadRef } = await openChatWithFileLink("chat");
  await using _app = app;
  const column = (...tabs: string[]) =>
    vi.waitFor(() => expect(chatColumnTabs()).toEqual(tabs), FIRST_DRAW);
  const chat = () => document.querySelector<HTMLElement>("[data-chat-canvas]")!;
  await page.viewport(900, 900);
  await userEvent.click(link);
  await column("Chat", "tool.ts*");
  expect(chat().inert).toBe(true);
  const { height } = chat().getBoundingClientRect();

  const chatTab = page.getByRole("tab", { name: "Chat", exact: true });
  await userEvent.click(chatTab);
  await column("Chat*", "tool.ts");
  expect([chat().inert, chat().getBoundingClientRect().height]).toEqual([false, height]);
  expect(page.getByRole("button", { name: "Close Chat" }).query()).toBeNull();
  const box = page.getByRole("textbox", { name: `Message ${TABS_CHAT}` });
  await vi.waitFor(() => expect(box.element().contains(document.activeElement)).toBe(true));
  // An agent shows something: the chat stays in front.
  await act(() =>
    useRightPanelStore
      .getState()
      .openProactive(
        threadRef,
        { kind: "diff", turnId: RunId.make("run") },
        useRightPanelStore.getState().getUserActionRevision(threadRef),
      ),
  );
  await column("Chat*", "tool.ts", "Diff");
  await userEvent.click(link);
  await column("Chat", "tool.ts*", "Diff");

  (page.getByRole("tab", { name: "tool.ts" }).element() as HTMLElement).focus();
  await userEvent.keyboard("{ArrowLeft}");
  await column("Chat*", "tool.ts", "Diff");
  expect(chatTab.element()).toBe(document.activeElement);
  await page.viewport(1900, 900);
  await column("tool.ts*", "Diff");
  expect(chat().inert).toBe(false);
});

it("opens a session's files from its title bar, here or in another program, and says what the machine does", async () => {
  const readLoad = vi.fn(() =>
    Effect.succeed({
      sampledAt: 0,
      cpuUtilization: 0.9,
      cpuCount: 8,
      availableMemoryBytes: 8_000_000_000,
      totalMemoryBytes: 16_000_000_000,
    }),
  );
  using _load = answerRpc(WS_METHODS.serverGetHostResources, readLoad);
  const openFolder = vi.fn((_input: unknown) => Effect.undefined);
  using _open = answerRpc(WS_METHODS.shellOpenInEditor, openFolder);
  const { app } = await openChatWithFileLink("chat", {
    availableEditors: ["vscode", "file-manager"],
    hostPressure: { ...CALM_HOST_PRESSURE, cpu: "severe" },
  });
  await using _app = app;
  await page.viewport(1500, 900);
  const files = page.getByRole("button", { name: "Files", exact: true });
  await userEvent.click(files);
  await vi.waitFor(() => expect(chatColumnTabs()).toEqual(["Files*"]), FIRST_DRAW);

  await userEvent.click(page.getByRole("button", { name: "Open folder with" }));
  const rows = page.getByRole("menuitem");
  await vi.waitFor(() =>
    expect(rows.elements().map((row) => row.textContent)).toEqual(["Files", "VS CodeCtrl+O"]),
  );
  await userEvent.click(rows.first());
  await vi.waitFor(() =>
    expect(openFolder.mock.lastCall?.[0]).toMatchObject({ editor: "file-manager" }),
  );
  // Opening the folder once leaves the shortcut with the editor.
  await userEvent.keyboard("{Control>}o{/Control}");
  await vi.waitFor(() => expect(openFolder.mock.lastCall?.[0]).toMatchObject({ editor: "vscode" }));

  expect(readLoad).not.toHaveBeenCalled();
  const load = page.getByRole("button", { name: "Machine load" });
  expect(load.element().querySelector("[data-level]")).toHaveAttribute("data-level", "severe");
  await userEvent.click(load);
  await expect.element(load).toHaveAccessibleDescription(/CPU: 90%.*Memory: .*Disk: Unavailable/);
  await userEvent.keyboard("{Escape}");
  await expect.element(load).not.toHaveAccessibleDescription(/CPU/);
  // The pointer still rests there, and nothing is read until it asks again.
  expect(readLoad).toHaveBeenCalledOnce();
  const enter = { bubbles: true, relatedTarget: document.body };
  await act(() => void load.element().dispatchEvent(new PointerEvent("pointerover", enter)));
  await vi.waitFor(() => expect(readLoad).toHaveBeenCalledTimes(2));
});

it("keeps a previewed file beside its chat by its menu, a double click and an edit, and no other", async () => {
  const { app, threadRef } = await openChatWithFileLink("chat");
  await using _app = app;
  await page.viewport(1900, 900);
  const column = (...tabs: string[]) =>
    vi.waitFor(() => expect(chatColumnTabs()).toEqual(tabs), FIRST_DRAW);
  const preview = (path: string) =>
    act(() =>
      useRightPanelStore.getState().openFile(threadRef, `src/${path}`, undefined, "preview"),
    );
  await preview("a.ts");
  await column("a.ts*");
  await preview("b.ts");
  await column("b.ts*");
  await userEvent.click(page.getByRole("tab", { name: "b.ts" }), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "Keep open" }));
  await preview("c.ts");
  await column("b.ts", "c.ts*");
  await userEvent.dblClick(page.getByRole("tab", { name: "c.ts" }));
  await preview("d.ts");
  await column("b.ts", "c.ts", "d.ts*");
  // As the editor does with the first letter typed.
  await act(() => useRightPanelStore.getState().keepFile(threadRef, "src/d.ts"));
  await preview("e.ts");
  await column("b.ts", "c.ts", "d.ts", "e.ts*");
  // What changed while the chat was closed is so when it comes back.
  await userEvent.click(page.getByRole("button", { name: `Close ${TABS_CHAT}` }));
  await vi.waitFor(() => expect(document.querySelector("[data-chat-pages]")).toBeNull());
  await act(() => useRightPanelStore.getState().keepFile(threadRef, "src/e.ts"));
  await userEvent.keyboard("{Control>}{Shift>}t{/Shift}{/Control}");
  await column("b.ts", "c.ts", "d.ts", "e.ts*");
  await preview("f.ts");
  await column("b.ts", "c.ts", "d.ts", "e.ts", "f.ts*");
});

it("gives the keys to the tab in use: a page beside the chat, or a file of its side chat", async () => {
  const openFolder = vi.fn((_input: { readonly cwd: string }) => Effect.undefined);
  using _open = answerRpc(WS_METHODS.shellOpenInEditor, openFolder);
  // The app registers this command at startup (appInit).
  using _favorite = { [Symbol.dispose]: registerOpenFavoriteEditorCommand() };
  const parent = threadWithHistory("thread-keys", 1);
  const side = { ...threadWithHistory("thread-keys-side", 1), sideChatOf: parent.id };
  using _styles = appStyles();
  const { app, editor, threadRef } = await openAppWithTools(
    parent,
    `/${ENVIRONMENT_ID}/${parent.id}`,
    1600,
    [side],
    "chat",
    { availableEditors: ["vscode"] },
  );
  await using _app = app;
  const column = (...tabs: string[]) =>
    vi.waitFor(() => expect(chatColumnTabs()).toEqual(tabs), FIRST_DRAW);
  const lastOpened = (cwd: string) =>
    vi.waitFor(() => expect(openFolder.mock.lastCall?.[0]).toMatchObject({ cwd }), FIRST_DRAW);
  const { layout } = await loadVscodeLayout();
  const sideRef = scopeThreadRef(ENVIRONMENT_ID, side.id);
  await vi.waitFor(() => expect(shownGroups()).toEqual(["*[Thread thread-keys]"]), FIRST_DRAW);
  await layout.openThreadInChatPane(
    editor.router,
    { kind: "server", threadRef: sideRef },
    "pinned",
    0,
  );
  await column("Thread thread-keys-side*");
  const openFile = async (ref: ScopedThreadRef, path: string) => {
    await act(() => useRightPanelStore.getState().openFile(ref, path));
    await vi.waitFor(() => expect(isInColumn()).toBe(true), FIRST_DRAW);
  };
  const pressOpen = async () => {
    const open = "[data-chat-pages] [data-open-favorite-editor]:enabled";
    await vi.waitFor(() => expect(document.querySelector(open)).not.toBeNull(), FIRST_DRAW);
    await userEvent.keyboard("{Control>}o{/Control}");
  };
  await openFile(sideRef, "src/side.ts");
  await column("Thread thread-keys-side", "side.ts*");
  await pressOpen();
  await lastOpened("/workspace/render/src/side.ts");
  await openFile(threadRef, "src/main.ts");
  await column("Thread thread-keys-side", "side.ts", "main.ts*");
  await pressOpen();
  await lastOpened("/workspace/render/src/main.ts");
  // In the message box the key is for the folder, as its title bar says.
  const box = page.getByRole("textbox", { name: "Message Thread thread-keys", exact: true });
  await userEvent.click(box);
  await userEvent.keyboard("{Control>}o{/Control}");
  await lastOpened("/workspace/render");

  // A desktop page is drawn in a layer of its own, and sends its keys on as menu actions.
  const pages = document.querySelector<HTMLElement>("[data-chat-pages]")!;
  const slot = document.createElement("div");
  slot.dataset.browserSurfaceSlot = "page-1";
  const layer = document.createElement("div");
  layer.dataset.previewViewport = "page-1";
  const guest = document.createElement("webview");
  guest.tabIndex = -1;
  layer.append(guest);
  pages.append(slot);
  document.body.append(layer);
  using _layer = {
    [Symbol.dispose]: () => {
      layer.remove();
      slot.remove();
    },
  };
  guest.focus();
  expect(document.activeElement).toBe(guest);
  await act(() => void dispatchMenuAction("rightPanel.close"));
  await column("Thread thread-keys-side", "side.ts*");
  expect(shownGroups()).toEqual(["*[Thread thread-keys]"]);
});

it("opens files beside a chat that has no message yet, and both come back after closing", async () => {
  const { app } = await openChatWithFileLink("chat");
  await using _app = app;
  await page.viewport(1500, 900);
  await userEvent.click(page.getByRole("button", { name: "Open in this group" }));
  await vi.waitFor(() => expect(document.activeElement?.closest('[role="menu"]')).toBeTruthy());
  await userEvent.keyboard("n");
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*${TABS_CHAT} [New thread]`]), FIRST_DRAW);
  await userEvent.click(page.getByRole("button", { name: "Files", exact: true }));
  await vi.waitFor(() => expect(chatColumnTabs()).toEqual(["Files*"]), FIRST_DRAW);
  await userEvent.click(page.getByRole("button", { name: "Close New thread" }));
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*[${TABS_CHAT}]`]));
  await userEvent.keyboard("{Control>}{Shift>}t{/Shift}{/Control}");
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*${TABS_CHAT} [New thread]`]), FIRST_DRAW);
  await vi.waitFor(() => expect(chatColumnTabs()).toEqual(["Files*"]));
});

it("shows pull requests as one tab, from the menu and from a link", async () => {
  const { app, editor } = await openChatWithFileLink();
  await using _app = app;
  await userEvent.click(page.getByRole("button", { name: "Open in this group" }));
  await vi.waitFor(() => expect(document.activeElement?.closest('[role="menu"]')).toBeTruthy());
  await userEvent.keyboard("r");
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*${TABS_CHAT} [Pull requests]`]));
  const search = page.getByRole("searchbox", { name: "Search pull requests" });
  await search.fill("mine");

  // A link leads to the open tab, which keeps its filters, and the address stays the chat's.
  await userEvent.click(page.getByRole("tab", { name: TABS_CHAT }));
  await act(() =>
    editor.router.navigate({ to: "/pull-requests", search: { state: "open" } as never }),
  );
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*${TABS_CHAT} [Pull requests]`]));
  await expect.element(search).toHaveValue("mine");
  expect(editor.router.state.location.pathname).not.toBe("/pull-requests");
});

it("opens the first match of the tab search with Enter", async () => {
  const { app, threadRef } = await openChatWithFileLink();
  await using _app = app;
  for (const name of ["a", "b", "c", "d", "e", "f", "g", "h", "match-1", "match-2"]) {
    await act(() => useRightPanelStore.getState().openFile(threadRef, `src/${name}.ts`));
  }
  for (const [keys, opened] of [
    ["{Enter}", "[match-1.ts]"],
    // One chosen with the arrow keys comes before the first.
    ["{ArrowDown}{ArrowDown}{Enter}", "[match-2.ts]"],
  ] as const) {
    await userEvent.click(page.getByRole("button", { name: "All tabs and layout" }).last());
    await userEvent.type(page.getByPlaceholder("Search tabs"), "match");
    await vi.waitFor(() =>
      expect(document.querySelectorAll('[role="menuitemradio"]').length).toBe(2),
    );
    await userEvent.keyboard(keys);
    await vi.waitFor(() => expect(shownGroups().join(" ")).toContain(opened));
    await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull());
  }
});

it("keeps the tabs and the composer of a 360px group in reach", async () => {
  const { app, threadRef } = await openChatWithFileLink();
  await using _app = app;
  const panels = () => useRightPanelStore.getState();
  await act(() => panels().open(threadRef, "diff"));
  await act(() => panels().openFile(threadRef, "src/a-component-with-a-long-name.ts"));
  await act(() => panels().openFile(threadRef, "src/another-component.ts"));
  await vi.waitFor(() => expect(shownGroups()).toHaveLength(2));
  const width = (index: number) => Math.round(group(index).getBoundingClientRect().width);

  // A double-click on a tab leaves the other groups their smallest width.
  await userEvent.dblClick(page.getByRole("tab", { name: TABS_CHAT }));
  await vi.waitFor(() => expect(width(1)).toBe(360));
  await userEvent.click(page.getByRole("button", { name: "All tabs and layout" }).last());
  await userEvent.click(page.getByRole("menuitemradio", { name: "Diff" }));
  await vi.waitFor(() =>
    expect(shownGroups()[1]).toBe("*[Diff] a-component-with-a-long-name.ts another-component.ts"),
  );

  await userEvent.dblClick(page.getByRole("tab", { name: "Diff" }));
  await vi.waitFor(() => expect(width(0)).toBe(360));
  const footer = group(0).querySelector("[data-chat-composer-footer]")!;
  await vi.waitFor(() => {
    for (const [line, fewest] of [
      [footer, 2],
      [group(0).querySelector("[data-composer-format-bar]")!, 6],
    ] as const) {
      const row = line.getBoundingClientRect();
      const buttons = Array.from(line.querySelectorAll("button"))
        .filter((button) => button.checkVisibility({ visibilityProperty: true }))
        .map((button) => button.getBoundingClientRect())
        .toSorted((a, b) => a.left - b.left);
      expect(buttons.length).toBeGreaterThanOrEqual(fewest);
      expect(buttons[0]!.left).toBeGreaterThanOrEqual(row.left);
      expect(buttons.at(-1)!.right).toBeLessThanOrEqual(row.right);
      for (const [index, button] of buttons.entries()) {
        if (index > 0) expect(button.left).toBeGreaterThanOrEqual(buttons[index - 1]!.right);
      }
    }
    const model = footer.querySelector("[data-chat-provider-model-picker-label]")!;
    expect(model.scrollWidth).toBeLessThanOrEqual(model.clientWidth);
  });
});

it("lists the machines for a click on the terminal button, and shows or hides the bar from there", async () => {
  const { app } = await openChatWithFileLink();
  await using _app = app;
  await using _other = await connectMachine(
    EnvironmentId.make("environment-render-other"),
    "Other",
  );
  using _attach = answerRpc(WS_METHODS.terminalAttach, () => Stream.never);
  using _open = answerRpc(WS_METHODS.terminalOpen, () => Effect.never);
  const button = page.getByRole("button", { name: "Terminal", exact: true });
  const started = page
    .getByRole("tablist", { name: "Terminals" })
    .getByRole("tab", { name: "Terminal 1 · Render scenarios" });
  const show = page.getByRole("menuitem", { name: /^Show the terminals/ });
  const hide = page.getByRole("menuitem", { name: /^Hide the terminals/ });

  await vi.waitFor(() => expect(button.query()).not.toBeNull(), FIRST_DRAW);
  await userEvent.click(button);
  const elsewhere = page.getByRole("menuitem", { name: /same project$/ });
  await expect.element(elsewhere).toBeVisible();
  // The click alone shows and starts nothing.
  expect(started.query()).toBeNull();
  await userEvent.click(elsewhere);
  await expect.element(started).toBeVisible();

  await userEvent.click(button);
  await userEvent.click(hide);
  await vi.waitFor(() => expect(started.query()).toBeNull());
  await userEvent.click(button, { button: "right" });
  await userEvent.click(show);
  await expect.element(started).toBeVisible();
});

it("keeps a terminal on another machine, which belongs to no chat, as a tab until it is closed", async () => {
  const other = EnvironmentId.make("environment-render-other");
  const { app, editor, path, threadRef } = await openChatWithFileLink();
  await using _app = app;
  await using _other = await connectMachine(other, "Other");
  const attached: Array<TerminalAttachInput & { readonly on: EnvironmentId }> = [];
  using _attach = answerRpc(
    WS_METHODS.terminalAttach,
    (input: TerminalAttachInput, on: EnvironmentId) => {
      attached.push({ ...input, on });
      return Stream.never;
    },
  );
  const opened: Array<readonly [EnvironmentId, string]> = [];
  using _open = answerRpc(
    WS_METHODS.terminalOpen,
    ({ threadId }: TerminalOpenInput, on: EnvironmentId) => {
      opened.push([on, threadId]);
      return Effect.never;
    },
  );
  const closed: TerminalCloseInput[] = [];
  using _close = answerRpc(WS_METHODS.terminalClose, (input: TerminalCloseInput) =>
    Effect.sync(() => void closed.push(input)),
  );

  const entry = page.getByRole("menuitem", { name: /^Terminal/ });
  const elsewhere = page.getByRole("menuitem", { name: /same project$/ });
  const showPlaces = async () => {
    await userEvent.click(page.getByRole("button", { name: "Open in this group" }));
    await userEvent.hover(entry);
    await vi.waitFor(() => expect(elsewhere.query()).not.toBeNull(), FIRST_DRAW);
  };
  // The entry itself opens one in the chat's folder, also after the pointer was on the machines.
  await showPlaces();
  await userEvent.hover(elsewhere);
  await userEvent.click(entry);
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*${TABS_CHAT} [Terminal 1]`]));
  expect(entry.query()).toBeNull();
  await vi.waitFor(() => expect(opened).toEqual([[ENVIRONMENT_ID, threadRef.threadId]]));
  await showPlaces();
  await userEvent.click(elsewhere);
  // Both machines answer with the fixture's name.
  const terminalTab = "Terminal 1 · Render scenarios";
  const withTerminal = [`*${TABS_CHAT} Terminal 1 [${terminalTab}]`];
  await vi.waitFor(() => expect(shownGroups()).toEqual(withTerminal));
  await vi.waitFor(() => expect(attached).toHaveLength(1), FIRST_DRAW);
  const { terminalId } = attached[0]!;
  expect(attached[0]).toMatchObject({
    on: other,
    threadId: MACHINE_TERMINALS_THREAD_ID,
    cwd: "/workspace/render",
  });
  // The URL keeps naming the chat: no page is at the terminal's own owner.
  const { state } = editor.router.history.location;
  expect(editor.router.state.location.pathname).toBe(path);

  await editor[Symbol.asyncDispose]();
  await using _reloaded = await openEditorWindow(path, state);
  await vi.waitFor(() => expect(shownGroups()).toEqual(withTerminal), FIRST_DRAW);
  await vi.waitFor(() => expect(attached.at(-1)).toMatchObject({ terminalId, on: other }));

  // In the bar it is the same shell on that machine, and it comes back up as it was.
  const drawerTab = page
    .getByRole("tablist", { name: "Terminals" })
    .getByRole("tab", { name: terminalTab });
  await userEvent.click(page.getByRole("tab", { name: terminalTab }), { button: "right" });
  await userEvent.click(page.getByText("Move to the terminal bar"));
  await expect.element(drawerTab).toBeVisible();
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*${TABS_CHAT} [Terminal 1]`]));
  await userEvent.click(drawerTab, { button: "right" });
  await userEvent.click(page.getByText("Open to the side"));
  await vi.waitFor(() => expect(shownGroups()[1]).toBe(`*[${terminalTab}]`));
  const elsewhereAttached = attached.filter(({ on }) => on === other);
  expect(new Set(elsewhereAttached.map((input) => input.terminalId))).toEqual(
    new Set([terminalId]),
  );
  expect(elsewhereAttached.at(-1)).toMatchObject({ cwd: "/workspace/render" });

  await userEvent.click(page.getByRole("button", { name: `Close ${terminalTab}` }));
  await userEvent.click(page.getByRole("alertdialog").getByRole("button").last());
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*${TABS_CHAT} [Terminal 1]`]));
  expect(closed).toEqual([
    { threadId: MACHINE_TERMINALS_THREAD_ID, terminalId, deleteHistory: true },
  ]);
});

it("gives a terminal tab dragged to an edge its own group", async () => {
  const { app, threadRef } = await openChatWithFileLink();
  await using _app = app;
  await act(() => useRightPanelStore.getState().open(threadRef, "diff"));
  await act(() => useRightPanelStore.getState().openTerminal(threadRef, TOOL_TERMINAL_ID));
  await vi.waitFor(() => expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*Diff [Terminal]"]));
  const target = group(1).getBoundingClientRect();
  const tab = page.getByRole("tab", { name: TERMINAL_TAB }).element();
  const from = tab.getBoundingClientRect();
  const pointer = (on: EventTarget, type: string, x: number, y: number) =>
    on.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        isPrimary: true,
        pointerId: 1,
        pointerType: "mouse",
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: x,
        clientY: y,
      }),
    );
  // Above the strip along the bottom that takes a terminal to the bar.
  const edge = [target.left + target.width / 2, target.bottom - 50] as const;
  pointer(tab, "pointerdown", from.left + 20, from.top + 10);
  pointer(document, "pointermove", from.left + 40, from.top + 60);
  pointer(document, "pointermove", ...edge);
  await vi.waitFor(() => expect(group(1).dataset.chatPaneDrop).toBe("down"));
  pointer(document, "pointerup", ...edge);
  await vi.waitFor(() =>
    expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "[Diff]", "*[Terminal]"]),
  );
  await vi.waitFor(
    () => expect(document.querySelectorAll('[data-terminal-owner="right-panel"]')).toHaveLength(1),
    FIRST_DRAW,
  );
});

it("folds the terminal bar to its title row, and moves a terminal to the side and back", async () => {
  const { app, threadRef } = await openChatWithFileLink();
  await using _app = app;
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*[${TABS_CHAT}]`]));
  await act(() => showInTerminalBar(threadRef, TOOL_TERMINAL_ID));
  const drawer = () => document.querySelector<HTMLElement>('[data-terminal-owner="drawer"]')!;
  const drawerTabs = page.getByRole("tablist", { name: "Terminals" });
  await vi.waitFor(() => expect(drawer().offsetHeight).toBeGreaterThan(150), FIRST_DRAW);
  const pointer = (on: EventTarget, type: string, x: number, y: number) =>
    on.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        isPrimary: true,
        pointerId: 1,
        pointerType: "mouse",
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: x,
        clientY: y,
      }),
    );

  // Pulled down to its title row, and opened again by its tab.
  const { top, left } = drawer().getBoundingClientRect();
  const edge = document.elementFromPoint(left + 40, top) as HTMLElement;
  expect(edge.className).toContain("cursor-row-resize");
  // It leaves the tabs under the line alone.
  expect(drawer().contains(document.elementFromPoint(left + 40, top + 4))).toBe(true);
  edge.setPointerCapture = () => {};
  pointer(edge, "pointerdown", 500, top);
  const height = drawer().offsetHeight;
  pointer(edge, "pointermove", 500, top + 20);
  expect(drawer().offsetHeight).toBe(height - 20);
  pointer(edge, "pointermove", 500, window.innerHeight - 20);
  await vi.waitFor(() => expect(drawer().offsetHeight).toBeLessThan(50));
  pointer(edge, "pointerup", 500, window.innerHeight - 20);
  await expect.element(page.getByRole("button", { name: "Unfold the terminal" })).toBeVisible();
  await userEvent.click(drawerTabs.getByRole("tab", { name: TERMINAL_TAB }));
  await vi.waitFor(() => expect(drawer().offsetHeight).toBeGreaterThan(150));

  // Dropped on the right edge of the chat it is a tab there, and the bar is empty.
  const tab = drawerTabs.getByRole("tab", { name: TERMINAL_TAB }).element();
  const from = tab.getBoundingClientRect();
  const chat = group(0).getBoundingClientRect();
  const side = [chat.right - 20, chat.top + 100] as const;
  pointer(tab, "pointerdown", from.left + 20, from.top + 10);
  pointer(document, "pointermove", from.left + 40, from.top - 60);
  pointer(document, "pointermove", ...side);
  await vi.waitFor(() => expect(group(0).dataset.chatPaneDrop).toBe("right"));
  pointer(document, "pointerup", ...side);
  await vi.waitFor(() => expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*[Terminal]"]));
  await vi.waitFor(() => expect(drawer()).toBeNull());

  await userEvent.click(page.getByRole("tab", { name: TERMINAL_TAB }), { button: "right" });
  await userEvent.click(page.getByText("Move to the terminal bar"));
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*[${TABS_CHAT}]`]));
  await expect.element(drawerTabs.getByRole("tab", { name: TERMINAL_TAB })).toBeVisible();
});

it("opens a tab's menu for a right-click on it, not for one on the title bar", async () => {
  const { app } = await openChatWithFileLink();
  await using _app = app;
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*[${TABS_CHAT}]`]));
  const tab = tabsOf(group(0)).querySelector<HTMLElement>('[role="tab"]')!;
  await userEvent.click(tab);
  tab.focus();
  // As Windows sends it: to what has the focus, with no press on the tab.
  const strayed = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: -1 });
  await act(() => void tab.dispatchEvent(strayed));
  expect(strayed.defaultPrevented).toBe(true);
  expect(page.getByText("Close others").query()).toBeNull();
  await userEvent.click(tab, { button: "right" });
  await expect.element(page.getByText("Close others")).toBeVisible();
});

it("closes the other tabs of a group from a tab's menu after asking once", async () => {
  const { app, threadRef } = await openChatWithFileLink();
  await using _app = app;
  await act(() => useRightPanelStore.getState().open(threadRef, "diff"));
  await act(() => useRightPanelStore.getState().openTerminal(threadRef, TOOL_TERMINAL_ID));
  await act(() => useRightPanelStore.getState().openTerminal(threadRef, "term-other"));
  const all = [`[${TABS_CHAT}]`, "*Diff Terminal [term-other]"];
  await vi.waitFor(() => expect(shownGroups()).toEqual(all));
  // The new terminal takes the keyboard once it draws.
  await vi.waitFor(
    () => expect(document.activeElement?.closest("[data-terminal-owner]")).not.toBeNull(),
    FIRST_DRAW,
  );
  const closeOthers = async () => {
    tabsOf(group(1)).querySelector<HTMLElement>('[role="tab"]')!.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await userEvent.click(page.getByText("Close others"));
  };
  const answer = async (which: "first" | "last") => {
    const question = page.getByRole("alertdialog");
    await vi.waitFor(() =>
      expect(question.element().textContent).toMatch(/^Close 2 terminals.*"term-other"/),
    );
    await userEvent.click(question.getByRole("button")[which]());
    await vi.waitFor(() => expect(question.query()).toBeNull());
  };

  await closeOthers();
  await answer("first");
  expect(shownGroups()).toEqual(all);

  await closeOthers();
  await answer("last");
  await vi.waitFor(() => expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*[Diff]"]));
});

it("closes only the focused group's shown tab, wherever the keyboard is, and reopens it", async () => {
  const { app, threadRef, link } = await openChatWithFileLink();
  await using _app = app;
  await userEvent.click(link);
  await vi.waitFor(() => expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*[tool.ts]"]));
  await act(() => useRightPanelStore.getState().open(threadRef, "diff"));
  await act(() => useRightPanelStore.getState().openTerminal(threadRef, TOOL_TERMINAL_ID));
  await vi.waitFor(() =>
    expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*tool.ts Diff [Terminal]"]),
  );
  const close = () => userEvent.keyboard("{Control>}w{/Control}");
  const reopen = () => userEvent.keyboard("{Control>}{Shift>}t{/Shift}{/Control}");

  // From inside a terminal, after asking.
  await vi.waitFor(
    () => expect(document.activeElement?.closest("[data-terminal-owner]")).not.toBeNull(),
    FIRST_DRAW,
  );
  await close();
  await userEvent.click(page.getByRole("alertdialog").getByRole("button").last());
  await vi.waitFor(() => expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*tool.ts [Diff]"]));

  // From inside the file editor.
  await userEvent.click(page.getByRole("tab", { name: "tool.ts" }));
  await vi.waitFor(() => expect(shownCode(group(1))).toContain("fromThreadRef"), FIRST_DRAW);
  await userEvent.click(group(1).querySelector("diffs-container")!);
  await close();
  await vi.waitFor(() => expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*[Diff]"]));
  await reopen();
  await vi.waitFor(() => expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*[tool.ts] Diff"]));

  // From inside the composer.
  await userEvent.click(page.getByTestId("composer-editor"));
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*[${TABS_CHAT}]`, "[tool.ts] Diff"]));
  await close();
  await vi.waitFor(() => expect(shownGroups()).toEqual(["*[tool.ts] Diff"]));
  await reopen();
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*[${TABS_CHAT}]`, "[tool.ts] Diff"]));
});

/** Drags a tab of this window over the top left of an element in another one; the result drops it. */
function dragToWindow(tab: Element, view: Window, target: Element) {
  const from = tab.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  const side = Math.max(0, (view.outerWidth - view.innerWidth) / 2);
  const top = Math.max(0, view.outerHeight - view.innerHeight - side);
  const drag = (on: EventTarget, type: string, point: Partial<PointerEventInit>) =>
    on.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        isPrimary: true,
        pointerId: 1,
        pointerType: "mouse",
        button: type === "pointermove" ? -1 : 0,
        buttons: type === "pointerup" ? 0 : 1,
        view: window,
        ...point,
      }),
    );
  const over = {
    clientX: -5000,
    clientY: -5000,
    screenX: Math.round(view.screenX + side + to.left + 4),
    screenY: Math.round(view.screenY + top + to.top + 4),
  };
  drag(tab, "pointerdown", { clientX: from.left + 20, clientY: from.top + 10 });
  drag(document, "pointermove", over);
  return () => void drag(document, "pointerup", over);
}

it("gives a window its own tabs, takes tabs dragged to it, and returns them when it closes", async () => {
  const { app, threadRef } = await openChatWithFileLink();
  await using _app = app;
  const writes: string[] = [];
  using _writes = answerRpc(
    WS_METHODS.projectsWriteFile,
    (input: { readonly relativePath: string; readonly contents: string }) =>
      Effect.sync(() => {
        writes.push(input.contents);
        return { relativePath: input.relativePath };
      }),
  );
  using _reads = answerRpc(
    WS_METHODS.projectsReadFile,
    ({ relativePath }: { readonly relativePath: string }) =>
      Effect.sync(() => {
        const contents = writes.at(-1) ?? "const fromThreadRef = true;\n";
        return { relativePath, contents, byteLength: contents.length, truncated: false };
      }),
  );
  const toolTab = (surfaceId: string) => ({ kind: "tool", threadRef, surfaceId }) as const;
  const windows = () => useThreadPopoutStore.getState().popouts.map((popout) => popout.window);
  using _windows = { [Symbol.dispose]: closeAllThreadPopouts };
  const terminals = () =>
    [document, ...windows().map((view) => view.document)].map(
      (doc) => doc.querySelectorAll('[data-terminal-owner="right-panel"]').length,
    );
  const panel = useRightPanelStore.getState();
  await act(() => panel.openFile(threadRef, "src/tool.ts"));
  await vi.waitFor(() => expect(shownCode(group(1))).toContain("fromThreadRef"), FIRST_DRAW);
  const editor = () => group(1).querySelector("diffs-container")!;
  await vi.waitFor(
    () => expect(editor().shadowRoot!.querySelector('[contenteditable="true"]')).not.toBeNull(),
    FIRST_DRAW,
  );
  await userEvent.click(editor());
  await userEvent.keyboard("edited");
  await vi.waitFor(() => expect(shownCode(group(1))).toContain("edited"));
  await act(() => panel.openTerminal(threadRef, TOOL_TERMINAL_ID));
  const all = [`[${TABS_CHAT}]`, "*tool.ts [Terminal]"];
  await vi.waitFor(() => expect(shownGroups()).toEqual(all));
  await vi.waitFor(() => expect(terminals()).toEqual([1]), FIRST_DRAW);

  await act(() => moveTabToNewWindow(toolTab(`terminal:${TOOL_TERMINAL_ID}`)));
  await vi.waitFor(() => expect(terminals()).toEqual([0, 1]), FIRST_DRAW);
  expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*[tool.ts]"]);
  // Asking for it again shows its window, not a second terminal.
  await act(() => panel.openTerminal(threadRef, TOOL_TERMINAL_ID));
  expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*[tool.ts]"]);
  const [view] = windows() as [Window];
  await vi.waitFor(() => expect(view.document.title).toMatch(TERMINAL_TAB));

  // A file dropped on the window's tabs keeps the edit made here.
  const strip = view.document.querySelector('[data-chat-pane-tabs] [role="tab"]')!;
  const drop = dragToWindow(page.getByRole("tab", { name: /tool\.ts/ }).element(), view, strip);
  await vi.waitFor(() =>
    expect(view.document.querySelector('[data-chat-pane-insert="before"]')).not.toBeNull(),
  );
  await act(drop);
  await vi.waitFor(() => {
    expect(shownGroups()).toEqual([`*[${TABS_CHAT}]`]);
    expect(shownGroups(view.document)).toEqual(["*[tool.ts] Terminal"]);
    expect(shownCode(view.document)).toContain("edited");
    expect(writes.at(-1)).toContain("edited");
  }, FIRST_DRAW);
  // The keyboard goes with the tab.
  await vi.waitFor(() =>
    expect(view.document.activeElement?.closest('[data-workspace-area="panel"]')).not.toBeNull(),
  );
  await act(() => view.close());
  await vi.waitFor(
    () => expect(shownGroups()).toEqual([`*${TABS_CHAT} [tool.ts] Terminal`]),
    SLOW_MACHINE,
  );
  expect(windows()).toEqual([]);
});

it("opens one window for a saved one when the layout restarts while it opens", async () => {
  const chat = (id: string) =>
    ({ kind: "server", threadRef: scopeThreadRef(ENVIRONMENT_ID, ThreadId.make(id)) }) as const;
  const layout = openChatTab(EMPTY_CHAT_PANE_LAYOUT, chat("restart-main"), "pinned");
  const saved = openPaneWindow({ layout, windows: [] }, chat("restart-other"), null);
  useChatPaneStore.setState(saved);
  using _layouts = {
    [Symbol.dispose]: () =>
      useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [] }),
  };
  using open = vi.spyOn(window, "open");
  const opened = () => open.mock.results.map(({ value }) => value as Window);
  const start = () =>
    startPaneWindows(
      () => null,
      () => {},
    );
  // The first stop comes before the native window exists, the second while it gets ready.
  start()();
  const stop = start();
  await vi.waitFor(() => expect(opened()).toHaveLength(1));
  stop();
  using _windows = { [Symbol.dispose]: start() };
  await vi.waitFor(() => expect(useThreadPopoutStore.getState().popouts).toHaveLength(1));
  await vi.waitFor(() => expect(opened().filter((view) => !view.closed)).toHaveLength(1));
  expect(useChatPaneStore.getState()).toMatchObject(saved);
});

it("opens the palette in the window with the keyboard, for the chat that window is on", async () => {
  using _styles = appStyles();
  const [shown, moved] = [
    threadWithHistory("palette-main", 1),
    threadWithHistory("palette-other", 1),
  ];
  const { app } = await openAppWithTools(shown, `/${ENVIRONMENT_ID}/${shown.id}`, 1120, [moved]);
  await using _app = app;
  using _windows = { [Symbol.dispose]: closeAllThreadPopouts };
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*[Thread ${shown.id}]`]), FIRST_DRAW);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, moved.id);
  await act(() => moveTabToNewWindow({ kind: "server", threadRef }));
  const view = await vi.waitFor(() => {
    const [popout] = useThreadPopoutStore.getState().popouts;
    expect(popout && shownGroups(popout.window.document)).toEqual([`*[Thread ${moved.id}]`]);
    return popout!.window;
  }, FIRST_DRAW);
  // Each window has a composer of its own: a reply here must not go to the other chat's draft.
  await page.getByRole("button", { name: "Reply to this response" }).first().click();
  const replyTo = (id: ThreadId) =>
    useComposerDraftStore.getState().getComposerDraft(scopeThreadRef(ENVIRONMENT_ID, id))?.replyTo;
  await vi.waitFor(() => expect(replyTo(shown.id)).toBeTruthy());
  expect(replyTo(moved.id)).toBeFalsy();

  // A tool of the chat has the focus, as when the user reads its diff.
  await act(() => useRightPanelStore.getState().open(threadRef, "diff"));
  await vi.waitFor(() => expect(shownGroups(view.document).join(" ")).toContain("*[Diff]"));

  const { KeyboardEvent: ViewKeyboardEvent } = view as unknown as typeof window;
  const press = (key: string, init: KeyboardEventInit = {}) =>
    act(
      () =>
        void (view.document.activeElement ?? view.document.body).dispatchEvent(
          new ViewKeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
        ),
    );
  const mod = navigator.platform.startsWith("Mac") ? { metaKey: true } : { ctrlKey: true };
  // A new chat opens where its key was pressed.
  await press("o", { code: "KeyO", shiftKey: true, ...mod });
  await vi.waitFor(() => expect(shownGroups(view.document).join(" ")).toContain("[New thread]"));
  expect(shownGroups()).toEqual([`*[Thread ${shown.id}]`]);
  await act(() => useRightPanelStore.getState().open(threadRef, "diff"));
  await vi.waitFor(() => expect(shownGroups(view.document).join(" ")).toContain("[Diff]"));

  await press("k", { code: "KeyK", ...mod });
  const archive = await vi.waitFor(() => {
    const row = [...view.document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) =>
      option.textContent.includes("Archive"),
    );
    expect(row).toBeDefined();
    return row!;
  });
  expect(document.querySelector("[data-command-palette]")).toBeNull();
  await act(() => archive.click());
  await vi.waitFor(() =>
    expect(dispatchedCommands().filter((command) => command.type === "thread.archive")).toEqual([
      expect.objectContaining({ threadId: moved.id }),
    ]),
  );
});

it("opens a chat's later tools in the window it moved to, and leaves the main one alone", async () => {
  const { app, threadRef, editor } = await openChatWithFileLink();
  await using _app = app;
  using _windows = { [Symbol.dispose]: closeAllThreadPopouts };
  const { href } = editor.router.history.location;
  await act(() => moveTabToNewWindow({ kind: "server", threadRef }));
  const view = await vi.waitFor(() => {
    const [popout] = useThreadPopoutStore.getState().popouts;
    expect(popout && shownGroups(popout.window.document)).toEqual([`*[${TABS_CHAT}]`]);
    return popout!.window;
  }, FIRST_DRAW);
  await act(() => useRightPanelStore.getState().open(threadRef, "diff"));
  await vi.waitFor(() => expect(shownGroups(view.document).join(" ")).toContain("[Diff]"));
  expect(shownGroups()).toEqual(["*"]);

  // Going to the chat from the main window shows it where it is.
  await act(() =>
    editor.router.navigate({ to: "/$environmentId/$threadId", params: { ...threadRef } }),
  );
  await vi.waitFor(() => expect(shownGroups(view.document).join(" ")).toContain(`*[${TABS_CHAT}]`));
  expect(shownGroups()).toEqual(["*"]);
  expect(editor.router.history.location.href).toBe(href);

  await act(() => view.close());
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*[${TABS_CHAT}] Diff`]));
});

it("shows the same tabs and focused tool after a reload", async () => {
  const { app, threadRef, path, editor } = await openChatWithFileLink();
  await using _app = app;
  await act(() => useRightPanelStore.getState().openFile(threadRef, "src/tool.ts"));
  await act(() => useRightPanelStore.getState().open(threadRef, "diff"));
  await vi.waitFor(() => expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*tool.ts [Diff]"]));
  const { state } = editor.router.history.location;
  await editor[Symbol.asyncDispose]();
  await useChatPaneStore.persist.rehydrate();
  await using _reloaded = await openEditorWindow(path, state);
  await vi.waitFor(() => expect(shownGroups()).toEqual([`[${TABS_CHAT}]`, "*tool.ts [Diff]"]));
});

it("runs a thread's shared work once while its chat and several of its tools are mounted", async () => {
  // The diff that the test before read is kept for a while, and this thread would share it.
  appAtomRegistry.reset();
  const thread = threadWithHistory("thread-tool-shared", 1);
  const { app, threadRef, counts } = await openAppWithTools(
    thread,
    `/${ENVIRONMENT_ID}/${thread.id}`,
  );
  await using _app = app;
  await expect.element(page.getByText("Answer 0 for thread-tool-shared.")).toBeVisible();
  const panel = useRightPanelStore.getState();
  panel.openTerminal(threadRef, TOOL_TERMINAL_ID);
  panel.open(threadRef, "diff");
  await vi.waitFor(() => expect(shownCode(document)).toContain("const after = 2;"), FIRST_DRAW);

  await using screen = await renderToolTabs(threadRef, ["diff", "diff"]);
  await vi.waitFor(() => {
    for (const index of [0, 1]) {
      const tool = screen.getByTestId(`tool-${String(index)}`).element();
      expect(shownCode(tool)).toContain("const after = 2;");
    }
  }, FIRST_DRAW);
  expect(counts).toEqual({ diffReads: 1, previewLists: 1, terminalReconciles: 1 });
});

function RevisionReader() {
  const visit = useWorkspaceVisit({
    threadKey: "environment-render:thread-visit",
    unloaded: true,
    detailRef: null,
  });
  return <output>{useThreadWorkspaceRevision({ detailRef: null, visit })}</output>;
}

it("reads a thread's workspace under one revision until its last reader leaves", async () => {
  await using screen = await render(<RevisionReader key="chat" />);
  const revisions = () =>
    Array.from(screen.container.querySelectorAll("output"), (reader) => reader.textContent);
  const [first] = revisions();
  expect(first).toBeTruthy();

  // A tool joins the chat, then the chat leaves; neither starts a second round of reads.
  await screen.rerender([<RevisionReader key="chat" />, <RevisionReader key="tool" />]);
  expect(revisions()).toEqual([first, first]);
  await screen.rerender([<RevisionReader key="tool" />]);
  expect(revisions()).toEqual([first]);

  await screen.rerender(null);
  await screen.rerender(<RevisionReader key="chat" />);
  expect(revisions()).not.toEqual([first]);
});

const clickRow = (doc: Document, thread: FakeThread) =>
  act(() => {
    const row = [...doc.querySelectorAll<HTMLElement>("[data-sidebar-row]")].find((entry) =>
      entry.textContent.includes(thread.title),
    )!;
    const target = row.querySelector<HTMLElement>("a, button, [role=button]") ?? row;
    // Without a press, a drag of an earlier test takes this for the click that ends it.
    target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 2 }));
    target.click();
  });
const editorIn = (doc: Document) =>
  doc.querySelector<HTMLElement>('[data-testid="composer-editor"]')!;
const use = (win: Window) =>
  act(() => void win.dispatchEvent(new (win as unknown as typeof window).Event("focus")));
/** A session open in the main window, and a workspace of its project that is still closed. */
async function openAppWithWorkspace(
  shared = threadWithHistory("space-shared", 2),
  other: FakeThread = threadWithHistory("space-other", 1),
  opens?: "chat",
) {
  const styles = appStyles();
  const { app, threadRef } = await openAppWithTools(
    shared,
    `/${ENVIRONMENT_ID}/${shared.id}`,
    1120,
    [other],
    opens,
  );
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*[Thread ${shared.id}]`]), FIRST_DRAW);
  // The app reads its saved workspaces at start; a missing one closes no window before that.
  appAtomRegistry.set(everywhereLoadedAtom, true);
  const id = createWorkspace({
    name: "Tabs",
    projects: [{ key: `folder/${PROJECT_ID}`, name: "render", copies: [] }],
  });
  const openWindow = async () => {
    await act(() => openWorkspaceWindow(id));
    return vi.waitFor(() => {
      const [popout] = useThreadPopoutStore.getState().popouts;
      expect(popout?.window.document.querySelector("[data-app-sidebar]")).toBeTruthy();
      expect(popout!.window.document.title).toMatch(/^Tabs – /);
      return popout!.window;
    }, FIRST_DRAW);
  };
  return {
    shared,
    other,
    threadRef,
    id,
    openWindow,
    [Symbol.asyncDispose]: async () => {
      closeAllThreadPopouts();
      await app[Symbol.asyncDispose]();
      styles[Symbol.dispose]();
    },
  };
}

it("takes a side chat and its file out of a window of their own back to the chat of their workspace", async () => {
  const parent = threadWithHistory("space-parent", 1);
  const side = { ...threadWithHistory("space-side", 1), sideChatOf: parent.id };
  await using space = await openAppWithWorkspace(parent, side, "chat");
  const view = await space.openWindow();
  await clickRow(view.document, parent);
  await vi.waitFor(
    () => expect(shownGroups(view.document)).toEqual([`*[Thread ${parent.id}]`]),
    FIRST_DRAW,
  );
  const home = useChatPaneStore.getState().windows[0]!.id;
  const sideTab = { kind: "server", threadRef: scopeThreadRef(ENVIRONMENT_ID, side.id) } as const;
  const file = {
    kind: "tool",
    threadRef: sideTab.threadRef,
    surfaceId: "file:src/side.ts",
  } as const;
  await act(() => {
    useRightPanelStore.getState().openFile(sideTab.threadRef, "src/side.ts");
    useChatPaneStore.setState((state) => {
      const opened = openPaneWindow({ ...state, pageColumns: {} }, sideTab, null, home);
      return openBesideChat(
        opened,
        { chat: sideTab, threadRef: sideTab.threadRef },
        file,
        opened.windows.at(-1)!.id,
        { mode: "pinned" },
      );
    });
  });
  const own = await vi.waitFor(() => {
    const popout = useThreadPopoutStore.getState().popouts.at(-1)!.window;
    expect(shownGroups(popout.document)).toEqual([`*[Thread ${side.id}]`]);
    return popout;
  }, FIRST_DRAW);
  const tab = own.document.querySelector<HTMLElement>('[data-chat-pane-tab-bar] [role="tab"]')!;
  const press = { bubbles: true, cancelable: true, button: 2 };
  await act(() => {
    tab.dispatchEvent(new PointerEvent("pointerdown", { ...press, pointerType: "mouse" }));
    tab.dispatchEvent(new MouseEvent("contextmenu", press));
  });
  const back = await vi.waitFor(() => {
    const items = own.document.querySelectorAll<HTMLElement>('[role="menuitem"]');
    const item = [...items].find(({ textContent }) => textContent.includes("Back to its chat"));
    expect(item).toBeDefined();
    return item!;
  });
  await act(() => back.click());
  await vi.waitFor(() => {
    const { windows, pageColumns } = useChatPaneStore.getState();
    expect(windows.map(({ id }) => id)).toEqual([home]);
    expect(
      Object.entries(pageColumns!).map(([key, { pages }]) => [
        key.split(" ")[0],
        pages.map(columnTabId),
      ]),
    ).toEqual([[space.id, [`side-chat:${side.id}`, expect.stringMatching(/file:src\/side\.ts/)]]]);
  });
  expect(shownGroups()).toEqual([`*[Thread ${parent.id}]`]);
});

it("keeps an update page that stands beside a side chat where the same side chat is moved to", async () => {
  const parent = threadWithHistory("space-parent", 1);
  const side = { ...threadWithHistory("space-side", 1), sideChatOf: parent.id };
  await using space = await openAppWithWorkspace(parent, side, "chat");
  const view = await space.openWindow();
  await clickRow(view.document, parent);
  await vi.waitFor(
    () => expect(shownGroups(view.document)).toEqual([`*[Thread ${parent.id}]`]),
    FIRST_DRAW,
  );
  const home = useChatPaneStore.getState().windows[0]!.id;
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, side.id);
  const sideTab = { kind: "server", threadRef } as const;
  await act(() =>
    useChatPaneStore.setState((state) => {
      const inBoth = {
        ...state,
        layout: openChatTab(state.layout, sideTab, "pinned"),
        windows: state.windows.map((entry) => ({
          ...entry,
          layout: openChatTab(entry.layout, sideTab, "pinned"),
        })),
        pageColumns: {},
      };
      return openPageBesideChat(
        inBoth,
        threadRef,
        { id: SessionUpdateId.make("page-1"), name: "Memory" },
        home,
      );
    }),
  );
  const { openSideChatInChat } = await import("~/chatPaneActions");
  await act(() => openSideChatInChat(threadRef, { windowId: home, dragged: MAIN_PANE_WINDOW }));
  await vi.waitFor(() => {
    const layouts = useChatPaneStore.getState();
    const groups = chatPanes(layouts.windows[0]!.layout.root);
    expect(groups.flatMap(({ tabs }) => tabs.map(chatTabKey))).toContainEqual(
      expect.stringContaining("page-1"),
    );
    expect(
      Object.values(layouts.pageColumns!).flatMap(({ pages }) => pages.map(columnTabId)),
    ).toEqual([`side-chat:${side.id}`]);
  });
});

it("shows one thread in the main window and in a workspace, each with its own list and tabs", async () => {
  await using space = await openAppWithWorkspace();
  const { shared, other, threadRef, id, openWindow } = space;
  const view = await openWindow();
  // The name of the workspace and the heading of the list stay while its projects scroll.
  for (const part of ["[data-workspace-heading]", "li > h2"]) {
    const stays = view.document.querySelector(`[data-app-sidebar] ${part}`)!;
    expect(stays.textContent).toMatch(/^(Tabs|Projects\d+)$/);
    expect(stays.closest('[data-slot="scroll-area-viewport"]')).toBeNull();
  }
  // Projects stand at the bottom, however few there are, and the gap is above them.
  const top = document.querySelector("[data-sidebar-list-top]")!;
  const list = top.parentElement!;
  const projects = list.lastElementChild!;
  const heading = list.querySelector(":scope > ul:last-of-type")!;
  expect(heading.textContent).toMatch(/^Projects/);
  expect(projects.getBoundingClientRect().bottom).toBe(list.getBoundingClientRect().bottom);
  const gap = () => heading.getBoundingClientRect().top - top.getBoundingClientRect().bottom;
  expect(gap()).toBeGreaterThan(100);
  // Many waiting and pinned sessions push the projects down to three rows and never scroll.
  const many = document.createElement("li");
  many.style.height = `${gap() + projects.clientHeight - 95}px`;
  top.firstElementChild!.append(many);
  expect(top.scrollHeight).toBe(top.clientHeight);
  expect(gap()).toBeLessThan(10);
  expect(projects.clientHeight).toBeGreaterThan(89);
  many.remove();
  // Whatever stands in a chat, its title bar and message box stay where they are.
  const chat = document.querySelector("[data-chat-column]")!;
  const tall = document.createElement("div");
  tall.style.cssText = "flex: none; height: 3000px";
  for (const box of [chat, chat.parentElement!]) {
    chat.append(tall);
    box.scrollTop = 500;
    expect(box.scrollTop).toBe(0);
    tall.remove();
  }
  // Opening it there opens nothing here, and the other way round.
  await clickRow(view.document, other);
  await vi.waitFor(() => expect(shownGroups(view.document)).toEqual([`*[Thread ${other.id}]`]));
  expect(shownGroups()).toEqual([`*[Thread ${shared.id}]`]);
  await clickRow(view.document, shared);
  await vi.waitFor(() => {
    expect(shownGroups(view.document)).toEqual([`*[Thread ${shared.id}]`]);
    expect(editorIn(view.document)).toBeTruthy();
  }, FIRST_DRAW);
  expect(shownGroups()).toEqual([`*[Thread ${shared.id}]`]);

  // A click on its tab shows it there, with the main window left on what it shows.
  const oneTabEach = useChatPaneStore.getState();
  await clickRow(document, other);
  const both = `Thread ${shared.id} [Thread ${other.id}]`;
  await vi.waitFor(() => expect(shownGroups()).toEqual([`*${both}`]));
  await act(() =>
    useChatPaneStore.setState((state) => ({
      windows: state.windows.map((entry) => ({
        ...entry,
        layout: openChatTab(
          entry.layout,
          { kind: "server", threadRef: scopeThreadRef(ENVIRONMENT_ID, other.id) },
          "pinned",
        ),
      })),
    })),
  );
  await vi.waitFor(() => expect(shownGroups(view.document)).toEqual([`*${both}`]));
  await act(() =>
    view.document.querySelector<HTMLElement>('[data-chat-pane-tab-bar] [role="tab"]')!.click(),
  );
  await vi.waitFor(() =>
    expect(shownGroups(view.document)).toEqual([`*[Thread ${shared.id}] Thread ${other.id}`]),
  );
  expect(shownGroups()).toEqual([`*${both}`]);

  // Files dropped on a row there reach the message of that session.
  const row = [...view.document.querySelectorAll<HTMLElement>("[data-sidebar-row]")].find((entry) =>
    entry.textContent.includes(other.title),
  )!;
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(new File(["dropped"], "dropped.txt", { type: "text/plain" }));
  await act(
    () =>
      void row.dispatchEvent(
        new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }),
      ),
  );
  await vi.waitFor(() =>
    expect(
      useComposerDraftStore
        .getState()
        .getComposerDraft(scopeThreadRef(ENVIRONMENT_ID, other.id))
        ?.files.map((file) => file.name),
    ).toEqual(["dropped.txt"]),
  );
  expect(shownGroups()).toEqual([`*${both}`]);
  await clickRow(document, shared);
  await act(() => useChatPaneStore.setState(oneTabEach));

  await act(() => useComposerDraftStore.getState().setPrompt(threadRef, "one text"));
  await vi.waitFor(() =>
    expect([document, view.document].map((doc) => editorIn(doc).textContent)).toEqual([
      "one text",
      "one text",
    ]),
  );
  // A tool opens in the window that asks, also when the other one has it.
  await use(view);
  await act(() => useRightPanelStore.getState().open(threadRef, "diff"));
  await vi.waitFor(() => expect(shownGroups(view.document).join(" ")).toContain("*[Diff]"));
  expect(shownGroups()).toEqual([`*[Thread ${shared.id}]`]);
  await use(window);
  await act(() => useRightPanelStore.getState().open(threadRef, "diff"));
  await vi.waitFor(() => expect(shownGroups().join(" ")).toContain("*[Diff]"));
  expect(shownGroups(view.document)).toEqual([`*[Thread ${shared.id}]`]);

  // Both windows host the thread's dialogs; only the one it was opened in shows it.
  const dialogs = () =>
    [document, view.document].map((doc) => doc.querySelectorAll('[role="alertdialog"]').length);
  for (const [win, shown] of [
    [view, [0, 1]],
    [window, [1, 0]],
  ] as const) {
    await use(win);
    await act(() => openBranchRestoreConfirm(scopedThreadKey(threadRef)));
    await vi.waitFor(() => expect(dialogs()).toEqual(shown));
  }
  await act(() => dismissChatOverlays(scopedThreadKey(threadRef)));

  // Hiding a thread there leaves the main window's list alone.
  const lists = (thread: FakeThread) =>
    [document, view.document].map((doc) =>
      [...doc.querySelectorAll("[data-sidebar-row]")].some((row) =>
        row.textContent.includes(thread.title),
      ),
    );
  expect(lists(other)).toEqual([true, true]);
  const threadKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, other.id));
  await act(() => editWorkspace(id, { kind: "hideThread", threadKey }));
  await vi.waitFor(() => expect(lists(other)).toEqual([true, false]));

  // Closing it keeps its tabs for the next time and gives none to the main window.
  const before = shownGroups();
  await act(() => view.close());
  await vi.waitFor(() => expect(useThreadPopoutStore.getState().popouts).toEqual([]));
  expect(shownGroups()).toEqual(before);
  const again = await openWindow();
  await vi.waitFor(() => expect(shownGroups(again.document)).toEqual([`*[Thread ${shared.id}]`]));
  const sharedKey = scopedThreadKey(threadRef);
  await act(() => editWorkspace(id, { kind: "hideThread", threadKey: sharedKey }));
  await vi.waitFor(() => expect(shownGroups(again.document).join()).not.toContain(shared.id));
  expect(shownGroups()).toEqual(before);
  await act(() => deleteWorkspace(id));
  await vi.waitFor(() => expect(useThreadPopoutStore.getState().popouts).toEqual([]));
  expect(shownGroups()).toEqual(before);
});

it("keeps each window's terminals in its own bar, and one terminal in one bar only", async () => {
  await using space = await openAppWithWorkspace();
  const { shared, threadRef, openWindow } = space;
  const view = await openWindow();
  await clickRow(view.document, shared);
  await vi.waitFor(() => expect(editorIn(view.document)).toBeTruthy(), FIRST_DRAW);
  await use(window);
  const terminalsIn = () =>
    [document, view.document].map(
      (doc) => doc.querySelectorAll('[data-window-terminal-bar] [role="tab"]').length,
    );
  const press = async (doc: Document, name: string | RegExp) => {
    const button = await vi.waitFor(() => {
      const found = [...doc.querySelectorAll("button")].find((entry) =>
        (entry.ariaLabel ?? entry.textContent).match(name),
      );
      expect(found?.disabled).toBe(false);
      return found!;
    }, FIRST_DRAW);
    await act(() => button.click());
  };
  // Both windows show the chat, and its terminal opens in the one in use.
  await act(() => showInTerminalBar(threadRef, TOOL_TERMINAL_ID));
  await vi.waitFor(() => expect(terminalsIn()).toEqual([1, 0]), FIRST_DRAW);
  // Opened there it brings the chat's terminal over, as one shell is drawn once.
  await press(view.document, /^Show the terminal/);
  await vi.waitFor(() => expect(terminalsIn()).toEqual([0, 1]), FIRST_DRAW);

  // Taken out of the workspace into a window of its own, it goes back to the workspace.
  const terminal = { kind: "tool", threadRef, surfaceId: `terminal:${TOOL_TERMINAL_ID}` } as const;
  await use(view);
  await act(() => moveDrawerTerminalToNewWindow(terminal));
  await vi.waitFor(() => expect(useThreadPopoutStore.getState().popouts).toHaveLength(2));
  await vi.waitFor(() => expect(terminalsIn()).toEqual([0, 0]), FIRST_DRAW);
  await act(() => moveTerminalToBar(terminal));
  await vi.waitFor(() => expect(terminalsIn()).toEqual([0, 1]), FIRST_DRAW);
  await vi.waitFor(() => expect(useThreadPopoutStore.getState().popouts).toHaveLength(1));

  // An open bar offers what the chat in front has in the other window.
  await use(window);
  await press(document, /^Show the terminal/);
  await vi.waitFor(() => expect(terminalsIn()).toEqual([1, 0]), FIRST_DRAW);
  await act(() =>
    useTerminalUiStateStore
      .getState()
      .ensureTerminal(viewTerminalBar(view), "fourth", { owner: threadRef, open: true }),
  );
  await vi.waitFor(() => expect(terminalsIn()).toEqual([1, 1]), FIRST_DRAW);
  await press(view.document, "Show here");
  await vi.waitFor(() => expect(terminalsIn()).toEqual([0, 2]), FIRST_DRAW);

  // A terminal tab of the main window goes to the bar it is dropped on, whatever shows its chat.
  await use(window);
  const mainTabs = () => [...document.querySelectorAll('[data-chat-pane-tabs] [role="tab"]')];
  const tabsBefore = mainTabs();
  await act(() => useRightPanelStore.getState().openTerminal(threadRef, "third"));
  const third = await vi.waitFor(() => {
    const opened = mainTabs().find((tab) => !tabsBefore.includes(tab));
    expect(opened).toBeDefined();
    return opened!;
  });
  const drop = dragToWindow(
    third,
    view,
    view.document.querySelector("[data-window-terminal-bar]")!,
  );
  await vi.waitFor(() =>
    expect(view.document.querySelector("[data-terminal-bar-spot=over]")).not.toBeNull(),
  );
  await act(drop);
  await vi.waitFor(() => expect(mainTabs()).toHaveLength(tabsBefore.length));
  expect(terminalsIn()).toEqual([0, 3]);
});

it("a confirmed sidebar rename shows the new title while the server is saving it", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("rename-pending", 1);
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    holdCommand: (command) => command.type === "thread.metadata.update",
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const threadKey = scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const row = await vi.waitFor(() => {
    const element = document.querySelector<HTMLElement>(
      `[role="button"][data-sidebar-row="${threadKey}"]`,
    );
    expect(element).not.toBeNull();
    return element!;
  });
  await userEvent.click(page.elementLocator(row));
  await userEvent.keyboard("{F2}");
  const input = await vi.waitFor(() => {
    const element = document.querySelector<HTMLInputElement>(
      `[data-sidebar-row="${threadKey}"] input`,
    );
    expect(element).toHaveFocus();
    return element!;
  });
  await userEvent.fill(page.elementLocator(input), "Deployment tasks");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands().map((command) => command.type)).toContain("thread.metadata.update"),
  );

  await vi.waitFor(() =>
    expect(document.querySelector(`[data-sidebar-row="${threadKey}"] input`)).toBeNull(),
  );
  expect(document.querySelector(`[data-sidebar-row="${threadKey}"]`)?.textContent).toContain(
    "Deployment tasks",
  );
  expect(document.querySelector(`[data-sidebar-row="${threadKey}"]`)?.textContent).not.toContain(
    thread.title,
  );
});

it("/fork in an embedded side chat forks from its last completed response", async () => {
  await page.viewport(1400, 900);
  const parent = threadWithHistory("parent-fork", 1);
  const sideChat = { ...threadWithHistory("side-fork", 1), sideChatOf: parent.id };
  const parentRef = scopeThreadRef(ENVIRONMENT_ID, parent.id);
  const sideChatRef = scopeThreadRef(ENVIRONMENT_ID, sideChat.id);
  using _environment = installFakeEnvironment([parent, sideChat], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${parent.id}`);
  await expect.element(page.getByText(`Answer 0 for ${parent.id}.`)).toBeVisible();
  act(() => useRightPanelStore.getState().openThread(parentRef, sideChat.id));
  await expect.element(page.getByText(`Answer 0 for ${sideChat.id}.`)).toBeVisible();

  const sideEditor = page.getByTestId("side-thread-pane").getByTestId("composer-editor");
  await userEvent.click(sideEditor);
  await insertText("/fork");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => {
    expect(
      dispatchedCommands().find((command) => command.type === "thread.fork"),
      "side chat /fork dispatches thread.fork",
    ).toEqual(
      expect.objectContaining({
        sourceThreadId: sideChat.id,
        sourcePoint: { type: "run", runId: sideChat.runs[0]!.id },
      }),
    );
  });
  await expect
    .element(page.getByRole("textbox", { name: `Message ${sideChat.title} fork`, exact: true }))
    .toBeVisible();
  expect(readComposerDraftPrompt(sideChatRef)).toBe("");
});

it("a model picked for an existing thread reaches the server before any message is sent", async () => {
  const stored = {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-5.4",
    options: [{ id: "reasoningEffort", value: "high" }],
  };
  const thread = { ...threadWithHistory("thread-model-pick", 1), modelSelection: stored };
  const aliasThread = {
    ...threadWithHistory("thread-model-alias", 1),
    modelSelection: { ...stored, model: "gpt-5-codex" },
  };
  using _environment = installFakeEnvironment([thread, aliasThread], { acceptCommands: true });
  await using app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText("Answer 0 for thread-model-pick.")).toBeVisible();

  const modelSets = () =>
    dispatchedCommands().filter((command) => command.type === "thread.model-selection.set");

  await page.getByRole("button", { name: "GPT-5.4", exact: true }).click();
  await page.getByRole("option", { name: /GPT-5\.5/ }).click();
  await vi.waitFor(() =>
    expect(modelSets()).toEqual([
      expect.objectContaining({
        threadId: thread.id,
        modelSelection: { instanceId: "codex", model: "gpt-5.5" },
      }),
    ]),
  );

  // A thread stored under an alias keeps its options when its canonical model is picked.
  await userEvent.keyboard("{Escape}");
  await app.router.navigate({ href: `/${ENVIRONMENT_ID}/${aliasThread.id}` });
  await expect.element(page.getByText("Answer 0 for thread-model-alias.")).toBeVisible();
  await page.getByRole("button", { name: "GPT-5.4", exact: true }).click();
  await page.getByRole("option", { name: /GPT-5\.4/ }).click();
  await vi.waitFor(() =>
    expect(modelSets().at(-1)).toEqual(
      expect.objectContaining({ threadId: aliasThread.id, modelSelection: stored }),
    ),
  );
});

const CLAUDE = ProviderInstanceId.make("claudeAgent");
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

/** A Claude thread whose 250k-token context went cold long ago, with its native thread kept for handoff. */
function coldClaudeThread(threadId = "thread-claude") {
  const thread = threadWithHistory(threadId, 3, {
    instanceId: CLAUDE,
    model: "claude-opus-4-6",
  });
  const at = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
  const providerThread: OrchestrationV2ProviderThread = {
    id: ProviderThreadId.make("provider-thread-claude"),
    driver: CLAUDE_DRIVER,
    providerInstanceId: CLAUDE,
    providerSessionId: null,
    appThreadId: thread.id,
    ownerNodeId: null,
    nativeThreadRef: { driver: CLAUDE_DRIVER, nativeId: "native-claude", strength: "strong" },
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 3,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    contextUsage: { usedTokens: 250_000, maxTokens: 1_000_000 },
    nativeMetadata: null,
    goal: null,
    createdAt: at,
    updatedAt: at,
  };
  return { ...thread, providerThreads: [providerThread] };
}

it("sends a Codex follow-up on a cold Claude thread without compacting first", async () => {
  const thread = coldClaudeThread();
  using _environment = installFakeEnvironment([thread], {
    acceptCommands: true,
    providers: [CLAUDE_PROVIDER, CODEX_PROVIDER],
  });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 2 for ${thread.id}.`)).toBeVisible();
  const compactAndSend = page.getByRole("button", { name: "Compact and send" });
  await expect.element(compactAndSend).toBeVisible();

  await page.getByRole("button", { name: "Claude Opus 4.6", exact: true }).click();
  // The picker lists only the active provider's models until you search.
  await userEvent.type(page.getByPlaceholder("Search models..."), "GPT-5.4");
  await page.getByRole("option", { name: "GPT-5.4", exact: false }).click();
  await expect.element(page.getByRole("button", { name: "GPT-5.4", exact: true })).toBeVisible();
  await expect.element(compactAndSend).not.toBeInTheDocument();
  // Picking a model leaves the composer's settings menu open.
  await userEvent.keyboard("{Escape}");

  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await userEvent.type(editor, "keep going");
  await userEvent.keyboard("{Enter}");

  const messages = () =>
    dispatchedCommands().flatMap((command) =>
      command.type === "message.dispatch"
        ? [{ text: command.text, instanceId: command.modelSelection?.instanceId }]
        : [],
    );
  const sent = { text: "keep going", instanceId: CODEX_PROVIDER.instanceId };
  await vi.waitFor(() => expect(messages()).toContainEqual(sent));
  expect(messages()).toEqual([sent]);
});

async function openBootstrapThread(codex: Record<string, unknown>) {
  const thread = { ...threadWithHistory("thread-bootstrap", 0), title: "New thread" };
  await using stack = new AsyncDisposableStack();
  stack.use(
    installFakeEnvironment([thread], { providers: [codex, CLAUDE_PROVIDER], acceptCommands: true }),
  );
  stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  return stack.move();
}

// `t3` in a folder makes one empty thread there on Codex, whether or not Codex is installed.
it("the empty thread the server made on Codex uses the agent that is set up", async () => {
  await using _app = await openBootstrapThread({
    ...CODEX_PROVIDER,
    installed: false,
    version: null,
    status: "error",
    auth: { status: "unknown" },
    message: "Codex CLI (`codex`) is not installed or not on PATH.",
    setup: { canAuthenticate: true, canInstall: true },
  });

  await expect.element(page.getByRole("button", { name: /Opus 4\.6/ })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "GPT-5.4", exact: true }))
    .not.toBeInTheDocument();
  await expect.element(page.getByText(/Codex is not set up/)).not.toBeInTheDocument();

  // The first message goes to the agent the composer shows.
  const editor = page.getByTestId("composer-editor");
  // The send needs the project, which arrives with the shell snapshot.
  await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
  await userEvent.click(editor);
  await userEvent.keyboard("hello{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        modelSelection: expect.objectContaining({ instanceId: CLAUDE_PROVIDER.instanceId }),
      }),
    ),
  );
});

it("keeps Codex while it is still being checked", async () => {
  // The first status before a check reads as not installed, but is not known yet.
  await using _app = await openBootstrapThread({
    ...CODEX_PROVIDER,
    installed: false,
    version: null,
    status: "warning",
    auth: { status: "unknown" },
  });

  await expect.element(page.getByRole("button", { name: "GPT-5.4", exact: true })).toBeVisible();
});

it("folds large logs containing thread links in both focused and redirected pastes", async () => {
  const thread = threadWithHistory("paste-thread-link", 1);
  using _environment = installFakeEnvironment([thread]);
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  const log = "retrying build job\n".repeat(2_000);
  const pasteLog = (target: Element, environment: string) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData(
      "text/plain",
      `see https://app.t3.codes/threads/${environment}/${thread.id}\n${log}`,
    );
    target.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  };
  pasteLog(editor.element(), ENVIRONMENT_ID);
  await expect.element(editor.getByText("pasted-text.txt")).toBeVisible();
  (editor.element() as HTMLElement).blur();
  pasteLog(document.body, "unavailable");
  await expect.element(editor.getByText("pasted-text-2.txt")).toBeVisible();
  expect(editor.element().textContent).not.toContain("retrying build job");
});

// ChatView calls this once per render, so its calls count the screen's renders.
vi.mock(import("~/components/ChatView.logic"), async (original) => {
  const logic = await original();
  return { ...logic, deriveTimelineWorking: vi.fn(logic.deriveTimelineWorking) };
});

it("a tool call's start and finish reach the timeline without rendering the chat screen", async () => {
  const history = threadWithHistory("tools", 1);
  const run = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [run] };
  using _environment = installFakeEnvironment([thread]);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();
  const command = (id: string, ordinal: number, status: "running" | "completed") =>
    pushThreadEvent({
      id: EventId.make(`event-${id}-${status}`),
      type: "turn-item.updated",
      threadId: thread.id,
      occurredAt: thread.items[0]!.updatedAt,
      payload: {
        ...thread.items[0]!,
        id: TurnItemId.make(id),
        ordinal,
        status,
        completedAt: status === "completed" ? thread.items[0]!.updatedAt : null,
        type: "command_execution",
        input: id === "warm-up" ? "pwd" : `ls ${id}`,
        output: "",
        exitCode: status === "completed" ? 0 : null,
      } as never,
    } as never);

  const delivered = () =>
    appAtomRegistry
      .get(
        environmentThreadDetails.quietVisibleTurnItemsAtom(
          scopeThreadRef(ENVIRONMENT_ID, thread.id),
        ),
      )
      .map((row) => [row.item.id, row.item.status]);
  // The first tool row releases what the open thread still holds; the count starts after it.
  command("warm-up", 2, "running");
  command("warm-up", 2, "completed");
  await vi.waitFor(() => expect(delivered()).toContainEqual(["warm-up", "completed"]));
  const renders = vi.mocked(deriveTimelineWorking);
  renders.mockClear();

  for (const [index, id] of ["first", "second"].entries()) {
    command(id, index + 3, "running");
    command(id, index + 3, "completed");
  }
  await vi.waitFor(() => expect(delivered()).toContainEqual(["second", "completed"]));
  await expect.element(page.getByText("Ran ls")).toBeVisible();
  expect(renders, "ChatView rendered for a tool status change").not.toHaveBeenCalled();
});

// regression: #65493
it("opening the sidebar sheet with its shortcut closes the composer model picker", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  const thread = threadWithHistory("thread-65493", 1);
  using _environment = installFakeEnvironment([thread]);
  await page.viewport(700, 800);
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const trigger = document.querySelector<HTMLElement>("[data-chat-provider-model-picker]");
  if (!trigger) throw new Error("composer model picker trigger missing");
  await userEvent.click(trigger);
  const search = page.getByPlaceholder("Search models...");
  await expect.element(search).toBeVisible();

  await userEvent.keyboard("{ControlOrMeta>}b{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(document.querySelector('[data-mobile="true"][data-open]')).not.toBeNull(),
  );
  await expect.element(search).not.toBeInTheDocument();
});

/** A question the agent stands still for, or the end of one that its agent took back. */
function askQuestion(thread: FakeThread, id: string, withdrawnReason?: string) {
  const isOpen = withdrawnReason === undefined;
  const item = thread.items[0]!;
  const at = item.updatedAt;
  const requestId = RuntimeRequestId.make(id);
  const nodeId = NodeId.make(id);
  pushThreadEvent({
    id: EventId.make(`item-${id}-${isOpen}`),
    type: "turn-item.updated",
    threadId: thread.id,
    occurredAt: at,
    payload: {
      ...item,
      id: TurnItemId.make(id),
      nodeId,
      ordinal: 9,
      status: isOpen ? "waiting" : "cancelled",
      completedAt: isOpen ? null : at,
      ...(isOpen ? {} : { withdrawnReason }),
      type: "user_input_request",
      requestId,
      questions: [
        {
          id: "0",
          header: id,
          question: `${id}?`,
          options: [{ label: "Yes", description: "Yes" }],
        },
      ],
    } as never,
  } as never);
  pushThreadEvent({
    id: EventId.make(`request-${id}-${isOpen}`),
    type: "runtime-request.updated",
    threadId: thread.id,
    occurredAt: at,
    payload: {
      id: requestId,
      nodeId,
      providerTurnId: null,
      nativeRequestRef: null,
      kind: "user_input",
      status: isOpen ? "pending" : "resolved",
      responseCapability: { type: "live", providerSessionId: "session" },
      createdAt: at,
      resolvedAt: isOpen ? null : at,
    },
  } as never);
}

it("a question never takes the message box from a message or from another answer", async () => {
  const history = threadWithHistory("asks", 1);
  const run = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [run] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const ask = (id: string) => askQuestion(thread, id);
  const box = page.getByTestId("composer-editor");
  const answer = page.getByRole("button", { name: "Answer", exact: true });
  await userEvent.click(box);
  await userEvent.keyboard("Helo{ArrowLeft}");

  ask("Color");
  await expect.element(answer).toBeVisible();
  await userEvent.keyboard("l");
  await expect.element(box).toHaveTextContent("Hello");

  await userEvent.keyboard("{Alt>}q{/Alt}");
  await expect.element(page.getByText("Color?")).toBeVisible();
  await userEvent.keyboard("{Alt>}1{/Alt}1 or 2");
  ask("Size");
  await expect.element(answer).toBeVisible();
  await userEvent.keyboard(" of them");
  await expect.element(box).toHaveTextContent("1 or 2 of them");
  await expect
    .element(page.getByRole("button", { name: /^Yes/ }))
    .toHaveAttribute("aria-pressed", "true");

  await userEvent.click(page.getByRole("button", { name: "Fold the question" }));
  await expect.element(box).toHaveTextContent("Hello");
  await expect.element(box).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        text: "Hello",
        dispatchMode: { type: "queue_after_active" },
      }),
    ),
  );
  expect(answer.all()).toHaveLength(1);
  await expect
    .element(page.getByRole("button", { name: "Question Color?" }))
    .toHaveAttribute("aria-expanded", "false");
});

it("a question its agent took back leaves the message box and says why in the chat", async () => {
  const history = threadWithHistory("withdrawn", 1);
  const run = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [run] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await loadVscodeLayout();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  act(() => __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, layoutMode: "vscode" }));
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  askQuestion(thread, "Color");
  const option = page.getByRole("button", { name: /^Yes/ });
  await expect.element(option).toBeVisible();

  askQuestion(thread, "Color", "The export was dropped.");
  await expect.element(page.getByText("Withdrawn", { exact: true })).toBeVisible();
  await expect.element(page.getByText("The export was dropped.")).toBeVisible();
  expect(option.query()).toBeNull();
});

it("the icons of the message box never overlap, however narrow it is", async () => {
  await page.viewport(1280, 800);
  await using stack = new AsyncDisposableStack();
  stack.use(appStyles());
  const history = threadWithHistory("narrow", 1);
  const run = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [run] };
  const efforts = [
    { id: "low", label: "Low" },
    { id: "high", label: "High", isDefault: true },
  ];
  const capabilities = createModelCapabilities({
    optionDescriptors: [
      { id: "reasoningEffort", label: "Reasoning", type: "select", options: efforts },
    ],
  });
  const models = CODEX_PROVIDER.models.map((model) => ({ ...model, capabilities }));
  stack.use(
    installFakeEnvironment([thread], {
      acceptCommands: true,
      providers: [{ ...CODEX_PROVIDER, models }],
    }),
  );
  await loadVscodeLayout();
  stack.use(await openApp(`/${ENVIRONMENT_ID}/${thread.id}`));
  act(() => __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, layoutMode: "vscode" }));
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  askQuestion(thread, "Color");
  await expect.element(page.getByRole("button", { name: /^Yes/ })).toBeVisible();
  const footer = document.querySelector<HTMLElement>("[data-chat-composer-footer]")!;
  const surface = footer.closest<HTMLElement>(String.raw`.\@container\/composer-surface`)!;
  await expect.element(page.elementLocator(footer).getByText("High")).toBeVisible();
  for (let width = 520; width >= 180; width -= 20) {
    surface.style.width = `${width}px`;
    const boxes = Array.from(
      footer.querySelectorAll("button svg, button [data-composer-control-label], button"),
    )
      .filter((part) => part.checkVisibility({ visibilityProperty: true }))
      .filter((part) => part.matches("svg, span") || part.querySelector("svg") === null)
      .map((part) => part.getBoundingClientRect())
      .filter((box) => box.width > 1);
    expect(boxes.length).toBeGreaterThan(2);
    for (const [index, a] of boxes.entries())
      for (const b of boxes.slice(index + 1))
        expect(
          a.right <= b.left + 1 ||
            b.right <= a.left + 1 ||
            a.bottom <= b.top + 1 ||
            b.bottom <= a.top + 1,
          `${width} px: ${JSON.stringify([a, b])}`,
        ).toBe(true);
  }
});

it("a picture pasted into an option's note goes out with the answer, named where it stands", async () => {
  const history = threadWithHistory("note", 1);
  const run = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  const thread = { ...history, runs: [run] };
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using _uploads = acceptAttachmentUploads();
  using _styles = appStyles();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText("Answer 0 for note.")).toBeVisible();
  askQuestion(thread, "Color");
  const option = page.getByRole("button", { name: /^Yes/ });
  await expect.element(option).toBeVisible();
  const { width } = option.element().getBoundingClientRect();
  await userEvent.click(page.getByRole("button", { name: "Add a note to Yes" }));
  expect(option.element().getBoundingClientRect().width).toBe(width);
  const note = page.getByRole("textbox", { name: "Note on Yes" });
  await expect.element(note).toHaveFocus();
  await userEvent.keyboard("like ");

  const canvas = new OffscreenCanvas(4, 4);
  canvas.getContext("2d");
  const png = await canvas.convertToBlob({ type: "image/png" });
  const clipboardData = new DataTransfer();
  clipboardData.items.add(new File([png], "shot.png", { type: "image/png" }));
  note
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await expect.element(note).toHaveTextContent("like shot.png");
  await userEvent.keyboard("but red");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByTestId("composer-editor")).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "runtime-request.respond",
        answers: {
          "0": expect.stringMatching(
            /^Note on "Yes" \(not chosen\): like shot\.png \(attached image: "shot\.png"\)\s+but red$/,
          ),
        },
        attachmentsByQuestionId: { "0": [expect.objectContaining({ name: "shot.png" })] },
      }),
    ),
  );
});

/** A picture with pixels of its own for each size. */
async function pictureFile(name: string, size: number) {
  const canvas = new OffscreenCanvas(size, size);
  canvas.getContext("2d");
  return new File([await canvas.convertToBlob({ type: "image/png" })], name, { type: "image/png" });
}

async function pastePicture(target: Element, name: string, size: number) {
  const clipboardData = new DataTransfer();
  clipboardData.items.add(await pictureFile(name, size));
  target.dispatchEvent(
    new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
  );
}
const undo = () => userEvent.keyboard("{ControlOrMeta>}z{/ControlOrMeta}");
const redo = () => userEvent.keyboard("{ControlOrMeta>}{Shift>}z{/Shift}{/ControlOrMeta}");

it("pictures removed with the x come back with undo, and go again with redo", async () => {
  const thread = threadWithHistory("remove-undo", 1);
  using _environment = installFakeEnvironment([thread]);
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const box = page.getByTestId("composer-editor");
  await userEvent.click(box);
  await userEvent.keyboard("see ");
  const draft = () =>
    useComposerDraftStore.getState().getComposerDraft(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const state = () => ({
    labels: [...(draft()?.prompt.matchAll(/image_([\w-]+)/g) ?? [])].map(([, id]) => id),
    pictures: draft()?.images.map(({ id }) => id) ?? [],
  });
  for (const [name, size] of [
    ["one.png", 4],
    ["two.png", 5],
  ] as const) {
    await pastePicture(box.element(), name, size);
    await vi.waitFor(() => expect(draft()?.images.at(-1)?.name).toBe(name));
  }
  const [one, two] = state().pictures as [string, string];
  expect(state()).toEqual({ labels: [one, two], pictures: [one, two] });

  const steps = [state()];
  for (const name of ["one.png", "two.png"]) {
    await userEvent.click(page.getByRole("button", { name: `Remove ${name}`, exact: true }));
    await vi.waitFor(() => expect(state()).not.toEqual(steps.at(-1)));
    steps.push(state());
  }
  expect(steps.slice(1)).toEqual([
    { labels: [two], pictures: [two] },
    { labels: [], pictures: [] },
  ]);
  for (const expected of [steps[1], steps[0]]) {
    await undo();
    await vi.waitFor(() => expect(state()).toEqual(expected));
  }
  for (const expected of [steps[1], steps[2]]) {
    await redo();
    await vi.waitFor(() => expect(state()).toEqual(expected));
  }
});

it("a new picture is described while it is prepared, and nothing typed gets lost", async () => {
  const thread = threadWithHistory("describe", 1);
  using _environment = installFakeEnvironment([thread]);
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    composerDescribePictures: true,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const compressed = Promise.withResolvers<void>();
  compression.gate = compressed.promise;
  using _compression = { [Symbol.dispose]: () => (compression.gate = null) };
  const box = page.getByTestId("composer-editor");
  await userEvent.click(box);
  await userEvent.keyboard("see ");
  const draft = () =>
    useComposerDraftStore.getState().getComposerDraft(scopeThreadRef(ENVIRONMENT_ID, thread.id));
  const labels = () =>
    [...(draft()?.prompt.matchAll(/\[([^\]]*)\]\(t3-context/g) ?? [])].map(([, label]) => label);
  const words = page.getByRole("dialog").getByRole("textbox", { name: "Description" });

  await pastePicture(box.element(), "one.png", 4);
  await expect.element(words).toHaveFocus();
  await pastePicture(box.element(), "two.png", 5);
  await vi.waitFor(() => expect(labels()).toEqual(["one.png", "two.png"]));
  await userEvent.keyboard("the first{Enter}");
  await expect.element(words).toHaveValue("two.png");
  await userEvent.keyboard("the sec");
  expect(draft()?.images ?? []).toEqual([]);

  compressed.resolve();
  await vi.waitFor(() => expect(draft()?.images).toHaveLength(2));
  await expect.element(words).toHaveFocus();
  await userEvent.keyboard("ond{Enter}");
  await expect.element(box).toHaveFocus();
  await vi.waitFor(() => expect(labels()).toEqual(["the first", "the second"]));

  await userEvent.click(box.getByRole("button", { name: "Edit description" }).first());
  await expect.element(words).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(box).toHaveFocus();
  await userEvent.keyboard("now");
  await vi.waitFor(() => expect(draft()?.prompt).toMatch(/!\[the first\]\([^)]*\)now/));
});

const quoteOf = (threadRef: ScopedThreadRef, comment = "") =>
  serializeAssistantCitation({
    version: 1,
    ...threadRef,
    messageId: MessageId.make("source"),
    text: "The menu",
    ...(comment && { comment }),
    start: 0,
    end: 8,
    prefix: "",
    suffix: "",
  });

it("a picture pasted into the comment on a quote comes and goes with it, and is sent", async () => {
  const thread = threadWithHistory("quoted-picture", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText("Answer 0 for quoted-picture.")).toBeVisible();
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const draft = () => useComposerDraftStore.getState().getComposerDraft(threadRef);
  const pictures = () => draft()?.images.map(({ name }) => name) ?? [];
  await act(async () =>
    useComposerDraftStore.getState().setPrompt(threadRef, `See ${quoteOf(threadRef)} `),
  );
  const edit = page.getByRole("button", { name: /comment/i }).first();
  const comment = page.getByRole("textbox", { name: "Comment on selected text" });

  await userEvent.click(edit);
  await expect.element(comment).toHaveFocus();
  await userEvent.keyboard("Not like ");
  await pastePicture(comment.element(), "one.png", 4);
  await vi.waitFor(() => expect(pictures()).toEqual(["one.png"]));
  await userEvent.keyboard("{Enter}");
  await expect.element(comment).not.toBeInTheDocument();
  const id = draft()!.images[0]!.id;
  const named = (words: string, behind = "") =>
    quoteOf(threadRef, `Not like ![${words}](t3-context://v1/image/image_${id})${behind}`);
  await vi.waitFor(() => expect(draft()?.prompt).toBe(`See ${named("one.png")} `));
  await undo();
  await vi.waitFor(() => expect(pictures()).toEqual([]));
  await redo();
  await vi.waitFor(() => expect(pictures()).toEqual(["one.png"]));

  await userEvent.click(page.getByRole("button", { name: /^Preview/ }), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "Edit description…" }));
  await expect.element(page.getByRole("textbox", { name: "Description" }).last()).toHaveFocus();
  await userEvent.keyboard("the menu{Enter}!{Enter}");
  await expect.element(comment).not.toBeInTheDocument();
  await vi.waitFor(() => expect(draft()?.prompt).toBe(`See ${named("the menu", "!")} `));

  await userEvent.click(edit);
  await expect.element(comment).toHaveFocus();
  await pastePicture(comment.element(), "two.png", 5);
  await vi.waitFor(() => expect(pictures()).toEqual(["one.png", "two.png"]));
  await userEvent.keyboard("{Escape}");
  await userEvent.click(page.getByRole("button", { name: "Discard" }));
  await vi.waitFor(() => expect(pictures()).toEqual(["one.png"]));

  await expect.element(page.getByTestId("composer-editor")).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        text: `See ${named("the menu", "!")}`,
        attachments: [expect.objectContaining({ name: "one.png" })],
        context: expect.objectContaining({
          records: [expect.objectContaining({ kind: "image", name: "one.png" })],
        }),
      }),
    ),
  );
});

function dropFiles(target: Element, files: ReadonlyArray<File>) {
  const dataTransfer = new DataTransfer();
  for (const file of files) dataTransfer.items.add(file);
  target.dispatchEvent(
    new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true, composed: true }),
  );
}

const pdf = (name: string) => new File([name], name, { type: "application/pdf" });

function runningThread(id: string) {
  const history = threadWithHistory(id, 1);
  const run = { ...history.runs[0]!, status: "running" as const, completedAt: null };
  return { ...history, runs: [run] };
}

it("typing on in an answer keeps the picture in the comment on a file it cites", async () => {
  const thread = runningThread("answer-cites-file");
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  askQuestion(thread, "Color");
  await expect.element(page.getByText("Color?")).toBeVisible();
  const box = page.getByTestId("composer-editor");
  await userEvent.click(box);
  await userEvent.keyboard("As in ");
  await act(async () =>
    useComposerDraftStore.getState().addReviewComment(scopeThreadRef(ENVIRONMENT_ID, thread.id), {
      id: "cited",
      sectionId: "file:notes.md",
      sectionTitle: "File comment",
      filePath: "notes.md",
      startIndex: 2,
      endIndex: 2,
      rangeLabel: "L3",
      text: "",
      diff: "It uses less.",
    }),
  );
  const pictures = () =>
    Object.entries(useComposerDraftStore.getState().draftsByThreadKey)
      .filter(([key]) => key.includes("Color") && key.includes(thread.id))
      .flatMap(([, draft]) => draft.images.map(({ name }) => name));
  await userEvent.click(page.getByRole("button", { name: /to citation, notes\.md L3/ }));
  const comment = page.getByRole("textbox", { name: "Comment on selected text" });
  await expect.element(comment).toHaveFocus();
  await pastePicture(comment.element(), "one.png", 4);
  await vi.waitFor(() => expect(pictures()).toEqual(["one.png"]));
  await userEvent.keyboard("{Enter}");
  await expect.element(comment).not.toBeInTheDocument();

  await userEvent.click(box);
  await userEvent.keyboard("{End}more");
  await vi.waitFor(() => expect(box.element().textContent).toContain("more"));
  expect(pictures()).toEqual(["one.png"]);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "runtime-request.respond",
        attachmentsByQuestionId: { "0": [expect.objectContaining({ name: "one.png" })] },
      }),
    ),
  );
});

/** An open question whose answer holds a quote and a file. */
async function answerWithQuote(thread: ReturnType<typeof runningThread>) {
  const box = page.getByTestId("composer-editor");
  askQuestion(thread, "Color");
  await expect.element(page.getByText("Color?")).toBeVisible();
  const comment = page.getByRole("textbox", { name: "Comment on selected text" });
  const files = () =>
    Object.entries(useComposerDraftStore.getState().draftsByThreadKey)
      .filter(([key]) => key.includes("Color") && key.includes(thread.id))
      .flatMap(([, draft]) => draft.files.map(({ name }) => name));
  const openComment = async () => {
    await userEvent.click(page.getByRole("button", { name: /citation comment|to citation/ }));
    await expect.element(comment).toHaveFocus();
  };

  await userEvent.click(box);
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", quoteOf(scopeThreadRef(ENVIRONMENT_ID, thread.id)));
  box
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  dropFiles(box.element(), [pdf("before.pdf")]);
  await vi.waitFor(() => expect(files()).toEqual(["before.pdf"]));
  return { box, comment, files, openComment };
}

it("a file dropped into the comment on a quote in an answer goes when the comment is discarded", async () => {
  const thread = runningThread("quoted-file");
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const box = page.getByTestId("composer-editor");
  await userEvent.click(box);
  dropFiles(box.element(), [pdf("copied.pdf")]);
  await expect.element(box).toHaveTextContent("copied.pdf");
  const copied = new DataTransfer();
  await vi.waitFor(async () => {
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
    box
      .element()
      .dispatchEvent(
        new ClipboardEvent("copy", { clipboardData: copied, bubbles: true, cancelable: true }),
      );
    expect(copied.getData("text/html")).toContain("data-t3-context-fragment");
  }, 10_000);
  await act(async () =>
    useComposerDraftStore
      .getState()
      .clearComposerContent(scopeThreadRef(ENVIRONMENT_ID, thread.id)),
  );
  const { comment, files, openComment } = await answerWithQuote(thread);
  const discard = async () => {
    await userEvent.keyboard("{Escape}");
    await userEvent.click(page.getByRole("button", { name: "Discard" }));
    await expect.element(comment).not.toBeInTheDocument();
  };

  await openComment();
  await userEvent.keyboard("As in ");
  dropFiles(comment.element(), [pdf("with.pdf")]);
  await vi.waitFor(() => expect(files()).toEqual(["before.pdf", "with.pdf"]));
  await discard();
  expect(files()).toEqual(["before.pdf"]);

  const pasteCopied = () =>
    comment
      .element()
      .dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: copied, bubbles: true, cancelable: true }),
      );
  await openComment();
  pasteCopied();
  await vi.waitFor(() => expect(files()).toEqual(["before.pdf", "copied.pdf"]));
  pasteCopied();
  const labels = () => comment.element().textContent.split("copied.pdf").length - 1;
  await vi.waitFor(() => expect(labels()).toBe(2));
  await undo();
  await vi.waitFor(() => expect(labels()).toBe(1));
  expect(files()).toEqual(["before.pdf", "copied.pdf"]);
  await undo();
  await vi.waitFor(() => expect(files()).toEqual(["before.pdf"]));
  await redo();
  await vi.waitFor(() => expect(files()).toEqual(["before.pdf", "copied.pdf"]));
  await discard();
  expect(files()).toEqual(["before.pdf"]);

  await openComment();
  dropFiles(comment.element(), [pdf("alone.pdf")]);
  await vi.waitFor(() => expect(files()).toEqual(["before.pdf", "alone.pdf"]));
  await undo();
  await vi.waitFor(() => expect(files()).toEqual(["before.pdf"]));
  await redo();
  await vi.waitFor(() => expect(files()).toEqual(["before.pdf", "alone.pdf"]));
  await discard();
  expect(files()).toEqual(["before.pdf"]);

  await undo();
  await expect.element(page.getByRole("button", { name: /to citation/ })).not.toBeInTheDocument();
  await redo();
  await openComment();
  expect(files()).toEqual(["before.pdf"]);
});

it("a file in the saved comment on a quote in an answer comes and goes with it", async () => {
  const thread = runningThread("saved-file");
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const { box, comment, files, openComment } = await answerWithQuote(thread);

  await openComment();
  await userEvent.keyboard("See the file");
  dropFiles(comment.element(), [pdf("saved.pdf")]);
  await vi.waitFor(() => expect(files()).toEqual(["before.pdf", "saved.pdf"]));
  await userEvent.keyboard("{Enter}");
  await expect.element(comment).not.toBeInTheDocument();
  await undo();
  await vi.waitFor(() => expect(files()).toEqual(["before.pdf"]));
  await redo();
  await vi.waitFor(() => expect(files()).toEqual(["before.pdf", "saved.pdf"]));

  // The words of the comment stay as they are.
  for (const leave of [() => userEvent.keyboard("{Enter}"), () => userEvent.click(box)]) {
    await openComment();
    dropFiles(comment.element(), [pdf("kept.pdf")]);
    await vi.waitFor(() => expect(files()).toEqual(["before.pdf", "saved.pdf", "kept.pdf"]));
    await leave();
    await expect.element(comment).not.toBeInTheDocument();
    await undo();
    await vi.waitFor(() => expect(files()).toEqual(["before.pdf", "saved.pdf"]));
  }
  await redo();
  await vi.waitFor(() => expect(files()).toEqual(["before.pdf", "saved.pdf", "kept.pdf"]));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "runtime-request.respond",
        attachmentsByQuestionId: {
          "0": [
            expect.objectContaining({ name: "before.pdf" }),
            expect.objectContaining({ name: "saved.pdf" }),
            expect.objectContaining({ name: "kept.pdf" }),
          ],
        },
      }),
    ),
  );
});

it("Replace picture reaches every label of it, also in the comment on a quote", async () => {
  const thread = threadWithHistory("replace-quoted", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const draft = () => useComposerDraftStore.getState().getComposerDraft(threadRef);
  const idOf = (name: string) => draft()?.images.find((image) => image.name === name)?.id;
  const label = (name: string) => `![one.png](t3-context://v1/image/image_${idOf(name)})`;
  const shows = (name: string, prompt: string) =>
    vi.waitFor(() => {
      expect(draft()?.images.map((image) => image.name)).toEqual([name]);
      expect(draft()?.prompt.trim()).toBe(prompt);
    });
  const choose = async (item: string) => {
    await userEvent.click(page.getByRole("button", { name: /^Preview/ }), { button: "right" });
    await userEvent.click(page.getByRole("menuitem", { name: item }));
  };
  const replaceWith = async (name: string, size: number) => {
    const file = await pictureFile(name, size);
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementationOnce(function (
      this: HTMLInputElement,
    ) {
      const chosen = new DataTransfer();
      chosen.items.add(file);
      this.files = chosen.files;
      this.dispatchEvent(new Event("change"));
    });
    await choose("Replace picture…");
    click.mockRestore();
  };
  await act(async () =>
    useComposerDraftStore.getState().setPrompt(threadRef, `See ${quoteOf(threadRef)} and `),
  );
  const box = page.getByTestId("composer-editor");
  const comment = page.getByRole("textbox", { name: "Comment on selected text" });
  await userEvent.click(page.getByRole("button", { name: /to citation/ }));
  await expect.element(comment).toHaveFocus();
  await pastePicture(comment.element(), "one.png", 4);
  await vi.waitFor(() => expect(idOf("one.png")).toBeDefined());
  await userEvent.keyboard("{Enter}");
  await expect.element(comment).not.toBeInTheDocument();
  await userEvent.click(box);
  await userEvent.keyboard("{Control>}{End}{/Control}");
  const inQuote = (name: string) => `See ${quoteOf(threadRef, label(name))} and`;
  const one = inQuote("one.png");
  await shows("one.png", one);

  await replaceWith("two.png", 5);
  await vi.waitFor(() => expect(idOf("two.png")).toBeDefined());
  const two = inQuote("two.png");
  await shows("two.png", two);
  await userEvent.click(box);
  await undo();
  await shows("one.png", one);
  await redo();
  await shows("two.png", two);

  await userEvent.keyboard("{Control>}{End}{/Control}");
  await choose("Name it here in the text");
  await shows("two.png", `${two} ${label("two.png")}`);
  const both = draft()!.prompt.trim();
  await replaceWith("three.png", 6);
  await vi.waitFor(() => expect(idOf("three.png")).toBeDefined());
  await shows("three.png", `${inQuote("three.png")} ${label("three.png")}`);
  await userEvent.click(box);
  await undo();
  await shows("two.png", both);
});

it("a file and a picture dropped together into the comment on a quote both stay in it", async () => {
  const thread = threadWithHistory("quoted-both", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const draft = () => useComposerDraftStore.getState().getComposerDraft(threadRef);
  await act(async () =>
    useComposerDraftStore.getState().setPrompt(threadRef, `See ${quoteOf(threadRef)} `),
  );
  const comment = page.getByRole("textbox", { name: "Comment on selected text" });
  await userEvent.click(page.getByRole("button", { name: /to citation/ }));
  await expect.element(comment).toHaveFocus();
  dropFiles(comment.element(), [
    new File(["pdf"], "plan.pdf", { type: "application/pdf" }),
    await pictureFile("shot.png", 4),
  ]);
  await vi.waitFor(() => expect(draft()?.images).toHaveLength(1));
  await userEvent.keyboard("{Enter}");
  const [file, image] = [draft()!.files[0]!, draft()!.images[0]!];
  await vi.waitFor(() =>
    expect(draft()?.prompt.trim()).toBe(
      `See ${quoteOf(
        threadRef,
        `[plan.pdf](t3-context://v1/file/file_${file.id}) ![shot.png](t3-context://v1/image/image_${image.id})`,
      )}`,
    ),
  );
});

it("what is put into a nearly full description never cuts the words behind it", async () => {
  const thread = threadWithHistory("full-description", 1);
  using _environment = installFakeEnvironment([thread]);
  using _uploads = acceptAttachmentUploads();
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  const box = page.getByTestId("composer-editor");
  await userEvent.click(box);
  await userEvent.keyboard("see ");
  await pastePicture(box.element(), "one.png", 4);
  await userEvent.click(box.getByRole("button", { name: /^Image attachment/ }));
  const words = page.getByRole("dialog").getByRole("textbox", { name: "Description" });
  await expect.element(words).toHaveFocus();
  const written = `start ${"w".repeat(PICTURE_WORDS_MAX_CHARS - 6 - 6 - 4)} end`;
  await userEvent.fill(words, written);
  const field = words.element() as HTMLTextAreaElement;
  field.setSelectionRange(6, 6);
  await userEvent.keyboard("@1");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => field.value).toBe(`start pictur${written.slice(6)}`);

  await userEvent.fill(words, written);
  field.setSelectionRange(0, 0);
  await pastePicture(field, "two.png", 5);
  await expect.poll(() => field.value).toBe(`pictur${written}`);
});

it("the keys of a table stay in it, and Ctrl+Enter in a label sends the message", async () => {
  const thread = threadWithHistory("table-keys", 1);
  using _environment = installFakeEnvironment([thread], { acceptCommands: true });
  await using _app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const table = (mine: string, last: string) =>
    `| a | b |\n| --- | --- |\n| 1 | ${mine} |\n| ${last} |  |`;
  await act(async () =>
    useComposerDraftStore
      .getState()
      .setPrompt(threadRef, "| a | b |\n| --- | --- |\n| 1 | " + quoteOf(threadRef, "mine") + " |"),
  );
  await userEvent.click(page.getByRole("cell", { name: "1", exact: true }));
  await userEvent.keyboard("{Tab}{Tab}new{Enter}line");
  await expect
    .poll(() => readComposerDraftPrompt(threadRef)?.trim())
    .toBe(table(quoteOf(threadRef, "mine"), "new<br>line"));
  await userEvent.click(page.getByRole("textbox", { name: "Comment on the quote" }));
  await userEvent.keyboard("{End}!{Control>}{Enter}{/Control}");
  await expect
    .poll(() => dispatchedCommands())
    .toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        text: table(quoteOf(threadRef, "mine!"), "new<br>line"),
      }),
    );
});

/** Looking at the app connects it at once instead of after its waiting time. */
const reconnected = (check: () => void) =>
  vi.waitFor(() => {
    document.dispatchEvent(new Event("visibilitychange"));
    check();
  }, SLOW_MACHINE);

it("a draft that could not be saved leaves the message box as it was", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("draft-save-fails", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], { sessionDrafts: true });
  using _uploads = acceptAttachmentUploads();
  const saves: SessionDraftSaveInput[] = [];
  using _save = answerRpc(WS_METHODS.sessionDraftsSave, (input: SessionDraftSaveInput) => {
    saves.push(input);
    if (saves.length === 2 || saves.length === 4) return Effect.never;
    return saves.length === 1
      ? Effect.fail(new SessionDraftError({ message: "The disk is full.", reason: "failed" }))
      : Effect.succeed({
          id: input.id,
          preview: "Idea for later",
          fileCount: 1,
          sendAt: saves.length === 5 ? null : input.sendAt,
          isSending: false,
          error: null,
          revision: saves.length === 5 ? 2 : 1,
          createdAt: "2026-03-17T19:12:28.000Z",
        });
  });
  const times: SessionDraftSetTimeInput[] = [];
  using _time = answerRpc(WS_METHODS.sessionDraftsSetTime, (input: SessionDraftSetTimeInput) => {
    times.push(input);
    return Effect.never;
  });
  let connections = 0;
  using _list = answerRpc(WS_METHODS.sessionDraftsSubscribe, () => {
    connections += 1;
    return Stream.concat(Stream.succeed({ drafts: [] }), Stream.never);
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await using _app = await openEditorWindow(`/${ENVIRONMENT_ID}/${thread.id}`);
  const editor = page.getByTestId("composer-editor");
  await userEvent.click(editor);
  await insertText("Idea for later");
  useComposerDraftStore.getState().addFiles(threadRef, [
    {
      type: "file",
      id: "draft-file",
      name: "notes.txt",
      mimeType: "text/plain",
      sizeBytes: 5,
      file: new File(["notes"], "notes.txt", { type: "text/plain" }),
    },
  ]);
  const box = () => useComposerDraftStore.getState().getComposerDraft(threadRef);
  await expect.element(page.getByRole("button", { name: "More ways to send" })).toBeEnabled();
  await userEvent.click(editor);

  await userEvent.keyboard("{Control>}s{/Control}");
  await expect.element(page.getByText("The disk is full.").first()).toBeVisible();
  expect(box()?.prompt).toContain("Idea for later");
  expect(box()?.files.map(({ id }) => id)).toEqual(["draft-file"]);

  await userEvent.keyboard("{Control>}s{/Control}");
  await vi.waitFor(() => expect(saves).toHaveLength(2));
  dropConnection()[Symbol.dispose]();
  await expect
    .element(page.getByText("The connection broke, so the draft may be saved already.").first())
    .toBeVisible();
  expect(box()?.prompt).toContain("Idea for later");

  await reconnected(() => expect(connections).toBeGreaterThan(1));
  const keepTime = (sendAt: string) => {
    const key = "t3code:draft-kept-times:v2";
    const kept = { [scopedThreadKey(threadRef)]: { sendAt, textBefore: null } };
    localStorage.setItem(key, JSON.stringify(kept));
    act(() => window.dispatchEvent(new StorageEvent("storage", { key })));
  };
  // The text came from a draft whose time is over by now.
  keepTime("2020-01-01T12:00:00.000Z");
  await userEvent.click(editor);
  await userEvent.keyboard("{Control>}s{/Control}");
  await expect
    .element(
      page.getByText(/^Draft saved without a time, because 2020-01-01 .* has passed\.$/).first(),
    )
    .toBeVisible();
  await vi.waitFor(() => expect(box()?.prompt ?? "").toBe(""));
  expect(box()?.files ?? []).toEqual([]);
  // Each try may have reached the server, so the next must not add another draft.
  expect(new Set(saves.map(({ id }) => id)).size).toBe(1);
  expect(saves.at(-1)).toMatchObject({
    text: expect.stringContaining("Idea for later"),
    attachments: [{ id: "upload-1" }],
    sendAt: null,
  });

  // Another computer opens the next one for editing before its saving is tried again.
  await userEvent.click(editor);
  await insertText("Goes out later");
  keepTime("2099-01-01T12:00:00.000Z");
  await userEvent.keyboard("{Control>}s{/Control}");
  await vi.waitFor(() => expect(saves).toHaveLength(4));
  const before = connections;
  dropConnection()[Symbol.dispose]();
  await reconnected(() => expect(connections).toBeGreaterThan(before));
  await userEvent.click(editor);
  await userEvent.keyboard("{Control>}s{/Control}");
  await expect
    .element(page.getByText(/Check the time of the draft in the list/).first())
    .toBeVisible();
  expect(saves[4]).toMatchObject({ id: saves[3]!.id, sendAt: "2099-01-01T12:00:00.000Z" });
  expect(times).toEqual([]);
});

/** A session's list with one draft, as its server keeps it. */
function serveDraft(thread: FakeThread, fields: Partial<SessionDraft>) {
  let change = Promise.withResolvers<void>();
  const calls: unknown[] = [];
  const server = {
    calls,
    losesAnswer: false,
    draft: {
      id: SessionDraftId.make(thread.id),
      preview: "Later",
      fileCount: 0,
      sendAt: "2099-01-01T12:00:00.000Z",
      isSending: false,
      error: null,
      revision: 1,
      createdAt: "2026-03-17T19:12:28.000Z",
      ...fields,
    } satisfies SessionDraft as SessionDraft,
    update: (next: Partial<SessionDraft>) => {
      server.draft = { ...server.draft, ...next, revision: server.draft.revision + 1 };
      const { resolve } = change;
      change = Promise.withResolvers();
      resolve();
    },
    [Symbol.dispose]: () => {
      for (const answer of answers) answer[Symbol.dispose]();
    },
  };
  async function* lists() {
    for (;;) {
      const { promise } = change;
      yield { drafts: [server.draft] };
      await promise;
    }
  }
  const answers = [
    answerRpc(WS_METHODS.sessionDraftsSubscribe, (input: { threadId: string }) =>
      input.threadId === thread.id
        ? Stream.fromAsyncIterable(lists(), Effect.die)
        : Stream.make({ drafts: [] }),
    ),
    answerRpc(WS_METHODS.sessionDraftsSetTime, (input: SessionDraftSetTimeInput) =>
      Effect.suspend(() => {
        calls.push(["time", input.revision, input.sendAt]);
        if (input.revision !== server.draft.revision)
          return Effect.fail(new SessionDraftError({ message: "It changed.", reason: "changed" }));
        server.update({ sendAt: input.sendAt, error: input.reason ?? null });
        return server.losesAnswer ? Effect.never : Effect.succeed(server.draft);
      }),
    ),
    answerRpc(WS_METHODS.sessionDraftsRemove, (input: { revision: number }) =>
      Effect.sync(() => {
        calls.push(["remove", input.revision]);
        return {};
      }),
    ),
  ];
  localStorage.setItem(DRAFTS_OPEN_STORAGE_KEY, "true");
  onTestFinished(() => localStorage.removeItem(DRAFTS_OPEN_STORAGE_KEY));
  return server;
}

it("a draft opened for editing loses its time first and arrives whole after the session is left", async () => {
  await page.viewport(1400, 900);
  const threads = [threadWithHistory("draft-edit", 1), threadWithHistory("draft-other", 1)];
  const [thread, other] = threads as [(typeof threads)[0], (typeof threads)[0]];
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment(threads, { sessionDrafts: true });
  using _uploads = acceptAttachmentUploads();
  using server = serveDraft(thread, { fileCount: 1 });
  const { calls } = server;
  let openFails = true;
  let scheduledElsewhere = false;
  const mention = threadContextRecord(scopeThreadRef(ENVIRONMENT_ID, other.id), "Other");
  const picture = (id: string) => `![shot.png](t3-context://v1/image/${id})`;
  const comment = (image: string) =>
    `Like ${picture(image)} in [Other](t3-context://v1/thread/${mention.contextId})`;
  const message = {
    text: "[a.md L1](t3-context://v1/review-comment/review-comment_cited) later",
    attachments: [
      { type: "image", id: "kept", name: "shot.png", mimeType: "image/png", sizeBytes: 70 },
    ],
    context: {
      version: 1,
      records: [
        {
          version: 1,
          kind: "review-comment",
          contextId: ComposerContextId.make("review-comment_cited"),
          label: "a.md L1",
          sectionId: "file:a.md",
          sectionTitle: "File comment",
          filePath: "a.md",
          startIndex: 0,
          endIndex: 0,
          rangeLabel: "L1",
          text: comment("image_sent"),
          diff: "words",
        },
        {
          version: 1,
          kind: "image",
          contextId: ComposerContextId.make("image_sent"),
          label: "shot.png",
          attachmentId: "kept",
          name: "shot.png",
          mimeType: "image/png",
          sizeBytes: 70,
        },
        mention,
      ],
    },
  } satisfies Parameters<typeof restoreMessageToDraft>[0]["message"];
  const uploads = Promise.withResolvers<void>();
  using _open = answerRpc(WS_METHODS.sessionDraftsOpen, () => {
    calls.push("open");
    if (scheduledElsewhere) server.update({ sendAt: "2099-02-02T12:00:00.000Z", error: null });
    return openFails
      ? Effect.fail(new SessionDraftError({ message: "The disk is full.", reason: "failed" }))
      : Effect.succeed({
          draft: server.draft,
          ...message,
        });
  });
  using _file = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/kept.png", expiresAt: 0 }),
  );
  using _mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.promise(() => uploads.promise).pipe(
      Effect.as({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
    ),
  );
  const { fetch } = globalThis;
  using _fetch = stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith("/kept.png") ? Promise.resolve(new Response(PNG)) : fetch(input, init),
  );
  await loadVscodeLayout();
  await using app = await openApp(`/${ENVIRONMENT_ID}/${thread.id}`);
  act(() => __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, layoutMode: "vscode" }));
  // The new layout waits until the message box has no focus: a click would set it off and miss.
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  (document.activeElement as HTMLElement).blur();
  await expect.element(page.getByRole("toolbar", { name: "Formatting" })).toBeVisible();
  const edit = page.getByRole("button", { name: "Edit draft" });
  const notSent = page.getByText(/^Not sent: It was opened for editing/);
  await userEvent.click(edit);
  await expect
    .element(page.getByText(/The disk is full\. It was to go out on 2099-01-01 /).first())
    .toBeVisible();
  await expect.element(notSent).toBeVisible();
  // The time never goes back.
  expect(calls).toEqual([["time", 1, null], "open"]);

  calls.length = 0;
  openFails = false;
  scheduledElsewhere = true;
  await userEvent.click(edit);
  await expect.element(page.getByText(/given a new time meanwhile/).first()).toBeVisible();
  const box = () => useComposerDraftStore.getState().getComposerDraft(threadRef);
  expect(calls).toEqual(["open"]);
  expect(box()?.images ?? []).toEqual([]);

  calls.length = 0;
  scheduledElsewhere = false;
  const time = page.getByText(/^2099-02-02 /);
  await expect.element(time).toBeVisible();
  await userEvent.click(edit);
  await vi.waitFor(() => expect(box()?.images).toHaveLength(1));
  // The comment on the citation names the picture and the session as they are in this box.
  const inComment = () =>
    [box()?.reviewComments, box()?.threadContexts].map((entries) => entries?.length);
  const commentHere = () => comment(`image_${box()!.images[0]!.id}`);
  expect(box()?.reviewComments[0]?.text).toBe(commentHere());
  expect(inComment()).toEqual([1, 1]);
  await expect.element(time).not.toBeInTheDocument();
  expect(server.draft.error).toContain("2099-02-02");
  expect(notSent.query()).toBeNull();
  app.router.history.push(`/${ENVIRONMENT_ID}/${other.id}`);
  await expect.element(page.getByText("Answer 0 for draft-other.")).toBeVisible();
  uploads.resolve();
  await vi.waitFor(() => expect(calls).toHaveLength(3));
  expect(calls).toEqual([["time", 3, null], "open", ["remove", 4]]);
  expect(box()?.persistedAttachments.map(({ id }) => id)).toEqual(
    box()?.images.map(({ id }) => id),
  );

  // "Use both", when this box and the other computer's hold the same citation.
  const joined = await restoreMessageToDraft({
    message: { ...message, text: `${message.text} on` },
    environmentId: ENVIRONMENT_ID,
    threadId: thread.id,
    draftTarget: threadRef,
    composerHasPendingAttachments: false,
    createAssetUrl: async () => AsyncResult.success({ relativeUrl: "/kept.png", expiresAt: 0 }),
    joinedFiles: new Map(),
    canReplace: () => true,
    isUnsent: true,
  });
  expect(joined.error).toBeNull();
  expect(box()?.images).toHaveLength(1);
  expect(inComment()).toEqual([1, 1]);
  expect(box()?.reviewComments[0]?.text).toBe(commentHere());
});

it("a timed draft says that it lost its time when the connection breaks while it is opened", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("draft-cut", 1);
  using _environment = installFakeEnvironment([thread], { sessionDrafts: true });
  using server = serveDraft(thread, {});
  server.losesAnswer = true;
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await using _app = await openEditorWindow(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Edit draft" }));
  await vi.waitFor(() => expect(server.calls).toHaveLength(1));
  dropConnection()[Symbol.dispose]();
  await expect
    .element(page.getByText(/^The connection broke\. It was to go out on 2099-01-01 /).first())
    .toBeVisible();
  await reconnected(() =>
    expect(
      page
        .getByText(/^Not sent: It was opened for editing\. It was to go out on 2099-01-01 /)
        .query(),
    ).not.toBeNull(),
  );
  expect(server.calls).toEqual([["time", 1, null]]);
});

it("a draft stays on the list when the message box has no room for all its files", async () => {
  await page.viewport(1400, 900);
  const thread = threadWithHistory("draft-no-room", 1);
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  using _environment = installFakeEnvironment([thread], { sessionDrafts: true });
  using _uploads = acceptAttachmentUploads();
  using server = serveDraft(thread, { fileCount: 2 });
  using _open = answerRpc(WS_METHODS.sessionDraftsOpen, () =>
    Effect.succeed({
      draft: server.draft,
      text: "Later",
      attachments: ["one.txt", "two.txt"].map((name) => ({
        type: "file",
        id: name,
        name,
        mimeType: "text/plain",
        sizeBytes: 5,
      })),
    }),
  );
  using _file = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/kept.txt", expiresAt: 0 }),
  );
  const { fetch } = globalThis;
  let onFetched = () => {};
  using _fetch = stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).endsWith("/kept.txt")) return fetch(input, init);
    onFetched();
    return Promise.resolve(new Response("notes"));
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const store = useComposerDraftStore.getState();
  const add = (count: number, name: string) =>
    store.addFiles(
      threadRef,
      Array.from({ length: count }, (_, index) => ({
        type: "file",
        id: `${name}-${index}`,
        name: `${name}-${index}.txt`,
        mimeType: "text/plain",
        sizeBytes: 5,
        file: new File(["notes"], `${name}-${index}.txt`, { type: "text/plain" }),
      })),
    );
  add(PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 1, "own");
  await using _app = await openEditorWindow(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect.element(page.getByText(`Answer 0 for ${thread.id}.`)).toBeVisible();
  const edit = page.getByRole("button", { name: "Edit draft" });
  await userEvent.click(edit);
  await expect.element(page.getByText(/^Make room for this message/).first()).toBeVisible();
  expect(server.calls).toEqual([]);

  act(() => store.clearComposerContent(threadRef));
  add(PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 2, "own");
  // Another file arrives while those of the draft are on their way.
  const box = () => useComposerDraftStore.getState().getComposerDraft(threadRef);
  onFetched = () => {
    onFetched = () => {};
    add(1, "late");
  };
  await userEvent.click(edit);
  await expect
    .element(page.getByText(/^Make room for this message.* is on the list without a time now\.$/))
    .toBeVisible();
  expect(box()).toMatchObject({
    prompt: "",
    files: { length: PROVIDER_SEND_TURN_MAX_ATTACHMENTS - 1 },
  });
  expect(server.calls).toEqual([["time", 1, null]]);
});

it("lists the servers, tasks and to-do list of a session on another machine that was never opened", async () => {
  using _styles = appStyles();
  await page.viewport(1400, 900);
  const other = EnvironmentId.make("environment-render-items");
  const open = threadWithHistory("items-open", 1);
  const away: FakeThread = {
    ...threadWithHistory("items-away", 1),
    title: "Fix the login page",
    todo: [
      { id: "1", text: "Read the code", status: "completed" },
      { id: "2", text: "Write the test", status: "completed" },
      { id: "3", text: "Fix the form", status: "running" },
    ],
  };
  using _environment = installFakeEnvironment([open, away], { otherSettings: {} });
  const followed: EnvironmentId[] = [];
  using _servers = answerRpc(WS_METHODS.subscribeDiscoveredLocalServers, (_input, on) => {
    followed.push(on);
    const server = {
      host: "localhost",
      port: 5173,
      url: "http://localhost:5173",
      processName: "vite",
      pid: 42,
      terminal: null,
      agent: { threadId: away.id },
    };
    return Stream.concat(
      Stream.succeed({
        servers: on === other ? [server] : [],
        scannedAt: "2026-03-17T19:12:28.000Z",
      }),
      Stream.never,
    );
  });
  const task: Partial<ScheduledTask> = {
    id: ScheduledTaskId.make("task-nightly"),
    threadId: away.id,
    title: "Run the slow tests",
    enabled: true,
    nextRunAt: null,
  };
  using _tasks = answerRpc(WS_METHODS.scheduledTasksSubscribe, (_input, on) =>
    Stream.concat(
      Stream.succeed({ tasks: on === other ? [task] : [], timeZone: "America/New_York" }),
      Stream.never,
    ),
  );
  using fetchSpy = vi.spyOn(globalThis, "fetch");
  const loadsOfAway = () =>
    fetchSpy.mock.calls.filter(([input]) =>
      String(input instanceof Request ? input.url : input).includes(`/threads/${away.id}`),
    ).length;
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await using _other = await connectMachine(other, "Other");
  await using _app = await openEditorWindow(`/${ENVIRONMENT_ID}/${open.id}`);

  const sessionKey = scopedThreadKey(scopeThreadRef(other, away.id));
  const arrow = () =>
    document.querySelector<HTMLElement>(`[data-sidebar-action-for="${sessionKey}"]`);
  await vi.waitFor(() => expect(arrow()?.ariaLabel).toBe("Show items (5)"));
  // The list ignores a press on a row that has just moved under the pointer.
  await vi.waitFor(async () => {
    if (arrow()?.ariaExpanded !== "true") await userEvent.click(arrow()!);
    expect(arrow()?.ariaExpanded).toBe("true");
  }, SLOW_MACHINE);
  const rowsUnder = (parent: string) =>
    Array.from(
      document.querySelectorAll(`[data-sidebar-parent="${parent}"]`),
      (row) => row.textContent,
    );
  await vi.waitFor(() =>
    expect(rowsUnder(sessionKey)).toEqual(["Servers1", "To-do2/3", "Scheduled tasks1"]),
  );
  // One subscription per machine, and no chat is loaded for a list that is only counted.
  expect(followed.toSorted()).toEqual([ENVIRONMENT_ID, other].toSorted());
  expect(loadsOfAway()).toBe(0);

  for (const group of ["servers", "automations", "tasks"]) {
    await userEvent.click(
      document.querySelector(`[data-sidebar-row="${sessionKey}:group:${group}"]`)!,
    );
  }
  await vi.waitFor(() =>
    expect(
      ["servers", "automations", "tasks"].map((group) => rowsUnder(`${sessionKey}:group:${group}`)),
    ).toEqual([
      ["Agentvite · localhost:5173"],
      ["Run the slow tests"],
      ["CompletedRead the code", "CompletedWrite the test", "PendingFix the form"],
    ]),
  );
});

/** The VS Code layout with one session whose pages are open in the session list. */
async function openUpdates(
  name: string,
  rows: ReadonlyArray<ReturnType<typeof updateRow>>,
  settings: Partial<ClientSettings> = {},
) {
  await page.viewport(1400, 900);
  useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [], pageColumns: {} });
  await using stack = new AsyncDisposableStack();
  const thread = threadWithHistory(name, 1);
  stack.use(installFakeEnvironment([thread], { sessionUpdates: true, acceptCommands: true }));
  const updates = stack.use(installFakeUpdates(thread.id, rows));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    ...settings,
  });
  const { router } = stack.use(await openEditorWindow(`/${ENVIRONMENT_ID}/${thread.id}`));
  await userEvent.click(page.getByRole("button", { name: /Show items/ }));
  const heading = page.getByRole("button", { name: /^Updates/ }).first();
  const list = () =>
    Array.from(
      document.querySelectorAll(`[data-sidebar-parent$=":group:updates"]`),
      (row) => row.textContent,
    );
  const opened = stack.move();
  return {
    updates,
    router,
    heading,
    list,
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}

it("drags a session into a group and out of it again", async () => {
  using _styles = appStyles();
  await page.viewport(1200, 900);
  useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [], pageColumns: {} });
  const shop = { id: "shop", name: "Shop launch" };
  const [loose, cart, checkout] = ["loose", "cart", "checkout"].map((name) => ({
    ...threadWithHistory(name, 1),
    ...(name !== "loose" && { group: shop }),
  }));
  using _environment = installFakeEnvironment([loose!, cart!, checkout!], {
    acceptCommands: true,
    settings: { threadGroupsEnabled: true },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await using _app = await openEditorWindow(`/${ENVIRONMENT_ID}/${loose!.id}`);
  const row = (thread: { readonly id: string }) =>
    document.querySelector<HTMLElement>(
      `[data-thread-item="${scopedThreadKey(scopeThreadRef(ENVIRONMENT_ID, ThreadId.make(thread.id)))}"]`,
    )!;
  const heading = () => document.querySelector<HTMLElement>('[data-sidebar-row$=":shop"]')!;
  await vi.waitFor(() =>
    expect(row(cart!).offsetHeight * heading().offsetHeight).toBeGreaterThan(0),
  );
  const centerOf = (element: Element) => {
    const { left, top, height } = element.getBoundingClientRect();
    return [left + 60, top + height / 2] as const;
  };
  const drag = (from: Element, to: readonly [number, number]) => {
    const send = (on: EventTarget, type: string, [x, y]: readonly [number, number]) =>
      on.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          isPrimary: true,
          pointerId: 1,
          pointerType: "mouse",
          button: type === "pointermove" ? -1 : 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: x,
          clientY: y,
        }),
      );
    const [x, y] = centerOf(from);
    send(document.elementFromPoint(x, y)!, "pointerdown", [x, y]);
    send(document, "pointermove", [x, y + 12]);
    send(document, "pointermove", to);
    return () => send(document, "pointerup", to);
  };
  const changes = () =>
    dispatchedCommands().flatMap((command) =>
      command.type === "thread.group.set" ? [[command.threadId, command.group]] : [],
    );

  const dropInGroup = drag(row(loose!), centerOf(row(cart!)));
  await vi.waitFor(() => expect(heading().hasAttribute("data-thread-move-over")).toBe(true));
  dropInGroup();
  await vi.waitFor(() => expect(changes()).toEqual([[loose!.id, shop]]));
  expect(heading().hasAttribute("data-thread-move-over")).toBe(false);

  drag(row(cart!), centerOf(heading()))();
  const projects = document.querySelector('[data-sidebar-row="projects"]')!;
  const dropOutside = drag(row(cart!), centerOf(projects));
  await expect.element(page.getByText("Take out of Shop launch")).toBeVisible();
  dropOutside();
  await vi.waitFor(() =>
    expect(changes()).toEqual([
      [loose!.id, shop],
      [cart!.id, null],
    ]),
  );
});

it("lists a session's update pages, settles one, opens it again and puts back a refused move", async () => {
  await using app = await openUpdates("updates-list", [
    updateRow("Memory", { mark: "changed" }),
    updateRow("Start time"),
  ]);
  await expect.element(app.heading).toHaveTextContent("Updates21 new");
  await userEvent.click(app.heading);
  expect(app.list()).toEqual(["changedMemory", "Start time"]);

  const memory = page.getByRole("button", { name: /Memory$/ });
  const menuItem = async (item: string) => {
    await userEvent.click(memory, { button: "right" });
    await userEvent.click(page.getByRole("menuitem", { name: item }));
  };
  await menuItem("Settle");
  await vi.waitFor(() => expect(app.list()).toEqual(["Start time", "Settled 1"]));
  await userEvent.click(page.getByRole("button", { name: "Settled 1" }));
  await menuItem("Open again");
  await vi.waitFor(() => expect(app.list()).toEqual(["changedMemory", "Start time"]));

  (memory.element() as HTMLElement).focus();
  await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
  await vi.waitFor(() => expect(app.updates.moves.at(-1)).toMatchObject({ beforeId: null }));
  expect(app.list()).toEqual(["Start time", "changedMemory"]);
  app.updates.refuse();
  (memory.element() as HTMLElement).focus();
  await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
  await expect.element(page.getByText("Could not move the page").first()).toBeVisible();
  expect(app.updates.moves).toHaveLength(2);
  expect(app.list()).toEqual(["Start time", "changedMemory"]);
});

it("puts a page in the last column of its chat, beside one column, and over a narrow chat", async () => {
  using _styles = appStyles();
  const memory = updateRow("Memory");
  await using app = await openUpdates("updates-beside", [
    memory,
    updateRow("Old laptops", { isSettled: true }),
  ]);
  app.updates.pages.set(memory.id, { sections: [updateSection("Result", "It uses less.")] });
  const chat = () => document.querySelector<HTMLElement>("[data-chat-canvas]")!;
  const column = () => document.querySelector<HTMLElement>("[data-chat-pages]");
  const columns = () =>
    page
      .getByRole("button", { name: /^Columns and line width|columns, .* fits? here/ })
      .element()
      .textContent?.split(" ")[0];
  const text = page.getByText("It uses less.");
  // Which columns fit depends on the letters' width, so leave room for any font.
  await page.viewport(1900, 900);
  await userEvent.click(app.heading);
  await userEvent.click(page.getByRole("button", { name: /Memory$/ }));
  await expect.element(text).toBeVisible();
  expect(Math.abs(chat().offsetWidth - column()!.offsetWidth)).toBeLessThan(2);
  expect(columns()).toBe("1");
  await userEvent.click(page.getByRole("button", { name: "Close the column" }));
  await expect.element(text).not.toBeInTheDocument();

  await page.viewport(2800, 900);
  await updateClientSettings({ chatColumns: 3 });
  await vi.waitFor(() => expect(columns()).toBe("3"));
  const updates = page.getByRole("button", { name: /^Updates/ }).last();
  await userEvent.click(updates);
  const list = page.getByRole("dialog", { name: "Updates" });
  await userEvent.click(list.getByRole("button", { name: /Memory$/ }));
  await expect.element(text).toBeVisible();
  await vi.waitFor(() => expect(columns()).toBe("2"));
  expect(column()!.offsetWidth * 2).toBeCloseTo(chat().offsetWidth, -1);
  expect(getClientSettings().chatColumns).toBe(3);
  await userEvent.keyboard("{Escape}");
  await expect.element(list).not.toBeInTheDocument();

  await page.viewport(900, 900);
  await vi.waitFor(() => expect(column()?.offsetWidth).toBe(chat().offsetWidth));
  expect(chat().inert).toBe(true);
  // The button opens its list there too.
  await userEvent.click(updates);
  await expect.element(list).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await userEvent.click(page.getByRole("tab", { name: "Chat", exact: true }));
  await expect.element(text).not.toBeInTheDocument();
  expect(chat().inert).toBe(false);
  await userEvent.click(page.getByRole("tab", { name: "Memory" }));
  await expect.element(text).toBeVisible();
});

it("highlights cited words of an update page only in the section they were cited from", async () => {
  using _styles = appStyles();
  const memory = updateRow("Memory");
  await using app = await openUpdates("updates-cited", [memory]);
  app.updates.pages.set(memory.id, {
    sections: [
      updateSection("Result", "It was measured again."),
      updateSection("Old result", "It uses less."),
    ],
  });
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("updates-cited"));
  const words = { text: "It uses less.", start: 0, end: 0, prefix: "", suffix: "" };
  const ask = (heading: string) =>
    act(() => askForSection(threadRef, memory.id, SessionUpdateSectionId.make(heading), words));
  const highlighted = () =>
    [...(CSS.highlights.get(CITATION_HIGHLIGHT_NAME) ?? [])].map(
      (range) =>
        range.startContainer.parentElement?.closest<HTMLElement>("[data-update-section]")?.dataset
          .updateSection,
    );
  ask("Result");
  await userEvent.click(app.heading);
  await userEvent.click(page.getByRole("button", { name: /Memory$/ }));
  await expect.element(page.getByText("The quoted text has changed").first()).toBeVisible();
  expect(highlighted()).toEqual([]);
  ask("Old result");
  await vi.waitFor(() => expect(highlighted()).toEqual(["Old result"]));
});

it("cites words of an update page with a comment, which its label opens and the message carries", async () => {
  using _styles = appStyles();
  using _uploads = acceptAttachmentUploads();
  const memory = updateRow("Memory");
  await using app = await openUpdates("updates-comment", [memory]);
  app.updates.pages.set(memory.id, { sections: [updateSection("Result", "It uses less.")] });
  await page.viewport(1900, 900);
  await userEvent.click(app.heading);
  await userEvent.click(page.getByRole("button", { name: /Memory$/ }));
  const words = page.getByText("It uses less.");
  await expect.element(words).toBeVisible();
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("updates-comment"));
  const draft = () => useComposerDraftStore.getState().getComposerDraft(threadRef);
  const comments = () => draft()?.reviewComments.map(({ text }) => text) ?? [];
  const box = page.getByRole("dialog", { name: "Edit citation comment" });
  const comment = page.getByRole("textbox", { name: "Comment on selected text" });
  const cite = async () => {
    await userEvent.tripleClick(words);
    await userEvent.click(words, { button: "right" });
    await userEvent.click(page.getByRole("menuitem", { name: "Cite", exact: true }));
    await expect.element(comment).toHaveFocus();
  };

  await cite();
  const [at, cited] = [box, words].map((place) => place.element().getBoundingClientRect());
  expect(Math.abs(at!.top - cited!.bottom)).toBeLessThan(20);
  await userEvent.keyboard("{Escape}");
  await expect.element(box).not.toBeInTheDocument();
  expect([draft()?.prompt ?? "", comments()]).toEqual(["", []]);
  await expect.element(page.getByTestId("composer-editor")).toHaveFocus();

  await cite();
  await userEvent.keyboard("Less than what?{Enter}");
  await vi.waitFor(() => expect(comments()).toEqual(["Less than what?"]));

  await userEvent.click(page.getByRole("button", { name: /^Edit citation comment, Memory/ }));
  await expect.element(comment).toHaveFocus();
  await expect.element(comment).toHaveTextContent("Less than what?");
  await userEvent.keyboard(" See ");
  await pastePicture(comment.element(), "before.png", 4);
  await vi.waitFor(() => expect(draft()?.images).toHaveLength(1));
  await userEvent.keyboard("{Enter}");
  await expect.element(box).not.toBeInTheDocument();
  const full = `Less than what? See ![before.png](t3-context://v1/image/image_${draft()!.images[0]!.id})`;
  expect(comments()).toEqual([full]);
  await undo();
  await vi.waitFor(() => expect(comments()).toEqual(["Less than what?"]));
  expect(draft()?.images).toEqual([]);
  await redo();
  await vi.waitFor(() => expect(comments()).toEqual([full]));
  await vi.waitFor(() => expect(draft()?.images).toHaveLength(1));

  await userEvent.click(page.getByRole("button", { name: /^Edit citation comment, Memory/ }));
  await expect.element(comment).toHaveFocus();
  await userEvent.keyboard("?{ControlOrMeta>}{Enter}{/ControlOrMeta}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        attachments: [expect.objectContaining({ name: "before.png" })],
        context: expect.objectContaining({
          records: expect.arrayContaining([
            expect.objectContaining({
              kind: "review-comment",
              filePath: "Memory",
              diff: "It uses less.",
              text: `${full}?`,
            }),
          ]),
        }),
      }),
    ),
  );
});

/** A chat with the page "Memory" beside it, and a side chat started there with "/side". */
async function openSideChatBesidePage(name: string) {
  await using stack = new AsyncDisposableStack();
  const memory = updateRow("Memory");
  const app = stack.use(await openUpdates(name, [memory]));
  app.updates.pages.set(memory.id, { sections: [updateSection("Result", "It uses less.")] });
  await page.viewport(1900, 900);
  await userEvent.click(app.heading);
  await userEvent.click(page.getByRole("button", { name: /Memory$/ }));
  await expect.element(page.getByText("It uses less.")).toBeVisible();
  await userEvent.click(page.getByRole("textbox", { name: `Message Thread ${name}` }));
  await insertText("/side what is this?");
  await userEvent.keyboard("{Enter}");
  const tabsIn = (list: string) =>
    Array.from(
      document.querySelectorAll(`[role="tablist"][aria-label="${list}"] [role="tab"]`),
      (tab) =>
        `${tab.querySelector(".truncate")?.textContent}${tab.ariaSelected === "true" ? "*" : ""}`,
    );
  const opened = stack.move();
  return {
    router: app.router,
    columnTabs: () => tabsIn("Tabs of this chat"),
    groupTabs: () => tabsIn("Open tabs"),
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}

it("starts a side chat as a tab next to the open update page, with a message box of its own", async () => {
  using _styles = appStyles();
  await using app = await openSideChatBesidePage("side-beside");
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["Memory", "Side chat*"]));
  expect(app.groupTabs()).toEqual(["Thread side-beside*"]);
  const main = page.getByRole("textbox", { name: "Message Thread side-beside" });
  const side = page.getByRole("textbox", { name: "Message Side chat" });
  const hasFocus = (box: typeof main) =>
    vi.waitFor(() => expect(box.element().contains(document.activeElement)).toBe(true));
  await hasFocus(side);
  const path = () => app.router.state.location.pathname;
  expect(path()).not.toContain("side-beside");

  await insertText("for the side chat");
  await userEvent.click(main);
  await vi.waitFor(() => expect(path()).toContain("side-beside"));
  await hasFocus(main);
  await insertText("for the main chat");
  await expect.element(side).toHaveTextContent("for the side chat");
  await expect.element(main).toHaveTextContent("for the main chat");

  await userEvent.click(page.getByRole("tab", { name: "Memory" }));
  await expect.element(page.getByText("It uses less.")).toBeVisible();
  await expect.element(side).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("tab", { name: "Side chat" }));
  await expect.element(side).toHaveTextContent("for the side chat");
  await hasFocus(side);
  await app.router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: "side-beside" },
  });
  await hasFocus(main);
  await userEvent.click(page.getByRole("tab", { name: "Side chat" }));
  await hasFocus(side);

  // A narrow chat shows one of the two.
  const chat = () => document.querySelector<HTMLElement>("[data-chat-canvas]")!;
  await page.viewport(900, 900);
  await vi.waitFor(() => expect(chat().inert).toBe(true));
  await userEvent.click(page.getByRole("tab", { name: "Chat", exact: true }));
  await expect.element(side).not.toBeInTheDocument();
  expect(chat().inert).toBe(false);
  await hasFocus(main);
  await userEvent.click(page.getByRole("tab", { name: "Side chat" }));
  await expect.element(side).toHaveTextContent("for the side chat");
  await hasFocus(side);
});

it("darkens the half that is not in use, only while a chat and its side chat are both there", async () => {
  using _styles = appStyles();
  await using app = await openSideChatBesidePage("side-dark");
  const darkens = (parts: ReadonlyArray<string>) =>
    vi.waitFor(() =>
      expect(
        Array.from(document.querySelectorAll("[data-unused-half]"), (layer) =>
          !layer.checkVisibility()
            ? "off"
            : layer.closest("[data-chat-pages]")
              ? "side chat"
              : layer.closest("[data-chat-header]")
                ? "title row"
                : "chat",
        ),
      ).toEqual(parts),
    );
  const mainHalf = ["title row", "chat"];
  const side = page.getByRole("textbox", { name: "Message Side chat" });
  await expect.element(side).toBeVisible();
  await darkens(mainHalf);

  // One click on a button in the dark half does what the button does, and puts that half in use.
  const updates = page.getByRole("button", { name: /^Updates/ }).last();
  await userEvent.click(updates);
  await expect.element(page.getByRole("dialog", { name: "Updates" })).toBeVisible();
  await darkens(["side chat"]);
  await userEvent.keyboard("{Escape}");
  await userEvent.click(side);
  await darkens(mainHalf);
  (
    page.getByRole("textbox", { name: "Message Thread side-dark" }).element() as HTMLElement
  ).focus();
  await darkens(["side chat"]);

  await updateClientSettings({ unusedHalfShade: "off" });
  await darkens(["off"]);
  await updateClientSettings({ unusedHalfShade: "strong" });
  await darkens(["side chat"]);

  await userEvent.click(page.getByRole("tab", { name: "Memory" }));
  await expect.element(page.getByText("It uses less.")).toBeVisible();
  await darkens([]);
  await userEvent.click(page.getByRole("tab", { name: "Side chat" }));
  await darkens(mainHalf);
  await page.viewport(900, 900);
  await darkens([]);
  await userEvent.click(page.getByRole("tab", { name: "Chat", exact: true }));
  await expect.element(side).not.toBeInTheDocument();
  await darkens([]);
  await page.viewport(1900, 900);
  await darkens(["side chat"]);
  await userEvent.click(page.getByRole("button", { name: "Open in new tab" }));
  await vi.waitFor(() => expect(app.columnTabs()).toEqual([]));
  await darkens([]);
});

it("takes a side chat out into a tab and back beside its chat, by button, menu, drag and key", async () => {
  using _styles = appStyles();
  await using app = await openSideChatBesidePage("side-out");
  const isBeside = () =>
    vi.waitFor(() => {
      expect(app.columnTabs()).toEqual(["Memory", "Side chat*"]);
      expect(app.groupTabs()).toEqual(["Thread side-out*"]);
    });
  const isOut = () =>
    vi.waitFor(() => {
      expect(app.columnTabs()).toEqual([]);
      expect(app.groupTabs()).toEqual(["Thread side-out", "Side chat*"]);
    });
  const sideTab = page.getByRole("tab", { name: "Side chat" });
  const choose = async (item: string) => {
    await userEvent.click(sideTab, { button: "right" });
    await userEvent.click(page.getByRole("menuitem", { name: item }));
  };
  await isBeside();
  const box = page.getByRole("textbox", { name: "Message Side chat", exact: true });
  await userEvent.click(box);
  await insertText("half a question");
  await userEvent.click(page.getByRole("button", { name: "Open in new tab" }));
  await isOut();
  await expect.element(box).toHaveTextContent("half a question");
  // Its own update page has no place beside another chat, and stays as a tab.
  const { layout } = await loadVscodeLayout();
  const sideRef = scopeThreadRef(
    ENVIRONMENT_ID,
    ThreadId.make(app.router.state.location.pathname.split("/").at(-1)!),
  );
  const findings = { id: SessionUpdateId.make("side-page"), name: "Findings" };
  await act(() => layout.openUpdatePageInChat(sideRef, findings, { windowId: 0 }));
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["Findings*"]));
  await choose("Back to its chat");
  await vi.waitFor(() => {
    expect(app.columnTabs()).toEqual(["Memory", "Side chat*"]);
    expect(app.groupTabs()).toEqual(["Thread side-out*", "Findings"]);
  });
  await userEvent.click(page.getByRole("button", { name: "Close Findings" }));
  await isBeside();
  await expect.element(box).toHaveTextContent("half a question");
  await choose("Open in new tab");
  await isOut();

  const drag = (from: Element, to: Element, share: number) => {
    const send = (on: EventTarget, type: string, box: DOMRect, at: number) =>
      on.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          isPrimary: true,
          pointerId: 1,
          pointerType: "mouse",
          button: type === "pointermove" ? -1 : 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: box.left + box.width * at,
          clientY: box.top + box.height / 2,
        }),
      );
    send(from, "pointerdown", from.getBoundingClientRect(), 0.5);
    for (const type of ["pointermove", "pointermove", "pointerup"])
      send(document, type, to.getBoundingClientRect(), share);
  };
  await userEvent.click(page.getByRole("tab", { name: "Thread side-out" }));
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["Memory*"]));
  drag(sideTab.element(), document.querySelector("[data-chat-pages]")!, 0.5);
  await isBeside();
  drag(
    sideTab.element(),
    document.querySelector('[role="tablist"][aria-label="Open tabs"]')!,
    0.95,
  );
  await isOut();
  await choose("Back to its chat");
  await isBeside();

  await userEvent.keyboard("{Control>}w{/Control}");
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["Memory*"]));
  expect(app.groupTabs()).toEqual(["Thread side-out*"]);
  await userEvent.keyboard("{Control>}{Shift>}t{/Shift}{/Control}");
  await isBeside();

  // The key acts on the chat in use, and settling closes its tab.
  const sideId = app.router.state.location.pathname.split("/").at(-1);
  await userEvent.keyboard("{Control>}{Shift>}s{/Shift}{/Control}");
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["Memory*"]));
  expect(app.groupTabs()).toEqual(["Thread side-out*"]);
  expect(dispatchedCommands()).toContainEqual(
    expect.objectContaining({ type: "thread.settle", threadId: sideId }),
  );
});

/** The VS Code layout on the first of these threads, with a way to preview and open the others. */
async function openChats(threads: ReadonlyArray<FakeThread>) {
  await page.viewport(1900, 900);
  useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [], pageColumns: {} });
  await using stack = new AsyncDisposableStack();
  stack.use(appStyles());
  stack.use(installFakeEnvironment(threads, { acceptCommands: true }));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const { router } = stack.use(await openEditorWindow(`/${ENVIRONMENT_ID}/${threads[0]!.id}`));
  await expect.element(page.getByText(`Answer 0 for ${threads[0]!.id}.`)).toBeVisible();
  const { layout } = await loadVscodeLayout();
  const tabsIn = (list: string) =>
    Array.from(
      document.querySelectorAll(`[role="tablist"][aria-label="${list}"] [role="tab"]`),
      (tab) =>
        `${tab.querySelector(".truncate")?.textContent?.replace("Thread ", "")}${tab.ariaSelected === "true" ? "*" : ""}`,
    );
  const opened = stack.move();
  return {
    router,
    show: async (thread: FakeThread, mode: "preview" | "pinned") => {
      const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
      await layout.openThreadInChatPane(router, { kind: "server", threadRef }, mode, 0);
      await vi.waitFor(() =>
        expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${thread.id}`),
      );
    },
    box: (thread: FakeThread) =>
      page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true }),
    tab: (thread: FakeThread) => page.getByRole("tab", { name: new RegExp(thread.title) }),
    columnTabs: () => tabsIn("Tabs of this chat"),
    groupTabs: () => tabsIn("Open tabs"),
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}

it("darkens nothing in a group beside a chat with its side chat", async () => {
  const [parent, other] = ["parent", "other"].map((name) => threadWithHistory(name, 1)) as [
    FakeThread,
    FakeThread,
  ];
  const side = { ...threadWithHistory("side", 1), sideChatOf: parent.id };
  await using app = await openChats([parent, other, side]);
  await page.viewport(3600, 900);
  await app.show(side, "pinned");
  const { openThreadToSide } = await import("~/chatPaneActions");
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, other.id);
  act(() => void openThreadToSide({ kind: "server", threadRef }));
  await userEvent.click(app.box(other));
  await vi.waitFor(() => expect(app.router.state.location.pathname).toContain("/other"));
  const groups = [...document.querySelectorAll("[data-chat-pane]")];
  await vi.waitFor(() =>
    expect(groups.map((group) => group.querySelectorAll("[data-unused-half]").length)).toEqual([
      2, 0,
    ]),
  );
});

it("keeps a previewed chat for the work beside it, sent or only written", async () => {
  const [first, parent, other] = ["first", "parent", "other"].map((name) =>
    threadWithHistory(name, 1),
  ) as [FakeThread, FakeThread, FakeThread];
  const side = { ...threadWithHistory("side", 1), sideChatOf: parent.id };
  await using app = await openChats([first, parent, other, side]);
  await app.show(parent, "preview");
  await app.show(side, "preview");
  await app.show(other, "preview");
  expect(app.groupTabs()).toEqual(["first", "other*"]);

  await app.show(side, "preview");
  await userEvent.click(app.box(side));
  await insertText("half a question");
  await vi.waitFor(() =>
    expect(readComposerDraftPrompt(scopeThreadRef(ENVIRONMENT_ID, side.id))).toBe(
      "half a question",
    ),
  );
  await app.show(other, "preview");
  await app.show(first, "preview");
  expect(app.groupTabs()).toEqual(["first*", "parent", "other"]);
  await userEvent.click(app.tab(parent));
  await expect.element(app.box(side)).toHaveTextContent("half a question");
  expect(app.columnTabs()).toEqual(["side*"]);

  // What stands beside a chat goes with its tab, and comes back with it.
  await userEvent.click(page.getByRole("button", { name: "Close Thread parent" }));
  await vi.waitFor(() => expect(app.groupTabs()).not.toContain("parent*"));
  await userEvent.keyboard("{Control>}{Shift>}t{/Shift}{/Control}");
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["side*"]));
});

it("shrinks a side chat that waits to its icon when it is closed, and opens it beside its chat", async () => {
  const parent = threadWithHistory("parent", 1);
  const [asking, idle] = ["asking", "idle"].map((name) => ({
    ...threadWithHistory(name, 1),
    sideChatOf: parent.id,
    ...(name === "asking" && { asks: true as const }),
  })) as [FakeThread, FakeThread];
  await using app = await openChats([parent, asking, idle]);
  // Another preview takes the place of one that only stands there, never of one that asks.
  await app.show(asking, "preview");
  await app.show(idle, "preview");
  expect(app.columnTabs()).toEqual(["asking", "idle*"]);
  await app.show(asking, "preview");
  await userEvent.click(app.tab(asking), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "Close", exact: true }));
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["idle*"]));

  await app.show(idle, "pinned");
  await app.show(asking, "pinned");
  expect(app.columnTabs()).toEqual(["idle", "asking*"]);
  const isIcon = (column: string[]) =>
    vi.waitFor(() => {
      expect(app.columnTabs()).toEqual(column);
      expect(app.groupTabs().toSorted()).toEqual(["asking", "parent*"]);
      const tab = document.querySelector("[data-chat-pane-title-bar] [data-needs-you].w-8");
      expect(tab?.textContent).toContain("asking");
    });
  await userEvent.click(app.box(asking));
  await userEvent.keyboard("{Control>}w{/Control}");
  await isIcon(["idle*"]);
  await userEvent.click(app.tab(asking));
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["idle", "asking*"]));
  expect(app.groupTabs()).toEqual(["parent*"]);

  await userEvent.click(page.getByRole("button", { name: "Close the column" }));
  await isIcon([]);
  await userEvent.click(app.tab(asking));
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["asking*"]));
  await userEvent.click(app.tab(asking), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "Close", exact: true }));
  await vi.waitFor(() => expect(app.columnTabs()).toEqual([]));
  expect(app.groupTabs()).toEqual(["parent*"]);

  // It does not go with its chat either, closed for good or settled.
  const isAlone = () => vi.waitFor(() => expect(app.groupTabs()).toEqual(["asking"]));
  await app.show(asking, "pinned");
  await userEvent.click(app.tab(parent), { button: "right" });
  await userEvent.click(page.getByRole("menuitem", { name: "Close", exact: true }));
  await isAlone();
  await userEvent.click(app.tab(asking));
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["asking*"]));
  const { closeThreadChat } = await import("~/chatPaneActions");
  await closeThreadChat(app.router, scopeThreadRef(ENVIRONMENT_ID, parent.id));
  await isAlone();
});

it("shows who waits without a tab as an icon beside the button of the closed session list", async () => {
  const waits = (name: string, minute: number) => ({
    ...threadWithHistory(name, 1),
    asks: DateTime.makeUnsafe(Date.UTC(2026, 0, 1, 0, minute)),
  });
  const open = threadWithHistory("open", 1);
  const [oldest, shut, newest] = [waits("oldest", 1), waits("shut", 2), waits("newest", 3)];
  await using app = await openChats([open, newest, shut, oldest]);
  const list = page.getByRole("button", { name: /^Toggle main sidebar/ });
  const isRow = (row: string[]) => vi.waitFor(() => expect(app.groupTabs()).toEqual(row));
  await app.show(shut, "pinned");
  await app.show(open, "pinned");
  await userEvent.click(page.getByRole("button", { name: "Close Thread shut" }));
  await userEvent.hover(app.box(open));
  await isRow(["shut", "open*"]);

  const { layout } = useChatPaneStore.getState();
  await userEvent.click(list);
  await isRow(["oldest", "shut", "newest", "open*"]);
  expect(document.querySelectorAll("[data-chat-pane-title-bar] [data-needs-you].w-8")).toHaveLength(
    3,
  );
  expect(useChatPaneStore.getState().layout).toBe(layout);

  // Under the pointer the row stays as it is.
  await userEvent.hover(app.tab(open));
  const late = waits("late", 0);
  replaceThreads([open, newest, shut, oldest, late]);
  await vi.waitFor(() => expect(appAtomRegistry.get(waitingTabKeysAtom)).toContain("late"));
  expect(app.groupTabs()).toEqual(["oldest", "shut", "newest", "open*"]);
  await userEvent.hover(app.box(open));
  await isRow(["late", "oldest", "shut", "newest", "open*"]);

  await userEvent.click(app.tab(oldest));
  await expect.element(app.box(oldest)).toBeVisible();
  await isRow(["late", "oldest*", "shut", "newest", "open"]);

  // Closed, it stays away until it waits anew.
  await userEvent.click(app.tab(newest), { button: "right" });
  await expect.element(page.getByRole("menuitem", { name: "Close", exact: true })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Close others" }).elements()).toEqual([]);
  await userEvent.click(page.getByRole("menuitem", { name: "Close", exact: true }));
  await isRow(["late", "oldest*", "shut", "open"]);
  await userEvent.hover(app.box(oldest));
  replaceThreads([open, waits("newest", 4), shut, oldest]);
  await isRow(["oldest*", "shut", "newest", "open"]);

  // Only the first group has them.
  const { dropChatPaneTab } = await import("~/chatPaneActions");
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, open.id);
  const paneId = useChatPaneStore.getState().layout.focusedPaneId!;
  act(() => dropChatPaneTab({ kind: "server", threadRef }, { paneId, direction: "right" }));
  await vi.waitFor(() =>
    expect(shownGroups().map((group) => group.replaceAll("Thread ", ""))).toEqual([
      expect.stringMatching(/oldest.*shut.*newest/),
      expect.stringMatching(/^\*\[open\]$/),
    ]),
  );

  await userEvent.click(list);
  await userEvent.hover(app.box(open));
  await vi.waitFor(() => expect(app.groupTabs()).not.toContain("newest"));
  expect(app.groupTabs()).toContain("shut");
});

it("gives a key to the chat with the focus, never to a side chat that only stands beside it", async () => {
  const parent = threadWithHistory("parent", 1);
  const [hidden, shown] = ["hidden", "shown"].map((name) => ({
    ...threadWithHistory(name, 1),
    sideChatOf: parent.id,
  })) as [FakeThread, FakeThread];
  await using app = await openChats([parent, hidden, shown]);
  await app.show(hidden, "pinned");
  await app.show(shown, "pinned");
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["hidden", "shown*"]));
  const settle = () => userEvent.keyboard("{Control>}{Shift>}s{/Shift}{/Control}");
  const settled = () =>
    dispatchedCommands().flatMap((command) =>
      command.type === "thread.settle" ? [command.threadId] : [],
    );

  // A tool of the one that is not on screen has the focus.
  act(() => useRightPanelStore.getState().open(scopeThreadRef(ENVIRONMENT_ID, hidden.id), "diff"));
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["hidden", "shown", "Diff*"]));
  await vi.waitFor(() => expect(isInColumn()).toBe(true), FIRST_DRAW);
  expect(app.router.state.location.pathname).toContain("/hidden");
  await settle();
  expect(settled()).toEqual([]);
  await userEvent.keyboard("{Control>}w{/Control}");
  await vi.waitFor(() => expect(app.columnTabs()).toEqual(["hidden", "shown*"]));

  // The chat's own header is part of the chat.
  await userEvent.click(app.box(shown));
  await vi.waitFor(() => expect(app.router.state.location.pathname).toContain("/shown"));
  const focusHeader = async () => {
    document.querySelector<HTMLElement>("[data-chat-header] button")!.focus();
    await vi.waitFor(() => expect(app.router.state.location.pathname).toContain("/parent"));
  };
  await focusHeader();
  // From its tab the close key acts on the side chat, and so do the others.
  const shownTab = document.querySelector<HTMLElement>(
    '[data-chat-pages] [role="tab"][aria-selected="true"]',
  )!;
  await userEvent.keyboard("{Shift}");
  shownTab.focus();
  await vi.waitFor(() => expect(app.router.state.location.pathname).toContain("/shown"));
  expect(document.activeElement).toBe(shownTab);
  await focusHeader();
  await settle();
  await vi.waitFor(() => expect(settled()).toEqual([parent.id]));
});

it("lists the sections of a page in its chat's list and opens the page at one of them", async () => {
  using _styles = appStyles();
  const sections = ["Question", "Result", "Not checked"].map((heading) =>
    updateSection(heading, Array(30).fill(`${heading} in words.`).join("\n\n")),
  );
  const outline = sections.map(({ id, heading }) => ({
    id,
    heading,
    mark: heading === "Result" ? ("changed" as const) : null,
  }));
  const memory = updateRow("Memory", { mark: "changed", outline });
  await using app = await openUpdates("updates-outline", [memory, updateRow("Start time")]);
  app.updates.pages.set(memory.id, { sections });
  await userEvent.click(page.getByRole("button", { name: /^Updates/ }).last());
  const list = page.getByRole("dialog", { name: "Updates" });
  const rows = () => [...list.element().querySelectorAll("li")].map((row) => row.textContent);
  // The tag stands before the title, and the sections are closed at first.
  await expect.element(list.getByRole("button", { name: /^changed.*Memory$/ })).toBeVisible();
  expect(rows()).toHaveLength(3);
  await userEvent.click(list.getByRole("button", { name: "Sections of Memory" }));
  expect(rows().slice(1, 4)).toEqual(["1.Question", "2.changedResult", "3.Not checked"]);
  // Only the line that ends the page begins at the edge of the list.
  const lineStarts = [...list.element().querySelectorAll("li")].map(
    (row) => getComputedStyle(row, "::after").left,
  );
  expect(lineStarts.slice(0, 4)).toEqual(["0px", "12px", "12px", "0px"]);

  const topOf = (heading: string) => {
    const pages = document.querySelector("[data-chat-pages]")!;
    const section = pages.querySelector(`[data-update-section="${heading}"]`);
    const viewport = pages.querySelector('[data-slot="scroll-area-viewport"]');
    return section && viewport
      ? section.getBoundingClientRect().top - viewport.getBoundingClientRect().top
      : null;
  };
  for (const heading of ["Result", "Question", "Not checked"]) {
    await userEvent.click(list.getByRole("button", { name: new RegExp(`${heading}$`) }));
    await vi.waitFor(() => {
      expect(topOf(heading)).toBeGreaterThan(-2);
      expect(topOf(heading)).toBeLessThan(40);
    });
  }
  await userEvent.click(list.getByRole("button", { name: "Sections of Memory" }));
  expect(rows()).toHaveLength(3);
});

it("opens an update page again when it changes on screen, keeping its marks, and not in the background", async () => {
  const start = updateRow("Start time", { mark: "changed", revision: 3 });
  const memory = updateRow("Memory");
  await using app = await openUpdates("updates-page", [start, memory], {
    updatePageClick: "tab",
  });
  const { updates } = app;
  const change = (revision: number, text: string) => {
    updates.pages.set(start.id, {
      title: "How fast it starts",
      mark: "changed",
      revision,
      marksSince: 2,
      sections: [updateSection("Result", text, { mark: "changed" })],
    });
    updates.change(start.id, { revision, mark: "changed" });
  };
  change(3, "It takes four seconds.");
  await userEvent.click(app.heading);
  await userEvent.click(page.getByRole("button", { name: /Start time$/ }));
  await expect.element(page.getByText("It takes four seconds.")).toBeVisible();
  const target = { threadId: ThreadId.make("updates-page"), id: start.id };
  expect(updates.opened).toEqual([target]);

  change(4, "It takes two seconds.");
  await expect.element(page.getByText("It takes two seconds.")).toBeVisible();
  expect(updates.opened).toEqual([target, { ...target, marksSince: 2 }]);

  await userEvent.click(page.getByRole("tab", { name: /Thread updates-page/ }));
  await expect.element(page.getByText("It takes two seconds.")).not.toBeInTheDocument();
  const link = formatUpdateLink(
    { ...target, environmentId: ENVIRONMENT_ID, pageId: memory.id },
    "the other page",
  );
  change(5, `It takes one second. See ${link}.`);
  await vi.waitFor(() => expect(app.list()).toEqual(["changedStart time", "Memory"]));
  expect(updates.opened).toHaveLength(2);
  await userEvent.click(page.getByRole("tab", { name: /Start time/ }));
  await expect.element(page.getByText(/It takes one second/)).toBeVisible();
  expect(updates.opened).toHaveLength(3);
  expect(updates.opened[2]).toEqual(target);

  updates.pages.set(memory.id, { mark: "new" });
  const groups = () => document.querySelectorAll("[data-chat-pane]").length;
  expect(groups()).toBe(1);
  await userEvent.click(page.getByRole("link", { name: "the other page" }), {
    modifiers: ["Control"],
  });
  await vi.waitFor(() => expect(groups()).toBe(2));
  await vi.waitFor(() => expect(updates.opened.at(-1)).toEqual({ ...target, id: memory.id }));
  // Everything on it was new: what changes from here on is marked against what was read.
  updates.change(memory.id, { revision: memory.revision + 1, mark: "changed" });
  await vi.waitFor(() =>
    expect(updates.opened.at(-1)).toEqual({
      ...target,
      id: memory.id,
      marksSince: memory.revision,
    }),
  );
  updates.publish([memory]);
  await expect.element(page.getByText("This page does not exist any more.")).toBeVisible();
});

it("keeps a group's Status page when the session that came first leaves the group or the list", async () => {
  await page.viewport(1400, 900);
  useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [], pageColumns: {} });
  const shop = { id: "Shop_1", name: "Shop launch" };
  const [cart, checkout] = ["cart", "checkout"].map((name) => ({
    ...threadWithHistory(name, 1),
    group: shop,
  }));
  using _environment = installFakeEnvironment([cart!, checkout!], {
    settings: { threadGroupsEnabled: true, figuresAndUpdatesEnabled: true },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await using _app = await openEditorWindow(`/${ENVIRONMENT_ID}/${checkout!.id}`);
  await expect.element(page.getByText("Answer 0 for checkout.")).toBeVisible();
  act(() => openCommandPalette());
  await userEvent.click(page.getByText(`Open the status of "Shop launch"`), { timeout: 8000 });
  const heading = page.getByRole("heading", { name: "Status of Shop launch" });
  await expect.element(heading).toBeVisible();

  const garden = { id: "garden", name: "Garden" };
  act(() => replaceThreads([{ ...cart!, group: garden }, checkout!]));
  const row = (name: string) => document.querySelector(`[data-sidebar-row$=":${name}"]`);
  await vi.waitFor(() => expect(row("garden")).not.toBeNull());
  await expect.element(heading).toBeVisible();
  act(() => replaceThreads([checkout!]));
  await vi.waitFor(() => expect(row("garden")).toBeNull());
  await expect.element(heading).toBeVisible();
  act(() => replaceThreads([]));
  await expect.element(page.getByText("This group does not exist any more.")).toBeVisible();
});

it("refreshes the model lists from Settings: every agent of one machine, or one account on all", async () => {
  using _styles = appStyles();
  await page.viewport(1100, 800);
  const other = EnvironmentId.make("environment-render-models");
  using _environment = installFakeEnvironment([], { linkedMachines: true, otherSettings: {} });
  const asked: Array<{ readonly on: EnvironmentId }> = [];
  let answer = () => {};
  using _refresh = answerRpc(
    WS_METHODS.serverRefreshProviders,
    (input: { readonly refreshModels?: boolean }, on: EnvironmentId) =>
      Effect.promise(async () => {
        if (input.refreshModels) {
          asked.push({ on, ...input });
          await new Promise<void>((resolve) => (answer = resolve));
        }
        return { providers: [] };
      }),
  );
  await using app = await openApp("/settings-window/agents-accounts");
  await using _other = await connectMachine(other, "Other");
  const refresh = page.getByRole("button", { name: "Refresh models" });
  const all = { refreshModels: true, reloadSecrets: true };

  await userEvent.click(refresh);
  await vi.waitFor(() => expect(asked).toMatchObject([{ on: ENVIRONMENT_ID, ...all }]));
  await expect.element(refresh).toBeDisabled();
  answer();
  await expect.element(refresh).toBeEnabled();

  asked.length = 0;
  await app.router.navigate(
    settingsWindowLink({
      page: "agents-accounts",
      screens: [{ name: "account", item: screenItem(ENVIRONMENT_ID, "codex") }],
    }),
  );
  await userEvent.click(refresh);
  await vi.waitFor(() => expect(asked).toHaveLength(2));
  expect(
    asked.toSorted((a, b) => (a.on === ENVIRONMENT_ID ? -1 : b.on === ENVIRONMENT_ID ? 1 : 0)),
  ).toMatchObject([
    { on: ENVIRONMENT_ID, instanceId: "codex", ...all },
    { on: other, instanceId: "codex", ...all },
  ]);
});

it("copies an account's saved key to another machine from Settings, adding the account there", async () => {
  using _styles = appStyles();
  await page.viewport(1100, 800);
  const other = EnvironmentId.make("environment-render-keys");
  const account = (names: ReadonlyArray<string>) => ({
    driver: "githubCopilot",
    environment: names.map((name) => ({ name, value: "", sensitive: true, valueRedacted: true })),
  });
  using _environment = installFakeEnvironment([], {
    linkedMachines: true,
    providers: [{ ...CODEX_PROVIDER, instanceId: "githubCopilot", driver: "githubCopilot" }],
    settings: {
      providerInstances: { githubCopilot: account(["COPILOT_GITHUB_TOKEN", "PROXY_KEY"]) },
    },
    otherSettings: {},
  });
  using _links = answerRpc(WS_METHODS.peerLinksNames, () =>
    Effect.succeed({ links: [{ environmentId: other, label: "Other", access: "full-access" }] }),
  );
  const sent: Array<SettingsSecretCopyInput & { readonly from: EnvironmentId }> = [];
  let saved = false;
  using _copy = answerRpc(
    WS_METHODS.settingsSecretsCopyToLinked,
    (input: SettingsSecretCopyInput, from: EnvironmentId) => {
      sent.push({ ...input, from });
      return Effect.succeed(
        !saved
          ? { outcome: "refused", reason: "target_missing_slot" }
          : { outcome: input.replace ? "copied" : "exists" },
      );
    },
  );
  const added: unknown[] = [];
  using _save = answerRpc(WS_METHODS.serverUpdateSettings, (input: unknown, on: EnvironmentId) => {
    added.push({ on, input });
    saved = true;
    return Effect.succeed(DEFAULT_SERVER_SETTINGS);
  });
  const item = encodeURIComponent(screenItem(ENVIRONMENT_ID, "githubCopilot"));
  await using app = await openApp(`/settings-window/agents-accounts?screen=account:${item}`);
  const copyToken = page.getByRole("button", { name: "Copy GitHub token to your other machines" });
  await expect.element(page.getByLabelText("GitHub token", { exact: true })).toBeVisible();
  expect(copyToken.query()).toBeNull();
  await using _other = await connectMachine(other, "Other");

  await userEvent.click(copyToken);
  const question = page.getByRole("alertdialog");
  await expect
    .element(question.getByText("Anyone with full access to those machines can use the key."))
    .toBeVisible();
  expect(sent).toEqual([]);
  await userEvent.click(question.getByRole("button", { name: "Copy key" }));
  const slot = {
    kind: "providerEnvironment",
    providerInstanceId: "githubCopilot",
    driver: "githubCopilot",
    name: "COPILOT_GITHUB_TOKEN",
  };
  const request = { from: ENVIRONMENT_ID, targetEnvironmentId: other, slot };
  await vi.waitFor(() => expect(sent).toEqual([request, request]));
  expect(added).toMatchObject([
    {
      on: other,
      input: {
        providerInstanceMutation: {
          operation: "upsert",
          instanceId: "githubCopilot",
          instance: { driver: "githubCopilot" },
        },
      },
    },
  ]);

  await userEvent.click(page.getByRole("button", { name: "Replace", exact: true }).first());
  await expect.element(question.getByText("Replace the key on other machines?")).toBeVisible();
  expect(sent).toHaveLength(2);
  await userEvent.click(question.getByRole("button", { name: "Replace key" }));
  await vi.waitFor(() => expect(sent.at(-1)).toEqual({ ...request, replace: true }));

  await app.router.navigate(
    settingsWindowLink({
      page: "agents-accounts",
      screens: [{ name: "variables", item: screenItem(ENVIRONMENT_ID, "githubCopilot") }],
    }),
  );
  await userEvent.click(
    page.getByRole("button", { name: "Copy PROXY_KEY to your other machines" }),
  );
  await expect.element(question.getByText(/saved key for PROXY_KEY/)).toBeVisible();
  await userEvent.click(question.getByRole("button", { name: "Cancel" }));
  expect(sent).toHaveLength(3);
});

it("copies a text model's saved key to another machine that has the same text model", async () => {
  using _styles = appStyles();
  await page.viewport(1100, 800);
  const other = EnvironmentId.make("environment-render-keys");
  const model = (baseUrl: string) => ({ kind: "openaiCompatible", label: "Titles", baseUrl });
  const saved = { ...model("https://models.test/v1"), apiKey: "\u2022\u2022" };
  using _environment = installFakeEnvironment([], {
    linkedMachines: true,
    settings: {
      textGenerators: { titles: saved, elsewhere: { ...saved, label: "Elsewhere" } },
    },
    otherSettings: {
      textGenerators: {
        titles: model("https://models.test/v1/"),
        elsewhere: model("https://another.test/v1"),
      },
    },
  });
  using _links = answerRpc(WS_METHODS.peerLinksNames, () =>
    Effect.succeed({ links: [{ environmentId: other, label: "Other", access: "full-access" }] }),
  );
  const sent: SettingsSecretCopyInput[] = [];
  using _copy = answerRpc(
    WS_METHODS.settingsSecretsCopyToLinked,
    (input: SettingsSecretCopyInput) => {
      sent.push(input);
      return Effect.succeed({ outcome: "copied" });
    },
  );
  await using _other = await connectMachine(other, "Other");
  const screen = (id: string) =>
    settingsWindowLink({
      page: "agents-accounts",
      screens: [{ name: "text-model", item: screenItem(ENVIRONMENT_ID, id) }],
    });
  const item = encodeURIComponent(screenItem(ENVIRONMENT_ID, "titles"));
  await using app = await openApp(`/settings-window/agents-accounts?screen=text-model:${item}`);

  await userEvent.click(page.getByRole("button", { name: "Copy Titles to your other machines" }));
  await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Copy key" }));
  await vi.waitFor(() =>
    expect(sent).toEqual([
      {
        targetEnvironmentId: other,
        slot: { kind: "textGenerator", textGeneratorId: "titles", field: "apiKey" },
      },
    ]),
  );

  await app.router.navigate(screen("elsewhere"));
  await expect.element(page.getByRole("heading", { name: "Elsewhere" })).toBeVisible();
  expect(page.getByRole("button", { name: /to your other machines/ }).query()).toBeNull();
});

it.each([
  { filter: "off", hideTaggedThreads: false },
  { filter: "on", hideTaggedThreads: true },
])(
  "keeps an archived session's tab to read, starting nothing, with the tag filter $filter",
  async ({ hideTaggedThreads }) => {
    const history = threadWithHistory("thread-archived", 1);
    const [question, answer] = history.items;
    const thread = {
      ...history,
      items: [question!, { ...answer!, text: "Run this:\n\n```sh\nls\n```" } as typeof answer & {}],
    };
    using _environment = installFakeEnvironment([thread, threadWithHistory("thread-other", 1)], {
      acceptCommands: true,
      settings: { hideTaggedThreads, hiddenThreadTags: ["secret"] },
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      layoutMode: "vscode",
      closeTabOnArchive: false,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    await page.viewport(1300, 800);
    useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [], pageColumns: {} });
    await using _editor = await openEditorWindow(`/${ENVIRONMENT_ID}/${thread.id}`);
    const run = page.getByRole("button", { name: "Run in terminal" });
    await expect.element(run).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(document.querySelector(`[data-thread-item$="${thread.id}"]`)).not.toBeNull(),
    );

    replaceThreads([{ ...thread, archived: true }, threadWithHistory("thread-other", 1)]);
    // The list hears of it first.
    await vi.waitFor(() =>
      expect(document.querySelector(`[data-thread-item$="${thread.id}"]`)).toBeNull(),
    );
    pushThreadArchived(thread);
    const unarchive = page.getByRole("button", { name: "Unarchive" });
    await expect.element(unarchive).toBeVisible();
    await expect.element(run).not.toBeInTheDocument();
    await userEvent.click(unarchive);
    await vi.waitFor(() =>
      expect(dispatchedCommands().map(({ type }) => type)).toContain("thread.unarchive"),
    );
  },
);

it.each([
  { filter: "off", tags: ["secret"], hideTaggedThreads: false, id: "kept-off" },
  { filter: "on", tags: ["other"], hideTaggedThreads: true, id: "kept-on" },
  { filter: "on for its tag", tags: ["secret"], hideTaggedThreads: true, id: "kept-secret" },
])(
  "names the tab of an archived session after a restart, with the tag filter $filter",
  async ({ tags, hideTaggedThreads, id }) => {
    const name = id === "kept-secret" ? "Thread" : `Thread ${id}`;
    const kept = { ...threadWithHistory(id, 1), archived: true as const, tags };
    const other = threadWithHistory("thread-other", 1);
    using _environment = installFakeEnvironment([kept, other], {
      settings: { hideTaggedThreads, hiddenThreadTags: ["secret"] },
    });
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      layoutMode: "vscode",
      closeTabOnArchive: false,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    await page.viewport(1300, 800);
    const [shown, behind] = [other.id, kept.id].map((threadId) => ({
      kind: "server" as const,
      threadRef: scopeThreadRef(ENVIRONMENT_ID, threadId),
    }));
    useChatPaneStore.setState({
      layout: {
        ...EMPTY_CHAT_PANE_LAYOUT,
        root: {
          id: 1,
          tabs: [shown!, behind!],
          activeTabKey: `server:${ENVIRONMENT_ID}:${other.id}`,
          previewTabKey: null,
        },
      },
      windows: [],
      pageColumns: {},
    });
    // Another test's archive is still remembered.
    refreshArchivedThreadsForEnvironment(ENVIRONMENT_ID);
    await using _editor = await openEditorWindow(`/${ENVIRONMENT_ID}/${other.id}`);
    const tabs = () =>
      Array.from(
        document.querySelectorAll('[role="tablist"][aria-label="Open tabs"] [role="tab"]'),
        (tab) => ({
          name: tab.querySelector(".truncate")?.textContent,
          hasProjectIcon: tab.textContent.startsWith("RR"),
        }),
      );
    await vi.waitFor(() =>
      expect(tabs()).toEqual([
        { name: "Thread thread-other", hasProjectIcon: true },
        { name, hasProjectIcon: name !== "Thread" },
      ]),
    );
  },
);

it("never shows an archived session with a tag that is hidden", async () => {
  const thread = {
    ...threadWithHistory("thread-secret", 1),
    archived: true as const,
    tags: ["secret"],
  };
  using _environment = installFakeEnvironment([thread, threadWithHistory("thread-other", 1)], {
    settings: { hideTaggedThreads: true, hiddenThreadTags: ["secret"] },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    closeTabOnArchive: false,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  useChatPaneStore.setState({ layout: EMPTY_CHAT_PANE_LAYOUT, windows: [], pageColumns: {} });
  await using editor = await openEditorWindow(`/${ENVIRONMENT_ID}/${thread.id}`);
  await expect
    .poll(() => editor.router.state.location.pathname, { timeout: 15_000 })
    .not.toContain(thread.id);
  await vi.waitFor(() =>
    expect(JSON.stringify(useChatPaneStore.getState().layout.root)).not.toContain(thread.id),
  );
  await expect.element(page.getByText("thread-secret: question 0")).not.toBeInTheDocument();
});

it("keeps the tab of a side chat that is archived with its parent", async () => {
  const [other, parent] = ["other", "parent"].map((name) => threadWithHistory(name, 1)) as [
    FakeThread,
    FakeThread,
  ];
  const side = { ...threadWithHistory("side", 1), sideChatOf: parent.id };
  await using app = await openChats([other, parent, side]);
  act(() => __setClientSettingsForTests({ ...getClientSettings(), closeTabOnArchive: false }));
  await app.show(side, "pinned");
  const { openInOwnTab } = await import("~/chatPaneActions");
  act(() =>
    openInOwnTab({ kind: "server", threadRef: scopeThreadRef(ENVIRONMENT_ID, side.id) }, 0),
  );
  await vi.waitFor(() => expect(app.groupTabs()).toContain("side*"));

  replaceThreads([other, { ...parent, archived: true }, { ...side, archived: true }]);
  act(() => pushThreadArchived(side));
  await expect.element(page.getByRole("button", { name: "Unarchive" })).toBeVisible();
  await expect.element(page.getByText(`Answer 0 for ${side.id}.`)).toBeVisible();
  expect(JSON.stringify(useChatPaneStore.getState().layout.root)).toContain(side.id);
});

const video = (name: string) => new File([name], name, { type: "video/mp4" });

/** The message box of a session, its text with each attachment as `<name>`, and cut and paste. */
function messageBoxOf(thread: FakeThread, environmentId = ENVIRONMENT_ID) {
  const box = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  const draft = () =>
    useComposerDraftStore.getState().getComposerDraft(scopeThreadRef(environmentId, thread.id));
  const send = (type: "cut" | "paste", clipboardData: DataTransfer) =>
    box
      .element()
      .dispatchEvent(new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true }));
  return {
    box,
    draft,
    /** What the draft holds, where a name counts only with the bytes behind it. */
    content: () => {
      const held = new Map(
        [...(draft()?.images ?? []), ...(draft()?.files ?? [])].map((attachment) => [
          toKindScopedComposerContextId(attachment.type, attachment.id) as string,
          attachment.file?.name,
        ]),
      );
      const text = replaceComposerContextReferences(draft()?.prompt ?? "", ({ contextId, label }) =>
        held.get(contextId) === undefined ? `<no ${label}>` : `<${held.get(contextId)}>`,
      );
      return { text: text.trim(), attachments: held.size };
    },
    write: async (parts: ReadonlyArray<string | File>) => {
      await userEvent.click(box);
      for (const part of parts) {
        if (typeof part === "string") {
          await insertText(part);
          continue;
        }
        dropFiles(box.element(), [part]);
        await vi.waitFor(() => expect(draft()?.prompt).toContain(part.name));
      }
    },
    cut: async () => {
      const clipboard = new DataTransfer();
      await userEvent.click(box);
      await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
      send("cut", clipboard);
      await vi.waitFor(() => expect(draft()?.prompt ?? "").toBe(""));
      return clipboard;
    },
    paste: async (clipboard: DataTransfer) => {
      await userEvent.click(box);
      send("paste", clipboard);
    },
  };
}

// Counts on through the file, as the app remembers what it asked about an id.
let differentUploads = 0;
/** As `acceptAttachmentUploads`, with an id of its own for each upload, as a server gives them. */
function acceptDifferentUploads(): Disposable {
  const all = acceptAttachmentUploads();
  const mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.sync(() => {
      differentUploads += 1;
      return { attachmentId: `own-${differentUploads}`, relativeUrl: "/upload", expiresAt: 0 };
    }),
  );
  return {
    [Symbol.dispose]: () => {
      mint[Symbol.dispose]();
      all[Symbol.dispose]();
    },
  };
}

it.each([
  { what: "a file", files: () => [pdf("one.pdf")], elsewhere: false },
  { what: "a video", files: () => [video("two.mp4")], elsewhere: false },
  { what: "a picture", files: async () => [await pictureFile("three.png", 4)], elsewhere: false },
  {
    what: "all three",
    files: async () => [pdf("one.pdf"), video("two.mp4"), await pictureFile("three.png", 4)],
    elsewhere: false,
  },
  {
    what: "all three for another computer",
    files: async () => [pdf("one.pdf"), video("two.mp4"), await pictureFile("three.png", 4)],
    elsewhere: true,
  },
])("text cut with $what arrives whole in another session", async ({ what, files, elsewhere }) => {
  const id = what.replaceAll(" ", "-");
  const [source, target] = ["source", "target"].map((name) =>
    threadWithHistory(`${name}-${id}`, 1),
  ) as [FakeThread, FakeThread];
  const other = EnvironmentId.make("environment-render-paste");
  const targetRef = scopeThreadRef(elsewhere ? other : ENVIRONMENT_ID, target.id);
  const start = `${quoteOf(scopeThreadRef(ENVIRONMENT_ID, source.id))} says [docs](https://docs.test/a) and @notes.md, compare `;
  useComposerDraftStore.getState().setPrompt(scopeThreadRef(ENVIRONMENT_ID, source.id), start);
  await using app = await openChats([source, target]);
  await using stack = new AsyncDisposableStack();
  if (elsewhere) stack.use(await connectMachine(other, "Other"));
  using _uploads = acceptDifferentUploads();

  const attached = await files();
  const parts = attached.flatMap((file, index) => [file, [" then ", " with ", " more "][index]!]);
  const from = messageBoxOf(source);
  await from.write([...parts, "and tell me more"]);
  const holds = (box: typeof from, text: string, attachments: number) =>
    vi.waitFor(() => expect(box.content()).toEqual({ text, attachments }), SLOW_MACHINE);
  await vi.waitFor(() => expect(from.content().attachments).toBe(attached.length), SLOW_MACHINE);
  const { text } = from.content();
  expect(text.replace(/\s+/gu, " ")).toBe(
    [start, ...parts, "and tell me more"]
      .map((part) => (typeof part === "string" ? part : `<${part.name}>`))
      .join("")
      .replace(/\s+/gu, " "),
  );
  const clipboard = await from.cut();
  // What the first session does next takes nothing away from what was cut.
  await insertText("Go on");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(from.draft()?.prompt ?? "").toBe(""));

  await app.router.navigate({ to: `/${targetRef.environmentId}/${target.id}` });
  const to = messageBoxOf(target, targetRef.environmentId);
  await to.paste(clipboard);
  await holds(to, text, attached.length);
  await undo();
  await holds(to, "", 0);
  await redo();
  await holds(to, text, attached.length);
  await undo();
  await holds(to, "", 0);
  await to.paste(clipboard);
  await to.paste(clipboard);
  await holds(to, text + text, attached.length);
  await undo();
  await holds(to, text, attached.length);
  await userEvent.keyboard("{ControlOrMeta>}{End}{/ControlOrMeta}{Enter}");
  await vi.waitFor(
    () =>
      expect(dispatchedCommands()).toContainEqual(
        expect.objectContaining({
          type: "message.dispatch",
          threadId: target.id,
          attachments: expect.toSatisfy(
            (sent: ReadonlyArray<{ readonly name: string }>) =>
              sent
                .map(({ name }) => name)
                .toSorted()
                .join() ===
              attached
                .map(({ name }) => name)
                .toSorted()
                .join(),
          ),
        }),
      ),
    SLOW_MACHINE,
  );

  await app.show(source, "pinned");
  await from.paste(clipboard);
  await holds(from, text, attached.length);
});

it("undoing a paste beside the box keeps the picture of the paste before it", async () => {
  const [source, target] = ["source-beside", "target-beside"].map((name) =>
    threadWithHistory(name, 1),
  ) as [FakeThread, FakeThread];
  await using app = await openChats([source, target]);
  using _uploads = acceptDifferentUploads();
  const from = messageBoxOf(source);
  await from.write(["Compare ", await pictureFile("three.png", 4), " today"]);
  await vi.waitFor(() => expect(from.content().attachments).toBe(1), SLOW_MACHINE);
  const { text } = from.content();
  const clipboard = await from.cut();

  await app.show(target, "pinned");
  const to = messageBoxOf(target);
  const pasteBeside = () => {
    to.box.element().blur();
    document.body.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }),
    );
  };
  const holds = (held: string, attachments: number) =>
    vi.waitFor(() => expect(to.content()).toEqual({ text: held, attachments }), SLOW_MACHINE);
  pasteBeside();
  await holds(text, 1);
  await userEvent.click(to.box);
  await undo();
  await holds("", 0);
  await to.paste(clipboard);
  await holds(text, 1);
  pasteBeside();
  await vi.waitFor(() => expect(to.content().text.split("<three.png>")).toHaveLength(3));
  await userEvent.click(to.box);
  await undo();
  await holds(text, 1);
});

it("pastes all words when their attachments are gone, and says so", async () => {
  const [source, target] = ["source-gone", "target-gone"].map((name) =>
    threadWithHistory(name, 1),
  ) as [FakeThread, FakeThread];
  await using app = await openChats([source, target]);
  using _uploads = acceptDifferentUploads();
  const from = messageBoxOf(source);
  await from.write([
    "Compare ",
    pdf("one.pdf"),
    " with ",
    await pictureFile("three.png", 4),
    " today",
  ]);
  await vi.waitFor(() => expect(from.content().attachments).toBe(2), SLOW_MACHINE);
  const { text } = from.content();
  const clipboard = await from.cut();
  // As after a restart: only the server could still have them.
  rememberCopiedComposerAttachments(ENVIRONMENT_ID, new Map());
  using _gone = answerRpc(WS_METHODS.assetsCreateUrl, () => Effect.fail(new RequestRefused()));

  await app.show(target, "pinned");
  const to = messageBoxOf(target);
  await to.paste(clipboard);
  for (const name of ["one.pdf", "three.png"])
    await expect.element(page.getByText(`Couldn't bring ${name} into this message`)).toBeVisible();
  expect(to.content()).toEqual({
    text: text.replaceAll("<", "<no "),
    attachments: 0,
  });
});
