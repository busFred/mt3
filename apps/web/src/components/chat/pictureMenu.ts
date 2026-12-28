import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ContextMenuItem, ContextMenuSource } from "@t3tools/contracts/ipc";
import { msg } from "gt-react";
import type { KeyboardEvent, MouseEvent } from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import type { MessageResolver } from "../../i18n/messages";
import { readLocalApi } from "../../localApi";
import { stackedThreadToast, toastManager } from "../ui/toast";

export interface PictureMenuPlace {
  readonly position: { readonly x: number; readonly y: number };
  readonly source: ContextMenuSource;
  readonly document: Document;
}

/** Opens a picture's menu from a right-click, Shift+F10 or the menu key. */
export const pictureMenuTriggers = (onMenu: (place: PictureMenuPlace) => void) => ({
  onContextMenu: (event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    onMenu({
      position:
        event.clientX === 0 && event.clientY === 0
          ? { x: bounds.left, y: bounds.bottom }
          : { x: event.clientX, y: event.clientY },
      source: contextMenuSourceOf(event),
      document: event.currentTarget.ownerDocument,
    });
  },
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => openContextMenuFromKeyboard(event),
});

/** What a picture of an unsent message can do. An action it cannot do now is left out. */
export async function showPictureMenu(
  m: MessageResolver,
  { position, source, document }: PictureMenuPlace,
  actions: {
    readonly name: () => void;
    readonly describe: () => void;
    readonly replace: ((file: File) => void) | undefined;
    readonly copy: (() => Promise<void>) | undefined;
  },
): Promise<void> {
  const items: ContextMenuItem<"name" | "describe" | "replace" | "copy">[] = [
    { id: "name", label: m(msg("Name it here in the text")) },
    { id: "describe", label: m(msg("Edit description…")) },
  ];
  if (actions.replace) items.push({ id: "replace", label: m(msg("Replace picture…")) });
  if (actions.copy) items.push({ id: "copy", label: m(msg("Copy picture")) });
  const picked = await readLocalApi()?.contextMenu.show(items, position, source);
  if (picked === "name") actions.name();
  if (picked === "describe") actions.describe();
  if (picked === "replace") {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file) actions.replace?.(file);
    });
    input.click();
  }
  if (picked !== "copy" || !actions.copy) return;
  const copied = await settlePromise(actions.copy);
  if (copied._tag === "Success") return;
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: m(msg("Could not copy image")),
      description: thrownErrorMessage(squashAtomCommandFailure(copied), m),
    }),
  );
}
