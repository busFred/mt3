import { msg } from "gt-react";

import type { SettingsGroupDefinition } from "./types";

export const LOOK_GROUP = {
  id: "look",
  name: msg("Look"),
  pages: [
    {
      id: "look-theme",
      name: msg("Theme"),
      sections: [
        {
          id: "theme-colors",
          name: msg("Colors"),
          settings: [
            {
              id: "color-scheme",
              name: msg("Light or dark"),
              help: msg("Follow the system, or always use one."),
              differs: "computer",
            },
            { id: "theme", name: msg("Theme"), help: msg("Colors for the whole app.") },
            {
              id: "diff-color-scheme",
              name: msg("Diff colors"),
              help: msg("Colors for added and removed lines."),
              differs: "computer",
            },
            {
              id: "setting-appearance-contrast",
              name: msg("Contrast"),
              help: msg("How much text and borders stand out."),
              differs: "computer",
            },
            {
              id: "setting-glass-opacity",
              name: msg("Glass opacity"),
              help: msg("Higher makes menus and dialogs more solid."),
              differs: "computer",
            },
          ],
        },
        {
          id: "theme-movement",
          name: msg("Movement"),
          settings: [
            {
              id: "panel-animations",
              name: msg("Panel animations"),
              help: msg("How fast panels open and close."),
              differs: "computer",
            },
          ],
        },
        {
          id: "theme-machines",
          name: msg("Machines"),
          settings: [
            {
              id: "environment-identification",
              name: msg("Mark each machine"),
              help: msg("Artwork on the send button."),
              differs: "computer",
            },
          ],
        },
      ],
    },
    {
      id: "look-text",
      name: msg("Text"),
      sections: [
        {
          id: "text-fonts",
          name: msg("Fonts"),
          settings: [
            {
              id: "interface-font",
              name: msg("Interface"),
              help: msg("Menus, lists and buttons."),
              differs: "computer",
            },
            {
              id: "chat-font",
              name: msg("Chat"),
              help: msg("Messages, questions and the box you type in."),
              differs: "computer",
            },
            {
              id: "separate-fonts",
              name: msg("Separate fonts for each part"),
              help: msg("Pick the prompt, code, file and terminal fonts one by one."),
              differs: "computer",
            },
            {
              id: "prompt-font",
              name: msg("Prompt"),
              help: msg("The box you type in."),
              differs: "computer",
              indent: true,
            },
            {
              id: "code-font",
              name: msg("Code"),
              help: msg("Code in messages. Without separate fonts also files and the terminal."),
              differs: "computer",
              indent: true,
            },
            {
              id: "files-font",
              name: msg("Files and changes"),
              help: msg("Open files and diffs."),
              differs: "computer",
              indent: true,
            },
            {
              id: "terminal-font",
              name: msg("Terminal"),
              help: msg("Terminal text."),
              differs: "computer",
              indent: true,
            },
            {
              id: "pseudocode-font",
              name: msg("Pseudocode"),
              help: msg("LaTeX algorithms, when Pseudocode is on under Chat."),
              differs: "computer",
              keywords: [msg("latin modern latex algorithm font size")],
            },
          ],
        },
        {
          id: "text-display",
          name: msg("Display"),
          settings: [
            {
              id: "word-wrap",
              name: msg("Wrap long lines"),
              help: msg("In code blocks, diffs and file previews."),
              differs: "computer",
            },
            {
              id: "time-format",
              name: msg("Time format"),
              help: msg("System follows your computer's clock setting."),
              differs: "computer",
            },
            {
              id: "date-format",
              name: msg("Date format"),
              help: msg("System follows your computer's region."),
              differs: "computer",
              keywords: [msg("day month year order iso calendar")],
            },
            {
              id: "font-smoothing",
              name: msg("Font smoothing"),
              help: msg("Makes text look a little thinner."),
              differs: "computer",
              only: "mac",
            },
          ],
        },
      ],
    },
    {
      id: "look-session-list",
      name: msg("Session list"),
      sections: [
        {
          id: "session-list-projects",
          name: msg("Projects"),
          settings: [
            {
              id: "project-grouping",
              name: msg("Combine the same project"),
              help: msg("Shows matching repositories from different machines as one project."),
              differs: "computer",
            },
            {
              id: "project-order",
              name: msg("Project order"),
              help: msg("The order of projects in the list."),
              differs: "computer",
            },
            {
              id: "project-color",
              name: msg("Project color"),
              help: msg("Each project gets a color no other project has, until all 17 are used."),
              differs: "computer",
            },
          ],
        },
        {
          id: "session-list-workspaces",
          name: msg("Workspaces"),
          settings: [
            {
              id: "workspaces-shown",
              name: msg("Show workspaces"),
              help: msg(
                "Without the list, make one with a right-click on a session. Off closes their windows and keeps the workspaces.",
              ),
              differs: "computer",
              only: "desktop",
            },
          ],
        },
        {
          id: "session-list-sessions",
          name: msg("Sessions"),
          settings: [
            {
              id: "working-shelf",
              name: msg("Working section"),
              help: msg("Folds running sessions into their own section."),
              differs: "computer",
            },
            {
              id: "session-shelves-place",
              name: msg("Snoozed, settled and archived"),
              help: msg("Where the list keeps sessions you put away."),
              differs: "computer",
              keywords: [msg("Archive")],
            },
            {
              id: "long-wait",
              name: msg("Red when a session waits too long"),
              help: msg(
                "Its row and its tab turn from yellow to red, lighter once you have opened it. Right-click a session to give it a limit of its own.",
              ),
              differs: "computer",
              keywords: [msg("Needs attention"), msg("Yellow")],
            },
            {
              id: "long-wait-minutes",
              name: msg("Turns red after"),
              differs: "computer",
              indent: true,
            },
          ],
        },
        {
          id: "session-list-buttons",
          name: msg("Buttons at the bottom"),
          settings: [
            {
              id: "navigation-entries",
              name: msg("Small buttons under the list"),
              help: msg("Which ones show, and in the VS Code-like layout also their order."),
            },
          ],
        },
      ],
    },
    {
      id: "look-chat",
      name: msg("Chat"),
      sections: [
        {
          id: "chat-columns-section",
          name: msg("Columns"),
          settings: [
            {
              id: "chat-columns",
              name: msg("Columns"),
              help: msg("How many columns a wide chat splits into."),
              differs: "computer",
            },
            {
              id: "chat-columns-fill",
              name: msg("Fewer columns while a chat is short"),
              help: msg("A column is added each time the text fills the ones before it."),
              differs: "computer",
              indent: true,
            },
            {
              id: "chat-width",
              name: msg("Line width"),
              help: msg("Empty the field to go back to the standard width."),
              differs: "computer",
            },
            {
              id: "chat-columns-narrow",
              name: msg("When there isn't enough room"),
              help: msg(
                "For example when you make the window smaller. With several columns, a line is never shorter than 40 characters.",
              ),
              differs: "computer",
            },
            {
              id: "chat-columns-min-width",
              name: msg("Shortest line"),
              help: msg("A line shorter than this counts as not enough room."),
              differs: "computer",
              indent: true,
            },
            {
              id: "chat-columns-button",
              name: msg("The columns button changes"),
              help: msg("The button under the message box."),
              differs: "computer",
            },
          ],
        },
        {
          id: "chat-web-pages",
          name: msg("Web pages in chat"),
          settings: [
            {
              id: "html-preview-width",
              name: msg("Web page preview width"),
              help: msg("Lets previews grow wider than the messages."),
              differs: "computer",
            },
          ],
        },
        {
          id: "chat-messages",
          name: msg("Messages"),
          settings: [
            {
              id: "tool-call-visibility",
              name: msg("Agent activity"),
              help: msg(
                "Commands, edits and searches in the chat. Questions and errors always show.",
              ),
              differs: "computer",
            },
            {
              id: "while-working",
              name: msg("While an agent works"),
              help: msg(
                "What the chat shows of the work before it is done. A click on Working for opens all of it.",
              ),
              differs: "computer",
              keywords: [
                msg("fold collapse running steps progress worked newest message one line"),
              ],
            },
            {
              id: "open-threads-at-last-user-message",
              name: msg("Open at your last message"),
              help: msg("Shows your last message on top instead of jumping to the end."),
              differs: "computer",
            },
            {
              id: "justified-text",
              name: msg("Justified text"),
              help: msg(
                "Longer text has even edges on both sides, as in a book. Long words may be divided.",
              ),
              differs: "computer",
              keywords: [msg("justify block alignment hyphen hyphenation")],
            },
            {
              id: "math-rendering",
              name: msg("Show math"),
              help: msg("Displays formulas instead of their source text."),
              differs: "computer",
            },
            {
              id: "pseudocode",
              name: msg("Pseudocode"),
              help: msg(
                "Displays LaTeX algorithms as in a paper, and tells agents they can use them.",
              ),
              differs: "machine",
              keywords: [msg("latex algorithm algorithm2e algorithmic algpseudocode")],
            },
            {
              id: "figures-and-updates",
              name: msg("Figures and updates"),
              help: msg(
                "Agents hand over numbers and the app draws them. Under each session, Updates holds a page for each topic it works on.",
              ),
              differs: "machine",
              keywords: [msg("chart graph plot bars lines report status page")],
            },
            {
              id: "update-page-click",
              name: msg("Files, changes, pages and side chats open"),
              help: msg("The arrow above them, or dragging, moves one to the other place."),
              differs: "computer",
              keywords: [
                msg(
                  "clicking updates report status page side chat session column tab diff picture pdf browser",
                ),
              ],
            },
            {
              id: "unused-half-shade",
              name: msg("Darken the half you are not using, beside a side chat"),
              help: msg("An update page beside a chat darkens nothing."),
              differs: "computer",
              keywords: [msg("dim gray grey overlay mask shade side chat")],
            },
          ],
        },
        {
          id: "chat-message-box",
          name: msg("Message box"),
          settings: [
            {
              id: "effort-display",
              name: msg("Effort"),
              help: msg("Shows the reasoning effort as a name or as bars."),
              differs: "computer",
            },
          ],
        },
        {
          id: "chat-screen-reader",
          name: msg("Screen reader"),
          settings: [
            {
              id: "screen-reader-announcements",
              name: msg("Read out"),
              help: msg("What a screen reader hears from the open session."),
              differs: "computer",
            },
            {
              id: "screen-reader-window-title",
              name: msg("Status in the window title"),
              help: msg("Puts the session's status first in the title."),
              differs: "computer",
            },
          ],
        },
      ],
    },
    {
      id: "look-files",
      name: msg("Files and diffs"),
      sections: [
        {
          id: "files-diffs",
          name: msg("Diffs"),
          settings: [
            {
              id: "diff-layout",
              name: msg("Layout"),
              help: msg("Changes stacked or side by side."),
              differs: "computer",
            },
            {
              id: "default-diff-file-state",
              name: msg("Files start"),
              help: msg("How files look when you open a diff."),
              differs: "computer",
            },
            {
              id: "hide-whitespace-changes",
              name: msg("Hide whitespace changes"),
              help: msg("Ignores edits that only change spaces."),
              differs: "computer",
            },
          ],
        },
        {
          id: "files-opening",
          name: msg("Opening"),
          settings: [
            {
              id: "pull-request-links-open-in-app",
              name: msg("Open pull requests here"),
              help: msg("Off opens them on the Git website."),
              differs: "computer",
            },
            {
              id: "proactive-panels",
              name: msg("Open panels automatically"),
              help: msg("Shows subagents, pull requests or changes when they matter."),
              differs: "computer",
            },
          ],
        },
      ],
    },
    {
      id: "look-terminal",
      name: msg("Terminal"),
      sections: [
        {
          id: "terminal-colors",
          name: msg("Colors"),
          settings: [
            {
              id: "terminal-text-colors",
              name: msg("Text and background"),
              help: msg("Click a color to change it."),
              differs: "computer",
            },
            {
              id: "terminal-palette",
              name: msg("Color set"),
              help: msg("For red, green and so on. Below are the bright ones."),
              differs: "computer",
            },
          ],
        },
      ],
    },
  ],
} as const satisfies SettingsGroupDefinition;
