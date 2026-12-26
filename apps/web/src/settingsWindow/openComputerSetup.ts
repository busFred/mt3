import { SETTINGS_WINDOW_PATH } from "./link";
import { openSettingsWindow } from "./openSettings";

/** Opens "Set up this computer" at a row. */
export function openComputerSetup(row: "setup-open-folders" | "setup-agent-browser"): void {
  openSettingsWindow(`${SETTINGS_WINDOW_PATH}/machines-setup#${row}`);
}
