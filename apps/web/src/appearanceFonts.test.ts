import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it } from "vite-plus/test";

import { interfaceFontSize, promptFontSize } from "./appearanceFonts";

const sizes = (settings: Partial<typeof DEFAULT_CLIENT_SETTINGS>) => {
  const all = { ...DEFAULT_CLIENT_SETTINGS, ...settings };
  return [interfaceFontSize(all), promptFontSize(all)];
};

it("takes the layout's font sizes until someone chooses one, also the other layout's", () => {
  expect(sizes({})).toEqual([16, 14]);
  expect(sizes({ layoutMode: "vscode" })).toEqual([15, 13]);
  expect(sizes({ layoutMode: "vscode", fontSizeInterfaceChosen: false })).toEqual([15, 13]);
  expect(
    sizes({ layoutMode: "vscode", fontSizeInterfaceChosen: true, fontSizePromptChosen: true }),
  ).toEqual([16, 14]);
  // Chosen in a version that did not note it.
  expect(sizes({ layoutMode: "vscode", fontSizeInterface: 18, fontSizePrompt: 12 })).toEqual([
    18, 12,
  ]);
});

it("gives the message box the chat's size until it has its own", () => {
  expect(sizes({ layoutMode: "vscode", fontSizeChat: 17 })).toEqual([15, 17]);
  expect(sizes({ layoutMode: "vscode", fontSizeChat: 17, fontSizePrompt: 16 })).toEqual([15, 16]);
});
