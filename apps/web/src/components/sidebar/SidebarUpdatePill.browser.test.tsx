import type { DesktopUpdateState } from "@t3tools/contracts/ipc";
import { getMessages } from "gt-react";
import type { CSSProperties } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { act, render, stubGlobal } from "../../../test/render";
import { __setClientSettingsForTests } from "../../hooks/useSettings";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { loadedVscodeLayout, loadVscodeLayout } from "../../vscodeLayout";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { Sidebar, SidebarProvider } from "../ui/sidebar";
import { SidebarChromeFooter } from "./SidebarChrome";
import { SidebarUpdatePill } from "./SidebarUpdatePill";
import { requestUpdateChoice } from "./updateChoiceRequest";
import { setUpdateEverythingRun } from "./updateEverythingRun";
import type { UpdateEverythingRow, UpdateChoice } from "./updateEverything.logic";

const mocks = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return {
    version: 0,
    isElectron: true,
    update: null as DesktopUpdateState | null,
    hasUpdates: false,
    rows: [] as ReadonlyArray<UpdateEverythingRow>,
    machines: [] as ReadonlyArray<object>,
    providerMachines: null as
      | Parameters<
          typeof import("./updateEverything.logic").planUpdateEverything
        >[0]["providerMachines"]
      | null,
    run: vi.fn(),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify: () => {
      mocks.version += 1;
      for (const listener of listeners) listener();
    },
  };
});
vi.mock("../../state/desktopUpdate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/desktopUpdate")>()),
  useDesktopUpdateState: (await import("react")).useSyncExternalStore.bind(
    null,
    mocks.subscribe,
    () => mocks.update,
  ),
}));
vi.mock("../../env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../env")>()),
  get isElectron() {
    return mocks.isElectron;
  },
}));
vi.mock("../../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/environments")>()),
  usePullRequestsSupported: () => true,
  useIssuesSupported: () => true,
}));
vi.mock("./useUpdateEverything", async () => {
  const { useSyncExternalStore } = await import("react");
  const { planUpdateEverything } = await import("./updateEverything.logic");
  return {
    useUpdateEverything: (
      _version: string | null,
      _channel: undefined,
      _lookUp: boolean,
      choice: UpdateChoice | null,
    ) => {
      useSyncExternalStore(mocks.subscribe, () => mocks.version);
      if (mocks.providerMachines) {
        const plan = planUpdateEverything({
          machines: [],
          appVersion: "0.0.50",
          localUpdateVersion: null,
          registryVersion: null,
          providerMachines: mocks.providerMachines,
          choice,
        });
        return {
          ...plan,
          summary: "Update everything",
          machines: [],
          run: async () => mocks.run(plan.providerMachines),
        };
      }
      return {
        hasUpdates: mocks.hasUpdates,
        summary: "Update everything",
        version: null,
        rows: mocks.rows,
        machines: mocks.machines,
        restarts: [],
        kinds: [],
        offersApp: false,
      };
    },
  };
});

function nightlyUpdate(releaseNotes: DesktopUpdateState["releaseNotes"]): DesktopUpdateState {
  return {
    enabled: true,
    status: "available",
    channel: "nightly",
    currentVersion: "0.0.50-nightly.1",
    hostArch: "arm64",
    appArch: "arm64",
    runningUnderArm64Translation: false,
    availableVersion: "0.0.50-nightly.2",
    downloadedVersion: null,
    releaseNotes,
    omittedReleaseCount: 0,
    downloadPercent: null,
    checkedAt: null,
    message: null,
    errorContext: null,
    canRetry: false,
  };
}

function setup(
  update: DesktopUpdateState | null,
  {
    isElectron = true,
    hasUpdates = false,
    rows = [],
  }: {
    isElectron?: boolean;
    hasUpdates?: boolean;
    rows?: ReadonlyArray<UpdateEverythingRow>;
  } = {},
) {
  mocks.isElectron = isElectron;
  mocks.update = update;
  mocks.hasUpdates = hasUpdates;
  mocks.rows = rows;
  mocks.machines = [];
  mocks.providerMachines = null;
}

describe("SidebarUpdatePill update everything", () => {
  it("checks this app too when it has no update on offer", async () => {
    const upToDate: DesktopUpdateState = {
      ...nightlyUpdate([]),
      status: "up-to-date",
      availableVersion: null,
    };
    const checkForUpdate = vi.fn(async () => ({ checked: true, state: upToDate }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(upToDate, { hasUpdates: true });
    await using screen = await render(<SidebarUpdatePill />);
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));

    await expect.element(page.getByRole("button", { name: "Close" })).toBeVisible();
    expect(checkForUpdate).toHaveBeenCalledOnce();
  });

  it("names why nothing can be updated on the machines that are left", async () => {
    setup(null, {
      hasUpdates: true,
      rows: [
        {
          environmentId: null,
          label: "Remote box",
          app: null,
          skipped: "needs a manual update",
          providers: [],
        },
      ],
    });
    await using screen = await render(<SidebarUpdatePill />);
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));

    await expect.element(page.getByText("Nothing to update")).toBeVisible();
    await expect.element(page.getByText("needs a manual update")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Update", exact: true }))
      .not.toBeInTheDocument();
  });

  it("answers the settings window when there is nothing to update", async () => {
    const upToDate: DesktopUpdateState = {
      ...nightlyUpdate([]),
      status: "up-to-date",
      availableVersion: null,
    };
    const check = Promise.withResolvers<{ checked: boolean; state: DesktopUpdateState }>();
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate: () => check.promise });
    setup(upToDate);
    await using _screen = await render(<SidebarUpdatePill />);
    requestUpdateChoice();
    await expect.element(page.getByText("Checking for updates…")).toBeVisible();
    check.resolve({ checked: true, state: upToDate });
    await expect.element(page.getByText("Everything is up to date")).toBeVisible();

    mocks.machines = [{ label: "Laptop", connected: false, hostedByThisApp: false }];
    act(() => mocks.notify());
    await expect.element(page.getByText("Nothing to update")).toBeVisible();
    await expect.element(page.getByText("Not connected, so not checked: Laptop")).toBeVisible();
  });

  it("updates only what the user leaves ticked", async () => {
    const provider = (driver: string) => ({ driver: ProviderDriverKind.make(driver) });
    const at = (label: string, ...drivers: string[]) => ({
      environmentId: EnvironmentId.make(label),
      label,
      candidates: drivers.map(provider),
    });
    setup(null);
    mocks.providerMachines = [
      at("laptop", "codex", "claudeAgent"),
      at("desk", "codex"),
      at("box", "claudeAgent"),
    ];
    await using screen = await render(<SidebarUpdatePill />);
    await userEvent.click(screen.getByRole("button", { name: "Update everything" }));
    const tick = (name: string) => page.getByRole("checkbox", { name, exact: true });
    await expect.element(page.getByRole("button", { name: "Update 3" })).toBeEnabled();

    await userEvent.click(tick("Claude on all machines"));
    await userEvent.click(tick("Codex on laptop"));
    await expect.element(tick("Codex on all machines")).toBePartiallyChecked();
    await expect.element(tick("Everything on laptop")).not.toBeChecked();
    await userEvent.click(page.getByRole("button", { name: "Update 1" }));
    expect(mocks.run).toHaveBeenCalledExactlyOnceWith([at("desk", "codex")]);
  });

  it("still surfaces the update button for remote or provider updates when desktop updates are disabled", async () => {
    const disabled: DesktopUpdateState = {
      ...nightlyUpdate([]),
      enabled: false,
      status: "disabled",
      availableVersion: null,
      message: "Automatic updates on Linux require the AppImage or the .deb package.",
    };
    const checkForUpdate = vi.fn(async () => ({ checked: false, state: disabled }));
    using _bridge = stubGlobal("desktopBridge", { checkForUpdate });
    setup(disabled, { isElectron: true, hasUpdates: true });
    await using screen = await render(<SidebarUpdatePill />);

    const button = screen.getByRole("button", { name: "Update everything" });
    await expect.element(button).toBeVisible();
    await userEvent.click(button);

    await expect.element(page.getByRole("button", { name: "Close" })).toBeVisible();
    expect(checkForUpdate).not.toHaveBeenCalled();
  });
});

describe("SidebarUpdatePill install", () => {
  it("moves the release notes into the install dialog when a screen reader opens it", async () => {
    using _bridge = stubGlobal("desktopBridge", { getLocalEnvironmentBootstraps: () => [] });
    setup({
      ...nightlyUpdate([
        { version: "0.0.50-nightly.2", items: ["Faster sidebar scrolling."], totalItems: 1 },
      ]),
      status: "downloaded",
      downloadedVersion: "0.0.50-nightly.2",
    });
    await using screen = await render(
      <>
        <SidebarUpdatePill />
        <ConfirmDialogHost />
      </>,
    );
    // Already loaded in the running app, where the dialog takes focus right after the press.
    await getMessages();
    await userEvent.tab();
    await expect.element(page.getByText("Faster sidebar scrolling.")).toBeVisible();

    // Screen readers turn Enter into a whole pointer press. Base UI ignores focus moves until its
    // 0 ms pointerdown timer fires, and in the app the dialog takes focus before that.
    const setTimeout = window.setTimeout;
    using _timers = vi
      .spyOn(window, "setTimeout")
      .mockImplementation(((run: () => void, ms?: number) =>
        setTimeout(run, ms || 250)) as typeof window.setTimeout);
    const button = screen.getByRole("button", { name: /restart and install/ }).element();
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
    button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, detail: 1 }));
    button.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));

    await expect.element(page.getByRole("button", { name: "Confirm" })).toHaveFocus();
    const notes = page.getByText("Faster sidebar scrolling.");
    await expect
      .element(
        page
          .getByRole("region", { name: "Update release notes" })
          .getByText("Faster sidebar scrolling."),
      )
      .toBeVisible();
    await expect.element(notes).toHaveLength(1);
  });
});

describe("SidebarChromeFooter at the narrowest sidebar", () => {
  it.each([
    ["one update button", "up-to-date", 6],
    ["the manual update notice and Update everything", "manual", 7],
  ] as const)("keeps every button inside with %s", async (_, status, count) => {
    await page.viewport(1280, 800);
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, layoutMode: "native" });
    setup({ ...nightlyUpdate([]), status }, { hasUpdates: true });
    await using screen = await render(
      <SidebarProvider style={{ "--sidebar-width": "13rem" } as CSSProperties}>
        <Sidebar>
          <SidebarChromeFooter isElectron />
        </Sidebar>
      </SidebarProvider>,
    );
    const last = screen.getByRole("button", { name: "Update everything" });
    await expect.element(last).toBeVisible();
    const footer = last.element().closest('[data-sidebar="footer"]')!;
    expect(footer.querySelectorAll("button")).toHaveLength(count);
    expect(last.element().getBoundingClientRect().right).toBeLessThanOrEqual(
      footer.getBoundingClientRect().right,
    );
  });
});

describe("the bar below the session list of the VS Code-like layout", () => {
  it("offers a ready update in the menu and the notices, and says when one failed", async () => {
    await page.viewport(1280, 800);
    await loadVscodeLayout();
    const { FrameBarProvider } = loadedVscodeLayout()!;
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, layoutMode: "vscode" });
    setup(nightlyUpdate([]), { hasUpdates: true });
    using _run = { [Symbol.dispose]: () => setUpdateEverythingRun(() => null) };
    await using screen = await render(
      <AppAtomRegistryProvider>
        <SidebarProvider>
          <FrameBarProvider windowId={0}>
            <Sidebar>
              <SidebarChromeFooter isElectron />
            </Sidebar>
          </FrameBarProvider>
        </SidebarProvider>
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Notices, 1 new" }));
    await expect.element(page.getByRole("button", { name: "Update…" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Menu, an update is ready" }));
    await userEvent.click(page.getByRole("menuitem", { name: /^(Update to|Install updates)/ }));
    await userEvent.click(page.getByRole("button", { name: "Close" }));

    const run = (result: "failed" | null) =>
      act(() =>
        setUpdateEverythingRun(() => ({
          localVersion: null,
          phase: "updating",
          restartAt: null,
          machines: [
            {
              environmentId: EnvironmentId.make("desk"),
              label: "Desk",
              updatesProviders: false,
              server: null,
              handedOffVersion: null,
              startedAt: 0,
              result,
              failure: result && "The server did not come back.",
              providerFailure: null,
            },
          ],
        })),
      );
    run(null);
    await userEvent.click(screen.getByRole("button", { name: /^Notices/ }));
    await expect.element(page.getByText("0 of 1 updated")).toBeVisible();
    expect(screen.container.textContent).not.toContain("updated");
    await userEvent.keyboard("{Escape}");
    run("failed");
    await userEvent.click(screen.getByRole("button", { name: /failed/i }));
    await expect.element(page.getByText("The server did not come back.")).toBeVisible();
  });
});
