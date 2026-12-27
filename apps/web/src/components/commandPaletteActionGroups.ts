import { msg } from "gt-react";

import type { MessageResolver } from "../i18n/messages";
import type { CommandPaletteActionItem, CommandPaletteSubmenuItem } from "./CommandPalette.logic";

type PaletteItem = CommandPaletteActionItem | CommandPaletteSubmenuItem;
type GroupId = "new" | "thread" | "go-to" | "project" | "look" | "app";

const ACTION_GROUP_PREFIX = "actions:";

export const isActionGroup = (group: { readonly value: string }) =>
  group.value.startsWith(ACTION_GROUP_PREFIX);

// A command that is in no list still shows, at the end of the thread's or the app's group.
const VALUES: Record<GroupId, ReadonlyArray<string>> = {
  new: [
    "action:new-thread",
    "action:new-thread-in",
    "action:new-thread-without-project",
    "thread-action:new-thread-on-branch",
    "action:terminal",
    "action:new-project",
    "action:add-project",
    "action:add-project:wsl-folder",
  ],
  thread: [
    "find-current-thread",
    "find-in-browser-page",
    "action:save-draft",
    "action:send-at-a-time",
    "action:send-queued-all",
    "action:send-queued-mine",
    "action:send-queued-agents",
    "action:copy-thread-reference",
    "action:copy-thread-link",
    "action:copy-prompt-link",
    "action:copy-prompt-link-with-context",
    "action:link-pull-request",
    "action:open-thread-pull-requests",
    "action:open-thread-subagents",
    "action:share-thread-with-guest",
    "action:restart-agent-session",
  ],
  "go-to": [
    "action:open-file-picker",
    "action:search-project-contents",
    "action:pull-requests",
    "action:issues",
    "action:scheduled-tasks",
    "action:workflows",
    "action:usage",
    "action:limits-window",
    "action:wrapped",
    "action:archive",
    "action:settings",
  ],
  project: [
    "action:project-scripts",
    "action:port-forwards",
    "action:project-pin",
    "action:project-settings",
  ],
  look: [
    "action:change-theme",
    "action:change-appearance",
    "action:theme-editor",
    "action:toggle-boring-sidebar",
    "action:collapse-session-list",
  ],
  app: ["action:triage", "action:use-in-another-app", "action:custom-frontend"],
};
/** What ends a thread stands after everything else about it. */
const LAST = ["thread-action:archive", "thread-action:delete"];

const PLACES = new Map(
  (Object.keys(VALUES) as ReadonlyArray<GroupId>).flatMap((group) =>
    VALUES[group].map((value, index) => [value, { group, index }] as const),
  ),
);

function placeOf(value: string): { readonly group: GroupId; readonly index: number } {
  const known = PLACES.get(value);
  if (known) return known;
  if (value.startsWith("thread-action:")) {
    const last = LAST.indexOf(value);
    return { group: "thread", index: last === -1 ? 1000 : 2000 + last };
  }
  return { group: "app", index: 1000 };
}

/** The palette's commands by kind, in one fixed order; the first stays the first of all. */
export function buildActionGroups(items: ReadonlyArray<PaletteItem>, resolve: MessageResolver) {
  const placed = items.map((item) => ({ item, ...placeOf(item.value) }));
  const labels: Record<GroupId, string> = {
    new: resolve(msg({ context: "heading, commands that make something new" })`New`),
    thread: resolve(msg("This thread")),
    "go-to": resolve(msg("Go to")),
    project: resolve(msg("Project")),
    look: resolve(msg("Look")),
    app: "T3 Code",
  };
  return (Object.keys(labels) as ReadonlyArray<GroupId>).flatMap((group) => {
    const own = placed
      .filter((entry) => entry.group === group)
      .toSorted((left, right) => left.index - right.index)
      .map((entry) => entry.item);
    return own.length === 0
      ? []
      : [{ value: `${ACTION_GROUP_PREFIX}${group}`, label: labels[group], items: own }];
  });
}
