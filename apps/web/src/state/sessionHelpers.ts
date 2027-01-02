import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { figuresAndUpdatesEnabledAtom } from "../components/chat/figuresAndUpdatesEnabled";
import { startedBy } from "../components/statusPage/statusTree.logic";
import { environmentSummaries } from "./presentation";
import { environmentShell } from "./shell";
import { environmentThreadShells } from "./threads";

const NO_THREADS: readonly ThreadId[] = [];

/** Finished helpers come only with the family of an open session; the server names who has some. */
export const threadsWithSubagentsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get): readonly ThreadId[] =>
      Option.getOrNull(get(environmentShell.stateValueAtom(environmentId)).snapshot)
        ?.threadsWithSubagents ?? NO_THREADS,
  ),
);

export const reuseSameKeys = (
  previous: ReadonlySet<string> | undefined,
  next: ReadonlySet<string>,
): ReadonlySet<string> =>
  previous && previous.size === next.size && [...next].every((key) => previous.has(key))
    ? previous
    : next;

/** The sessions that started others, where figures and updates are not switched off. */
export const sessionsWithStatusAtom = Atom.make((get): ReadonlySet<string> => {
  const keys = new Set<string>();
  const add = (ref: ScopedThreadRef) => {
    if (get(figuresAndUpdatesEnabledAtom(ref.environmentId))) keys.add(scopedThreadKey(ref));
  };
  for (const thread of get(environmentThreadShells.quietThreadShellsAtom)) {
    const parent = thread.archivedAt === null ? startedBy(thread) : null;
    if (parent !== null) add(parent);
  }
  for (const environmentId of get(environmentSummaries.connectedEnvironmentIdsAtom)) {
    for (const threadId of get(threadsWithSubagentsAtom(environmentId))) {
      add(scopeThreadRef(environmentId, threadId));
    }
  }
  return reuseSameKeys(Option.getOrUndefined(get.self<ReadonlySet<string>>()), keys);
}).pipe(Atom.withLabel("web-sessions-with-status"));

const hasStatusAtom = Atom.family((threadKey: string) =>
  Atom.make((get) => get(sessionsWithStatusAtom).has(threadKey)),
);

/** Whether a Status page of this session has something to show. */
export const useHasStatus = (threadKey: string) => useAtomValue(hasStatusAtom(threadKey));
