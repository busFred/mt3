const TRAY_WINDOW_PATH = "/tray-window";

/** Whether this page was loaded as the small window at the desktop app's tray icon. */
export const isTrayWindowPage = (): boolean =>
  typeof window !== "undefined" &&
  window.desktopBridge?.fitTrayWindow !== undefined &&
  window.location.hash.slice(1) === TRAY_WINDOW_PATH;
