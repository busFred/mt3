import { useAtomValue } from "@effect/atom-react";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useState } from "react";

import { useComposerDraftStore } from "../composerDraftStore";
import { useQuietThreadShell } from "../state/entities";
import { useEnvironmentShellStatus } from "../state/shell";
import { environmentThreadShells, useEnvironmentThread } from "../state/threads";
import { isThreadRouteSnapshotAuthoritative, resolveThreadRouteRenderState } from "../threadRoutes";

/** Whether the server no longer has a thread, and whether it is only hidden for now. */
export function useThreadGone(
  threadRef: ScopedThreadRef,
  /** Also asks about a thread that was never listed, as an older settled one is not. */
  asksUnlisted: boolean,
  /** An archived thread is not gone for a tab that goes on showing it. */
  keepsArchived = false,
): { readonly missing: boolean; readonly hidden: boolean } {
  const shell = useQuietThreadShell(threadRef);
  const status = useEnvironmentShellStatus(threadRef.environmentId);
  const hasDraft = useComposerDraftStore((store) => store.getDraftSessionByRef(threadRef) !== null);
  const [listed, setListed] = useState(shell !== null);
  if (shell !== null && !listed) setListed(true);
  const unlisted = shell === null && !hasDraft && (asksUnlisted || listed);
  const detail = useEnvironmentThread(
    unlisted ? threadRef.environmentId : null,
    unlisted ? threadRef.threadId : null,
  );
  const hidden = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom).has(
    threadKey(threadRef),
  );
  const missing =
    resolveThreadRouteRenderState({
      bootstrapComplete: isThreadRouteSnapshotAuthoritative(status),
      serverThreadExists: shell !== null,
      serverThreadDeleted: shell?.deletedAt != null,
      unlistedThreadDetail: detail,
      draftThreadExists: hasDraft,
      keepsArchived,
    }) === "missing";
  return { missing, hidden };
}
