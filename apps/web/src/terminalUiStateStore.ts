import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { MACHINE_TERMINALS_THREAD_ID } from "@t3tools/contracts/terminal";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { resolveStorage } from "./lib/storage";
import { terminalBarName } from "./terminalBar";
import {
  DEFAULT_THREAD_TERMINAL_HEIGHT,
  DEFAULT_THREAD_TERMINAL_ID,
  MAX_TERMINALS_PER_GROUP,
  type ThreadTerminalGroup,
} from "./types";

/** Whose a terminal of a drawer is, when it is not the thread's the drawer belongs to. */
export interface DrawerTerminalOwner {
  readonly environmentId: EnvironmentId;
  /** Absent for one of the machine's own. */
  readonly threadId?: ThreadId;
  /** Its name with its owner, where the drawer's own ids are not that: in a window's bar. */
  readonly terminalId?: string;
  /** Where it was started, when that was said. */
  readonly cwd?: string;
  readonly worktreePath?: string | null;
}

/** A terminal as its owner has it, and as every server and session list names it. */
export interface TerminalOfOwner {
  readonly threadRef: ScopedThreadRef;
  readonly terminalId: string;
}

export interface ThreadTerminalUiState {
  terminalOpen: boolean;
  /** An open drawer shows only its title row. For the VS Code-like layout. */
  terminalFolded?: boolean;
  terminalHeight: number;
  terminalIds: string[];
  activeTerminalId: string;
  terminalGroups: ThreadTerminalGroup[];
  activeTerminalGroupId: string;
  /** By the drawer's id. The others are the thread's own. In a window's bar every one has an owner. */
  owners?: Readonly<Record<string, DrawerTerminalOwner>>;
}

const TERMINAL_UI_STATE_STORAGE_KEY = "t3code:terminal-state:v1";

interface PersistedTerminalUiStateStoreState {
  terminalUiStateByThreadKey?: Record<string, ThreadTerminalUiState>;
  terminalStateByThreadKey?: Record<string, ThreadTerminalUiState>;
}

function migratePersistedTerminalUiStateStoreState(
  persistedState: unknown,
  _version: number,
): PersistedTerminalUiStateStoreState {
  if (!persistedState || typeof persistedState !== "object") {
    return { terminalUiStateByThreadKey: {} };
  }

  const candidate = persistedState as PersistedTerminalUiStateStoreState;
  const persistedUiStateByThreadKey =
    candidate.terminalUiStateByThreadKey ?? candidate.terminalStateByThreadKey ?? {};
  const terminalUiStateByThreadKey = Object.fromEntries(
    Object.entries(persistedUiStateByThreadKey).filter(([threadKey]) =>
      parseScopedThreadKey(threadKey),
    ),
  );

  return { terminalUiStateByThreadKey };
}

function createTerminalUiStateStorage() {
  return resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined);
}

function normalizeTerminalIds(terminalIds: string[]): string[] {
  const normalizedIds: string[] = [];
  const seen = new Set<string>();
  for (const id of terminalIds) {
    const trimmedId = id.trim();
    if (trimmedId.length === 0 || seen.has(trimmedId)) continue;
    seen.add(trimmedId);
    normalizedIds.push(trimmedId);
  }
  return normalizedIds;
}

function fallbackGroupId(terminalId: string): string {
  return `group-${terminalId}`;
}

function assignUniqueGroupId(baseId: string, usedGroupIds: Set<string>): string {
  let candidate = baseId;
  let index = 2;
  while (usedGroupIds.has(candidate)) {
    candidate = `${baseId}-${index}`;
    index += 1;
  }
  usedGroupIds.add(candidate);
  return candidate;
}

function findGroupIndexByTerminalId(
  terminalGroups: ThreadTerminalGroup[],
  terminalId: string,
): number {
  return terminalGroups.findIndex((group) => group.terminalIds.includes(terminalId));
}

function normalizeTerminalGroupIds(terminalIds: string[]): string[] {
  return normalizeTerminalIds(terminalIds);
}

function normalizeTerminalGroups(
  terminalGroups: ThreadTerminalGroup[],
  terminalIds: string[],
): ThreadTerminalGroup[] {
  if (terminalIds.length === 0) {
    return [];
  }

  const validTerminalIdSet = new Set(terminalIds);
  const assignedTerminalIds = new Set<string>();
  const nextGroups: ThreadTerminalGroup[] = [];
  const usedGroupIds = new Set<string>();

  for (const group of terminalGroups) {
    const groupTerminalIds = normalizeTerminalGroupIds(group.terminalIds).filter((terminalId) => {
      if (!validTerminalIdSet.has(terminalId)) return false;
      if (assignedTerminalIds.has(terminalId)) return false;
      return true;
    });
    if (groupTerminalIds.length === 0) continue;
    for (const terminalId of groupTerminalIds) {
      assignedTerminalIds.add(terminalId);
    }
    const baseGroupId =
      group.id.trim().length > 0
        ? group.id.trim()
        : fallbackGroupId(groupTerminalIds[0] ?? terminalIds[0] ?? "");
    nextGroups.push({
      id: assignUniqueGroupId(baseGroupId, usedGroupIds),
      terminalIds: groupTerminalIds,
      ...(group.splitDirection === "vertical" ? { splitDirection: "vertical" as const } : {}),
    });
  }

  for (const terminalId of terminalIds) {
    if (assignedTerminalIds.has(terminalId)) continue;
    nextGroups.push({
      id: assignUniqueGroupId(fallbackGroupId(terminalId), usedGroupIds),
      terminalIds: [terminalId],
    });
  }

  return nextGroups;
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function terminalGroupsEqual(left: ThreadTerminalGroup[], right: ThreadTerminalGroup[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const leftGroup = left[index];
    const rightGroup = right[index];
    if (!leftGroup || !rightGroup) return false;
    if (leftGroup.id !== rightGroup.id) return false;
    if (
      (leftGroup.splitDirection ?? "horizontal") !== (rightGroup.splitDirection ?? "horizontal")
    ) {
      return false;
    }
    if (!arraysEqual(leftGroup.terminalIds, rightGroup.terminalIds)) return false;
  }
  return true;
}

function threadTerminalUiStateEqual(
  left: ThreadTerminalUiState,
  right: ThreadTerminalUiState,
): boolean {
  return (
    left.terminalOpen === right.terminalOpen &&
    Boolean(left.terminalFolded) === Boolean(right.terminalFolded) &&
    left.terminalHeight === right.terminalHeight &&
    left.activeTerminalId === right.activeTerminalId &&
    left.activeTerminalGroupId === right.activeTerminalGroupId &&
    left.owners === right.owners &&
    arraysEqual(left.terminalIds, right.terminalIds) &&
    terminalGroupsEqual(left.terminalGroups, right.terminalGroups)
  );
}

const DEFAULT_THREAD_TERMINAL_UI_STATE: ThreadTerminalUiState = Object.freeze({
  terminalOpen: false,
  terminalHeight: DEFAULT_THREAD_TERMINAL_HEIGHT,
  terminalIds: [],
  activeTerminalId: "",
  terminalGroups: [],
  activeTerminalGroupId: "",
});

function createDefaultThreadTerminalUiState(): ThreadTerminalUiState {
  return {
    ...DEFAULT_THREAD_TERMINAL_UI_STATE,
    terminalIds: [...DEFAULT_THREAD_TERMINAL_UI_STATE.terminalIds],
    terminalGroups: copyTerminalGroups(DEFAULT_THREAD_TERMINAL_UI_STATE.terminalGroups),
  };
}

function getDefaultThreadTerminalUiState(): ThreadTerminalUiState {
  return DEFAULT_THREAD_TERMINAL_UI_STATE;
}

function ownersOf(
  owners: ThreadTerminalUiState["owners"],
  terminalIds: ReadonlyArray<string>,
): ThreadTerminalUiState["owners"] {
  const entries = Object.entries(owners ?? {});
  const kept = entries.filter(([id]) => terminalIds.includes(id));
  if (kept.length === entries.length && kept.length > 0) return owners;
  return kept.length === 0 ? undefined : Object.fromEntries(kept);
}

function normalizeThreadTerminalUiState(state: ThreadTerminalUiState): ThreadTerminalUiState {
  const nextTerminalIds = normalizeTerminalIds(state.terminalIds);
  const activeTerminalId = nextTerminalIds.includes(state.activeTerminalId)
    ? state.activeTerminalId
    : (nextTerminalIds[0] ?? "");
  const terminalGroups = normalizeTerminalGroups(state.terminalGroups, nextTerminalIds);
  const activeGroupIdFromState = terminalGroups.some(
    (group) => group.id === state.activeTerminalGroupId,
  )
    ? state.activeTerminalGroupId
    : null;
  const activeGroupIdFromTerminal =
    terminalGroups.find((group) => group.terminalIds.includes(activeTerminalId))?.id ?? null;

  const owners = ownersOf(state.owners, nextTerminalIds);
  const normalized: ThreadTerminalUiState = {
    ...(owners ? { owners } : {}),
    terminalOpen: state.terminalOpen,
    ...(state.terminalFolded ? { terminalFolded: true } : {}),
    terminalHeight:
      Number.isFinite(state.terminalHeight) && state.terminalHeight > 0
        ? state.terminalHeight
        : DEFAULT_THREAD_TERMINAL_HEIGHT,
    terminalIds: nextTerminalIds,
    activeTerminalId,
    terminalGroups,
    activeTerminalGroupId:
      activeGroupIdFromState ?? activeGroupIdFromTerminal ?? terminalGroups[0]?.id ?? "",
  };
  return threadTerminalUiStateEqual(state, normalized) ? state : normalized;
}

function isDefaultThreadTerminalUiState(state: ThreadTerminalUiState): boolean {
  const normalized = normalizeThreadTerminalUiState(state);
  return threadTerminalUiStateEqual(normalized, DEFAULT_THREAD_TERMINAL_UI_STATE);
}

function isValidTerminalId(terminalId: string): boolean {
  return terminalId.trim().length > 0;
}

function terminalThreadKey(threadRef: ScopedThreadRef): string {
  return scopedThreadKey(threadRef);
}

function copyTerminalGroups(groups: ThreadTerminalGroup[]): ThreadTerminalGroup[] {
  return groups.map((group) => ({
    id: group.id,
    terminalIds: [...group.terminalIds],
    ...(group.splitDirection === "vertical" ? { splitDirection: "vertical" as const } : {}),
  }));
}

function upsertTerminalIntoGroups(
  state: ThreadTerminalUiState,
  terminalId: string,
  mode: "split" | "new",
  splitDirection: "horizontal" | "vertical" = "horizontal",
): ThreadTerminalUiState {
  const normalized = normalizeThreadTerminalUiState(state);
  const effectiveMode: "split" | "new" = normalized.terminalIds.length === 0 ? "new" : mode;
  if (!isValidTerminalId(terminalId)) {
    return normalized;
  }

  const isNewTerminal = !normalized.terminalIds.includes(terminalId);
  const terminalIds = isNewTerminal
    ? [...normalized.terminalIds, terminalId]
    : normalized.terminalIds;
  const terminalGroups = copyTerminalGroups(normalized.terminalGroups);

  const existingGroupIndex = findGroupIndexByTerminalId(terminalGroups, terminalId);
  if (existingGroupIndex >= 0) {
    terminalGroups[existingGroupIndex]!.terminalIds = terminalGroups[
      existingGroupIndex
    ]!.terminalIds.filter((id) => id !== terminalId);
    if (terminalGroups[existingGroupIndex]!.terminalIds.length === 0) {
      terminalGroups.splice(existingGroupIndex, 1);
    }
  }

  if (effectiveMode === "new") {
    const usedGroupIds = new Set(terminalGroups.map((group) => group.id));
    const nextGroupId = assignUniqueGroupId(fallbackGroupId(terminalId), usedGroupIds);
    terminalGroups.push({ id: nextGroupId, terminalIds: [terminalId] });
    return normalizeThreadTerminalUiState({
      ...normalized,
      terminalOpen: true,
      terminalFolded: false,
      terminalIds,
      activeTerminalId: terminalId,
      terminalGroups,
      activeTerminalGroupId: nextGroupId,
    });
  }

  let activeGroupIndex = terminalGroups.findIndex(
    (group) => group.id === normalized.activeTerminalGroupId,
  );
  if (activeGroupIndex < 0) {
    activeGroupIndex = findGroupIndexByTerminalId(terminalGroups, normalized.activeTerminalId);
  }
  if (activeGroupIndex < 0) {
    const usedGroupIds = new Set(terminalGroups.map((group) => group.id));
    const nextGroupId = assignUniqueGroupId(
      fallbackGroupId(normalized.activeTerminalId),
      usedGroupIds,
    );
    terminalGroups.push({ id: nextGroupId, terminalIds: [normalized.activeTerminalId] });
    activeGroupIndex = terminalGroups.length - 1;
  }

  const destinationGroup = terminalGroups[activeGroupIndex];
  if (!destinationGroup) {
    return normalized;
  }
  const destinationTerminalIdSet = new Set(destinationGroup.terminalIds);

  if (
    isNewTerminal &&
    !destinationTerminalIdSet.has(terminalId) &&
    destinationGroup.terminalIds.length >= MAX_TERMINALS_PER_GROUP
  ) {
    return normalized;
  }

  if (!destinationTerminalIdSet.has(terminalId)) {
    const anchorIndex = destinationGroup.terminalIds.indexOf(normalized.activeTerminalId);
    if (anchorIndex >= 0) {
      destinationGroup.terminalIds.splice(anchorIndex + 1, 0, terminalId);
    } else {
      destinationGroup.terminalIds.push(terminalId);
    }
  }
  if (splitDirection === "vertical") {
    destinationGroup.splitDirection = "vertical";
  } else {
    delete destinationGroup.splitDirection;
  }

  return normalizeThreadTerminalUiState({
    ...normalized,
    terminalOpen: true,
    terminalFolded: false,
    terminalIds,
    activeTerminalId: terminalId,
    terminalGroups,
    activeTerminalGroupId: destinationGroup.id,
  });
}

function setThreadTerminalOpen(state: ThreadTerminalUiState, open: boolean): ThreadTerminalUiState {
  const normalized = normalizeThreadTerminalUiState(state);
  if (open && normalized.terminalIds.length === 0) {
    return upsertTerminalIntoGroups(normalized, DEFAULT_THREAD_TERMINAL_ID, "new");
  }
  if (normalized.terminalOpen === open && !normalized.terminalFolded) return normalized;
  return { ...normalized, terminalOpen: open, terminalFolded: false };
}

function setThreadTerminalHeight(
  state: ThreadTerminalUiState,
  height: number,
): ThreadTerminalUiState {
  const normalized = normalizeThreadTerminalUiState(state);
  if (!Number.isFinite(height) || height <= 0 || normalized.terminalHeight === height) {
    return normalized;
  }
  return { ...normalized, terminalHeight: height };
}

function splitThreadTerminal(
  state: ThreadTerminalUiState,
  terminalId: string,
  direction: "horizontal" | "vertical" = "horizontal",
): ThreadTerminalUiState {
  return upsertTerminalIntoGroups(state, terminalId, "split", direction);
}

function newThreadTerminal(
  state: ThreadTerminalUiState,
  terminalId: string,
): ThreadTerminalUiState {
  return upsertTerminalIntoGroups(state, terminalId, "new");
}

/** Notes whose a terminal just placed is; none for one of the thread's own. */
const ownedBy = (
  state: ThreadTerminalUiState,
  terminalId: string,
  owner: DrawerTerminalOwner | undefined,
): ThreadTerminalUiState =>
  owner === undefined || !state.terminalIds.includes(terminalId)
    ? state
    : { ...state, owners: { ...state.owners, [terminalId]: owner } };

/** The id of an owner's terminal in a window's bar, where two chats can each have a `term-1`. */
export const barTerminalId = ({ threadRef, terminalId }: TerminalOfOwner): string =>
  JSON.stringify([threadRef.environmentId, threadRef.threadId, terminalId]);

/** The terminal an id of a drawer stands for. */
export function drawerTerminalOf(
  { owners }: ThreadTerminalUiState,
  drawerRef: ScopedThreadRef,
  id: string,
): TerminalOfOwner {
  const owner = owners?.[id];
  if (owner === undefined) return { threadRef: drawerRef, terminalId: id };
  return {
    threadRef: scopeThreadRef(owner.environmentId, owner.threadId ?? MACHINE_TERMINALS_THREAD_ID),
    terminalId: owner.terminalId ?? id,
  };
}

function setThreadActiveTerminal(
  state: ThreadTerminalUiState,
  terminalId: string,
): ThreadTerminalUiState {
  const normalized = normalizeThreadTerminalUiState(state);
  if (!normalized.terminalIds.includes(terminalId)) {
    return normalized;
  }
  const activeTerminalGroupId =
    normalized.terminalGroups.find((group) => group.terminalIds.includes(terminalId))?.id ??
    normalized.activeTerminalGroupId;
  if (
    normalized.activeTerminalId === terminalId &&
    normalized.activeTerminalGroupId === activeTerminalGroupId
  ) {
    return normalized;
  }
  return {
    ...normalized,
    activeTerminalId: terminalId,
    activeTerminalGroupId,
  };
}

function closeThreadTerminal(
  state: ThreadTerminalUiState,
  terminalId: string,
): ThreadTerminalUiState {
  const normalized = normalizeThreadTerminalUiState(state);
  if (!normalized.terminalIds.includes(terminalId)) {
    return normalized;
  }

  const remainingTerminalIds = normalized.terminalIds.filter((id) => id !== terminalId);
  if (remainingTerminalIds.length === 0) {
    return createDefaultThreadTerminalUiState();
  }

  const closedTerminalIndex = normalized.terminalIds.indexOf(terminalId);
  const groupTerminalIds =
    normalized.terminalGroups.find((group) => group.terminalIds.includes(terminalId))
      ?.terminalIds ?? [];
  const groupIndex = groupTerminalIds.indexOf(terminalId);
  const nextActiveTerminalId =
    normalized.activeTerminalId === terminalId
      ? (groupTerminalIds[groupIndex + 1] ??
        groupTerminalIds[groupIndex - 1] ??
        remainingTerminalIds[Math.min(closedTerminalIndex, remainingTerminalIds.length - 1)] ??
        remainingTerminalIds[0] ??
        "")
      : normalized.activeTerminalId;

  const terminalGroups: ThreadTerminalGroup[] = [];
  for (const group of normalized.terminalGroups) {
    const terminalIds = group.terminalIds.filter((id) => id !== terminalId);
    if (terminalIds.length > 0) {
      terminalGroups.push({ ...group, terminalIds });
    }
  }

  const nextActiveTerminalGroupId =
    terminalGroups.find((group) => group.terminalIds.includes(nextActiveTerminalId))?.id ??
    terminalGroups[0]?.id ??
    fallbackGroupId(nextActiveTerminalId);

  return normalizeThreadTerminalUiState({
    ...(normalized.owners ? { owners: normalized.owners } : {}),
    terminalOpen: normalized.terminalOpen,
    ...(normalized.terminalFolded ? { terminalFolded: true } : {}),
    terminalHeight: normalized.terminalHeight,
    terminalIds: remainingTerminalIds,
    activeTerminalId: nextActiveTerminalId,
    terminalGroups,
    activeTerminalGroupId: nextActiveTerminalGroupId,
  });
}

function reconcileThreadTerminalSessionIds(
  state: ThreadTerminalUiState,
  serverIds: string[],
  previousServerIds: readonly string[],
): ThreadTerminalUiState {
  const normalized = normalizeThreadTerminalUiState(state);
  const serverIdSet = new Set(serverIds);
  const localIdSet = new Set(normalized.terminalIds);
  const added = serverIds.filter((id) => !localIdSet.has(id));
  let next =
    added.length === 0
      ? normalized
      : normalizeThreadTerminalUiState({
          ...normalized,
          terminalIds: [...normalized.terminalIds, ...added],
        });

  for (const id of previousServerIds) {
    if (id !== normalized.activeTerminalId && !serverIdSet.has(id)) {
      next = closeThreadTerminal(next, id);
    }
  }
  if (
    !serverIdSet.has(normalized.activeTerminalId) &&
    previousServerIds.includes(normalized.activeTerminalId)
  ) {
    next = closeThreadTerminal(next, normalized.activeTerminalId);
  }
  return next;
}

/** Adds terminals of another drawer, in the groups they had there. */
function takeDrawerTerminals(
  state: ThreadTerminalUiState,
  from: ThreadTerminalUiState,
  fromRef: ScopedThreadRef,
  ids: ReadonlyArray<string>,
): ThreadTerminalUiState {
  const taken = new Map(
    ids.flatMap((id) => {
      const terminal = drawerTerminalOf(from, fromRef, id);
      const barId = barTerminalId(terminal);
      const { cwd, worktreePath } = from.owners?.[id] ?? {};
      const owner: DrawerTerminalOwner = {
        ...terminal.threadRef,
        terminalId: terminal.terminalId,
        ...(cwd === undefined ? {} : { cwd }),
        ...(worktreePath === undefined ? {} : { worktreePath }),
      };
      return state.terminalIds.includes(barId) ? [] : [[id, { barId, owner }] as const];
    }),
  );
  if (taken.size === 0) return state;
  const barIds = (terminalIds: ReadonlyArray<string>) =>
    terminalIds.flatMap((id) => taken.get(id)?.barId ?? []);
  // A bar without a terminal starts as the drawer it takes them from was.
  const look = state.terminalIds.length === 0 ? from : state;
  return normalizeThreadTerminalUiState({
    terminalOpen: look.terminalOpen,
    ...(look.terminalFolded ? { terminalFolded: true } : {}),
    terminalHeight: look.terminalHeight,
    terminalIds: [...state.terminalIds, ...barIds(from.terminalIds)],
    activeTerminalId:
      look === from ? (taken.get(from.activeTerminalId)?.barId ?? "") : state.activeTerminalId,
    terminalGroups: [
      ...state.terminalGroups,
      ...from.terminalGroups.map((group) => {
        const terminalIds = barIds(group.terminalIds);
        return { ...group, id: fallbackGroupId(terminalIds[0] ?? group.id), terminalIds };
      }),
    ],
    activeTerminalGroupId: look === from ? "" : state.activeTerminalGroupId,
    owners: {
      ...state.owners,
      ...Object.fromEntries([...taken.values()].map(({ barId, owner }) => [barId, owner])),
    },
  });
}

export function selectThreadTerminalUiState(
  terminalUiStateByThreadKey: Record<string, ThreadTerminalUiState>,
  threadRef: ScopedThreadRef | null | undefined,
): ThreadTerminalUiState {
  if (!threadRef || threadRef.threadId.length === 0) {
    return getDefaultThreadTerminalUiState();
  }
  return (
    terminalUiStateByThreadKey[terminalThreadKey(threadRef)] ?? getDefaultThreadTerminalUiState()
  );
}

export interface DrawerTerminalPlace {
  readonly drawerRef: ScopedThreadRef;
  readonly id: string;
  readonly terminalId: string;
}

/** Every place that has an owner's terminals: its own drawer, windows' bars, or below a chat. */
export function placesOfOwner(
  terminalUiStateByThreadKey: Readonly<Record<string, ThreadTerminalUiState>>,
  ownerRef: ScopedThreadRef,
): ReadonlyArray<DrawerTerminalPlace> {
  const ownerKey = terminalThreadKey(ownerRef);
  return Object.entries(terminalUiStateByThreadKey).flatMap(([drawerKey, state]) => {
    const drawerRef =
      drawerKey === ownerKey || state.owners ? parseScopedThreadKey(drawerKey) : null;
    if (drawerRef === null) return [];
    return state.terminalIds.flatMap((id) => {
      const { threadRef, terminalId } = drawerTerminalOf(state, drawerRef, id);
      return terminalThreadKey(threadRef) === ownerKey ? [{ drawerRef, id, terminalId }] : [];
    });
  });
}

/** Whether the drawer shows a terminal, not only its title row. */
export const isDrawerTerminalShown = (state: ThreadTerminalUiState) =>
  state.terminalOpen && !state.terminalFolded;

function updateTerminalUiStateByThreadKey(
  terminalUiStateByThreadKey: Record<string, ThreadTerminalUiState>,
  threadRef: ScopedThreadRef,
  updater: (state: ThreadTerminalUiState) => ThreadTerminalUiState,
): Record<string, ThreadTerminalUiState> {
  if (threadRef.threadId.length === 0) {
    return terminalUiStateByThreadKey;
  }

  const threadKey = terminalThreadKey(threadRef);
  const current = selectThreadTerminalUiState(terminalUiStateByThreadKey, threadRef);
  const updated = updater(current);
  if (updated === current) {
    return terminalUiStateByThreadKey;
  }
  // A window's bar is as high as it was when its next terminal opens.
  const next =
    updated.terminalIds.length === 0 && terminalBarName(threadRef) !== null
      ? { ...updated, terminalHeight: current.terminalHeight }
      : updated;

  if (isDefaultThreadTerminalUiState(next)) {
    if (terminalUiStateByThreadKey[threadKey] === undefined) {
      return terminalUiStateByThreadKey;
    }
    const { [threadKey]: _removed, ...rest } = terminalUiStateByThreadKey;
    return rest;
  }

  return {
    ...terminalUiStateByThreadKey,
    [threadKey]: next,
  };
}

function updateSuppressedTerminalId(
  suppressedTerminalIdsByThreadKey: Record<string, string[]>,
  threadRef: ScopedThreadRef,
  terminalId: string,
  suppressed: boolean,
): Record<string, string[]> {
  const normalizedTerminalId = terminalId.trim();
  if (normalizedTerminalId.length === 0) {
    return suppressedTerminalIdsByThreadKey;
  }
  const threadKey = terminalThreadKey(threadRef);
  const currentIds = suppressedTerminalIdsByThreadKey[threadKey] ?? [];
  const currentlySuppressed = currentIds.includes(normalizedTerminalId);
  if (currentlySuppressed === suppressed) {
    return suppressedTerminalIdsByThreadKey;
  }
  if (suppressed) {
    return {
      ...suppressedTerminalIdsByThreadKey,
      [threadKey]: [...currentIds, normalizedTerminalId],
    };
  }

  const remainingIds = currentIds.filter((id) => id !== normalizedTerminalId);
  if (remainingIds.length > 0) {
    return {
      ...suppressedTerminalIdsByThreadKey,
      [threadKey]: remainingIds,
    };
  }
  return removeRecordEntry(suppressedTerminalIdsByThreadKey, threadKey);
}

function removeRecordEntry<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (record[key] === undefined) {
    return record;
  }
  const { [key]: _removed, ...remaining } = record;
  return remaining;
}

interface TerminalServerObservation {
  readonly ids: string[];
  readonly snapshotId: string | symbol | undefined;
}

function forgetObservedTerminalId(
  serverObservationsByThreadKey: Record<string, TerminalServerObservation>,
  threadKey: string,
  terminalId: string,
): Record<string, TerminalServerObservation> {
  const observation = serverObservationsByThreadKey[threadKey];
  if (!observation?.ids.includes(terminalId)) {
    return serverObservationsByThreadKey;
  }
  const ids = observation.ids.filter((id) => id !== terminalId);
  if (ids.length === 0) {
    return removeRecordEntry(serverObservationsByThreadKey, threadKey);
  }
  return { ...serverObservationsByThreadKey, [threadKey]: { ...observation, ids } };
}

function observeTerminalIds(
  serverObservationsByThreadKey: Record<string, TerminalServerObservation>,
  threadKey: string,
  serverIds: ReadonlyArray<string>,
  snapshotId: string | symbol | undefined,
): Record<string, TerminalServerObservation> {
  const previous = serverObservationsByThreadKey[threadKey];
  // Metadata is ordered by activity, which does not change which terminals were seen.
  const ids = [...serverIds].sort();
  if (ids.length === 0) return removeRecordEntry(serverObservationsByThreadKey, threadKey);
  if (previous?.snapshotId === snapshotId && previous && arraysEqual(previous.ids, ids)) {
    return serverObservationsByThreadKey;
  }
  return { ...serverObservationsByThreadKey, [threadKey]: { ids, snapshotId } };
}

interface TerminalUiStateStoreState {
  serverObservationsByThreadKey: Record<string, TerminalServerObservation>;
  terminalUiStateByThreadKey: Record<string, ThreadTerminalUiState>;
  suppressedTerminalIdsByThreadKey: Record<string, string[]>;
  /** Opening also unfolds. */
  setTerminalOpen: (threadRef: ScopedThreadRef, open: boolean) => void;
  setTerminalFolded: (threadRef: ScopedThreadRef, folded: boolean) => void;
  setTerminalHeight: (threadRef: ScopedThreadRef, height: number) => void;
  splitTerminal: (
    threadRef: ScopedThreadRef,
    terminalId: string,
    owner?: DrawerTerminalOwner,
  ) => void;
  splitTerminalVertical: (
    threadRef: ScopedThreadRef,
    terminalId: string,
    owner?: DrawerTerminalOwner,
  ) => void;
  newTerminal: (
    threadRef: ScopedThreadRef,
    terminalId: string,
    owner?: DrawerTerminalOwner,
  ) => void;
  ensureTerminal: (
    threadRef: ScopedThreadRef,
    terminalId: string,
    options?: { open?: boolean; active?: boolean; owner?: DrawerTerminalOwner | undefined },
  ) => void;
  setActiveTerminal: (threadRef: ScopedThreadRef, terminalId: string) => void;
  closeTerminal: (threadRef: ScopedThreadRef, terminalId: string) => void;
  reconcileTerminalIds: (
    threadRef: ScopedThreadRef,
    serverIds: string[],
    snapshotId?: string | symbol,
  ) => void;
  /**
   * As `reconcileTerminalIds`, for a thread's or a machine's terminals wherever they are: new ones
   * join the bar `into`, if any, and the ones that ended leave theirs.
   */
  reconcileOwnedTerminals: (
    ownerRef: ScopedThreadRef,
    serverIds: ReadonlyArray<string>,
    snapshotId: string | symbol,
    into: ScopedThreadRef | null,
  ) => void;
  /** Moves the terminals of a drawer to a window's bar, all or only an owner's. The shells go on. */
  moveTerminalsToBar: (
    fromRef: ScopedThreadRef,
    barRef: ScopedThreadRef,
    ownerRef?: ScopedThreadRef,
  ) => void;
  /** Forgets a thread's terminals, also those in windows' bars. */
  clearTerminalUiState: (threadRef: ScopedThreadRef) => void;
  removeTerminalUiState: (threadRef: ScopedThreadRef) => void;
  removeOrphanedTerminalUiStates: (activeThreadKeys: Set<string>) => void;
}

export const useTerminalUiStateStore = create<TerminalUiStateStoreState>()(
  persist(
    (set, get) => {
      const removeTerminalUiState = (threadRef: ScopedThreadRef) =>
        set((state) => {
          const threadKey = terminalThreadKey(threadRef);
          const terminalUiStateByThreadKey = placesOfOwner(
            state.terminalUiStateByThreadKey,
            threadRef,
          ).reduce(
            (states, { drawerRef, id }) =>
              updateTerminalUiStateByThreadKey(states, drawerRef, (drawer) =>
                closeThreadTerminal(drawer, id),
              ),
            state.terminalUiStateByThreadKey,
          );
          if (
            terminalUiStateByThreadKey === state.terminalUiStateByThreadKey &&
            terminalUiStateByThreadKey[threadKey] === undefined &&
            state.suppressedTerminalIdsByThreadKey[threadKey] === undefined &&
            state.serverObservationsByThreadKey[threadKey] === undefined
          ) {
            return state;
          }
          return {
            terminalUiStateByThreadKey: removeRecordEntry(terminalUiStateByThreadKey, threadKey),
            suppressedTerminalIdsByThreadKey: removeRecordEntry(
              state.suppressedTerminalIdsByThreadKey,
              threadKey,
            ),
            serverObservationsByThreadKey: removeRecordEntry(
              state.serverObservationsByThreadKey,
              threadKey,
            ),
          };
        });

      const updateTerminal = (
        threadRef: ScopedThreadRef,
        updater: (state: ThreadTerminalUiState) => ThreadTerminalUiState,
        suppression?: {
          terminalId: string;
          suppressed: boolean;
          owner?: DrawerTerminalOwner | undefined;
        },
      ) => {
        set((state) => {
          const drawer = selectThreadTerminalUiState(state.terminalUiStateByThreadKey, threadRef);
          // What was closed is noted with its owner, whose list still has it for a moment.
          const terminal =
            suppression &&
            drawerTerminalOf(
              suppression.owner
                ? { ...drawer, owners: { [suppression.terminalId]: suppression.owner } }
                : drawer,
              threadRef,
              suppression.terminalId,
            );
          const nextTerminalUiStateByThreadKey = updateTerminalUiStateByThreadKey(
            state.terminalUiStateByThreadKey,
            threadRef,
            updater,
          );
          const nextSuppressedTerminalIdsByThreadKey = terminal
            ? updateSuppressedTerminalId(
                state.suppressedTerminalIdsByThreadKey,
                terminal.threadRef,
                terminal.terminalId,
                suppression!.suppressed,
              )
            : state.suppressedTerminalIdsByThreadKey;
          // A listing from before this client placed the id is about an earlier terminal, so it
          // must not make reconcile close the new one.
          const nextServerObservationsByThreadKey =
            suppression &&
            terminal &&
            !suppression.suppressed &&
            !drawer.terminalIds.includes(suppression.terminalId)
              ? forgetObservedTerminalId(
                  state.serverObservationsByThreadKey,
                  terminalThreadKey(terminal.threadRef),
                  terminal.terminalId,
                )
              : state.serverObservationsByThreadKey;
          if (
            nextTerminalUiStateByThreadKey === state.terminalUiStateByThreadKey &&
            nextSuppressedTerminalIdsByThreadKey === state.suppressedTerminalIdsByThreadKey &&
            nextServerObservationsByThreadKey === state.serverObservationsByThreadKey
          ) {
            return state;
          }
          return {
            terminalUiStateByThreadKey: nextTerminalUiStateByThreadKey,
            suppressedTerminalIdsByThreadKey: nextSuppressedTerminalIdsByThreadKey,
            serverObservationsByThreadKey: nextServerObservationsByThreadKey,
          };
        });
      };

      return {
        terminalUiStateByThreadKey: {},
        serverObservationsByThreadKey: {},
        suppressedTerminalIdsByThreadKey: {},
        setTerminalOpen: (threadRef, open) => {
          const terminalState = selectThreadTerminalUiState(
            get().terminalUiStateByThreadKey,
            threadRef,
          );
          // A window's bar has no terminal of its own to start with.
          if (open && terminalState.terminalIds.length === 0 && terminalBarName(threadRef) !== null)
            return;
          updateTerminal(
            threadRef,
            (state) => setThreadTerminalOpen(state, open),
            open && terminalState.terminalIds.length === 0
              ? { terminalId: DEFAULT_THREAD_TERMINAL_ID, suppressed: false }
              : undefined,
          );
        },
        setTerminalFolded: (threadRef, folded) =>
          updateTerminal(threadRef, (state) =>
            Boolean(state.terminalFolded) === folded ? state : { ...state, terminalFolded: folded },
          ),
        setTerminalHeight: (threadRef, height) =>
          updateTerminal(threadRef, (state) => setThreadTerminalHeight(state, height)),
        splitTerminal: (threadRef, terminalId, owner) =>
          updateTerminal(
            threadRef,
            (state) => ownedBy(splitThreadTerminal(state, terminalId), terminalId, owner),
            { terminalId, suppressed: false, owner },
          ),
        splitTerminalVertical: (threadRef, terminalId, owner) =>
          updateTerminal(
            threadRef,
            (state) =>
              ownedBy(splitThreadTerminal(state, terminalId, "vertical"), terminalId, owner),
            { terminalId, suppressed: false, owner },
          ),
        newTerminal: (threadRef, terminalId, owner) =>
          updateTerminal(
            threadRef,
            (state) => ownedBy(newThreadTerminal(state, terminalId), terminalId, owner),
            { terminalId, suppressed: false, owner },
          ),
        ensureTerminal: (threadRef, terminalId, options) =>
          updateTerminal(
            threadRef,
            (state) => {
              let nextState = state;
              if (!state.terminalIds.includes(terminalId)) {
                nextState = newThreadTerminal(nextState, terminalId);
              }
              if (options?.active === false) {
                nextState = {
                  ...nextState,
                  activeTerminalId: state.activeTerminalId,
                  activeTerminalGroupId: state.activeTerminalGroupId,
                };
              }
              if (options?.active ?? true) {
                nextState = setThreadActiveTerminal(nextState, terminalId);
              }
              if (options?.open) {
                nextState = setThreadTerminalOpen(nextState, true);
              }
              return ownedBy(normalizeThreadTerminalUiState(nextState), terminalId, options?.owner);
            },
            { terminalId, suppressed: false, owner: options?.owner },
          ),
        setActiveTerminal: (threadRef, terminalId) =>
          updateTerminal(threadRef, (state) => setThreadActiveTerminal(state, terminalId)),
        closeTerminal: (threadRef, terminalId) =>
          updateTerminal(threadRef, (state) => closeThreadTerminal(state, terminalId), {
            terminalId,
            suppressed: true,
          }),
        reconcileTerminalIds: (threadRef, serverIds, snapshotId) => {
          if (threadRef.threadId.length === 0) return;
          const threadKey = terminalThreadKey(threadRef);
          const state = get();
          const previous = state.serverObservationsByThreadKey[threadKey];
          const suppressedIds = new Set(state.suppressedTerminalIdsByThreadKey[threadKey]);
          const terminalUiStateByThreadKey = updateTerminalUiStateByThreadKey(
            state.terminalUiStateByThreadKey,
            threadRef,
            (terminalState) =>
              reconcileThreadTerminalSessionIds(
                terminalState,
                serverIds.filter((id) => !suppressedIds.has(id)),
                // A different manager can start empty before old sessions reattach.
                previous?.snapshotId === snapshotId ? (previous?.ids ?? []) : [],
              ),
          );
          const serverObservationsByThreadKey = observeTerminalIds(
            state.serverObservationsByThreadKey,
            threadKey,
            serverIds,
            snapshotId,
          );
          if (
            terminalUiStateByThreadKey !== state.terminalUiStateByThreadKey ||
            serverObservationsByThreadKey !== state.serverObservationsByThreadKey
          ) {
            set({ terminalUiStateByThreadKey, serverObservationsByThreadKey });
          }
        },
        reconcileOwnedTerminals: (ownerRef, serverIds, snapshotId, into) =>
          set((state) => {
            const ownerKey = terminalThreadKey(ownerRef);
            const previous = state.serverObservationsByThreadKey[ownerKey];
            const places = placesOfOwner(state.terminalUiStateByThreadKey, ownerRef);
            const known = new Set([
              ...places.flatMap(({ drawerRef, terminalId }) =>
                terminalBarName(drawerRef) === null ? [] : [terminalId],
              ),
              ...(state.suppressedTerminalIdsByThreadKey[ownerKey] ?? []),
            ]);
            const ended = new Set(
              // A different manager can start empty before old sessions reattach.
              previous?.snapshotId === snapshotId
                ? previous.ids.filter((id) => !serverIds.includes(id))
                : [],
            );
            let states = places
              .filter(({ terminalId }) => ended.has(terminalId))
              .reduce(
                (next, { drawerRef, id }) =>
                  updateTerminalUiStateByThreadKey(next, drawerRef, (drawer) =>
                    closeThreadTerminal(drawer, id),
                  ),
                state.terminalUiStateByThreadKey,
              );
            const added = serverIds.filter((id) => !known.has(id));
            if (into !== null && added.length > 0) {
              const terminals = added.map((terminalId) => ({ threadRef: ownerRef, terminalId }));
              states = updateTerminalUiStateByThreadKey(states, into, (bar) =>
                normalizeThreadTerminalUiState({
                  ...bar,
                  terminalIds: [...bar.terminalIds, ...terminals.map(barTerminalId)],
                  owners: {
                    ...bar.owners,
                    ...Object.fromEntries(
                      terminals.map((terminal) => [
                        barTerminalId(terminal),
                        { ...ownerRef, terminalId: terminal.terminalId },
                      ]),
                    ),
                  },
                }),
              );
            }
            const serverObservationsByThreadKey = observeTerminalIds(
              state.serverObservationsByThreadKey,
              ownerKey,
              serverIds,
              snapshotId,
            );
            return states === state.terminalUiStateByThreadKey &&
              serverObservationsByThreadKey === state.serverObservationsByThreadKey
              ? state
              : { terminalUiStateByThreadKey: states, serverObservationsByThreadKey };
          }),
        moveTerminalsToBar: (fromRef, barRef, ownerRef) =>
          set((state) => {
            const from = selectThreadTerminalUiState(state.terminalUiStateByThreadKey, fromRef);
            const ids = from.terminalIds.filter(
              (id) =>
                ownerRef === undefined ||
                terminalThreadKey(drawerTerminalOf(from, fromRef, id).threadRef) ===
                  terminalThreadKey(ownerRef),
            );
            if (ids.length === 0) return state;
            const states = updateTerminalUiStateByThreadKey(
              state.terminalUiStateByThreadKey,
              barRef,
              (bar) => takeDrawerTerminals(bar, from, fromRef, ids),
            );
            return {
              terminalUiStateByThreadKey: updateTerminalUiStateByThreadKey(
                states,
                fromRef,
                (drawer) => ids.reduce(closeThreadTerminal, drawer),
              ),
            };
          }),
        clearTerminalUiState: removeTerminalUiState,
        removeTerminalUiState,
        removeOrphanedTerminalUiStates: (activeThreadKeys) =>
          set((state) => {
            const orphanedIds = new Set(
              [
                ...Object.keys(state.terminalUiStateByThreadKey),
                ...Object.keys(state.suppressedTerminalIdsByThreadKey),
                ...Object.keys(state.serverObservationsByThreadKey),
              ].filter((key) => !activeThreadKeys.has(key)),
            );
            if (orphanedIds.size === 0) {
              return state;
            }
            const nextTerminalUiStateByThreadKey = { ...state.terminalUiStateByThreadKey };
            const nextSuppressedTerminalIdsByThreadKey = {
              ...state.suppressedTerminalIdsByThreadKey,
            };
            const serverObservationsByThreadKey = { ...state.serverObservationsByThreadKey };
            for (const id of orphanedIds) {
              delete nextTerminalUiStateByThreadKey[id];
              delete nextSuppressedTerminalIdsByThreadKey[id];
              delete serverObservationsByThreadKey[id];
            }
            return {
              terminalUiStateByThreadKey: nextTerminalUiStateByThreadKey,
              suppressedTerminalIdsByThreadKey: nextSuppressedTerminalIdsByThreadKey,
              serverObservationsByThreadKey,
            };
          }),
      };
    },
    {
      name: TERMINAL_UI_STATE_STORAGE_KEY,
      version: 4,
      storage: createJSONStorage(createTerminalUiStateStorage),
      migrate: migratePersistedTerminalUiStateStoreState,
      partialize: (state) => ({
        terminalUiStateByThreadKey: state.terminalUiStateByThreadKey,
        serverObservationsByThreadKey: Object.fromEntries(
          Object.entries(state.serverObservationsByThreadKey).filter(
            ([, observation]) => typeof observation.snapshotId === "string",
          ),
        ),
      }),
    },
  ),
);
