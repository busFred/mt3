import { msg } from "gt-react";

import type { SettingsGroupDefinition } from "./types";

export const SESSIONS_GROUP = {
  id: "sessions",
  name: msg("Sessions"),
  pages: [
    {
      id: "sessions-new",
      name: msg("New sessions"),
      sections: [
        {
          id: "new-sessions-agent",
          name: msg("Agent"),
          settings: [
            {
              id: "default-model",
              name: msg("Default model"),
              help: msg("Used when you start a session without picking one."),
              differs: "project",
            },
            {
              id: "fallback-model",
              name: msg("Fallback model"),
              help: msg("Takes over when the default model is out of usage."),
              differs: "machine",
            },
            {
              id: "default-permissions",
              name: msg("Permissions"),
              help: msg("What agents may do without asking you."),
              differs: "project",
            },
          ],
        },
        {
          id: "new-sessions-folder",
          name: msg("Folder"),
          settings: [
            {
              id: "new-threads",
              name: msg("Start in"),
              help: msg("Where a new session works."),
              differs: "project",
            },
            {
              id: "start-from-origin",
              name: msg("Start from remote"),
              help: msg("Uses the latest pushed code, not your local copy."),
              differs: "project",
              indent: true,
            },
          ],
        },
        {
          id: "new-sessions-titles",
          name: msg("Titles and short texts"),
          settings: [
            {
              id: "text-generation-model",
              name: msg("Model for titles"),
              help: msg("Writes titles and other short texts."),
              differs: "project",
            },
            {
              id: "thread-title-instructions",
              name: msg("Title instructions"),
              help: msg("Tells the model how to name sessions."),
              differs: "project",
            },
          ],
        },
      ],
    },
    {
      id: "sessions-messages",
      name: msg("Sending messages"),
      sections: [
        {
          id: "messages-while-working",
          name: msg("While the agent works"),
          settings: [
            {
              id: "follow-up-behavior",
              name: msg("Your next message"),
              help: msg("Waits for its turn, or steers the running one."),
              differs: "computer",
            },
            {
              id: "batch-queued-agent-messages",
              name: msg("Combine waiting messages"),
              help: msg("Messages from other sessions become one turn. The next row is for yours."),
              differs: "computer",
            },
            {
              id: "join-queued-messages",
              name: msg("When the agent is ready"),
              help: msg(
                "Whether your waiting messages go out as one. “All as one” takes agents' messages along, also with the row above off.",
              ),
              differs: "computer",
            },
            {
              id: "hold-agent-messages",
              name: msg("Hold agents' ordinary messages"),
              help: msg("Otherwise only messages sent for later wait. Urgent ones never do."),
              differs: "machine",
            },
            {
              id: "later-message-hold",
              name: msg("Hold messages that can wait"),
              help: msg("Agents' reports to an idle session arrive together after this time."),
              differs: "machine",
            },
            {
              id: "subagent-result-hold",
              name: msg("Hold subagent results"),
              help: msg(
                "While other subagents still work, results wait this long to arrive together. 0 is off.",
              ),
              differs: "machine",
            },
          ],
        },
        {
          id: "messages-box",
          name: msg("Message box"),
          settings: [
            {
              id: "send-shortcut",
              name: msg("Send with"),
              help: msg(
                "What Enter does. With “if only one line”, several lines need Ctrl+Enter, or ⌘+Enter on a Mac.",
              ),
              differs: "computer",
            },
            {
              id: "composer-rich-text",
              name: msg("Format as you type"),
              help: msg("Shows bold, lists and code while you write."),
              differs: "computer",
            },
            {
              id: "composer-formatting-buttons",
              name: msg("Formatting buttons"),
              help: msg(
                "A row on top of the message box. Needs the VS Code-like layout and Format as you type.",
              ),
              differs: "computer",
            },
            {
              id: "composer-list-assist",
              name: msg("List assist"),
              help: msg("A new line in a list starts the next item."),
              differs: "computer",
            },
            {
              id: "composer-describe-pictures",
              name: msg("Describe new pictures"),
              help: msg("Adding a picture opens the box for its description."),
              differs: "computer",
            },
            {
              id: "composer-cut-takes-attachments",
              name: msg("Cut and delete take attachments along"),
              help: msg("Undo brings them back, and what you cut comes along when you paste."),
              differs: "computer",
            },
            {
              id: "composer-cut-takes-named-pictures",
              name: msg("Pictures named in the text"),
              help: msg("A picture goes when its label is cut or deleted."),
              differs: "computer",
              indent: true,
            },
            {
              id: "composer-cut-takes-unnamed-pictures",
              name: msg("Pictures without a label"),
              help: msg("They go when you select everything first, as with Ctrl+A."),
              differs: "computer",
              indent: true,
            },
            {
              id: "composer-cut-takes-files",
              name: msg("Files"),
              help: msg("Off, a file stays in the box until you delete it on its own."),
              differs: "computer",
              indent: true,
            },
            {
              id: "composer-cut-takes-videos",
              name: msg("Videos"),
              help: msg("Off, a video stays in the box until you delete it on its own."),
              differs: "computer",
              indent: true,
            },
            {
              id: "composer-cut-takes-links",
              name: msg("Links"),
              help: msg("Web addresses, sessions, machines and pull requests."),
              differs: "computer",
              indent: true,
            },
            {
              id: "skills-in-slash-menu",
              name: msg("Skills in the / menu"),
              help: msg("They always show when you type $."),
              differs: "computer",
            },
            {
              id: "stop-second-click",
              name: msg("Stop and remove need a second click"),
              help: msg(
                "The first click only asks, also on delete and clear. Needs the VS Code-like layout.",
              ),
              differs: "computer",
            },
            {
              id: "resize-image-attachments",
              name: msg("Shrink large images"),
              help: msg("Scales images to at most 2000 px."),
              differs: "computer",
            },
          ],
        },
        {
          id: "messages-answers",
          name: msg("Answers"),
          settings: [
            {
              id: "response-streaming",
              name: msg("Show answers"),
              help: msg("Bit by bit, or all at once."),
              differs: "project",
            },
            {
              id: "question-opens-as",
              name: msg("A new question opens as"),
              help: msg(
                "As one line it leaves the message box to your message; click the line to answer. A question never opens by itself while you write.",
              ),
              differs: "computer",
            },
            {
              id: "remind-unasked-questions",
              name: msg("Send agents back when they ask without a card"),
              help: msg("You are only told about questions on a card."),
              differs: "machine",
            },
            {
              id: "prompt-suggestions",
              name: msg("Suggest your next message"),
              help: msg("Each suggestion uses a little of your limits."),
              differs: "machine",
            },
          ],
        },
      ],
    },
    {
      id: "sessions-settle",
      name: msg("Settle and archive"),
      sections: [
        {
          id: "settle-automatically",
          name: msg("Settle automatically"),
          settings: [
            {
              id: "auto-settle-inactive-threads",
              name: msg("Quiet sessions"),
              help: msg("Settles sessions with no activity."),
              differs: "project",
            },
            {
              id: "days-before-auto-settle",
              name: msg("After"),
              help: msg("Any new activity brings a session back."),
              differs: "project",
              indent: true,
            },
            {
              id: "auto-settle-merged-threads",
              name: msg("When the pull request merges"),
              help: msg("Closed ones always settle."),
              differs: "project",
            },
            {
              id: "keep-threads-with-pull-requests",
              name: msg("Keep sessions with an open pull request"),
              help: msg("Don't settle them for being quiet."),
              differs: "project",
            },
          ],
        },
        {
          id: "settle-snooze",
          name: msg("Snooze"),
          settings: [
            {
              id: "snooze-options",
              name: msg("Snooze choices"),
              help: msg("The times offered in every snooze menu."),
              differs: "machine",
            },
          ],
        },
        {
          id: "settle-close-tab",
          name: msg("Close the tab after"),
          settings: [
            {
              id: "close-tab-on-settle",
              name: msg("Settling"),
              help: msg("Only when you settle it yourself. Undo brings the tab back."),
              differs: "computer",
            },
            {
              id: "close-tab-on-snooze",
              name: msg("Snoozing"),
              help: msg("Only when you snooze it yourself. Undo brings the tab back."),
              differs: "computer",
            },
            {
              id: "close-tab-on-archive",
              name: msg("Archiving"),
              help: msg("Off, the tab still shows the session, with a button to unarchive it."),
              differs: "computer",
            },
          ],
        },
        {
          id: "settle-ask-before",
          name: msg("Ask before"),
          settings: [
            { id: "unpin-confirmation", name: msg("Unpinning"), differs: "computer" },
            { id: "archive-confirmation", name: msg("Archiving"), differs: "computer" },
            {
              id: "delete-confirmation",
              name: msg("Deleting"),
              help: msg("Also deletes the chat history."),
              differs: "computer",
            },
            {
              id: "terminal-close-confirmation",
              name: msg("Closing a terminal"),
              help: msg("Stops what is running in it."),
              differs: "computer",
            },
          ],
        },
      ],
    },
    {
      id: "sessions-limits",
      name: msg("Limits and restarts"),
      sections: [
        {
          id: "limits-usage",
          name: msg("Usage limits"),
          settings: [
            {
              id: "auto-resume-limited-threads",
              name: msg("Resume after the reset"),
              help: msg("Continues sessions once your limit resets."),
              differs: "computer",
            },
            {
              id: "snooze-limited-threads",
              name: msg("Snooze until the reset"),
              help: msg("Hides limited sessions until then."),
              differs: "computer",
            },
            {
              id: "usage-limits-show-used",
              name: msg("Bars show"),
              help: msg("What a usage bar fills up with."),
              differs: "computer",
            },
          ],
        },
        {
          id: "limits-restarts",
          name: msg("Restarts"),
          settings: [
            {
              id: "continue-threads-after-server-update",
              name: msg("Continue after a restart"),
              help: msg("Resumes sessions after an update, crash or reboot."),
              differs: "project",
            },
          ],
        },
      ],
    },
    {
      id: "sessions-notifications",
      name: msg("Notifications"),
      sections: [
        {
          id: "notifications-needs-you",
          name: msg("When a session needs you"),
          settings: [
            {
              id: "notify-needs-you",
              name: msg("Show an alert"),
              differs: "computer",
              replaces: ["thread-notifications"],
            },
            { id: "notify-needs-you-sound", name: msg("Sound"), differs: "computer" },
            {
              id: "notify-needs-you-file",
              name: msg("My own file"),
              help: msg("MP3, WAV or OGG. Silence at the start and end is cut off."),
              indent: true,
              keywords: [msg("My own sound")],
            },
            {
              id: "notify-needs-you-volume",
              name: msg("Volume"),
              differs: "computer",
              indent: true,
            },
          ],
        },
        {
          id: "notifications-finished",
          name: msg("When a session finishes"),
          settings: [
            { id: "notify-finished", name: msg("Show an alert"), differs: "computer" },
            { id: "notify-finished-sound", name: msg("Sound"), differs: "computer" },
            {
              id: "notify-finished-file",
              name: msg("My own file"),
              help: msg("MP3, WAV or OGG. Silence at the start and end is cut off."),
              indent: true,
              keywords: [msg("My own sound")],
            },
            {
              id: "notify-finished-volume",
              name: msg("Volume"),
              differs: "computer",
              indent: true,
            },
          ],
        },
        {
          id: "notifications-sounds",
          name: msg("Sounds"),
          settings: [
            {
              id: "notify-even-loudness",
              name: msg("Make all sounds equally loud"),
              help: msg("Evens out files that are too loud or too quiet."),
              differs: "computer",
            },
          ],
        },
        {
          id: "notifications-in-app",
          name: msg("While you use the app"),
          settings: [
            {
              id: "in-app-notifications",
              name: msg("Show a short message inside T3 Code"),
              differs: "computer",
            },
          ],
        },
        {
          id: "notifications-machines",
          name: msg("Machines"),
          settings: [
            {
              id: "host-request-notifications",
              name: msg("A machine asks to join"),
              help: msg("For T3 Connect. Closing the message silences it for a day."),
              differs: "computer",
              only: "desktop",
            },
          ],
        },
      ],
    },
  ],
} as const satisfies SettingsGroupDefinition;
