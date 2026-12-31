import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { T } from "gt-react";

import { useArchivedThreadActions } from "../../hooks/useArchivedThreadActions";
import { Button } from "../ui/button";
import { ReadOnlyComposerBar, ReadOnlyComposerLead } from "./ReadOnlyComposerBar";

const NO_LIST = () => {};

/** Stands where the message box was, as an archived session takes no messages. */
export function ArchivedSessionBar({
  thread,
  canUnarchive,
}: {
  readonly thread: Pick<EnvironmentThreadShell, "id" | "environmentId" | "title">;
  readonly canUnarchive: boolean;
}) {
  const { pendingKeys, handleThreadAction } = useArchivedThreadActions(NO_LIST);
  const pending = pendingKeys.has(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)));
  return (
    <ReadOnlyComposerBar
      actions={
        <Button
          size="sm"
          variant="outline"
          disabled={!canUnarchive || pending}
          onClick={() => void handleThreadAction("unarchive", thread)}
        >
          <T>Unarchive</T>
        </Button>
      }
    >
      <ReadOnlyComposerLead>
        <span className="min-w-0 text-foreground">
          <T>This session is archived</T>
        </span>
      </ReadOnlyComposerLead>
    </ReadOnlyComposerBar>
  );
}
