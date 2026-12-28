import {
  TANGO_TERMINAL_PALETTE,
  type TerminalPalette,
  type TerminalTextColors,
} from "@t3tools/contracts/settings";
import { msg } from "gt-react";

/** The ready-made choices of GNOME Terminal (its `profile-editor.c`), which Linux users know. */
export const TERMINAL_TEXT_SCHEMES = [
  {
    id: "black-on-light-yellow",
    label: msg("Black on light yellow"),
    colors: { foreground: "#000000", background: "#ffffdd" },
  },
  {
    id: "black-on-white",
    label: msg("Black on white"),
    colors: { foreground: "#000000", background: "#ffffff" },
  },
  {
    id: "gray-on-black",
    label: msg("Gray on black"),
    colors: { foreground: "#aaaaaa", background: "#000000" },
  },
  {
    id: "green-on-black",
    label: msg("Green on black"),
    colors: { foreground: "#00ff00", background: "#000000" },
  },
  {
    id: "white-on-black",
    label: msg("White on black"),
    colors: { foreground: "#ffffff", background: "#000000" },
  },
  {
    id: "gnome-light",
    label: msg("GNOME light"),
    colors: { foreground: "#171421", background: "#ffffff" },
  },
  {
    id: "gnome-dark",
    label: msg("GNOME dark"),
    colors: { foreground: "#d0cfcc", background: "#171421" },
  },
  {
    id: "tango-light",
    label: msg("Tango light"),
    colors: { foreground: "#2e3436", background: "#eeeeec" },
  },
  {
    id: "tango-dark",
    label: msg("Tango dark"),
    colors: { foreground: "#d3d7cf", background: "#2e3436" },
  },
  {
    id: "solarized-light",
    label: msg("Solarized light"),
    colors: { foreground: "#657b83", background: "#fdf6e3" },
  },
  {
    id: "solarized-dark",
    label: msg("Solarized dark"),
    colors: { foreground: "#839496", background: "#002b36" },
  },
] as const satisfies ReadonlyArray<{ colors: TerminalTextColors } & Record<string, unknown>>;

export const TERMINAL_PALETTE_SCHEMES = [
  {
    id: "gnome",
    label: msg("GNOME"),
    colors: [
      "#171421",
      "#c01c28",
      "#26a269",
      "#a2734c",
      "#12488b",
      "#a347ba",
      "#2aa1b3",
      "#d0cfcc",
      "#5e5c64",
      "#f66151",
      "#33d17a",
      "#e9ad0c",
      "#2a7bde",
      "#c061cb",
      "#33c7de",
      "#ffffff",
    ],
  },
  { id: "tango", label: msg("Tango"), colors: TANGO_TERMINAL_PALETTE },
  {
    id: "linux-console",
    label: msg("Linux console"),
    colors: [
      "#000000",
      "#aa0000",
      "#00aa00",
      "#aa5500",
      "#0000aa",
      "#aa00aa",
      "#00aaaa",
      "#aaaaaa",
      "#555555",
      "#ff5555",
      "#55ff55",
      "#ffff55",
      "#5555ff",
      "#ff55ff",
      "#55ffff",
      "#ffffff",
    ],
  },
  {
    id: "xterm",
    label: msg("XTerm"),
    colors: [
      "#000000",
      "#cd0000",
      "#00cd00",
      "#cdcd00",
      "#0000ee",
      "#cd00cd",
      "#00cdcd",
      "#e5e5e5",
      "#7f7f7f",
      "#ff0000",
      "#00ff00",
      "#ffff00",
      "#5c5cff",
      "#ff00ff",
      "#00ffff",
      "#ffffff",
    ],
  },
  {
    id: "rxvt",
    label: msg("Rxvt"),
    colors: [
      "#000000",
      "#cd0000",
      "#00cd00",
      "#cdcd00",
      "#0000cd",
      "#cd00cd",
      "#00cdcd",
      "#faebd7",
      "#404040",
      "#ff0000",
      "#00ff00",
      "#ffff00",
      "#0000ff",
      "#ff00ff",
      "#00ffff",
      "#ffffff",
    ],
  },
  {
    id: "solarized",
    label: msg("Solarized"),
    colors: [
      "#073642",
      "#dc322f",
      "#859900",
      "#b58900",
      "#268bd2",
      "#d33682",
      "#2aa198",
      "#eee8d5",
      "#002b36",
      "#cb4b16",
      "#586e75",
      "#657b83",
      "#839496",
      "#6c71c4",
      "#93a1a1",
      "#fdf6e3",
    ],
  },
] as const satisfies ReadonlyArray<{ colors: TerminalPalette } & Record<string, unknown>>;

/** What a terminal draws with when no color set is chosen. */
export const DEFAULT_TERMINAL_PALETTES = {
  light: [
    "#000000",
    "#cd3131",
    "#107c10",
    "#949800",
    "#0451a5",
    "#bc05bc",
    "#0598bc",
    "#555555",
    "#666666",
    "#cd3131",
    "#14ce14",
    "#b5ba00",
    "#0451a5",
    "#bc05bc",
    "#0598bc",
    "#a5a5a5",
  ],
  dark: [
    "#000000",
    "#cd3131",
    "#0dbc79",
    "#e5e510",
    "#2472c8",
    "#bc3fbc",
    "#11a8cd",
    "#e5e5e5",
    "#666666",
    "#f14c4c",
    "#23d18b",
    "#f5f543",
    "#3b8eea",
    "#d670d6",
    "#29b8db",
    "#e5e5e5",
  ],
} as const satisfies Record<"light" | "dark", TerminalPalette>;

/** Whether chosen colors make a dark or a light terminal, whatever the app's theme is. */
export function terminalAppearance(colors: TerminalTextColors | null) {
  if (colors === null) return null;
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) =>
    Number.parseInt(colors.background.slice(start, start + 2), 16),
  );
  return red * 0.299 + green * 0.587 + blue * 0.114 < 128 ? "dark" : "light";
}

/** The id of the ready-made choice, `null` for the standard one, `own` for the user's own colors. */
export function terminalTextSchemeOf(colors: TerminalTextColors | null) {
  if (colors === null) return null;
  return (
    TERMINAL_TEXT_SCHEMES.find(
      (scheme) =>
        scheme.colors.foreground === colors.foreground &&
        scheme.colors.background === colors.background,
    )?.id ?? "own"
  );
}

export function terminalPaletteSchemeOf(palette: TerminalPalette | null) {
  if (palette === null) return null;
  return (
    TERMINAL_PALETTE_SCHEMES.find((scheme) =>
      scheme.colors.every((color, index) => color === palette[index]),
    )?.id ?? "own"
  );
}

export const TERMINAL_PALETTE_VARIABLE = "--terminal-palette";

/** Terminals read their colors from the document, so every one of them follows, in every window. */
export function applyTerminalColors(
  root: HTMLElement,
  text: TerminalTextColors | null,
  palette: TerminalPalette | null,
): void {
  const colors = {
    "--terminal-background": text?.background,
    "--terminal-foreground": text?.foreground,
    "--terminal-cursor": text?.foreground,
    "--terminal-selection-background": text && `${text.foreground}4d`,
    [TERMINAL_PALETTE_VARIABLE]: (
      palette ??
      (text && DEFAULT_TERMINAL_PALETTES[terminalAppearance(text) ?? "dark"])
    )?.join(" "),
  };
  for (const [variable, color] of Object.entries(colors)) {
    if (color) root.style.setProperty(variable, color);
    else root.style.removeProperty(variable);
  }
}
