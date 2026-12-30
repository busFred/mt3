import * as Schema from "effect/Schema";
import { useEffect } from "react";
import { create } from "zustand";

import {
  getLocalStorageItem,
  removeLocalStorageItem,
  setLocalStorageItem,
} from "~/hooks/useLocalStorage";
import { useWorkspaceWindow } from "~/workspaces/windows";

const PREFIX = "t3code:sidebar:open-sessions:v1";
const DAY_MS = 24 * 60 * 60 * 1000;
/** A session that no list showed for this long is most likely gone. */
const KEEP_MS = 90 * DAY_MS;
const MAX_SESSIONS = 1000;

const SessionChoice = Schema.Struct({
  open: Schema.Boolean,
  /** Only the groups the user opened or closed, by group id. */
  groups: Schema.Record(Schema.String, Schema.Boolean),
  seenAt: Schema.Finite,
});
type Choice = Omit<typeof SessionChoice.Type, "seenAt">;
const SavedChoices = Schema.Record(Schema.String, SessionChoice);
type Choices = typeof SavedChoices.Type;

const NO_GROUPS: Readonly<Record<string, boolean>> = {};
const NO_CHOICES: Choices = {};

/** The main window and each workspace keep their own. */
const storageKey = (window: string | null) => (window === null ? PREFIX : `${PREFIX}:${window}`);

function readChoices(key: string): Choices {
  try {
    return getLocalStorageItem(key, SavedChoices) ?? NO_CHOICES;
  } catch (error) {
    console.error("Could not read which sessions are open.", error);
    return NO_CHOICES;
  }
}

/** The choices of every window of the app, read from storage once. */
export function createOpenSessions() {
  /** What changed since the start; until then a window's choices are the ones that were saved. */
  const useChoices = create<Readonly<Record<string, Choices>>>(() => ({}));
  const saved = new Map<string, Choices>();
  const choicesIn = (all: Readonly<Record<string, Choices>>, window: string | null): Choices => {
    const key = storageKey(window);
    const changed = all[key];
    if (changed !== undefined) return changed;
    const choices = saved.get(key) ?? readChoices(key);
    saved.set(key, choices);
    return choices;
  };
  const read = (window: string | null, sessionKey: string) =>
    choicesIn(useChoices.getState(), window)[sessionKey];

  const write = (window: string | null, changed: ReadonlyMap<string, Choice>) => {
    const key = storageKey(window);
    const now = Date.now();
    const withNext = (before: Choices): Choices => {
      const next = { ...before };
      for (const [sessionKey, choice] of changed) {
        // Closed is how every session starts.
        if (!choice.open && Object.keys(choice.groups).length === 0) delete next[sessionKey];
        else next[sessionKey] = { ...choice, seenAt: now };
      }
      return next;
    };
    useChoices.setState((all) => ({ [key]: withNext(choicesIn(all, window)) }));
    // Another browser tab can have saved since this one read.
    const next = Object.fromEntries(
      Object.entries(withNext(readChoices(key)))
        .filter(([, { seenAt }]) => now - seenAt < KEEP_MS)
        .toSorted(([, a], [, b]) => b.seenAt - a.seenAt)
        .slice(0, MAX_SESSIONS),
    );
    try {
      if (Object.keys(next).length === 0) removeLocalStorageItem(key);
      else setLocalStorageItem(key, next, SavedChoices);
    } catch (error) {
      // The choice still holds until the app closes.
      console.error("Could not save which sessions are open.", error);
    }
  };

  return {
    useChoice: (window: string | null, sessionKey: string) =>
      useChoices((all) => choicesIn(all, window)[sessionKey]),
    read,
    setOpen: (window: string | null, sessionKey: string, open: boolean) =>
      write(
        window,
        new Map([[sessionKey, { open, groups: read(window, sessionKey)?.groups ?? NO_GROUPS }]]),
      ),
    /** Closes all of these in one write. What was open inside each is kept. */
    closeAll: (window: string | null, sessionKeys: Iterable<string>) => {
      const closed = new Map<string, Choice>();
      for (const sessionKey of sessionKeys) {
        const choice = read(window, sessionKey);
        if (choice?.open) closed.set(sessionKey, { open: false, groups: choice.groups });
      }
      if (closed.size > 0) write(window, closed);
    },
    /** Opens all of these in one write, with what was open inside each. */
    openAll: (window: string | null, sessionKeys: Iterable<string>) => {
      const opened = new Map<string, Choice>();
      for (const sessionKey of sessionKeys) {
        const choice = read(window, sessionKey);
        if (!choice?.open)
          opened.set(sessionKey, { open: true, groups: choice?.groups ?? NO_GROUPS });
      }
      if (opened.size > 0) write(window, opened);
    },
    useSomeOpen: (window: string | null, sessionKeys: readonly string[]) =>
      useChoices((all) => {
        const choices = choicesIn(all, window);
        return sessionKeys.some((sessionKey) => choices[sessionKey]?.open === true);
      }),
    setGroupOpen: (window: string | null, sessionKey: string, group: string, open: boolean) => {
      const before = read(window, sessionKey);
      write(
        window,
        new Map([
          [
            sessionKey,
            { open: before?.open === true, groups: { ...before?.groups, [group]: open } },
          ],
        ]),
      );
    },
    /** A list shows the session, so its choice is not one of a session that is gone. */
    noteShown: (window: string | null, sessionKey: string) => {
      const choice = read(window, sessionKey);
      if (choice !== undefined && Date.now() - choice.seenAt > DAY_MS) {
        write(window, new Map([[sessionKey, choice]]));
      }
    },
  };
}

const openSessions = createOpenSessions();

/** Whether the user opened a session in this window's list. Every session starts closed. */
export const useSessionOpen = (sessionKey: string): boolean =>
  openSessions.useChoice(useWorkspaceWindow(), sessionKey)?.open === true;

export const useSomeSessionOpen = (sessionKeys: readonly string[]): boolean =>
  openSessions.useSomeOpen(useWorkspaceWindow(), sessionKeys);

export const closeSessions = openSessions.closeAll;
export const openSessionRows = openSessions.openAll;

/** What the user opened and closed of a session in this window's list, and how to change it. */
export function useSessionChoice(sessionKey: string) {
  const window = useWorkspaceWindow();
  const choice = openSessions.useChoice(window, sessionKey);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells storage that the session still exists, so its choice is not dropped as an old one
  useEffect(() => openSessions.noteShown(window, sessionKey), [window, sessionKey]);
  return {
    open: choice?.open === true,
    groups: choice?.groups ?? NO_GROUPS,
    setOpen: (open: boolean) => openSessions.setOpen(window, sessionKey, open),
    setGroupOpen: (group: string, open: boolean) =>
      openSessions.setGroupOpen(window, sessionKey, group, open),
  };
}
