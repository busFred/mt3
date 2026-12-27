import { msg } from "gt-react";

import type { SettingsGroupDefinition } from "./types";

export const KEYBOARD_GROUP = {
  id: "keyboard",
  name: msg("Keyboard"),
  pages: [
    {
      id: "keyboard",
      name: msg("Keyboard"),
      sections: [
        {
          id: "keyboard-shortcuts",
          name: msg("Shortcuts"),
          settings: [
            {
              id: "keybinding-preset",
              name: msg("Start from"),
              help: msg("Shortcuts you changed yourself stay as they are."),
              differs: "computer",
            },
            {
              id: "keybinding-profile-save",
              name: msg("Save as my profile"),
              help: msg("Keeps your changes, also on your other computers."),
            },
            {
              id: "title-bar-search",
              name: msg("Search button in the title bar"),
              help: msg(
                "In the VS Code layout. The shortcut opens the command palette without it.",
              ),
              differs: "computer",
              keywords: [msg("Command palette")],
            },
            {
              id: "keybindings",
              name: msg("All shortcuts"),
              help: msg("Search and change every shortcut."),
            },
          ],
        },
        {
          id: "keyboard-closing",
          name: msg("Closing"),
          settings: [
            {
              id: "quit-confirmation",
              name: msg("Quit shortcut"),
              help: msg("How Ctrl+Q closes the app."),
              differs: "computer",
              only: "desktop",
            },
            {
              id: "close-window-behavior",
              name: msg("Closing the main window"),
              differs: "computer",
              only: "desktop",
            },
          ],
        },
      ],
    },
  ],
} as const satisfies SettingsGroupDefinition;
