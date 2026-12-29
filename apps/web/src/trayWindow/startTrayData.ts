import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import type { TrayMark } from "@t3tools/contracts/ipc";
import { workspaceMark } from "@t3tools/shared/workspaces";
import * as Schema from "effect/Schema";

import { useChatPaneStore } from "../chatPaneStore";
import { resolveThreadLastVisitedAt } from "../components/Sidebar.logic";
import { listNeedsYou } from "../components/sidebar/needsYou.logic";
import { resolveSidebarStatusDot } from "../components/sidebar/SidebarStatusDot";
import { placeThreadsInSections } from "../components/sidebar/threadSections.logic";
import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { everywhereEntriesAtom } from "../settingsWindow/everywhere/copyAtoms";
import { environmentPresentations, environmentSummaries } from "../state/presentation";
import { environmentProjects } from "../state/projects";
import { environmentThreadShells } from "../state/threads";
import { useThreadPopoutStore } from "../threadPopoutStore";
import { useUiStateStore } from "../uiStateStore";
import {
  areWorkspacesLoaded,
  areWorkspacesOff,
  readWorkspaces,
  subscribeWorkspaces,
} from "../workspaces/data";
import { isOpenRow, workspaceThreads } from "../workspaces/members";
import { trayBadge, workspaceMenuPicture } from "../workspaces/picture";
import {
  asksSomething,
  livePins,
  orderTrayWorkspaces,
  readTrayPins,
  TRAY_PINS_KEY,
  type TrayData,
  type TraySession,
  writeTrayData,
} from "./trayData";
import { trayUsageOf, writeTrayUsage } from "./trayUsage";

/** Many threads change at once while agents work, and nobody looks at the icon that closely. */
const SAVE_AFTER_MS = 400;
/** A provider reports its limits every few minutes, in a config that also changes for more. */
const USAGE_SAVE_AFTER_MS = 2_000;
/** A snooze that ends changes no thread. */
const LOOK_AGAIN_MS = 60_000;

const USED_KEY = "t3code:workspace-use:v1";
const Used = Schema.Record(Schema.String, Schema.String);
const readUsed = () => readLocalStorageValue(USED_KEY, {}, Used);

const keyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

/** What the user has to see: the rows that wait, as the list has them, then the finished ones. */
function sessionsToSee(threads: ReadonlyArray<EnvironmentThreadShell>, now: string) {
  const { sectionsByOwner, threads: listed } = placeThreadsInSections({
    threads,
    delegatedUnderParent: new Set(),
    scopedProjectKeys: null,
    allMachinesLoaded: true,
    clockKey: 0,
  });
  const open = listed.filter((thread) => isOpenRow(thread, now));
  const needsYou = listNeedsYou({
    threads: open,
    sectionThreadsOf: (key) =>
      sectionsByOwner
        .get(key)
        ?.flatMap((section) => section.open.filter((thread) => isOpenRow(thread, now))) ?? [],
    childrenOf: () => [],
  });
  const waiting = new Set(needsYou.map(({ key }) => key));
  const lastVisited = useUiStateStore.getState().threadLastVisitedAtById;
  const finished = open
    .filter((thread) => {
      const key = keyOf(thread);
      if (waiting.has(key)) return false;
      const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, lastVisited[key]);
      const isUnread = hasUnseenCompletion({ ...thread, lastVisitedAt });
      return resolveSidebarStatusDot(thread, isUnread) === "unread";
    })
    .map((thread) => ({ thread, since: thread.latestRun?.completedAt ?? null }))
    .toSorted((a, b) => (b.since ?? "").localeCompare(a.since ?? ""));
  return [
    ...needsYou.map(({ thread, kind, since }) => ({ thread, kind, since })),
    ...finished.map((entry) => ({ ...entry, kind: "finished" as const })),
  ];
}

function readData(): TrayData {
  const now = new Date().toISOString();
  const threads = appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom);
  const projects = appAtomRegistry.get(environmentProjects.projectsAtom);
  const used = readUsed();
  const sessions = sessionsToSee(threads, now);
  // Only the editor layout has workspaces.
  const hasWorkspaces = getClientSettings().layoutMode === "vscode" && !areWorkspacesOff();
  const workspaces = (hasWorkspaces ? readWorkspaces() : []).map((workspace) => ({
    workspace,
    keys: new Set(workspaceThreads(workspace, threads, projects).shown.map(keyOf)),
  }));
  return {
    connected: appAtomRegistry.get(environmentSummaries.connectedEnvironmentIdsAtom).length > 0,
    workspaces: workspaces.map(({ workspace, keys }) => {
      const own = sessions.filter(({ thread }) => keys.has(keyOf(thread)));
      const waiting = own.filter(asksSomething).length;
      return {
        id: workspace.id,
        name: workspace.name,
        ...workspaceMark(workspace),
        waiting,
        finished: own.length - waiting,
        usedAt: used[workspace.id] ?? null,
      };
    }),
    sessions: sessions.map(({ thread, kind, since }): TraySession => {
      const threadKey = keyOf(thread);
      return {
        threadKey,
        title: thread.title,
        kind,
        since,
        workspaceIds: workspaces
          .filter(({ keys }) => keys.has(threadKey))
          .map(({ workspace }) => workspace.id),
      };
    }),
  };
}

const MENU_SESSIONS = 8;
const menuSessions = ({ connected, sessions }: TrayData): TrayMark["sessions"] =>
  connected
    ? sessions.slice(0, MENU_SESSIONS).map(({ threadKey, title }) => ({ threadKey, title }))
    : [];

const drawMark = async (data: TrayData): Promise<TrayMark> => ({
  connected: data.connected,
  // Without a connection the mark is of the past, and the window does not show the sessions.
  badges:
    data.connected && data.sessions.length > 0
      ? await trayBadge(getClientSettings().trayIconMark, data.sessions.some(asksSomething))
      : [],
  waiting: data.connected ? data.sessions.filter(asksSomething).length : 0,
  finished: data.connected ? data.sessions.filter((session) => !asksSomething(session)).length : 0,
  workspaces: await Promise.all(
    orderTrayWorkspaces(data.workspaces, livePins(readTrayPins(), data.workspaces)).map(
      async ({ id, name, color, letters }) => ({
        id,
        name,
        png: await workspaceMenuPicture({ color, letters }),
      }),
    ),
  ),
  sessions: menuSessions(data),
});

/** Notes which workspace the user works in, for the order of the tray window. */
function trackWorkspaceUse(): () => void {
  return useThreadPopoutStore.subscribe(({ workingKey, popouts }, previous) => {
    if (workingKey === previous.workingKey) return;
    const windowId = popouts.find(({ key }) => key === workingKey)?.panes?.id;
    const workspaceId = useChatPaneStore
      .getState()
      .windows.find(({ id }) => id === windowId)?.workspaceId;
    if (workspaceId === undefined) return;
    const now = new Date().toISOString();
    writeLocalStorageValue(USED_KEY, (used) => ({ ...used, [workspaceId]: now }), {}, Used);
  });
}

/** Keeps the usage limits the tray window shows in step with the app. */
function trackUsage(): () => void {
  const presentationsAtom = environmentPresentations.presentationsWithProvidersAtom;
  let timer: number | undefined;
  const save = () => {
    timer = undefined;
    writeTrayUsage(
      trayUsageOf(
        appAtomRegistry.get(presentationsAtom),
        appAtomRegistry.get(everywhereEntriesAtom),
      ),
    );
  };
  const saveSoon = () => {
    timer ??= window.setTimeout(save, USAGE_SAVE_AFTER_MS);
  };
  const stops = [
    appAtomRegistry.subscribe(presentationsAtom, saveSoon),
    appAtomRegistry.subscribe(everywhereEntriesAtom, saveSoon),
  ];
  saveSoon();
  return () => {
    window.clearTimeout(timer);
    for (const stop of stops) stop();
  };
}

/** Keeps the tray icon, its menu and what its window shows in step with the app. */
export function startTrayData(): () => void {
  const setMark = window.desktopBridge?.setTrayMark;
  if (setMark === undefined) return () => {};
  let saved = "";
  let marked = "";
  let timer: number | undefined;
  const save = () => {
    timer = undefined;
    // Until then the ones saved last are better than none.
    if (!areWorkspacesLoaded()) return;
    const data = readData();
    const next = JSON.stringify(data);
    if (next !== saved) {
      saved = next;
      writeTrayData(data);
    }
    const ordered = orderTrayWorkspaces(data.workspaces, livePins(readTrayPins(), data.workspaces));
    const mark = JSON.stringify([
      data.connected,
      data.sessions.length,
      data.sessions.filter(asksSomething).length,
      getClientSettings().trayIconMark,
      ordered.map(({ id, name, color }) => [id, name, color]),
      menuSessions(data),
    ]);
    if (mark === marked) return;
    marked = mark;
    void drawMark(data)
      .then((drawn) => (marked === mark ? setMark(drawn) : undefined))
      .catch((error: unknown) => {
        if (marked === mark) marked = "";
        console.error("The tray icon could not be updated.", error);
      });
  };
  const saveSoon = () => {
    timer ??= window.setTimeout(save, SAVE_AFTER_MS);
  };
  const clock = window.setInterval(saveSoon, LOOK_AGAIN_MS);
  const stops = [
    trackWorkspaceUse(),
    trackUsage(),
    appAtomRegistry.subscribe(environmentThreadShells.quietThreadShellsAtom, saveSoon),
    appAtomRegistry.subscribe(environmentProjects.projectsAtom, saveSoon),
    appAtomRegistry.subscribe(environmentSummaries.connectedEnvironmentIdsAtom, saveSoon),
    subscribeWorkspaces(saveSoon),
    subscribeClientSettings(saveSoon),
    subscribeLocalStorageKey(TRAY_PINS_KEY, saveSoon),
    subscribeLocalStorageKey(USED_KEY, saveSoon),
    useUiStateStore.subscribe((state, previous) => {
      if (state.threadLastVisitedAtById !== previous.threadLastVisitedAtById) saveSoon();
    }),
  ];
  saveSoon();
  return () => {
    window.clearInterval(clock);
    window.clearTimeout(timer);
    for (const stop of stops) stop();
  };
}
