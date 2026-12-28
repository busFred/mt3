import {
  DEFAULT_CODE_FONT_SIZE,
  DEFAULT_INTERFACE_FONT_SIZE,
  DEFAULT_PROMPT_FONT_SIZE,
  MAX_CHAT_FONT_SIZE,
  MAX_CODE_FONT_SIZE,
  MAX_INTERFACE_FONT_SIZE,
  MIN_CHAT_FONT_SIZE,
  MIN_CODE_FONT_SIZE,
  MIN_INTERFACE_FONT_SIZE,
  type ClientSettings,
  type LayoutMode,
} from "@t3tools/contracts/settings";

import { isMacPlatform } from "./lib/utils";

const DEFAULT_SANS_FONT_STACKS: Record<LayoutMode, string> = {
  native: '-apple-system, BlinkMacSystemFont, "Inter Variable", "Segoe UI", system-ui, sans-serif',
  vscode:
    '-apple-system, BlinkMacSystemFont, "Segoe WPC", "Segoe UI", Selawik, "Inter Variable", system-ui, sans-serif',
};
export const defaultSansFontStack = (layoutMode: LayoutMode): string =>
  DEFAULT_SANS_FONT_STACKS[layoutMode];

const SEGOE_FAMILIES = ["Segoe WPC", "Segoe UI"] as const;

/** Fonts of the Segoe kind have no medium weight, so index.css draws it as semibold. */
const lacksMediumWeight = (sans: string, layoutMode: LayoutMode): boolean =>
  layoutMode === "vscode" &&
  (sans.trim() === ""
    ? !isMacPlatform(navigator.platform)
    : /^\s*["']?(segoe|selawik)/i.test(sans));

/**
 * Loads the stand-in for Segoe UI where that is missing, so the first page is laid out in it. The
 * browser would load it by itself, but only once text is drawn in another font.
 */
export async function loadStandInFont(sans: string, layoutMode: LayoutMode): Promise<boolean> {
  if (sans.trim() !== "" || layoutMode !== "vscode" || isMacPlatform(navigator.platform))
    return false;
  if (SEGOE_FAMILIES.some(isFontFamilyAvailable)) return false;
  await Promise.allSettled(
    [400, 600, 700].map((weight) => document.fonts.load(`${weight} 1em Selawik`)),
  );
  return true;
}

export type FontSizeSettings = Pick<
  ClientSettings,
  | "layoutMode"
  | "fontSizeInterface"
  | "fontSizeInterfaceChosen"
  | "fontSizePrompt"
  | "fontSizePromptChosen"
  | "fontSizeChat"
>;

/** VS Code draws its lists at 13 px, which is what small text has at 15. */
export const defaultFontSizes = (layoutMode: LayoutMode) =>
  layoutMode === "vscode"
    ? { interface: 15, prompt: 13 }
    : { interface: DEFAULT_INTERFACE_FONT_SIZE, prompt: DEFAULT_PROMPT_FONT_SIZE };

export const isInterfaceSizeChosen = (settings: FontSizeSettings): boolean =>
  settings.fontSizeInterfaceChosen === true ||
  settings.fontSizeInterface !== DEFAULT_INTERFACE_FONT_SIZE;
export const isPromptSizeChosen = (settings: FontSizeSettings): boolean =>
  settings.fontSizePromptChosen === true || settings.fontSizePrompt !== DEFAULT_PROMPT_FONT_SIZE;

export const interfaceFontSize = (settings: FontSizeSettings): number =>
  isInterfaceSizeChosen(settings)
    ? settings.fontSizeInterface
    : defaultFontSizes(settings.layoutMode).interface;
export const inheritedPromptFontSize = (settings: FontSizeSettings): number =>
  settings.fontSizeChat ?? defaultFontSizes(settings.layoutMode).prompt;
export const promptFontSize = (settings: FontSizeSettings): number =>
  isPromptSizeChosen(settings) ? settings.fontSizePrompt : inheritedPromptFontSize(settings);

/** Text of the size `text-sm`, which messages have, in an interface of this size. */
export const inheritedChatFontSize = (interfaceSize: number): number => interfaceSize * 0.875;

/** The bundled font of LaTeX, which pseudocode has until another is picked. */
export const PSEUDOCODE_FONT_FAMILY = "Latin Modern Roman";
/** Its letters are small: at this many times the chat's size they match those around them. */
export const pseudocodeFontScale = (family: string): number => (family.trim() === "" ? 1.2 : 1);

// Some engines map `ui-monospace` to a proportional font, so prefer concrete names.
export const DEFAULT_CODE_FONT_STACK =
  '"SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace';

export const TYPOGRAPHY_ADVANCED_STORAGE_KEY = "t3code:typography-advanced";

export function resolveTerminalFontPreference(input: {
  readonly advanced: boolean;
  readonly code: string;
  readonly terminal: string;
}): string {
  if (input.advanced) return input.terminal;
  return input.code;
}

export function resolveTerminalFontSizePreference(input: {
  readonly advanced: boolean;
  readonly code: number;
  readonly terminal: number;
}): number {
  if (input.advanced) return input.terminal;
  return input.code;
}

function quoteFontFamilyName(name: string): string {
  const bare = name.trim();
  if (bare.length === 0) return "";
  if (/^(['"]).*\1$/.test(bare)) return bare;
  if (/^[a-zA-Z][a-zA-Z0-9-]*$/.test(bare)) return bare;
  return `"${bare.replaceAll('"', "")}"`;
}

function cssFontFamilies(input: string): string | null {
  const families = input
    .split(",")
    .map(quoteFontFamilyName)
    .filter((name) => name.length > 0);
  return families.length > 0 ? families.join(", ") : null;
}

export function appearanceFontStack(custom: string, defaultStack: string): string {
  const families = cssFontFamilies(custom);
  return families === null ? defaultStack : `${families}, ${defaultStack}`;
}

export interface AppearanceFontPreferences {
  readonly sans: string;
  readonly code: string;
  readonly chat: string;
  readonly files: string;
  readonly composer: string;
  readonly sizeInterface: number;
  readonly sizePrompt: number;
  readonly sizeChat: number | null;
  readonly sizeCode: number;
  readonly sizeFiles: number | null;
  readonly smoothing: boolean;
  readonly separate: boolean;
  readonly layoutMode: LayoutMode;
}

/** Interface size sets the root; prompt and code use pixels to avoid double scaling. */
export function applyAppearanceFontVariables(
  root: HTMLElement,
  preferences: AppearanceFontPreferences,
): void {
  const defaultSans = defaultSansFontStack(preferences.layoutMode);
  root.toggleAttribute(
    "data-no-medium-weight",
    lacksMediumWeight(preferences.sans, preferences.layoutMode),
  );
  const chatFamilies = cssFontFamilies(preferences.chat);
  const families: ReadonlyArray<readonly [variable: string, custom: string, fallback: string]> = [
    ["--font-sans", preferences.sans, defaultSans],
    ["--font-mono", preferences.code, DEFAULT_CODE_FONT_STACK],
    ["--font-chat", preferences.chat, "var(--font-sans)"],
    ["--font-files", preferences.separate ? preferences.files : "", "var(--font-mono)"],
    // The box you type in goes with the chat until it has a font of its own.
    [
      "--font-composer",
      (preferences.separate && preferences.composer.trim()) || preferences.chat,
      "var(--font-sans)",
    ],
  ];
  for (const [variable, custom, fallback] of families) {
    const list = cssFontFamilies(custom);
    if (list === null) {
      root.style.removeProperty(variable);
    } else {
      root.style.setProperty(variable, `${list}, ${fallback}`);
    }
  }

  const sans = appearanceFontStack(preferences.sans, defaultSans);
  for (const [variable, stack] of [
    ["--list-marker-sans", sans],
    ["--list-marker-chat", chatFamilies === null ? null : `${chatFamilies}, ${sans}`],
  ] as const) {
    const markerWidth = stack === null ? null : probeWidth(stack, LIST_MARKER_PROBE_TEXT);
    if (markerWidth === null) {
      root.style.removeProperty(variable);
    } else {
      root.style.setProperty(variable, `${(markerWidth / PROBE_FONT_SIZE).toFixed(3)}em`);
    }
  }

  const sizeInterface = clampInterfaceFontSize(preferences.sizeInterface);
  root.style.fontSize = `${sizeInterface}px`;
  const inheritedChat = inheritedChatFontSize(sizeInterface);
  const chat =
    preferences.sizeChat === null
      ? null
      : clampFontSize(preferences.sizeChat, MIN_CHAT_FONT_SIZE, MAX_CHAT_FONT_SIZE, inheritedChat);
  if (chat === null) {
    root.style.removeProperty("--chat-text-scale");
  } else {
    root.style.setProperty("--chat-text-scale", (chat / inheritedChat).toFixed(4));
  }
  root.style.setProperty(
    "--font-size-prompt",
    preferences.separate
      ? `${clampPromptFontSize(preferences.sizePrompt)}px`
      : chat === null
        ? "var(--text-sm)"
        : `${chat}px`,
  );
  const code = clampCodeFontSize(preferences.sizeCode);
  root.style.setProperty("--font-size-code", `${code}px`);
  const files = preferences.separate ? preferences.sizeFiles : null;
  root.style.setProperty(
    "--diffs-font-size",
    `${files === null ? code : clampCodeFontSize(files)}px`,
  );

  if (preferences.smoothing) {
    root.style.setProperty("-webkit-font-smoothing", "antialiased");
  } else {
    root.style.removeProperty("-webkit-font-smoothing");
  }
}

function clampFontSize(value: number, minimum: number, maximum: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.round(value)));
}

function clampInterfaceFontSize(value: number): number {
  return clampFontSize(
    value,
    MIN_INTERFACE_FONT_SIZE,
    MAX_INTERFACE_FONT_SIZE,
    DEFAULT_INTERFACE_FONT_SIZE,
  );
}

/** Within the chat's limits, which are wider: without a size of its own it has the chat's. */
function clampPromptFontSize(value: number): number {
  return clampFontSize(value, MIN_CHAT_FONT_SIZE, MAX_CHAT_FONT_SIZE, DEFAULT_PROMPT_FONT_SIZE);
}

function clampCodeFontSize(value: number): number {
  return clampFontSize(value, MIN_CODE_FONT_SIZE, MAX_CODE_FONT_SIZE, DEFAULT_CODE_FONT_SIZE);
}

const FONT_PROBE_TEXT = "mmmmmmmmMMWli1O0@# fjord";
// The widest single-digit `ol` marker; CSS can't measure it to size the list gutter.
const LIST_MARKER_PROBE_TEXT = "0. ";
const PROBE_FONT_SIZE = 16;
let fontProbeContext: CanvasRenderingContext2D | null | undefined;

function probeWidth(fontList: string, text = FONT_PROBE_TEXT): number | null {
  if (fontProbeContext === undefined) {
    fontProbeContext = document.createElement("canvas").getContext("2d");
  }
  if (fontProbeContext === null) return null;
  fontProbeContext.font = `${PROBE_FONT_SIZE}px ${fontList}`;
  return fontProbeContext.measureText(text).width;
}

/** Probes canvas metrics because document.fonts.check() accepts uninstalled families. */
export function isFontFamilyAvailable(family: string): boolean {
  const families = cssFontFamilies(family);
  if (families === null) return false;
  if (/^(system-ui|sans-serif|serif|monospace|ui-monospace)$/i.test(families)) return true;
  try {
    for (const generic of ["monospace", "serif", "sans-serif"]) {
      const baseline = probeWidth(generic);
      const candidate = probeWidth(`${families}, ${generic}`);
      if (baseline === null || candidate === null) return false;
      if (candidate !== baseline) return true;
    }
    return false;
  } catch {
    return false;
  }
}

const MONOSPACE_PROBE_VARIANTS = ["normal 400", "normal 700", "italic 400", "italic 700"] as const;
const MONOSPACE_PROBE_GLYPHS = ["i", "M", "W", "0", "@", "#", ".", " "] as const;
const MONOSPACE_ADVANCE_TOLERANCE = 0.01;

function areFontAdvancesMonospace(advances: readonly number[]): boolean {
  const reference = advances[0];
  if (
    reference === undefined ||
    reference <= 0 ||
    advances.some((advance) => !Number.isFinite(advance) || advance <= 0)
  ) {
    return true;
  }
  return advances.every((advance) => Math.abs(advance - reference) < MONOSPACE_ADVANCE_TOLERANCE);
}

export function isMonospaceFamily(family: string): boolean {
  const families = cssFontFamilies(family);
  if (families === null) return true;
  try {
    if (fontProbeContext === undefined) {
      fontProbeContext = document.createElement("canvas").getContext("2d");
    }
    if (fontProbeContext === null) return true;
    const context = fontProbeContext;
    for (const variant of MONOSPACE_PROBE_VARIANTS) {
      context.font = `${variant} 32px ${families}, monospace`;
      const advances = MONOSPACE_PROBE_GLYPHS.map((glyph) => context.measureText(glyph).width);
      if (!areFontAdvancesMonospace(advances)) return false;
    }
    return true;
  } catch {
    return true;
  }
}

const SANS_GENERIC_CANDIDATES = [
  "Segoe UI",
  "Roboto",
  "Noto Sans",
  "Ubuntu",
  "Cantarell",
  "DejaVu Sans",
  "Liberation Sans",
  "Helvetica Neue",
  "Arial",
] as const;
const MONO_GENERIC_CANDIDATES = [
  "Menlo",
  "Consolas",
  "Cascadia Mono",
  "DejaVu Sans Mono",
  "Ubuntu Mono",
  "Liberation Mono",
  "Noto Sans Mono",
  "Roboto Mono",
  "Monaco",
  "Courier New",
] as const;

const GENERIC_PROBE_TEXT = "RagIl10O@ fjord quiz";

// Canvas generic-family mappings can differ from CSS, so measure the DOM.
function measureDomProbeWidth(fontFamily: string): number | null {
  try {
    const body = document.body;
    if (!body) return null;
    const span = document.createElement("span");
    span.style.cssText =
      "position:absolute;left:-9999px;top:0;visibility:hidden;white-space:pre;font-size:100px;";
    span.style.fontFamily = fontFamily;
    span.textContent = GENERIC_PROBE_TEXT;
    body.appendChild(span);
    const width = span.getBoundingClientRect().width;
    span.remove();
    return width > 0 ? width : null;
  } catch {
    return null;
  }
}

function widthsMatch(left: number, right: number): boolean {
  return Math.abs(left - right) < 0.01;
}

function resolveGenericFamilyLabel(generic: string): string | null {
  const lower = generic.toLowerCase();
  if (lower === "serif") return null;
  const monoLike = lower === "ui-monospace" || lower === "monospace";
  const genericWidth = measureDomProbeWidth(generic);
  if (genericWidth === null) return null;
  for (const candidate of monoLike ? MONO_GENERIC_CANDIDATES : SANS_GENERIC_CANDIDATES) {
    if (!isFontFamilyAvailable(candidate)) continue;
    const candidateWidth = measureDomProbeWidth(`"${candidate}"`);
    if (candidateWidth !== null && widthsMatch(genericWidth, candidateWidth)) {
      return candidate;
    }
  }
  // Unnameable Apple faces need -apple-system metrics to distinguish the UI face from SF Mono.
  if (/mac|iphone|ipad|ipod/i.test(navigator.platform)) {
    const systemWidth = measureDomProbeWidth("-apple-system");
    if (systemWidth !== null && widthsMatch(genericWidth, systemWidth)) return "SF Pro";
    return monoLike ? "SF Mono" : "SF Pro";
  }
  return null;
}

// Synthetic Apple labels are not necessarily available as named CSS families.
export function displayFontFamily(family: string): string {
  const label = family
    .trim()
    .replace(/^(['"])(.*)\1$/, "$2")
    .trim()
    .toLowerCase();
  if (label === "sf pro") return appearanceFontStack(family, defaultSansFontStack("native"));
  if (label === "sf mono") return DEFAULT_CODE_FONT_STACK;
  return cssFontFamilies(family) ?? "";
}

export function resolveDefaultFamilyLabel(stack: string): string | null {
  for (const raw of stack.split(",")) {
    const family = raw.trim().replace(/^(['"])(.*)\1$/, "$2");
    if (family.length === 0) continue;
    if (
      /^(system-ui|sans-serif|serif|monospace|ui-monospace|-apple-system|BlinkMacSystemFont)$/i.test(
        family,
      )
    ) {
      const resolved = resolveGenericFamilyLabel(family);
      if (resolved !== null) return resolved;
      continue;
    }
    if (isFontFamilyAvailable(family)) return family;
  }
  return null;
}

export interface InstalledFontFamiliesResult {
  readonly families: readonly string[];
  readonly status: "granted" | "denied" | "unsupported";
}

let installedFamiliesCache: InstalledFontFamiliesResult | null = null;

/** Call from a user gesture; the first call prompts for local-fonts permission. */
export async function queryInstalledFontFamilies(): Promise<InstalledFontFamiliesResult> {
  if (installedFamiliesCache !== null) return installedFamiliesCache;
  const query = (
    window as Window & {
      queryLocalFonts?: () => Promise<ReadonlyArray<{ readonly family: string }>>;
    }
  ).queryLocalFonts;
  if (typeof query !== "function") {
    installedFamiliesCache = { families: [], status: "unsupported" };
    return installedFamiliesCache;
  }
  try {
    const fonts = await query.call(window);
    const families = [...new Set(fonts.map((font) => font.family))]
      // Dot-prefixed macOS UI faces often refuse to render in web content.
      .filter((family) => !family.startsWith("."))
      .sort((left, right) => left.localeCompare(right));
    // Denied access can return an empty list instead of throwing.
    if (families.length === 0) return { families: [], status: "denied" };
    installedFamiliesCache = { families, status: "granted" };
    return installedFamiliesCache;
  } catch {
    return { families: [], status: "denied" };
  }
}
