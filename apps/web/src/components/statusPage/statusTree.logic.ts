import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { threadReferenceRef } from "@t3tools/client-runtime/thread-origin";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  BEADS_WORK_MAX_SESSIONS,
  type BeadsWorkEntry,
  beadsWorkKey,
  type BeadsWorkProof,
  type BeadsWorkSession,
} from "@t3tools/contracts/beadsWork";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";

/** Deeper helpers stand on this level too, beside the one that started them. */
const MAX_DEPTH = 8;

export const STATUS_STATES = ["needsYou", "stuck", "working", "waiting", "done"] as const;
export type StatusState = (typeof STATUS_STATES)[number];

export type StatusRoot =
  | { readonly kind: "session"; readonly key: string }
  | { readonly kind: "group"; readonly group: ThreadGroup };

const keyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

/** The session that started this one as its helper. A side chat or a fork of the user has none. */
export function startedBy(thread: EnvironmentThreadShell): ScopedThreadRef | null {
  const { lineage, launchedFrom } = thread.source;
  if (lineage.sideChat === true) return null;
  if (lineage.relationshipToParent === "subagent" && lineage.parentThreadId !== null) {
    return scopeThreadRef(thread.environmentId, lineage.parentThreadId);
  }
  if (thread.delegatedFrom) {
    return scopeThreadRef(thread.delegatedFrom.environmentId, thread.delegatedFrom.threadId);
  }
  return launchedFrom == null ? null : threadReferenceRef(launchedFrom, thread.environmentId);
}

export interface TreeSession {
  readonly key: string;
  readonly thread: EnvironmentThreadShell;
  /** Null right below the group, and for the session in charge. */
  readonly parentKey: string | null;
}

/** The sessions of a tree, each after the one above it. */
export function sessionsOfTree(
  root: StatusRoot,
  threads: ReadonlyArray<EnvironmentThreadShell>,
): { readonly sessions: ReadonlyArray<TreeSession>; readonly isCut: boolean } {
  const byKey = new Map<string, EnvironmentThreadShell>();
  for (const thread of threads) {
    if (thread.archivedAt === null && thread.deletedAt === null) byKey.set(keyOf(thread), thread);
  }
  /** A session that moved to another computer left a copy behind. */
  const movedTo = new Map<string, string>();
  for (const [key, { source }] of byKey) {
    if (source.handoff?.state !== "departed") continue;
    const next = scopedThreadKey(
      scopeThreadRef(source.handoff.environmentId, source.handoff.threadId),
    );
    if (next !== key && byKey.has(next)) movedTo.set(key, next);
  }
  const standsNow = (key: string) => {
    const passed = new Set<string>();
    let now = key;
    for (let next = movedTo.get(now); next !== undefined && !passed.has(now);) {
      passed.add(now);
      now = next;
      next = movedTo.get(now);
    }
    return now;
  };
  const parents = new Map<string, string>();
  for (const [key, thread] of byKey) {
    const parent = startedBy(thread);
    const own = standsNow(key);
    if (parent === null || (own !== key && parents.has(own))) continue;
    parents.set(own, standsNow(scopedThreadKey(parent)));
  }
  const children = new Map<string, string[]>();
  for (const [key, parent] of parents) {
    const siblings = children.get(parent);
    if (siblings) siblings.push(key);
    else children.set(parent, [key]);
  }
  const inOrder = (keys: ReadonlyArray<string>) =>
    keys.toSorted((left, right) => {
      const [a, b] = [byKey.get(left)!, byKey.get(right)!];
      return a.createdAt.localeCompare(b.createdAt) || left.localeCompare(right);
    });

  const sessions: TreeSession[] = [];
  const depths = new Map<string, number>();
  let isCut = false;
  const add = (key: string, above: TreeSession | null) => {
    const thread = byKey.get(key);
    if (thread === undefined || depths.has(key) || movedTo.has(key)) return;
    if (sessions.length >= BEADS_WORK_MAX_SESSIONS) {
      isCut = true;
      return;
    }
    const level = above === null ? 0 : depths.get(above.key)! + 1;
    const isTooDeep = above !== null && level > MAX_DEPTH;
    depths.set(key, Math.min(level, MAX_DEPTH));
    sessions.push({
      key,
      thread,
      parentKey: above === null ? null : isTooDeep ? above.parentKey : above.key,
    });
  };
  let walked = 0;
  const walk = () => {
    for (; walked < sessions.length; walked++) {
      const above = sessions[walked]!;
      for (const key of inOrder((children.get(above.key) ?? []).filter((k) => byKey.has(k)))) {
        add(key, above);
      }
    }
  };
  if (root.kind === "session") {
    add(standsNow(root.key), null);
    walk();
    return { sessions, isCut };
  }
  const members = new Set(
    [...byKey].flatMap(([key, { group, lineage }]) =>
      group?.id === root.group.id && lineage.sideChat !== true ? [key] : [],
    ),
  );
  const hasMemberAbove = (key: string) => {
    const passed = new Set([key]);
    for (let above = parents.get(key); above !== undefined && !passed.has(above);) {
      if (members.has(above)) return true;
      passed.add(above);
      above = parents.get(above);
    }
    return false;
  };
  const ordered = inOrder([...members]);
  for (const key of ordered) if (!hasMemberAbove(key)) add(key, null);
  walk();
  // Members that started each other in a circle have nobody at their top.
  for (const key of ordered) {
    add(key, null);
    walk();
  }
  return { sessions, isCut };
}

export type StatusText =
  | { readonly kind: "asks"; readonly question: string | null }
  | { readonly kind: "approval" | "action" | "guest" | "limit" | "noNote" | "failed" }
  | {
      readonly kind: "work";
      readonly title: string;
      readonly more: number;
      /** Set while the work is open and nobody goes on with it. */
      readonly ended: WorkEnd | null;
    };

/** The turn of its session ended, or that session was put away with the work still open. */
export type WorkEnd = "stopped" | "left";

/** Who claimed work, when that is no session of the tree. */
export type Claimant =
  | { readonly kind: "session"; readonly ref: ScopedThreadRef; readonly title: string }
  /** A session the app does not know: deleted, archived or settled long ago. */
  | { readonly kind: "gone" }
  | { readonly kind: "person"; readonly name: string };

interface NodeParts {
  readonly key: string;
  readonly state: StatusState;
  readonly since: string | null;
  /** Without the finished ones. */
  readonly below: ReadonlyArray<StatusNode>;
  readonly finished: ReadonlyArray<StatusNode>;
  /** Those below it that have nobody below themselves. */
  readonly leaves: { readonly done: number; readonly total: number };
}
export interface SessionNode extends NodeParts {
  readonly kind: "session";
  readonly thread: EnvironmentThreadShell;
  readonly text: StatusText | null;
  /** Its computer is not connected. */
  readonly isOld: boolean;
  readonly proof: BeadsWorkProof | null;
  /** How its last turn ended, when that was not by itself. */
  readonly ended: "failed" | "stopped" | null;
}
export interface EntryNode extends NodeParts {
  readonly kind: "entry";
  readonly entry: BeadsWorkEntry;
  /** Of the session it stands under, for the project's icon. */
  readonly above: EnvironmentThreadShell | null;
  readonly waitsFor: ReadonlyArray<{
    readonly title: string;
    /** Who works on that. */
    readonly session: ScopedThreadRef | null;
  }>;
  readonly claimant: Claimant | null;
  readonly ended: WorkEnd | null;
}
export interface GroupNode extends NodeParts {
  readonly kind: "group";
  readonly group: ThreadGroup;
}
export type StatusNode = SessionNode | EntryNode | GroupNode;

export interface StatusTree {
  /** Null once the session is gone. */
  readonly top: StatusNode | null;
  /** Every row once, without the one of the group. */
  readonly counts: Readonly<Record<StatusState, number>>;
  /** There are more sessions than are shown. */
  readonly isCut: boolean;
  readonly changedAt: string | null;
}

export interface StatusNotes {
  readonly entries: ReadonlyArray<BeadsWorkEntry>;
  readonly sessions: ReadonlyArray<BeadsWorkSession>;
}

/** What two machines say of one shared entry: the later word counts. */
const RANK = { open: 0, claimed: 1, closed: 2 } as const;
function latestOf(entries: ReadonlyArray<BeadsWorkEntry>) {
  const byKey = new Map<string, BeadsWorkEntry>();
  for (const entry of entries) {
    const key = beadsWorkKey(entry);
    const other = byKey.get(key);
    if (
      other === undefined ||
      (entry.since === other.since
        ? RANK[entry.status] > RANK[other.status]
        : entry.since > other.since)
    )
      byKey.set(key, entry);
  }
  return byKey;
}

const latest = (times: ReadonlyArray<string | null>) =>
  times.reduce<string | null>(
    (last, time) => (time !== null && (last === null || time > last) ? time : last),
    null,
  );

/** What the list of sessions says of this one, without what its helpers ask: they have own rows. */
function readSession(thread: EnvironmentThreadShell, question: string | null) {
  const status = resolveThreadListStatus({ ...thread, pendingSubagentRequest: null });
  const asks = (text: StatusText) => ({ state: "needsYou" as const, text });
  switch (status) {
    case "input":
      return asks({ kind: "asks", question });
    case "approval":
    case "action":
      return asks({ kind: status });
    case "request":
      return asks({ kind: "guest" });
    case "limited":
      return asks({ kind: "limit" });
    case "failed":
      // Put away by the user or its parent: nobody waits for it any more.
      return thread.settledOverride === "settled"
        ? null
        : { state: "stuck" as const, text: { kind: "failed" } satisfies StatusText };
    case "preparing":
    case "working":
      return { state: "working" as const, text: null };
    case "waiting":
    case "connecting":
    case "reconnecting":
    case "offline":
      return { state: "waiting" as const, text: null };
    case "ready":
      return null;
  }
}

/** Ids of sessions; anything else on a claim is the name of a person or of another program. */
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$|:/i;

/**
 * Whether work goes on with a claim. `bd` cannot tell: a claim stays when its session dies, and its
 * lease runs out after minutes also for one that works. So only the session itself is asked.
 */
function readClaim(
  name: string | null,
  sessions: ReadonlyMap<string, EnvironmentThreadShell>,
): Pick<EntryNode, "state" | "claimant" | "ended"> {
  const thread = name === null ? undefined : sessions.get(name);
  if (thread === undefined) {
    return name !== null && SESSION_ID.test(name)
      ? { state: "stuck", claimant: { kind: "gone" }, ended: "left" }
      : {
          state: "waiting",
          claimant: name === null ? null : { kind: "person", name },
          ended: null,
        };
  }
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const claimant = { kind: "session", ref, title: thread.title } as const;
  const state = readSession(thread, null)?.state;
  // What it asks is counted where it stands, not here.
  if (state !== undefined && state !== "stuck") {
    return { state: state === "working" ? state : "waiting", claimant, ended: null };
  }
  return { state: "stuck", claimant, ended: isPutAway(thread) ? "left" : "stopped" };
}

const isPutAway = (thread: EnvironmentThreadShell) =>
  thread.settledOverride === "settled" || thread.archivedAt !== null || thread.deletedAt !== null;

const finishedLast = (left: StatusNode, right: StatusNode) =>
  (right.since ?? "").localeCompare(left.since ?? "");

/** Something below it still runs, or waits for an answer or an event. */
function isMoving(node: StatusNode): boolean {
  return (
    (node.kind === "session" && node.state !== "stuck" && node.state !== "done") ||
    node.below.some(isMoving)
  );
}

export function buildStatusTree(input: {
  readonly root: StatusRoot;
  readonly tree: ReturnType<typeof sessionsOfTree>;
  readonly notes: StatusNotes;
  readonly connected: ReadonlySet<EnvironmentId>;
  /** Sessions that go on by themselves at a set time. */
  readonly waking: ReadonlySet<string>;
  /** All the app knows, for work that a session outside the tree claimed. */
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}): StatusTree {
  const { root, notes, connected, waking } = input;
  const { sessions, isCut } = input.tree;
  const inTree = new Map(sessions.map((session) => [session.key, session]));
  // Ids are unique across machines, and that is all an entry names.
  const keyOfId = new Map(sessions.map(({ key, thread }) => [thread.id, key]));
  const sessionKey = (id: BeadsWorkEntry["takenBy"]) =>
    id === null ? null : (keyOfId.get(id) ?? null);
  const said = new Map(notes.sessions.map((session) => [session.threadId, session]));

  const known = new Map(input.threads.map((thread) => [thread.id as string, thread]));

  const entries = latestOf(notes.entries);
  const claimed = new Map<string, BeadsWorkEntry[]>();
  const closed = new Map<string, BeadsWorkEntry>();
  /** Below whom it stands; null is the top. */
  const free = new Map<string | null, BeadsWorkEntry[]>();
  for (const entry of entries.values()) {
    const taker = sessionKey(entry.takenBy);
    if (entry.status === "closed") {
      const last = taker === null ? undefined : closed.get(taker);
      if (taker !== null && (last === undefined || last.since < entry.since))
        closed.set(taker, entry);
    } else if (entry.status === "claimed" && taker !== null) {
      claimed.set(taker, [...(claimed.get(taker) ?? []), entry]);
    } else {
      const above = taker ?? sessionKey(entry.madeBy);
      free.set(above, [...(free.get(above) ?? []), entry]);
    }
  }

  const counts: Record<StatusState, number> = {
    needsYou: 0,
    stuck: 0,
    working: 0,
    waiting: 0,
    done: 0,
  };
  const times: Array<string | null> = [];
  const childrenOf = new Map<string | null, StatusNode[]>();

  const entryNode = (entry: BeadsWorkEntry, above: EnvironmentThreadShell | null): EntryNode => {
    const claim =
      entry.status === "claimed"
        ? readClaim(entry.claimedAs, known)
        : { state: "waiting" as const, claimant: null, ended: null };
    counts[claim.state]++;
    times.push(entry.since);
    return {
      kind: "entry",
      key: beadsWorkKey(entry),
      ...claim,
      since: entry.since,
      below: [],
      finished: [],
      leaves: { done: 0, total: 0 },
      entry,
      above,
      waitsFor: entry.waitsFor.map(({ id, title }) => {
        const taker = entries.get(beadsWorkKey({ bookId: entry.bookId, id }))?.takenBy ?? null;
        const key = sessionKey(taker);
        return { title, session: key === null ? null : parseScopedThreadKey(key) };
      }),
    };
  };
  const partsBelow = (key: string | null, above: EnvironmentThreadShell | null) => {
    const own = [...(childrenOf.get(key) ?? [])].reverse();
    const open = (free.get(key) ?? [])
      .toSorted((left, right) => left.since.localeCompare(right.since))
      .map((entry) => entryNode(entry, above));
    const all = [...own, ...open];
    const leaves = all.reduce(
      (sum, node) =>
        node.leaves.total === 0
          ? { done: sum.done + (node.state === "done" ? 1 : 0), total: sum.total + 1 }
          : { done: sum.done + node.leaves.done, total: sum.total + node.leaves.total },
      { done: 0, total: 0 },
    );
    return {
      below: all.filter(({ state }) => state !== "done"),
      finished: all.filter(({ state }) => state === "done").sort(finishedLast),
      leaves,
    };
  };
  // Entries without a known session stand under the one in charge.
  if (root.kind === "session" && sessions[0]) {
    const top = sessions[0].key;
    const nobodys = free.get(null);
    if (nobodys) free.set(top, [...(free.get(top) ?? []), ...nobodys]);
    free.delete(null);
  }

  // From the lowest up, as what a session waits for stands below it.
  for (const { key, thread, parentKey } of sessions.toReversed()) {
    const parts = partsBelow(key, thread);
    const isConnected = connected.has(thread.environmentId);
    const facts = said.get(thread.id);
    const work = (claimed.get(key) ?? []).toSorted((a, b) => b.since.localeCompare(a.since));
    const own = readSession(thread, facts?.question ?? null);
    const last = closed.get(key);
    const isLeft = isPutAway(thread);
    const waits = parts.below.some(isMoving) || (!isLeft && (!isConnected || waking.has(key)));
    const state: StatusState =
      own?.state ??
      (work.length > 0
        ? waits
          ? "waiting"
          : "stuck"
        : parts.below.length > 0
          ? "waiting"
          : "done");
    const shown = work[0] ?? (state === "done" ? last : undefined);
    const text: StatusText | null =
      own?.state === "needsYou"
        ? own.text
        : shown
          ? {
              kind: "work",
              title: shown.title,
              more: Math.max(0, work.length - 1),
              ended: state !== "stuck" ? null : isLeft ? "left" : "stopped",
            }
          : (own?.text ??
            (own?.state === "working" && facts?.isWithoutNote === true
              ? { kind: "noNote" }
              : null));
    const activity = resolveThreadActivityTimestamp(thread);
    counts[state]++;
    times.push(activity, work[0]?.since ?? null, last?.since ?? null);
    const run = thread.latestRun?.status;
    const pullRequest = thread.pullRequests[0] ?? thread.linkedPullRequest ?? null;
    const node: SessionNode = {
      kind: "session",
      key,
      state,
      since:
        state === "needsYou"
          ? (thread.pendingUserInputAt ?? activity)
          : state === "done"
            ? (last?.since ?? activity)
            : (work[0]?.since ??
              (state === "working" ? (thread.latestRun?.startedAt ?? activity) : activity)),
      ...parts,
      thread,
      text,
      isOld: !isConnected,
      proof:
        last?.proof ??
        (pullRequest === null ? null : { label: `#${pullRequest.number}`, url: pullRequest.url }),
      ended:
        run === "failed"
          ? "failed"
          : run === "interrupted" || run === "cancelled"
            ? "stopped"
            : null,
    };
    const siblings = childrenOf.get(parentKey);
    if (siblings) siblings.push(node);
    else childrenOf.set(parentKey, [node]);
  }

  let top: StatusNode | null = childrenOf.get(null)?.at(-1) ?? null;
  if (root.kind === "group") {
    const parts = partsBelow(null, null);
    top = {
      kind: "group",
      key: `group:${root.group.id}`,
      group: root.group,
      state: STATUS_STATES.find((state) => state !== "done" && counts[state] > 0) ?? "done",
      since: null,
      ...parts,
    };
  }
  return { top: inTree.size === 0 ? null : top, counts, isCut, changedAt: latest(times) };
}

/** What the reader folded, opened and asked for. */
export interface StatusView {
  readonly folded: ReadonlySet<string>;
  /** Whose finished rows are open. */
  readonly opened: ReadonlySet<string>;
  /** Only rows in this state, with those above them. */
  readonly only: StatusState | null;
}

/** The rows that show right below a node. */
export function shownBelow(node: StatusNode, { folded, opened, only }: StatusView) {
  const holds = (inner: StatusNode): boolean =>
    inner.state === only || inner.below.some(holds) || inner.finished.some(holds);
  if (only !== null) {
    return {
      isFolded: false,
      below: [...node.below, ...node.finished].filter(holds),
      finished: null,
    };
  }
  const isFolded = folded.has(node.key);
  return {
    isFolded,
    below: isFolded ? [] : node.below,
    finished:
      isFolded || node.finished.length === 0
        ? null
        : { count: node.finished.length, rows: opened.has(node.key) ? node.finished : null },
  };
}

/** Whether a fold hides a question. */
export const hidesQuestion = (node: StatusNode): boolean =>
  node.below.some((inner) => inner.state === "needsYou" || hidesQuestion(inner));
