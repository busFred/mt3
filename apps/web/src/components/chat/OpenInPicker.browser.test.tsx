import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EditorId } from "@t3tools/contracts/editor";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { createPortal } from "react-dom";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, render as renderUi, stubGlobal } from "../../../test/render";
import { OwnerWindowContext } from "../../lib/ownerWindow";
import type { RemoteOpenState } from "../../remoteOpen";

const state = vi.hoisted(() => ({
  allowed: new Set<string>(),
  remote: { mode: "local-exec" } as RemoteOpenState,
  clientEditors: ["vscode"] as readonly EditorId[],
  run: vi.fn(),
  openUrl: vi.fn(),
  setPreferred: vi.fn(),
  markHintSeen: vi.fn(),
  listeners: new Set<() => void>(),
  connection: null as null | { httpBaseUrl: string; target: { _tag: string } },
}));

vi.mock(import("../../state/session"), async (importOriginal) => {
  const { useSyncExternalStore } = await import("react");
  const readEnvironmentScope = (environmentId: string, scope: string) =>
    scope === AuthOrchestrationOperateScope && state.allowed.has(environmentId);
  const { Option } = await import("effect");
  return {
    ...(await importOriginal()),
    usePreparedConnection: (() => Option.fromNullishOr(state.connection)) as never,
    readEnvironmentScope: readEnvironmentScope as never,
    useEnvironmentScope: ((environmentId: string, scope: string) =>
      useSyncExternalStore(
        (listener) => {
          state.listeners.add(listener);
          return () => state.listeners.delete(listener);
        },
        () => readEnvironmentScope(environmentId, scope),
      )) as never,
  };
});
vi.mock(import("../../state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: (() => state.run) as never,
}));
vi.mock(import("../../state/server"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const actual = await importOriginal();
  const config = Atom.make({ environment: { capabilities: { folderAddresses: true } } });
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, configValueAtom: () => config as never },
  };
});
vi.mock(import("../../state/filesystem"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const actual = await importOriginal();
  const { createFolderAddress } = actual.filesystemEnvironment;
  return {
    ...actual,
    filesystemEnvironment: {
      ...actual.filesystemEnvironment,
      createFolderAddress: Object.assign(Object.create(createFolderAddress), {
        permissionAtom: () => Atom.make(true),
      }),
    },
  };
});
vi.mock(import("../../connection/catalog"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const actual = await importOriginal();
  const catalogValueAtom = Atom.make({
    isReady: true,
    entries: new Map([[EnvironmentId.make("selected"), { target: { label: "Test host" } }]]),
  });
  return {
    ...actual,
    environmentCatalog: {
      ...actual.environmentCatalog,
      catalogValueAtom: catalogValueAtom as never,
    },
  };
});
vi.mock(import("../../editorPreferences"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    usePreferredEditor: (available: readonly EditorId[]) => {
      const [preferred, setPreferred] = actual.usePreferredEditor(available);
      const recordPreferred: typeof setPreferred = (editor) => {
        state.setPreferred(editor);
        setPreferred(editor);
      };
      return [preferred, recordPreferred] as const;
    },
  };
});
vi.mock(import("../../remoteOpen"), async (importOriginal) => ({
  ...(await importOriginal()),
  useRemoteOpenState: () => state.remote,
  useRemoteCapableEditors: () => state.clientEditors,
  useRemoteOpenHint: () => [false, state.markHintSeen] as const,
  openRemoteEditorUrl: state.openUrl,
}));

import { OpenInPicker } from "./OpenInPicker";
import type { FileManagerAction } from "./OpenInPicker.logic";
import {
  registerOpenFavoriteEditorCommand,
  useOpenFavoriteEditorShortcut,
} from "./OpenInPickerShortcut";

const primary = EnvironmentId.make("primary");
const selected = EnvironmentId.make("selected");
const editors: readonly EditorId[] = ["vscode"];

async function setup() {
  state.allowed.clear();
  state.remote = { mode: "local-exec" };
  state.connection = null;
  state.clientEditors = editors;
  state.run.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.openUrl.mockReset().mockResolvedValue(true);
  state.setPreferred.mockReset();
  state.markHintSeen.mockReset();
  state.listeners.clear();
  window.localStorage.clear();

  await using stack = new AsyncDisposableStack();
  const _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux");
  stack.use(_platform);
  const _storage = { [Symbol.dispose]: () => window.localStorage.clear() };
  stack.use(_storage);
  // The app registers this command at startup (appInit).
  const _openFavorite = { [Symbol.dispose]: registerOpenFavoriteEditorCommand() };
  stack.use(_openFavorite);
  const screen = stack.use(await renderUi(null));
  async function renderPicker(
    availableEditors: readonly EditorId[] = editors,
    panel = false,
    { openInCwd = "/work/project", fileManagerAction = "open" as FileManagerAction } = {},
  ) {
    await act(async () => {
      for (const listener of state.listeners) listener();
      const node = (
        <OpenInPicker
          environmentId={selected}
          openFavoriteEditorShortcutLabel={null}
          availableEditors={availableEditors}
          openInCwd={openInCwd}
          fileManagerAction={fileManagerAction}
          displayMode={panel ? "panel" : "toolbar"}
          compact={!panel}
        />
      );
      await screen.rerender(node);
    });
  }

  function byLabel(label: string) {
    const element = document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
    expect(element, label).not.toBeNull();
    return element!;
  }

  const primaryButton = () => byLabel("Open file in preferred editor");
  const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];

  async function click(element: HTMLElement) {
    await act(async () => element.click());
  }

  async function pressOpenFavorite(mac = false) {
    const event = new KeyboardEvent("keydown", {
      key: "o",
      ctrlKey: !mac,
      metaKey: mac,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => document.body.dispatchEvent(event));
    return event;
  }

  function FavoriteEditorFallback({ openInCwd = "/work/project" }: { openInCwd?: string }) {
    useOpenFavoriteEditorShortcut({
      enabled: true,
      environmentId: selected,
      keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
      availableEditors: editors,
      openInCwd,
    });
    return null;
  }

  const environment = stack.move();
  return {
    screen,
    renderPicker,
    byLabel,
    primaryButton,
    menuItems,
    click,
    pressOpenFavorite,
    FavoriteEditorFallback,
    [Symbol.asyncDispose]: () => environment.disposeAsync(),
  };
}

describe("host editor access", () => {
  it("uses the selected grant for both the button and a retained shortcut", async () => {
    await using fixture = await setup();
    const { renderPicker, byLabel, primaryButton, click, pressOpenFavorite } = fixture;
    state.allowed.add(selected);
    await renderPicker();
    // Revoke without rerendering to exercise execution-time grant checks.
    state.allowed.delete(selected);
    state.allowed.add(primary);
    await click(primaryButton());
    // The shortcut is consumed and opens nothing once the grant is gone.
    expect((await pressOpenFavorite()).defaultPrevented).toBe(true);
    expect(state.run).not.toHaveBeenCalled();
    expect(state.setPreferred).not.toHaveBeenCalled();

    await renderPicker();
    expect(primaryButton().disabled).toBe(true);
    expect(byLabel("Choose editor").disabled).toBe(true);
    expect((await pressOpenFavorite()).defaultPrevented).toBe(false);
  });
});

describe("previewed file targets", () => {
  it("opens a file whose name ends in a number as an exact path", async () => {
    await using fixture = await setup();
    const {
      screen,
      renderPicker,
      primaryButton,
      click,
      pressOpenFavorite,
      FavoriteEditorFallback,
    } = fixture;
    state.allowed.add(selected);
    const exact = {
      environmentId: selected,
      input: { cwd: "/work/report.txt:12", editor: "vscode", position: {} },
    };

    await renderPicker(editors, false, { openInCwd: "/work/report.txt:12" });
    await click(primaryButton());
    expect(state.run).toHaveBeenLastCalledWith(exact);

    state.run.mockClear();
    await act(async () =>
      screen.rerender(<FavoriteEditorFallback openInCwd="/work/report.txt:12" />),
    );
    await pressOpenFavorite();
    expect(state.run).toHaveBeenLastCalledWith(exact);
  });
});

describe("no detected editor", () => {
  it("keeps an icon on the compact open button", async () => {
    await using fixture = await setup();
    const { renderPicker, primaryButton } = fixture;
    state.allowed.add(selected);
    state.clientEditors = [];

    await renderPicker([]);
    expect(primaryButton().querySelector("svg")).not.toBeNull();
  });
});

describe("thread pop-out windows", () => {
  it("opens the pop-out previewed file in capture phase without touching the main window", async () => {
    const popoutWindow = window.open("about:blank", "", "popup");
    expect(popoutWindow).not.toBeNull();
    using _closePopout = { [Symbol.dispose]: () => popoutWindow!.close() };
    await using fixture = await setup();
    const { screen, pressOpenFavorite, FavoriteEditorFallback } = fixture;
    state.allowed.add(selected);
    const popoutDocument = popoutWindow!.document;
    // Matches threadPopoutStore's makeNodesWithThisDocument shim for portaled pop-out content.
    Object.defineProperties(popoutDocument, {
      createElement: { value: document.createElement.bind(document) },
      createElementNS: { value: document.createElementNS.bind(document) },
      createTextNode: { value: document.createTextNode.bind(document) },
      createComment: { value: document.createComment.bind(document) },
      createDocumentFragment: { value: document.createDocumentFragment.bind(document) },
    });
    const popoutHost = document.createElement("div");
    popoutDocument.body.appendChild(popoutHost);
    const terminalLike = document.createElement("div");
    terminalLike.tabIndex = 0;
    terminalLike.addEventListener("keydown", (event) => event.stopPropagation());
    popoutDocument.body.appendChild(terminalLike);

    using _popoutCommand = {
      [Symbol.dispose]: registerOpenFavoriteEditorCommand(popoutWindow!),
    };
    await act(async () => {
      for (const listener of state.listeners) listener();
      await screen.rerender(
        <>
          <OpenInPicker
            environmentId={selected}
            openFavoriteEditorShortcutLabel={null}
            availableEditors={editors}
            openInCwd="/work/main-project"
            displayMode="toolbar"
            compact
          />
          {createPortal(
            <OwnerWindowContext value={popoutWindow!}>
              <OpenInPicker
                environmentId={selected}
                openFavoriteEditorShortcutLabel={null}
                availableEditors={editors}
                openInCwd="/work/popout-file.ts"
                openInCwdIsFile
                displayMode="toolbar"
                compact
              />
              <FavoriteEditorFallback openInCwd="/work/popout-workspace" />
            </OwnerWindowContext>,
            popoutHost,
          )}
        </>,
      );
    });

    const PopoutKeyboardEvent = (popoutWindow as typeof window).KeyboardEvent;
    const pressInPopout = async (target: EventTarget) => {
      const event = new PopoutKeyboardEvent("keydown", {
        key: "o",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      await act(async () => target.dispatchEvent(event));
      return event;
    };

    const bodyEvent = await pressInPopout(popoutDocument.body);
    expect(bodyEvent.defaultPrevented).toBe(true);
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(state.run).toHaveBeenLastCalledWith({
      environmentId: selected,
      input: { cwd: "/work/popout-file.ts", editor: "vscode", position: {} },
    });

    state.run.mockClear();
    const terminalEvent = await pressInPopout(terminalLike);
    expect(terminalEvent.defaultPrevented).toBe(true);
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(state.run).toHaveBeenLastCalledWith({
      environmentId: selected,
      input: { cwd: "/work/popout-file.ts", editor: "vscode", position: {} },
    });

    state.run.mockClear();
    const mainEvent = await pressOpenFavorite();
    expect(mainEvent.defaultPrevented).toBe(true);
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(state.run).toHaveBeenLastCalledWith({
      environmentId: selected,
      input: { cwd: "/work/main-project", editor: "vscode", position: {} },
    });
  });
});

describe("another machine's folder", () => {
  it("opens in this computer's file manager, or names what it needs and leads there", async () => {
    const openRemoteFolder = vi
      .fn()
      .mockResolvedValueOnce("needs-winscp")
      .mockResolvedValue("opened");
    const openSettingsWindow = vi.fn(async (_path: string) => {});
    using _bridge = stubGlobal("desktopBridge", {
      probeRemoteFileManager: async () => "needs-winscp",
      openRemoteFolder,
      openSettingsWindow,
    });
    await using fixture = await setup();
    const { renderPicker, byLabel, menuItems, click } = fixture;
    state.remote = {
      mode: "remote-links",
      host: { kind: "ssh-alias", host: "work", username: "me", port: 2222 },
    };
    await renderPicker(editors, false, { openInCwd: "C:\\Users\\me\\app" });
    await click(byLabel("Choose editor"));
    const entry = () => menuItems().find((item) => item.textContent.startsWith("File manager"));
    await vi.waitFor(() => expect(entry()?.textContent).toBe("File managerNeeds WinSCP"));
    await click(entry()!);
    await vi.waitFor(() =>
      expect(openSettingsWindow).toHaveBeenCalledExactlyOnceWith(
        "/settings-window/machines-setup#setup-open-folders",
      ),
    );
    expect(openRemoteFolder).toHaveBeenCalledWith({
      host: "work",
      username: "me",
      port: 2222,
      path: "C:\\Users\\me\\app",
      isFile: false,
    });
    // An entry that is no editor never becomes the preferred one.
    expect(state.setPreferred).not.toHaveBeenCalled();
  });

  it("opens from T3 Code there without SSH, but never over T3 Connect", async () => {
    const openRemoteFolder = vi.fn().mockResolvedValue("opened");
    using _bridge = stubGlobal("desktopBridge", {
      probeRemoteFileManager: async () => "ready",
      openRemoteFolder,
    });
    await using fixture = await setup();
    const { renderPicker, byLabel, menuItems, click } = fixture;
    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32");
    state.remote = { mode: "remote-unavailable" };
    state.connection = {
      httpBaseUrl: "http://100.64.0.7:3773/",
      target: { _tag: "BearerConnectionTarget" },
    };
    state.run.mockResolvedValue(AsyncResult.success({ relativeUrl: "/api/folder/a.b/" }));
    const path = "C:\\Users\\me\\app";
    await renderPicker(editors, false, { openInCwd: path });
    await click(byLabel("Choose editor"));
    const entry = () => menuItems().find((item) => /^(WinSCP|File manager)/.test(item.textContent));
    await vi.waitFor(() => expect(entry()).toBeDefined());
    await click(entry()!);
    await vi.waitFor(() =>
      expect(openRemoteFolder).toHaveBeenCalledExactlyOnceWith({
        path,
        isFile: false,
        webAddress: "http://100.64.0.7:3773/api/folder/a.b/",
      }),
    );
    expect(state.run).toHaveBeenCalledExactlyOnceWith({ environmentId: selected, input: { path } });
    await click(byLabel("Choose editor"));
    await vi.waitFor(() => expect(entry()?.textContent).toBe("WinSCP"));
    await click(byLabel("Choose editor"));

    // Where SSH answers, a server that never does holds up nothing. Where it is silent, both come.
    state.remote = { mode: "remote-links", host: { kind: "ssh-alias", host: "work" } };
    state.run.mockClear().mockReturnValue(new Promise(() => {}));
    openRemoteFolder.mockClear();
    const ssh = { host: "work", hasOtherWay: true, isFile: false };
    await renderPicker(editors, false, { openInCwd: `${path}1` });
    await click(byLabel("Choose editor"));
    await click(entry()!);
    await vi.waitFor(() =>
      expect(openRemoteFolder.mock.calls).toEqual([[{ ...ssh, path: `${path}1` }]]),
    );
    expect(state.run).not.toHaveBeenCalled();
    state.run.mockResolvedValue(AsyncResult.success({ relativeUrl: "/api/folder/a.b/" }));
    openRemoteFolder.mockClear().mockResolvedValueOnce("no-answer");
    await click(byLabel("Choose editor"));
    await click(entry()!);
    await vi.waitFor(() =>
      expect(openRemoteFolder.mock.calls).toEqual([
        [{ ...ssh, path: `${path}1` }],
        [
          {
            path: `${path}1`,
            isFile: false,
            webAddress: "http://100.64.0.7:3773/api/folder/a.b/",
          },
        ],
      ]),
    );

    state.remote = { mode: "remote-unavailable" };
    state.connection = { ...state.connection, target: { _tag: "RelayConnectionTarget" } };
    await renderPicker(editors, false, { openInCwd: `${path}2` });
    await click(byLabel("Choose editor"));
    await vi.waitFor(() => expect(menuItems()).not.toEqual([]));
    expect(entry()).toBeUndefined();
  });
});
