import type { TerminalPalette, TerminalTextColors } from "@t3tools/contracts/settings";
import { msg, useGT, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { TerminalFontPreview } from "~/components/settings/SettingsFontPreviews";
import { ThemeColorPicker } from "~/components/settings/ThemeColorPicker";
import { getClientSettings, useClientSettings } from "~/hooks/useSettings";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { themeColorToHex } from "~/themePalette";
import {
  applyTerminalColors,
  DEFAULT_TERMINAL_PALETTES,
  TERMINAL_PALETTE_SCHEMES,
  TERMINAL_TEXT_SCHEMES,
  terminalAppearance,
  terminalPaletteSchemeOf,
  terminalTextSchemeOf,
} from "~/terminalColors";

import { useSettingValue } from "../rows";
import { SelectControl } from "../ui/controls";
import { Page } from "../ui/Page";
import { Row } from "../ui/Row";
import { Section } from "../ui/Section";

const PALETTE_COLORS = [
  msg("Black"),
  msg("Red"),
  msg("Green"),
  msg("Yellow"),
  msg("Blue"),
  msg("Magenta"),
  msg("Cyan"),
  msg("White"),
  msg("Bright black"),
  msg("Bright red"),
  msg("Bright green"),
  msg("Bright yellow"),
  msg("Bright blue"),
  msg("Bright magenta"),
  msg("Bright cyan"),
  msg("Bright white"),
];

export default function LookTerminal() {
  return (
    <Page id="look-terminal">
      <Section id="terminal-colors">
        <TextColorsRow />
        <PaletteRow />
        <Preview />
      </Section>
    </Page>
  );
}

// "Your own" always stays in both lists: a select whose value leaves its list goes back to the
// value it started with, over the choice just made.

/** A color shows at once while it is picked, and is saved once, when the picker closes. */
function useColorDraft<Value>(save: (value: Value) => void, show: (value: Value) => void) {
  const [draft, setDraft] = useState<Value | null>(null);
  // Closing sends the last color of a drag and saves in one go, before the next render.
  const latest = useRef<Value | null>(null);
  const keep = (value: Value | null) => {
    latest.current = value;
    setDraft(value);
  };
  return {
    draft,
    change: (value: Value) => {
      keep(value);
      show(value);
    },
    pickerProps: {
      shape: "swatch" as const,
      onEditCancel: () => {
        keep(null);
        const { terminalTextColors, terminalPalette } = getClientSettings();
        applyTerminalColors(document.documentElement, terminalTextColors, terminalPalette);
      },
      onEditEnd: () => {
        if (latest.current === null) return;
        save(latest.current);
        keep(null);
      },
    },
  };
}

function TextColorsRow() {
  const gt = useGT();
  const m = useMessages();
  const { value, set } = useSettingValue("terminalTextColors");
  const palette = useClientSettings((settings) => settings.terminalPalette);
  const { draft, change, pickerProps } = useColorDraft(set, (colors: TerminalTextColors) =>
    applyTerminalColors(document.documentElement, colors, palette),
  );
  const scheme = terminalTextSchemeOf(draft ?? value);
  const shown = draft ?? value ?? themeTextColors();
  return (
    <Row
      id="terminal-text-colors"
      control={
        <div className="flex items-center gap-3">
          <div className="flex gap-1.25">
            <ThemeColorPicker
              {...pickerProps}
              label={gt`Text`}
              value={shown.foreground}
              onChange={(foreground) => change({ ...shown, foreground })}
            />
            <ThemeColorPicker
              {...pickerProps}
              label={gt`Background`}
              value={shown.background}
              onChange={(background) => change({ ...shown, background })}
            />
          </div>
          <SelectControl
            value={scheme ?? "theme"}
            options={[
              { value: "theme", label: gt`From the theme` },
              ...TERMINAL_TEXT_SCHEMES.map(({ id, label }) => ({ value: id, label: m(label) })),
              { value: "own", label: gt`Your own`, disabled: scheme !== "own" },
            ]}
            onChange={(id) => {
              if (id === "own") return;
              set(TERMINAL_TEXT_SCHEMES.find((option) => option.id === id)?.colors ?? null);
            }}
          />
        </div>
      }
    />
  );
}

/** What the theme gives a terminal now, as the plain colors the picker works with. */
function themeTextColors() {
  const canvas = document.createElement("canvas").getContext("2d");
  const read = (variable: string, fallback: string) => {
    if (!canvas) return fallback;
    canvas.fillStyle = fallback;
    canvas.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(variable).trim();
    return themeColorToHex(canvas.fillStyle)?.slice(0, 7) ?? fallback;
  };
  return {
    foreground: read("--terminal-foreground", "#000000"),
    background: read("--terminal-background", "#ffffff"),
  };
}

function PaletteRow() {
  const gt = useGT();
  const m = useMessages();
  const { value, set } = useSettingValue("terminalPalette");
  const textColors = useClientSettings((settings) => settings.terminalTextColors);
  const appearance = useRenderedAppearance();
  const { draft, change, pickerProps } = useColorDraft(set, (palette: TerminalPalette) =>
    applyTerminalColors(document.documentElement, textColors, palette),
  );
  const scheme = terminalPaletteSchemeOf(draft ?? value);
  const standard = DEFAULT_TERMINAL_PALETTES[terminalAppearance(textColors) ?? appearance];
  const shown = draft ?? value ?? standard;
  return (
    <Row
      id="terminal-palette"
      control={
        <div className="flex items-center gap-3">
          <div className="grid grid-cols-8 gap-1.25">
            {PALETTE_COLORS.map((label, index) => (
              <ThemeColorPicker
                key={m(label)}
                {...pickerProps}
                label={m(label)}
                value={shown[index] ?? "#000000"}
                onChange={(color) => change(shown.with(index, color))}
              />
            ))}
          </div>
          <SelectControl
            value={scheme ?? "standard"}
            options={[
              { value: "standard", label: gt`T3 Code` },
              ...TERMINAL_PALETTE_SCHEMES.map(({ id, label }) => ({ value: id, label: m(label) })),
              { value: "own", label: gt`Your own`, disabled: scheme !== "own" },
            ]}
            onChange={(id) => {
              if (id === "own") return;
              set(TERMINAL_PALETTE_SCHEMES.find((option) => option.id === id)?.colors ?? null);
            }}
          />
        </div>
      }
    />
  );
}

function Preview() {
  const family = useClientSettings((settings) => settings.fontFamilyTerminal);
  const size = useClientSettings((settings) => settings.fontSizeTerminal);
  return <TerminalFontPreview family={family} size={size} />;
}
