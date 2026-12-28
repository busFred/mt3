import { type ClientSettings, LayoutMode } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";

import { applyAppearanceContrast } from "./appearanceContrast";
import {
  applyAppearanceFontVariables,
  interfaceFontSize,
  loadStandInFont,
  promptFontSize,
  TYPOGRAPHY_ADVANCED_STORAGE_KEY,
} from "./appearanceFonts";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "./hooks/useLocalStorage";
import { applyTerminalColors } from "./terminalColors";
import {
  getClientSettings,
  isClientSettingsHydrated,
  subscribeClientSettings,
} from "./hooks/useSettings";

// The first page waits for its font, so it does not move, but never for long.
const FONT_WAIT_MS = 1_000;
const BOOT_LAYOUT_KEY = "t3code:boot-layout";

export async function whenInterfaceFontReady(): Promise<void> {
  const { fontFamilySans, layoutMode } = getClientSettings();
  await Promise.race([
    loadStandInFont(fontFamilySans, layoutMode),
    new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS)),
  ]);
}

/** Writes appearance settings onto the document, touching only the groups that changed. */
export function startClientAppearance(onVscodeLayout?: () => void): void {
  const root = document.documentElement;
  let applied: ClientSettings | null = null;
  let appliedSeparateFonts: boolean | null = null;
  const apply = () => {
    const settings = getClientSettings();
    const previous = applied;
    applied = settings;
    const separateFonts = readLocalStorageValue(
      TYPOGRAPHY_ADVANCED_STORAGE_KEY,
      false,
      Schema.Boolean,
    );
    const previousSeparateFonts = appliedSeparateFonts;
    appliedSeparateFonts = separateFonts;
    if (previous?.diffColorScheme !== settings.diffColorScheme) {
      root.dataset.diffColorScheme = settings.diffColorScheme;
    }
    if (previous?.layoutMode !== settings.layoutMode) {
      const isKnown = previous !== null || isClientSettingsHydrated();
      // Until the settings are read, index.html's guess from the last start stays.
      if (isKnown || root.dataset.layoutMode === undefined) {
        root.dataset.layoutMode = settings.layoutMode;
      }
      if (isKnown) {
        writeLocalStorageValue(BOOT_LAYOUT_KEY, settings.layoutMode, "native", LayoutMode);
      }
      if (settings.layoutMode === "vscode") onVscodeLayout?.();
    }
    if (previous?.chatWidth !== settings.chatWidth) {
      root.dataset.chatWidth = settings.chatWidth;
    }
    if (previous?.htmlPreviewWidth !== settings.htmlPreviewWidth) {
      root.dataset.htmlPreviewWidth = settings.htmlPreviewWidth;
    }
    if (previous?.appearanceContrast !== settings.appearanceContrast) {
      applyAppearanceContrast(root, settings.appearanceContrast);
    }
    if (
      previous?.terminalTextColors !== settings.terminalTextColors ||
      previous?.terminalPalette !== settings.terminalPalette
    ) {
      applyTerminalColors(root, settings.terminalTextColors, settings.terminalPalette);
    }
    if (previous?.glassOpacity !== settings.glassOpacity) {
      root.style.setProperty("--glass-opacity", `${settings.glassOpacity}%`);
      if (settings.glassOpacity === 100) {
        root.style.setProperty("--glass-blur", "0px");
        root.style.setProperty("--glass-backdrop-filter", "none");
      } else {
        root.style.removeProperty("--glass-blur");
        root.style.removeProperty("--glass-backdrop-filter");
      }
    }
    if (
      previous?.layoutMode !== settings.layoutMode ||
      previous?.fontFamilySans !== settings.fontFamilySans ||
      previous.fontFamilyCode !== settings.fontFamilyCode ||
      previous.fontFamilyComposer !== settings.fontFamilyComposer ||
      previous.fontSizeInterface !== settings.fontSizeInterface ||
      previous.fontSizeInterfaceChosen !== settings.fontSizeInterfaceChosen ||
      previous.fontSizePrompt !== settings.fontSizePrompt ||
      previous.fontSizePromptChosen !== settings.fontSizePromptChosen ||
      previous.fontSizeCode !== settings.fontSizeCode ||
      previous.fontFamilyChat !== settings.fontFamilyChat ||
      previous.fontSizeChat !== settings.fontSizeChat ||
      previous.fontFamilyFiles !== settings.fontFamilyFiles ||
      previous.fontSizeFiles !== settings.fontSizeFiles ||
      previous.fontSmoothing !== settings.fontSmoothing ||
      previousSeparateFonts !== separateFonts
    ) {
      applyAppearanceFontVariables(root, {
        sans: settings.fontFamilySans,
        code: settings.fontFamilyCode,
        chat: settings.fontFamilyChat,
        files: settings.fontFamilyFiles,
        composer: settings.fontFamilyComposer,
        sizeInterface: interfaceFontSize(settings),
        sizePrompt: promptFontSize(settings),
        sizeChat: settings.fontSizeChat,
        sizeCode: settings.fontSizeCode,
        sizeFiles: settings.fontSizeFiles,
        smoothing: settings.fontSmoothing,
        separate: separateFonts,
        layoutMode: settings.layoutMode,
      });
    }
  };
  subscribeClientSettings(apply);
  subscribeLocalStorageKey(TYPOGRAPHY_ADVANCED_STORAGE_KEY, apply);
  apply();
}
