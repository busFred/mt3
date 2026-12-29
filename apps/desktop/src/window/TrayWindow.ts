import type { TrayWindowState } from "@t3tools/contracts/ipc";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as Electron from "electron";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { makeComponentLogger } from "../app/DesktopObservability.ts";
import * as DesktopState from "../app/DesktopState.ts";
import { getDesktopUrl } from "../electron/ElectronProtocol.ts";
import * as ElectronTheme from "../electron/ElectronTheme.ts";
import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { TRAY_WINDOW_STATE_CHANNEL } from "../ipc/channels.ts";
import { canPrepareWindows, waitingWindows } from "./preparedWindows.ts";
import { panelEnd, trayWindowPlace } from "./trayWindowPlace.ts";

const TRAY_WINDOW_PATH = "/tray-window";
const WIDTH = 348;
const FIRST_HEIGHT = 320;
/** A page that is loaded draws itself anew before it shows. A stuck one must not hold it back. */
const REDRAW_TIMEOUT = "300 millis";
const LOAD_TIMEOUT = "8 seconds";
/** A press on the icon takes the focus from the window; its click comes when the button is let go. */
const ICON_CLICK_MS = 1_000;
/** As that, where the system does not tell the icon's place. */
const UNKNOWN_PLACE_CLICK_MS = 300;

const { logWarning } = makeComponentLogger("desktop-tray-window");

/**
 * The small window at the tray icon. It is one hidden page that is shown and hidden, so it is there
 * at once. Its page has no connection of its own: what it shows, the main window's page saved.
 */
export const makeTrayWindow = Effect.fn("desktop.trayWindow.make")(function* (input: {
  /** Opens the app instead, where the window does not come up. */
  readonly activate: Effect.Effect<void>;
}) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const state = yield* DesktopState.DesktopState;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const electronTheme = yield* ElectronTheme.ElectronTheme;
  const clock = yield* Clock.Clock;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());

  let current: Electron.BrowserWindow | null = null;
  let loaded = false;
  let opening: Fiber.Fiber<void> | null = null;
  let opened = 0;
  let running = false;
  let icon: Electron.Rectangle | null = null;
  let lostFocus = { at: 0, overIcon: false };

  const live = () => (current !== null && !current.isDestroyed() ? current : null);
  const readState = Effect.map(
    SubscriptionRef.get(state.serviceWaitingSince),
    (serviceWaitingSince): TrayWindowState => ({ opened, serviceWaitingSince, running }),
  );
  const tellPage = Effect.map(readState, (now) => {
    live()?.webContents.send(TRAY_WINDOW_STATE_CHANNEL, now);
  });
  yield* SubscriptionRef.changes(state.serviceWaitingSince).pipe(
    Stream.runForEach(() => tellPage),
    Effect.forkScoped,
  );

  const stopOpening = Effect.suspend(() => {
    const fiber = opening;
    opening = null;
    return fiber === null ? Effect.void : Fiber.interrupt(fiber);
  });
  const discard = stopOpening.pipe(Effect.andThen(Effect.sync(() => live()?.destroy())));

  /** A hidden window keeps the app running, so it stays only beside the app's own hidden page. */
  const mayStayHidden = Effect.gen(function* () {
    return Option.isSome(yield* electronWindow.main) || (yield* Ref.get(state.startsInTray));
  });

  const close = Effect.gen(function* () {
    yield* stopOpening;
    live()?.hide();
    if (!(yield* mayStayHidden)) yield* discard;
  });

  const build = Effect.gen(function* () {
    const window = yield* electronWindow.create(
      {
        width: WIDTH,
        height: FIRST_HEIGHT,
        show: false,
        frame: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        backgroundColor: (yield* electronTheme.shouldUseDarkColors) ? "#000000" : "#ffffff",
        title: environment.displayName,
        webPreferences: {
          preload: environment.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          // It draws itself anew before it shows, so also while it is hidden.
          backgroundThrottling: false,
        },
      },
      { auxiliary: true },
    );
    current = window;
    loaded = false;
    waitingWindows.add(window);
    yield* electronWindow.setTray(window);
    window.on("closed", () => {
      if (current === window) current = null;
    });
    window.on("blur", () => {
      if (!window.isVisible()) return;
      const pointer = Electron.screen.getCursorScreenPoint();
      lostFocus = {
        at: clock.currentTimeMillisUnsafe(),
        overIcon:
          icon !== null &&
          pointer.x >= icon.x &&
          pointer.x < icon.x + icon.width &&
          pointer.y >= icon.y &&
          pointer.y < icon.y + icon.height,
      };
      runFork(close);
    });
    const page = window.webContents;
    page.setWindowOpenHandler(() => ({ action: "deny" }));
    page.on("will-navigate", (event) => event.preventDefault());
    const giveUp = () => {
      const wanted = opening !== null;
      runFork(discard.pipe(Effect.andThen(wanted ? input.activate : Effect.void)));
    };
    page.on("render-process-gone", giveUp);
    page.on("did-fail-load", (_event, _code, _text, _url, isMainFrame) => {
      if (isMainFrame) giveUp();
    });
    void window
      .loadURL(`${getDesktopUrl(environment.isDevelopment)}#${TRAY_WINDOW_PATH}`)
      .catch(() => undefined);
    return window;
  });

  const setHeight = (window: Electron.BrowserWindow, pageHeight: number) => {
    if (icon === null) return;
    const zoom = window.webContents.getZoomFactor();
    window.setBounds(
      trayWindowPlace(
        icon,
        { width: Math.round(WIDTH * zoom), height: Math.ceil(pageHeight * zoom) },
        Electron.screen.getDisplayMatching(icon).workArea,
      ),
    );
  };

  const show = Effect.sync(() => {
    opening = null;
    live()?.show();
    live()?.focus();
  });

  const open = Effect.gen(function* () {
    opened += 1;
    const window = live() ?? (yield* build);
    const wasLoaded = loaded;
    yield* tellPage;
    opening = runFork(
      Effect.sleep(wasLoaded ? REDRAW_TIMEOUT : LOAD_TIMEOUT).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            if (!wasLoaded) {
              opening = null;
              window.destroy();
              return input.activate;
            }
            setHeight(window, window.getBounds().height / window.webContents.getZoomFactor());
            return show;
          }),
        ),
      ),
    );
  }).pipe(
    Effect.catchCause((cause) =>
      logWarning("failed to open the tray window", { cause }).pipe(Effect.andThen(input.activate)),
    ),
  );

  return {
    /** The icon was clicked. `at` is where the system says it is; without a size it does not say. */
    toggle: Effect.fn("desktop.trayWindow.toggle")(function* (at: Electron.Rectangle) {
      if (opening !== null || live()?.isVisible() === true) return yield* close;
      const known = at.width > 0 && at.height > 0;
      const sinceClosed = (yield* Clock.currentTimeMillis) - lostFocus.at;
      const wasClosing = lostFocus.overIcon
        ? sinceClosed < ICON_CLICK_MS
        : !known && sinceClosed < UNKNOWN_PLACE_CLICK_MS;
      lostFocus = { at: 0, overIcon: false };
      if (wasClosing) return;
      icon = known
        ? at
        : environment.platform === "linux"
          ? panelEnd(Electron.screen.getPrimaryDisplay())
          : { ...Electron.screen.getCursorScreenPoint(), width: 1, height: 1 };
      yield* open;
    }),
    /** Makes the window ahead, hidden, where the computer has the memory for it. */
    prepare: Effect.gen(function* () {
      if (yield* Ref.get(state.quitting)) return;
      if (live() !== null || !canPrepareWindows(environment.platform)) return;
      if (yield* mayStayHidden) yield* build;
    }).pipe(
      Effect.catchCause((cause) => logWarning("failed to prepare the tray window", { cause })),
      Effect.withSpan("desktop.trayWindow.prepare"),
    ),
    /** What the page asks for first, so it hears every change from here on. */
    readState: Effect.suspend(() => {
      loaded = true;
      return readState;
    }),
    setRunning: (now: boolean) =>
      Effect.suspend(() => {
        running = now;
        return tellPage;
      }),
    fit: Effect.fn("desktop.trayWindow.fit")(function* (pageHeight: number) {
      const window = live();
      if (window === null) return;
      if (opening === null && !window.isVisible()) return;
      setHeight(window, pageHeight);
      if (opening === null) return;
      yield* stopOpening;
      yield* show;
    }),
    close,
    /** For a window nobody has open: the app ends with its last window. */
    discard,
  };
});
