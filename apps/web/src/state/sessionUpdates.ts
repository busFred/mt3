import {
  createSessionUpdateEnvironmentAtoms,
  type SessionUpdateLists,
} from "@t3tools/client-runtime/state/session-updates";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SessionUpdateRow } from "@t3tools/contracts/sessionUpdates";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { connectionAtomRuntime } from "../connection/runtime";
import { serverEnvironment } from "./server";

export const sessionUpdateEnvironment = createSessionUpdateEnvironmentAtoms(connectionAtomRuntime);

const NO_LISTS: SessionUpdateLists = new Map();
const NO_ROWS: readonly SessionUpdateRow[] = [];

// Its own atom, so that a push of provider status does not read every list again.
const keepsUpdatesAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
        .sessionUpdates === true,
  ),
);

/** Whether a machine can put a settled page in the archive. */
export const archivesUpdatesAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
        .sessionUpdateArchive === true,
  ),
);

/** A machine's pages by session, or null while they are not known: not read yet, or not supported. */
export const sessionUpdateListsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): SessionUpdateLists | null =>
    get(keepsUpdatesAtom(environmentId))
      ? AsyncResult.getOrElse(
          get(sessionUpdateEnvironment.live({ environmentId, input: {} })),
          () => null,
        )
      : null,
  ),
);

/** One session's pages in the order of the list. It changes only with this session's own pages. */
export const sessionUpdateRowsAtom = Atom.family((threadKey: string) => {
  const ref = parseScopedThreadKey(threadKey);
  return Atom.make((get) =>
    ref === null
      ? NO_ROWS
      : ((get(sessionUpdateListsAtom(ref.environmentId)) ?? NO_LISTS).get(ref.threadId) ?? NO_ROWS),
  );
});
