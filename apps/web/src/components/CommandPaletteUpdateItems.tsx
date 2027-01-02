import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { CircleCheckIcon, FileChartColumnIcon, RotateCcwIcon } from "lucide-react";

import { useLayoutMode } from "../hooks/useSettings";
import { selectThreadRightPanelState, useRightPanelStore } from "../rightPanelStore";
import { useQuietThreadShell } from "../state/entities";
import { useHasStatus } from "../state/sessionHelpers";
import { sessionUpdateEnvironment, sessionUpdateRowsAtom } from "../state/sessionUpdates";
import { paneWindowInUse } from "../threadPopoutStore";
import { useVscodeLayout } from "../vscodeLayout";
import {
  ADDON_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteSubmenuItem,
  ITEM_ICON_CLASS,
} from "./CommandPalette.logic";
import { useFiguresAndUpdatesEnabled } from "./chat/figuresAndUpdatesEnabled";
import { useOpenStatus } from "./statusPage/useOpenStatus";
import { useOpenUpdatePage } from "./updatePage/useOpenUpdatePage";
import { useSettleUpdatePage } from "./updatePage/useUpdatePageActions";
import { UpdateMark } from "./updatePage/UpdateMark";

/** Settles the update page in front, and lists the open session's pages. */
export function useCommandPaletteUpdateItems(
  threadRef: ScopedThreadRef | null,
): ReadonlyArray<CommandPaletteActionItem | CommandPaletteSubmenuItem> {
  const gt = useGT();
  const layout = useVscodeLayout(useLayoutMode() === "vscode");
  const openPage = useOpenUpdatePage();
  const settle = useSettleUpdatePage();
  const openStatus = useOpenStatus();
  const hasStatus = useHasStatus(threadRef === null ? "" : scopedThreadKey(threadRef));
  const isEnabled = useFiguresAndUpdatesEnabled(threadRef?.environmentId ?? null);
  const group = useQuietThreadShell(threadRef)?.group ?? null;
  const panelPage = useRightPanelStore((state) => {
    if (threadRef === null) return null;
    const { isOpen, activeSurfaceId, surfaces } = selectThreadRightPanelState(
      state.byThreadKey,
      threadRef,
    );
    const active = isOpen ? surfaces.find(({ id }) => id === activeSurfaceId) : undefined;
    return active?.kind === "update-page" ? active.pageId : null;
  });
  const front = layout
    ? layout.frontUpdatePage(paneWindowInUse())
    : threadRef && panelPage && { threadRef, pageId: panelPage };
  const rows = useAtomValue(
    sessionUpdateRowsAtom(threadRef === null ? "" : scopedThreadKey(threadRef)),
  );
  const frontRow =
    useAtomValue(sessionUpdateRowsAtom(front ? scopedThreadKey(front.threadRef) : "")).find(
      ({ id }) => id === front?.pageId,
    ) ?? null;
  const canSettle = useAtomValue(
    sessionUpdateEnvironment.setSettled.permissionAtom(
      front ? front.threadRef.environmentId : null,
    ),
  );
  const items: Array<CommandPaletteActionItem | CommandPaletteSubmenuItem> = [];
  const statusItem = (
    value: string,
    title: string,
    open: () => void,
  ): CommandPaletteActionItem => ({
    kind: "action",
    value,
    title,
    searchTerms: ["status", "sessions", "helpers", "subagents", "tree", "who works on what"],
    icon: <FileChartColumnIcon className={ITEM_ICON_CLASS} />,
    run: async () => open(),
  });
  if (threadRef && hasStatus)
    items.push(
      statusItem("action:status-page", gt`Open the status of this session`, () =>
        openStatus.ofSession(threadRef),
      ),
    );
  if (group && isEnabled)
    items.push(
      statusItem("action:group-status-page", gt`Open the status of "${{ name: group.name }}"`, () =>
        openStatus.ofGroup(group.id),
      ),
    );
  if (front && frontRow && canSettle) {
    const { isSettled, name } = frontRow;
    const Icon = isSettled ? RotateCcwIcon : CircleCheckIcon;
    items.push({
      kind: "action",
      value: "action:update-page-settle",
      title: isSettled
        ? gt`Open the update "${{ name }}" again`
        : gt`Settle the update "${{ name }}"`,
      searchTerms: ["update", "page", "settle", "done", "open again", name],
      icon: <Icon className={ITEM_ICON_CLASS} />,
      run: async () =>
        void (await settle(front.threadRef, frontRow.id, isSettled ? "open" : "settled")),
    });
  }
  if (threadRef && rows.length > 0) {
    items.push({
      kind: "submenu",
      value: "action:update-pages",
      title: gt`Open an update…`,
      searchTerms: ["update", "updates", "page", "report"],
      icon: <FileChartColumnIcon className={ITEM_ICON_CLASS} />,
      addonIcon: <FileChartColumnIcon className={ADDON_ICON_CLASS} />,
      groups: [
        {
          value: "update-pages",
          label: gt`Updates of this session`,
          items: rows.map((row): CommandPaletteActionItem => ({
            kind: "action",
            value: `update-page:${row.id}`,
            title: row.name,
            ...(row.isSettled
              ? {
                  description: row.isArchived
                    ? gt({ context: "state of an update page" })`Archived`
                    : gt({ context: "state of an update page" })`Settled`,
                }
              : {}),
            ...(row.mark ? { titleTrailingContent: <UpdateMark mark={row.mark} /> } : {}),
            searchTerms: ["update", "page", row.name],
            icon: <FileChartColumnIcon className={ITEM_ICON_CLASS} />,
            run: async () => openPage(threadRef, row.id, "kept"),
          })),
        },
      ],
    });
  }
  return items;
}
