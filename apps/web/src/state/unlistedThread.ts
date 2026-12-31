import type { OrchestrationV2ThreadLinkMetadata } from "@t3tools/contracts/orchestrationV2";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { useAnyEnvironmentHiding, useQuietThreadShellSelector } from "./entities";
import { orchestrationEnvironment } from "./orchestration";
import { useEnvironmentQuery } from "./query";
import { useEnvironmentShellStatus } from "./shell";

/**
 * The name and project of a session the live list leaves out, as an archived one, without loading
 * its chat. While a tag filter hides sessions, only the archive says which names may show.
 */
export function useUnlistedThread(
  ref: ScopedThreadRef | null,
): Pick<OrchestrationV2ThreadLinkMetadata, "title" | "projectId"> | null {
  const isListed = useQuietThreadShellSelector(ref, (shell) => shell !== null);
  const status = useEnvironmentShellStatus(ref?.environmentId ?? null);
  const isHiding = useAnyEnvironmentHiding();
  const unlisted = !isListed && status === "live" ? ref : null;
  const lookup = useEnvironmentQuery(
    unlisted !== null && !isHiding
      ? orchestrationEnvironment.threadLinkMetadata({
          environmentId: unlisted.environmentId,
          input: { threadIds: [unlisted.threadId] },
        })
      : null,
  );
  const { snapshots } = useArchivedThreadSnapshots(
    unlisted !== null && isHiding ? [unlisted.environmentId] : [],
  );
  if (unlisted === null) return null;
  return isHiding
    ? (snapshots[0]?.snapshot.threads.find(({ id }) => id === unlisted.threadId) ?? null)
    : (lookup.data?.[unlisted.threadId] ?? null);
}
