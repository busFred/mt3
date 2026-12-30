import { useAtomValue } from "@effect/atom-react";
import {
  atomCommandFailureMessage,
  type AtomCommandResult,
  isAtomCommandInterrupted,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import { formatUpdateLink } from "@t3tools/shared/updateLinks";
import { getMessages, msg, useGT, type Msg } from "gt-react";

import { requestConfirmDialog } from "~/confirmDialog";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { updatePageSurfaceId } from "~/pageColumn.logic";
import { useRightPanelStore } from "~/rightPanelStore";
import { sessionUpdateEnvironment } from "~/state/sessionUpdates";
import { useAtomCommand } from "~/state/use-atom-command";
import { loadedVscodeLayout } from "~/vscodeLayout";
import { stackedThreadToast, toastManager } from "../ui/toast";

type Page = { readonly id: SessionUpdateId; readonly name: string };

const CLIPBOARD_TARGET = {
  target: "update page link",
  unavailableMessage: msg("Clipboard API is unavailable while copying the link."),
  failureMessage: msg("Failed to copy the link to the clipboard."),
};

async function reportFailure<A, E>(result: AtomCommandResult<A, E>, title: Msg | string) {
  if (result._tag === "Success") return true;
  if (!isAtomCommandInterrupted(result)) {
    const m = await getMessages();
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: m(title),
        description: atomCommandFailureMessage(result, m),
      }),
    );
  }
  return false;
}

/** Puts an update page away as done or in the archive, or takes it back. False when that failed. */
export function useSettleUpdatePage() {
  const setSettled = useAtomCommand(sessionUpdateEnvironment.setSettled, { reportFailure: false });
  return async (
    { environmentId, threadId }: ScopedThreadRef,
    id: SessionUpdateId,
    to: "open" | "settled" | "archived",
  ) =>
    reportFailure(
      await setSettled({
        environmentId,
        input: {
          threadId,
          id,
          isSettled: to !== "open",
          ...(to === "archived" ? { isArchived: true } : {}),
        },
      }),
      to === "open"
        ? msg("Could not open the page again")
        : to === "settled"
          ? msg("Could not settle the page")
          : msg("Could not archive the page"),
    );
}

/** What the owner can do to the update pages of a session, wherever a page stands. */
export function useUpdatePageActions({ environmentId, threadId }: ScopedThreadRef) {
  const gt = useGT();
  const view = useOwnerWindow();
  const canChange = useAtomValue(sessionUpdateEnvironment.setSettled.permissionAtom(environmentId));
  const settle = useSettleUpdatePage();
  const markUnread = useAtomCommand(sessionUpdateEnvironment.markUnread, { reportFailure: false });
  const move = useAtomCommand(sessionUpdateEnvironment.move, { reportFailure: false });
  const remove = useAtomCommand(sessionUpdateEnvironment.delete, { reportFailure: false });
  return {
    canChange,
    setSettled: ({ id }: Pick<Page, "id">, isSettled: boolean) =>
      settle({ environmentId, threadId }, id, isSettled ? "settled" : "open"),
    archive: ({ id }: Pick<Page, "id">) => settle({ environmentId, threadId }, id, "archived"),
    markUnread: async ({ id }: Pick<Page, "id">) =>
      reportFailure(
        await markUnread({ environmentId, input: { threadId, id } }),
        msg("Could not mark the page as unread"),
      ),
    /** Puts an open page before another one, or last. False when it stayed where it was. */
    move: async (id: SessionUpdateId, beforeId: SessionUpdateId | null) =>
      reportFailure(
        await move({ environmentId, input: { threadId, id, beforeId } }),
        msg("Could not move the page"),
      ),
    copyLink: async ({ id, name }: Page) => {
      const link = { environmentId, threadId, pageId: id };
      try {
        await writeTextToClipboard(formatUpdateLink(link, name), CLIPBOARD_TARGET);
      } catch (error) {
        const m = await getMessages();
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(CLIPBOARD_TARGET.failureMessage),
            description: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    },
    remove: async ({ id, name }: Page) => {
      const message = `${gt`Delete "${{ name }}"?`}\n${gt`The page and its earlier versions are gone for good.`}`;
      const confirmed =
        (await requestConfirmDialog(message, { variant: "destructive" }, view)) ??
        view.confirm(message);
      if (!confirmed) return;
      const removed = await reportFailure(
        await remove({ environmentId, input: { threadId, id } }),
        msg("Could not delete the page"),
      );
      if (removed) {
        const ref = { environmentId, threadId };
        useRightPanelStore.getState().closeSurface(ref, updatePageSurfaceId(id));
        loadedVscodeLayout()?.closeUpdatePageInChats(ref, id);
      }
    },
  };
}
