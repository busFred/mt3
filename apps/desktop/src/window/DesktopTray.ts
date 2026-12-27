import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { TrayMark, TrayOpenTarget, TrayWindowState } from "@t3tools/contracts/ipc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { sessionAppLink, TRAY_SQUARES, workspaceAppLink } from "@t3tools/shared/workspaces";
import { msg } from "gt-i18n";

import * as Electron from "electron";

import * as DesktopAssets from "../app/DesktopAssets.ts";
import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as DesktopState from "../app/DesktopState.ts";
import * as DesktopWebLinks from "../app/DesktopWebLinks.ts";
import * as ElectronApp from "../electron/ElectronApp.ts";
import { getDesktopScheme } from "../electron/ElectronProtocol.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { CLIENT_SETTINGS_SAVED_CHANNEL } from "../ipc/channels.ts";
import { m, onLocaleChange } from "../i18n/messages.ts";
import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopClientSettings from "../settings/DesktopClientSettings.ts";
import * as DesktopWindow from "./DesktopWindow.ts";
import { linuxTrayHostAvailable } from "./LinuxTrayHost.ts";
import { trayIcon } from "./trayIcon.ts";
import { forgetWorkspaceButton } from "./workspaceTaskbar.ts";
import { makeTrayWindow } from "./TrayWindow.ts";

export class DesktopTray extends Context.Service<
  DesktopTray,
  {
    readonly initialize: Effect.Effect<void>;
    /** As `initialize`, for a start without a window. Opens the window where no tray appears. */
    readonly initializeAtSignIn: Effect.Effect<void>;
    readonly configure: (enabled: boolean) => Effect.Effect<void>;
    /** Turns on "Keep running" for the closed main window, as the settings page does. */
    readonly keepRunning: Effect.Effect<
      void,
      | DesktopClientSettings.DesktopClientSettingsReadError
      | DesktopClientSettings.DesktopClientSettingsWriteError
    >;
    /** Applies a changed close window behavior: asking offers the tray, so it needs the icon too. */
    readonly sync: Effect.Effect<void>;
    /** The main window's page says what the icon and its menu show. */
    readonly setMark: (mark: TrayMark) => Effect.Effect<void>;
    readonly windowState: Effect.Effect<TrayWindowState>;
    readonly fitWindow: (pageHeight: number) => Effect.Effect<void>;
    readonly closeWindow: Effect.Effect<void>;
    readonly open: (target: TrayOpenTarget) => Effect.Effect<void>;
  }
>()("@t3tools/desktop/window/DesktopTray") {}

/** One a second. A desktop that has none after that shows no tray icons. */
const TRAY_HOST_TRIES = 20;
/** Behind the settings window, which is prepared after a start too. */
const PREPARE_WINDOW_AFTER = "15 seconds";
const WINDOWS_ICON_SIZE = 16;
const LINUX_ICON_SIZE = 32;

const { logWarning } = makeComponentLogger("desktop-tray");

/** @public */
export const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const assets = yield* DesktopAssets.DesktopAssets;
  const state = yield* DesktopState.DesktopState;
  const desktopWindow = yield* DesktopWindow.DesktopWindow;
  const electronApp = yield* ElectronApp.ElectronApp;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const clientSettings = yield* DesktopClientSettings.DesktopClientSettings;
  const desktopSettings = yield* DesktopAppSettings.DesktopAppSettings;
  const fileSystem = yield* FileSystem.FileSystem;
  const context = yield* Effect.context<never>();
  const runPromise = Effect.runPromiseWith(context);
  const configureMutex = yield* Semaphore.make(1);
  const webLinks = yield* DesktopWebLinks.DesktopWebLinks;
  let tray: Electron.Tray | null = null;
  let keepsRunning = false;
  let mark: TrayMark | null = null;
  let serviceWaiting = false;
  /** The page `mark` came from. Without it the mark is of the past. */
  let markedBy: Electron.WebContents | null = null;
  let iconPath: string | null = null;

  const activateApp = desktopWindow.activate.pipe(
    Effect.catchCause((cause) => logWarning("failed to focus the desktop window", { cause })),
  );
  const activate = () => void runPromise(activateApp);
  const trayWindow = yield* makeTrayWindow({ activate: activateApp });
  // Where windows cannot be placed, the menu does everything.
  const hasWindow = () => DesktopWindow.windowPositionsKnown(environment.platform);

  const openWorkspace = (id: string) =>
    webLinks.receive(workspaceAppLink(getDesktopScheme(environment.isDevelopment), id));

  const workspaceItems = (
    workspaces: TrayMark["workspaces"],
  ): Electron.MenuItemConstructorOptions[] =>
    workspaces.map(({ id, name, png }) => ({
      // A single "&" would underline the next letter instead.
      label: name.replaceAll("&", "&&"),
      icon: Electron.nativeImage.createFromBuffer(Buffer.from(png), { scaleFactor: 2 }),
      click: () => void runPromise(openWorkspace(id)),
    }));
  const allWorkspacesItem = (
    workspaces: TrayMark["workspaces"],
  ): Electron.MenuItemConstructorOptions[] =>
    workspaces.length <= TRAY_SQUARES
      ? []
      : [
          {
            label: m(msg`All ${{ count: workspaces.length }} workspaces`),
            submenu: workspaceItems(workspaces),
          },
        ];

  /** What else the tray window has, where there is none. */
  const sessionItems = (sessions: TrayMark["sessions"]): Electron.MenuItemConstructorOptions[] =>
    hasWindow() || sessions.length === 0
      ? []
      : [
          ...sessions.map(({ threadKey, title }) => ({
            label: title.replaceAll("&", "&&"),
            click: () =>
              void runPromise(
                webLinks.receive(
                  sessionAppLink(getDesktopScheme(environment.isDevelopment), threadKey),
                ),
              ),
          })),
          { type: "separator" as const },
        ];
  const limitsItem = (): Electron.MenuItemConstructorOptions[] =>
    hasWindow()
      ? []
      : [
          {
            label: m(msg("Usage limits")),
            enabled: mark !== null,
            click: () =>
              void runPromise(
                desktopWindow
                  .openLimits()
                  .pipe(
                    Effect.catchCause((cause) =>
                      logWarning("failed to open the usage limits", { cause }),
                    ),
                  ),
              ),
          },
        ];

  const applyContextMenu = (target: Electron.Tray) => {
    target.setContextMenu(
      Electron.Menu.buildFromTemplate([
        { label: m(msg`Open ${{ appName: environment.displayName }}`), click: activate },
        { type: "separator" },
        ...(serviceWaiting
          ? [{ label: m(msg("Waiting for the background service…")), enabled: false }]
          : []),
        ...sessionItems(mark?.sessions ?? []),
        ...workspaceItems((mark?.workspaces ?? []).slice(0, TRAY_SQUARES)),
        ...allWorkspacesItem(mark?.workspaces ?? []),
        { type: "separator" },
        ...limitsItem(),
        {
          label: m(msg("Settings")),
          // It shows what the server knows, so it waits for that one.
          enabled: mark !== null,
          click: () =>
            void runPromise(
              desktopWindow
                .openSettings()
                .pipe(
                  Effect.catchCause((cause) => logWarning("failed to open Settings", { cause })),
                ),
            ),
        },
        { type: "separator" },
        {
          label: m(msg`Quit ${{ appName: environment.displayName }}`),
          click: () => {
            void runPromise(electronApp.quit);
          },
        },
      ]),
    );
  };

  const refreshMenu = () => {
    if (tray === null) return;
    try {
      applyContextMenu(tray);
    } catch (error) {
      void runPromise(logWarning("failed to refresh the tray menu", { error }));
    }
  };
  const unsubscribeLocaleChange = onLocaleChange(refreshMenu);

  const iconNow = () => {
    if (iconPath === null) return null;
    const { connected, badges } = mark ?? { connected: false, badges: [] };
    const size =
      environment.platform === "win32"
        ? Math.round(WINDOWS_ICON_SIZE * Electron.screen.getPrimaryDisplay().scaleFactor)
        : LINUX_ICON_SIZE;
    const image = trayIcon(iconPath, size, { connected, badges });
    return image.isEmpty() ? null : image;
  };
  const refreshIcon = () => {
    try {
      const image = tray === null ? null : iconNow();
      if (image !== null) tray?.setImage(image);
    } catch (error) {
      void runPromise(logWarning("failed to refresh the tray icon", { error }));
    }
  };

  const setMark = Effect.fn("desktop.tray.setMark")(function* (next: TrayMark | null) {
    const before = mark;
    mark = next;
    refreshIcon();
    // Linux closes an open menu that is set anew.
    if (
      before === null ||
      next === null ||
      !Equal.equals(before.workspaces, next.workspaces) ||
      (!hasWindow() && !Equal.equals(before.sessions, next.sessions))
    )
      refreshMenu();
    // Another layout has no workspaces to show, but they are still there.
    const showsWorkspaces = yield* clientSettings.get.pipe(
      Effect.map((stored) => Option.getOrNull(stored)?.layoutMode === "vscode"),
      Effect.orElseSucceed(() => false),
    );
    if (showsWorkspaces && before !== null && next !== null) {
      const left = new Set(next.workspaces.map(({ id }) => id));
      yield* Effect.forEach(
        before.workspaces.filter(({ id }) => !left.has(id)),
        ({ id }) =>
          forgetWorkspaceButton(id).pipe(
            Effect.provideService(FileSystem.FileSystem, fileSystem),
            Effect.provideService(DesktopEnvironment.DesktopEnvironment, environment),
            Effect.ignore,
          ),
        { discard: true },
      );
    }
    if ((before === null) !== (next === null)) yield* trayWindow.setRunning(next !== null);
  });

  /** The page is gone or starts anew. */
  const forgetPage = (page: Electron.WebContents) => {
    if (markedBy !== page) return;
    markedBy = null;
    void runPromise(setMark(null));
  };
  const followPage = (window: Electron.BrowserWindow) => {
    const page = window.webContents;
    if (markedBy === page) return;
    markedBy = page;
    page.once("did-navigate", () => forgetPage(page));
    page.once("render-process-gone", () => forgetPage(page));
    window.once("closed", () => {
      forgetPage(page);
      // A hidden window would keep the app running.
      void runPromise(trayWindow.discard);
    });
    void runPromise(
      Effect.sleep(PREPARE_WINDOW_AFTER).pipe(
        Effect.andThen(
          Effect.suspend(() => (tray !== null && hasWindow() ? trayWindow.prepare : Effect.void)),
        ),
      ),
    );
  };

  yield* SubscriptionRef.changes(state.serviceWaitingSince).pipe(
    Stream.runForEach((since) =>
      Effect.sync(() => {
        if (serviceWaiting === (since !== null)) return;
        serviceWaiting = since !== null;
        refreshMenu();
      }),
    ),
    Effect.forkScoped,
  );

  const destroyTray = Effect.gen(function* () {
    yield* Ref.set(state.closeToTray, false);
    yield* Ref.set(state.trayActive, false);
    const previous = tray;
    tray = null;
    previous?.destroy();
    yield* trayWindow.discard;
  });
  const publish = Effect.gen(function* () {
    yield* Ref.set(state.trayActive, tray !== null);
    yield* Ref.set(state.closeToTray, tray !== null && keepsRunning);
  });

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      unsubscribeLocaleChange();
    }).pipe(Effect.andThen(destroyTray)),
  );

  const applyEnabled = Effect.gen(function* () {
    if (environment.platform === "darwin") return;
    if (tray !== null) return yield* publish;
    const iconPaths = yield* assets.iconPaths;
    // Tray icons need a real image; a missing or undecodable asset leaves the
    // feature off so window close keeps its normal quit behavior.
    const created = yield* Effect.sync(() => {
      iconPath = Option.getOrNull(
        environment.platform === "win32"
          ? Option.orElse(iconPaths.png, () => iconPaths.ico)
          : iconPaths.png,
      );
      const image = iconNow();
      return image === null ? null : new Electron.Tray(image);
    });
    if (created === null) {
      yield* logWarning("no tray icon image is available; close to tray stays off");
      return;
    }
    tray = created;
    tray.setToolTip(environment.displayName);
    applyContextMenu(tray);
    tray.on("click", (_event, bounds) => {
      if (hasWindow()) void runPromise(trayWindow.toggle(bounds));
      else activate();
    });
    yield* publish;
  }).pipe(
    Effect.catchCause((cause) =>
      destroyTray.pipe(
        Effect.catchCause((cleanupCause) =>
          logWarning("failed to destroy the unfinished tray", { cause: cleanupCause }),
        ),
        Effect.andThen(logWarning("failed to configure the system tray", { cause })),
      ),
    ),
  );

  const applyDisabled = Effect.gen(function* () {
    if (tray === null) return;
    yield* destroyTray;
    const mainWindow = yield* electronWindow.currentMainOrFirst;
    if (
      Option.isSome(mainWindow) &&
      !mainWindow.value.isDestroyed() &&
      !mainWindow.value.isVisible()
    ) {
      yield* desktopWindow.activate.pipe(
        Effect.catchCause((cause) =>
          logWarning("failed to reveal the hidden desktop window", { cause }),
        ),
      );
    }
  });

  const apply = Effect.gen(function* () {
    const { closeWindowBehavior } = yield* desktopSettings.get;
    const isNeeded =
      keepsRunning || closeWindowBehavior === "ask" || (yield* Ref.get(state.startsInTray));
    yield* isNeeded ? applyEnabled : applyDisabled;
  });

  /** An earlier version kept this choice among the desktop app's own settings. */
  const moveSavedChoice = Effect.gen(function* () {
    const settings = yield* desktopSettings.get;
    if (!settings.movesCloseToTray) return;
    const stored = yield* clientSettings.get;
    yield* clientSettings.set({
      ...Option.getOrElse(stored, () => DEFAULT_CLIENT_SETTINGS),
      keepRunningInTray: true,
    });
    yield* desktopSettings.setCloseWindowBehavior(settings.closeWindowBehavior);
    yield* electronWindow.sendAll(CLIENT_SETTINGS_SAVED_CHANNEL);
  }).pipe(
    Effect.catch((error) =>
      logWarning("could not move the saved tray choice; it is tried again at the next start", {
        message: error.message,
      }),
    ),
  );

  const initialize = moveSavedChoice.pipe(
    Effect.andThen(clientSettings.get),
    Effect.flatMap((stored) => {
      keepsRunning = Option.isSome(stored) && stored.value.keepRunningInTray;
      return apply;
    }),
    // Covers the read too, so a toggle made meanwhile is applied after it, not overwritten.
    configureMutex.withPermits(1),
    Effect.catch((error) =>
      logWarning("could not read client settings for the tray toggle", {
        message: error.message,
      }),
    ),
    Effect.withSpan("desktop.tray.initialize"),
  );

  return DesktopTray.of({
    initialize,
    initializeAtSignIn: Effect.gen(function* () {
      // Signing in can start the app before the desktop shows tray icons, and an icon made then
      // never appears.
      const hasHost =
        environment.platform !== "linux" ||
        (yield* linuxTrayHostAvailable.pipe(
          Effect.repeat({
            until: (available) => available,
            schedule: Schedule.max([Schedule.spaced("1 second"), Schedule.recurs(TRAY_HOST_TRIES)]),
          }),
        ));
      yield* initialize;
      if (hasHost && (yield* Ref.get(state.trayActive))) {
        if (hasWindow()) yield* trayWindow.prepare;
        return;
      }
      yield* logWarning("there is no tray to start in; the window opens");
      yield* desktopWindow.activate;
    }).pipe(
      Effect.catchCause((cause) => logWarning("failed to start in the tray", { cause })),
      Effect.withSpan("desktop.tray.initializeAtSignIn"),
    ),
    keepRunning: Effect.gen(function* () {
      const stored = Option.getOrElse(yield* clientSettings.get, () => DEFAULT_CLIENT_SETTINGS);
      keepsRunning = true;
      if (!stored.keepRunningInTray) {
        yield* clientSettings.set({ ...stored, keepRunningInTray: true });
        yield* electronWindow.sendAll(CLIENT_SETTINGS_SAVED_CHANNEL);
      }
      yield* apply;
    }).pipe(configureMutex.withPermits(1), Effect.withSpan("desktop.tray.keepRunning")),
    configure: Effect.fn("desktop.tray.configure")(function* (enabled) {
      yield* configureMutex
        .withPermits(1)(
          Effect.suspend(() => {
            keepsRunning = enabled;
            return apply;
          }),
        )
        .pipe(
          Effect.catchCause((cause) => logWarning("failed to update the system tray", { cause })),
        );
    }),
    sync: configureMutex
      .withPermits(1)(apply)
      .pipe(
        Effect.catchCause((cause) => logWarning("failed to update the system tray", { cause })),
        Effect.withSpan("desktop.tray.sync"),
      ),
    setMark: Effect.fnUntraced(function* (next) {
      const main = yield* electronWindow.main;
      if (Option.isNone(main)) return;
      followPage(main.value);
      yield* setMark(next);
    }),
    windowState: trayWindow.readState,
    fitWindow: trayWindow.fit,
    closeWindow: trayWindow.close,
    open: Effect.fn("desktop.tray.open")(function* (target) {
      yield* target.kind === "app" ? activateApp : openWorkspace(target.id);
      yield* trayWindow.close;
    }),
  });
});

export const layer = Layer.effect(DesktopTray, make);
