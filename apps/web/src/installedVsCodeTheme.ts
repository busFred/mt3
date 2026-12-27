import { parseVsCodeThemeFile } from "@t3tools/shared/vscodeThemeImport";
import { themeColorToHex } from "@t3tools/shared/themeColors";
import type { ThemeDefinition } from "@t3tools/shared/themePalettes";
import { refreshTheme } from "./hooks/useTheme";
import { getCustomThemes, subscribeToCustomThemes, updateCustomTheme } from "./themePalette";

const TYPES: Record<string, string> = { vs: "light", "vs-dark": "dark" };

const channels = (color: string) =>
  (themeColorToHex(color) ?? "").match(/[0-9a-f]{2}/gi)?.map((part) => parseInt(part, 16)) ?? [];

const looksSame = (a: string, b: string) => {
  const other = channels(b);
  return (
    other.length > 0 &&
    channels(a).every((value, index) => Math.abs(value - (other[index] ?? 999)) <= 2)
  );
};

async function withWindowColors(theme: ThemeDefinition): Promise<ThemeDefinition | null> {
  const installed = await window.desktopBridge?.readVsCodeTheme?.(theme.label);
  if (!installed) return null;
  const parsed = parseVsCodeThemeFile({
    name: theme.label,
    type: TYPES[installed.uiTheme] ?? installed.uiTheme,
    colors: installed.colors,
  });
  // Another theme of the same name keeps out.
  return parsed.workbench &&
    parsed.appearance === theme.appearance &&
    looksSame(parsed.colors.canvas, theme.colors.canvas)
    ? { ...theme, workbench: parsed.workbench }
    : null;
}

/**
 * A VS Code theme imported before the app kept the colors of tabs and title bars gets them from
 * VS Code on this computer. The rest of it, which the user may have changed, stays.
 */
export function startInstalledVsCodeThemes(): void {
  if (!window.desktopBridge?.readVsCodeTheme) return;
  const asked = new Set<string>();
  const fill = async () => {
    for (const theme of getCustomThemes()) {
      if (theme.workbench || asked.has(theme.id)) continue;
      asked.add(theme.id);
      const filled = await withWindowColors(theme).catch(() => null);
      const now = getCustomThemes().find(({ id }) => id === theme.id);
      if (!filled?.workbench || !now || now.workbench) continue;
      updateCustomTheme({ ...now, workbench: filled.workbench });
      refreshTheme({ preservePreview: true });
    }
  };
  subscribeToCustomThemes(() => void fill());
  void fill();
}
