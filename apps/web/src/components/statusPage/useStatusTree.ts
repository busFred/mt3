import { useAtomMount, useAtomValue } from "@effect/atom-react";
import {
  parseScopedThreadKey,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { BeadsWork } from "@t3tools/client-runtime/state/beads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BeadsWorkInput } from "@t3tools/contracts/beadsWork";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { beadsEnvironment } from "~/state/beads";
import { useProjects } from "~/state/entities";
import { useConnectedEnvironmentIds, useEnvironments } from "~/state/environments";
import { environmentSummaries } from "~/state/presentation";
import { serverEnvironment } from "~/state/server";
import { threadsWithSubagentsAtom } from "~/state/sessionHelpers";
import { environmentThreadShells, threadFamilies } from "~/state/threads";
import {
  buildStatusTree,
  sessionsOfTree,
  type StatusNotes,
  type StatusRoot,
  type TreeSession,
} from "./statusTree.logic";

/** Each is one question to a machine, and holds all helpers of a session with theirs. */
const MAX_FAMILIES = 50;

/** Finished helpers come only when asked for; a server names the sessions that have some. */
const familiesAtom = Atom.family((treeKeys: string) =>
  Atom.make((get) => {
    const families = new Set<string>();
    for (const entry of JSON.parse(treeKeys) as ReadonlyArray<readonly [string, ThreadId]>) {
      const ref = parseScopedThreadKey(entry[0]);
      if (ref === null || !get(threadsWithSubagentsAtom(ref.environmentId)).includes(ref.threadId))
        continue;
      families.add(JSON.stringify([ref.environmentId, entry[1]]));
    }
    for (const family of [...families].slice(0, MAX_FAMILIES)) {
      const [environmentId, threadId] = JSON.parse(family) as [EnvironmentId, ThreadId];
      get.mount(threadFamilies.mountAtom(environmentId, threadId, "status-page"));
    }
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel("web-status-page:families")),
);

interface Asked {
  readonly environmentId: EnvironmentId;
  readonly input: BeadsWorkInput;
}
const NO_NOTES: ReadonlyMap<EnvironmentId, BeadsWork> = new Map();
const notesAtom = Atom.family((asked: string) =>
  Atom.make((get) => {
    const answers = new Map<EnvironmentId, BeadsWork>();
    let isWhole = true;
    for (const { environmentId, input } of JSON.parse(asked) as ReadonlyArray<Asked>) {
      const config = get(serverEnvironment.configValueAtom(environmentId));
      if (config?.environment.capabilities.beads !== true) continue;
      const result = get(beadsEnvironment.work({ environmentId, input }));
      const work = AsyncResult.getOrElse(result, () => null);
      if (work !== null) answers.set(environmentId, work);
      else if (!AsyncResult.isFailure(result)) isWhole = false;
    }
    return { answers, isWhole };
  }).pipe(Atom.withLabel("web-status-page:notes")),
);

/** Sessions that a scheduled task starts again. */
const scheduledAtom = Atom.make((get): ReadonlySet<string> => {
  const keys = new Set<string>();
  for (const environmentId of get(environmentSummaries.connectedEnvironmentIdsAtom)) {
    const result = get(serverEnvironment.scheduledTasksLive({ environmentId, input: {} }));
    for (const task of AsyncResult.getOrElse(result, () => null)?.tasks ?? []) {
      if (task.enabled && task.nextRunAt && task.threadId !== null)
        keys.add(scopedThreadKey(scopeThreadRef(environmentId, task.threadId)));
    }
  }
  return keys;
}).pipe(Atom.withLabel("web-status-page:scheduled"));

/** What each machine is asked about the tree. */
function askAbout(
  sessions: ReadonlyArray<TreeSession>,
  connected: ReadonlySet<EnvironmentId>,
  groupId: string | null,
): ReadonlyArray<Asked> {
  const byKey = new Map(sessions.map((session) => [session.key, session.thread]));
  const writers = sessions.map(({ thread }) => thread.id).sort();
  const machines = new Map<EnvironmentId, { sessions: ThreadId[]; asking: ThreadId[] }>();
  for (const { thread, parentKey } of sessions) {
    if (!connected.has(thread.environmentId)) continue;
    const machine = machines.get(thread.environmentId) ?? { sessions: [], asking: [] };
    machines.set(thread.environmentId, machine);
    const parent = parentKey === null ? undefined : byKey.get(parentKey);
    const isInside =
      parent?.environmentId === thread.environmentId &&
      parent.projectId === thread.projectId &&
      thread.lineage.parentThreadId === parent.id &&
      (thread.group == null || thread.group.id === parent.group?.id);
    if (!isInside) machine.sessions.push(thread.id);
    if (thread.source.pendingRuntimeRequest?.kind === "user_input") machine.asking.push(thread.id);
  }
  return [...machines]
    .map(([environmentId, { sessions, asking }]) => ({
      environmentId,
      input: { sessions: sessions.sort(), writers, asking: asking.sort(), groupId },
    }))
    .sort((left, right) => (left.environmentId < right.environmentId ? -1 : 1));
}

/**
 * The tree of a page. The sessions are those the app has anyway; the notes are read only while
 * `isRead`, and what they said last stays.
 */
export function useStatusTree(root: StatusRoot, isRead: boolean) {
  const threads = useAtomValue(environmentThreadShells.quietThreadShellsAtom);
  const connected = new Set(useConnectedEnvironmentIds());
  const scheduled = useAtomValue(scheduledAtom);
  const projects = useProjects();
  const { environments } = useEnvironments();
  const now = `${useNowMinute(isRead)}:00.000Z`;
  const tree = sessionsOfTree(root, threads);
  const { sessions } = tree;
  useAtomMount(
    familiesAtom(
      JSON.stringify(sessions.map(({ key, thread }) => [key, thread.lineage.rootThreadId])),
    ),
  );
  const groupId = root.kind === "group" ? root.group.id : null;
  const asked = isRead ? askAbout(sessions, connected, groupId) : [];
  const { answers, isWhole } = useAtomValue(notesAtom(JSON.stringify(asked)));
  const [last, setLast] = useState(NO_NOTES);
  // While a changed tree is asked about, the rows keep what they say.
  const isNew = asked.length > 0 && isWhole;
  if (isNew && last !== answers) setLast(answers);
  const shown = isNew ? answers : last;

  const notes: StatusNotes = {
    entries: [...shown.values()].flatMap(({ entries }) => [...entries.values()]),
    sessions: [...shown.values()].flatMap((answer) => answer.sessions),
  };
  const waking = new Set(scheduled);
  for (const { key, thread } of sessions) {
    if (thread.snoozedUntil !== null && thread.snoozedUntil > now) waking.add(key);
  }
  const nameOf = (id: EnvironmentId) =>
    environments.find(({ environmentId }) => environmentId === id)?.label ?? null;
  const machines = [...new Set(sessions.map(({ thread }) => thread.environmentId))];
  return {
    tree: buildStatusTree({ root, tree, notes, connected, waking, threads }),
    projects: new Map(
      projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
    ),
    /** Names of computers whose rows may be old. */
    away: machines.filter((id) => !connected.has(id)).map(nameOf),
    problems: [...shown].flatMap(([id, { problem }]) =>
      problem === null ? [] : [{ machine: nameOf(id), problem }],
    ),
  };
}
