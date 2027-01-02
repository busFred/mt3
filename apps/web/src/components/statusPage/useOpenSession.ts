import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { MouseEvent } from "react";

import { useLayoutMode } from "~/hooks/useSettings";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { paneWindowIdOf } from "~/threadPopoutStore";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useVscodeLayout } from "~/vscodeLayout";

/** How a session opens from a row: as in the session list, with Alt to the side. */
export function useOpenSession() {
  const view = useOwnerWindow();
  const router = useRouter();
  const navigate = useNavigate();
  const layout = useVscodeLayout(useLayoutMode() === "vscode");
  const open = (threadRef: ScopedThreadRef, mode: "preview" | "pinned" | "side") => {
    if (layout === null) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(threadRef),
      });
      return;
    }
    const target = { kind: "server", threadRef } as const;
    if (mode === "side") layout.openThreadToSide(target);
    else void layout.openThreadInChatPane(router, target, mode, paneWindowIdOf(view));
  };
  const onRow = (threadRef: ScopedThreadRef) => (event: MouseEvent) => {
    if (event.type === "auxclick" && event.button !== 1) return;
    event.preventDefault();
    const keep = event.metaKey || event.ctrlKey || event.button === 1 || event.type === "dblclick";
    open(threadRef, event.altKey ? "side" : keep ? "pinned" : "preview");
  };
  return {
    open,
    rowProps: (threadRef: ScopedThreadRef) => {
      const onOpen = onRow(threadRef);
      return { onClick: onOpen, onDoubleClick: onOpen, onAuxClick: onOpen };
    },
  };
}
