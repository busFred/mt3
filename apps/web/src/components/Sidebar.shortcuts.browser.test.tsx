import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The thread route loads ChatView lazily; its first transform would eat the test's timeout.
import "~/components/ChatView";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { openApp } from "../../test/openApp";
import { render } from "../../test/render";
import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { MAIN_PANE_WINDOW } from "~/chatPaneLayout.logic";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { everywhereLoadedAtom } from "~/settingsWindow/everywhere/copyAtoms";
import { useThreadSelectionStore } from "~/threadSelectionStore";
import { readPinnedGroups } from "~/workspaces/data";
import { startWorkspacePinCopy } from "~/workspaces/pins";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig, DEFAULT_KEYBINDINGS } =
    await import("@t3tools/shared/keybindings");
  const keybindings = compileResolvedKeybindingsConfig([
    ...DEFAULT_KEYBINDINGS,
    { key: "mod+shift+]", command: "thread.next", when: "!previewFocus && !previewOpen" },
    { key: "mod+1", command: "thread.jump.1", when: "!previewFocus" },
    { key: "ctrl+e", command: "thread.next", when: "!terminalFocus" },
    { key: "ctrl+q", command: "thread.previous", when: "!terminalFocus" },
  ]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) };
});

it("keeps custom thread shortcuts working after the composer takes focus", async () => {
  const first = threadWithHistory("thread-a", 1);
  const second = threadWithHistory("thread-b", 1);
  const third = threadWithHistory("thread-c", 1);
  const threads = [first, second, third];
  using _environment = installFakeEnvironment(threads);
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  await page.viewport(1400, 900);
  const path = (id: string) => `/${ENVIRONMENT_ID}/${id}`;
  await using app = await openApp(path(first.id));
  const composer = page.getByTestId("composer-editor");
  await userEvent.click(composer);
  await userEvent.keyboard("{Control>}e{/Control}");
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe(path(second.id)));
  await userEvent.click(composer);
  await userEvent.keyboard("{Control>}e{/Control}");
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe(path(third.id)));
  await userEvent.click(composer);
  await userEvent.keyboard("{Control>}q{/Control}");
  await vi.waitFor(() => expect(app.router.history.location.pathname).toBe(path(second.id)));

  const input = document.createElement("input");
  document.body.append(input);
  using _input = { [Symbol.dispose]: () => input.remove() };
  for (const attribute of ["data-keybinding-capture", "data-terminal-owner"]) {
    input.setAttribute(attribute, attribute === "data-terminal-owner" ? "drawer" : "");
    input.focus();
    await userEvent.keyboard("{Control>}e{/Control}");
    expect(app.router.history.location.pathname).toBe(path(second.id));
    input.removeAttribute(attribute);
  }

  // A focused widget that claims a thread jump (the SSH host suggestions) keeps it.
  input.addEventListener("keydown", (event) => event.stopPropagation());
  input.focus();
  await userEvent.keyboard("{Meta>}1{/Meta}");
  expect(app.router.history.location.pathname).toBe(path(second.id));
});

it("jumps in open tab order and closes only the selected chat in the VS Code layout", async () => {
  const { loadVscodeLayout } = await import("~/vscodeLayout");
  const { layout } = await loadVscodeLayout();
  const first = threadWithHistory("tab-a", 1);
  const second = threadWithHistory("tab-b", 1);
  const third = threadWithHistory("tab-c", 1);
  using _environment = installFakeEnvironment([first, second, third]);
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const path = (id: string) => `/${ENVIRONMENT_ID}/${id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [path(third.id)] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const tabs = () => document.querySelectorAll('[data-chat-pane-tabs] [role="tab"]');
  await vi.waitFor(() => expect(tabs()).toHaveLength(1));
  await layout.openThreadInChatPane(
    router,
    {
      kind: "server",
      threadRef: { environmentId: ENVIRONMENT_ID, threadId: first.id },
    },
    "pinned",
    MAIN_PANE_WINDOW,
  );
  await vi.waitFor(() => expect(tabs()).toHaveLength(2));
  const press = (key: string) =>
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", {
        key,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  expect(press("3")).toBe(false);
  expect(router.history.location.pathname).toBe(path(first.id));
  press("1");
  await vi.waitFor(() => expect(router.history.location.pathname).toBe(path(third.id)));
  await vi.waitFor(() => expect(tabs()[0]?.getAttribute("aria-selected")).toBe("true"));
  press("2");
  await vi.waitFor(() => expect(tabs()[1]?.getAttribute("aria-selected")).toBe("true"));
  press("Tab");
  document.body.dispatchEvent(new KeyboardEvent("keyup", { key: "Control", bubbles: true }));
  await vi.waitFor(() => expect(tabs()[0]?.getAttribute("aria-selected")).toBe("true"));
  press("w");
  await vi.waitFor(() => expect(tabs()).toHaveLength(1));
  expect(router.history.location.pathname).toBe(path(first.id));
});

it("marks no row once every tab is closed, and a click beside the rows drops a selection", async () => {
  const { loadVscodeLayout } = await import("~/vscodeLayout");
  await loadVscodeLayout();
  const first = threadWithHistory("closed-a", 1);
  const second = threadWithHistory("closed-b", 1);
  using _environment = installFakeEnvironment([first, second]);
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  const open = () => document.querySelectorAll('[data-sidebar-row][aria-current="page"]');
  const row = (id: string) =>
    document.querySelector<HTMLElement>(`[data-sidebar-row="${ENVIRONMENT_ID}:${id}"]`)!;
  await vi.waitFor(() => expect(open()).toHaveLength(1));
  const tabs = () => document.querySelectorAll('[data-chat-pane-tabs] [role="tab"]').length;
  await vi.waitFor(() => expect(tabs()).toBeGreaterThan(0));
  // The test before this one leaves its tab open.
  for (let left = tabs(); left > 0; left -= 1) {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "w", ctrlKey: true, bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() => expect(tabs()).toBe(left - 1));
  }
  await vi.waitFor(() => expect(open()).toHaveLength(0));

  const selected = () => useThreadSelectionStore.getState().selectedThreadKeys.size;
  for (const { id } of [first, second])
    row(id).dispatchEvent(new MouseEvent("click", { shiftKey: true, bubbles: true }));
  expect(selected()).toBe(2);
  const list = page.getByRole("region", { name: "Sessions" });
  const { width, height } = list.element().getBoundingClientRect();
  await userEvent.click(list, { position: { x: width / 2, y: height - 10 } });
  expect(selected()).toBe(0);

  await userEvent.click(row(second.id));
  await vi.waitFor(() => expect(open()[0]).toBe(row(second.id)));
});

it("gives a group that is pinned by its session a pin of its own once its machine is here", async () => {
  const { loadVscodeLayout } = await import("~/vscodeLayout");
  await loadVscodeLayout();
  const group = { id: "shop", name: "Shop launch" };
  const fork = { ...threadWithHistory("its-fork", 1), group };
  using _environment = installFakeEnvironment(
    [
      { ...threadWithHistory("taken-over", 1), group, pinOrderKey: "m" },
      fork,
      // The list does not show these two, so their pins placed no group.
      { ...threadWithHistory("asleep", 1), group, pinOrderKey: "b", snoozed: true },
      {
        ...threadWithHistory("asleep-alone", 1),
        group: { id: "paper", name: "Paper" },
        pinOrderKey: "c",
        snoozed: true,
      },
    ],
    { settings: { threadGroupsEnabled: true } },
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    layoutMode: "vscode",
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${fork.id}`] }),
  );
  await router.load();
  // The sessions of the tests before are gone once its own are here.
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await vi.waitFor(() =>
    expect(document.querySelector('[data-sidebar-row="group:active:shop"]')).not.toBeNull(),
  );
  using _loaded = {
    [Symbol.dispose]: () => appAtomRegistry.set(everywhereLoadedAtom, false),
  };
  appAtomRegistry.set(everywhereLoadedAtom, true);
  startWorkspacePinCopy();
  await vi.waitFor(() =>
    expect(document.querySelector('[data-sidebar-row="group:pinned:shop"]')).not.toBeNull(),
  );
  expect([...readPinnedGroups(null)]).toEqual([["shop", "m"]]);
});
