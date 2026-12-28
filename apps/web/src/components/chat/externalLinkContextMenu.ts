import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { type M, getMessages, msg } from "gt-react";

import {
  browserIdOf,
  type BrowserMenuAction,
  browserMenuItems,
  isBrowserMenuAction,
  readInstalledBrowsers,
} from "../../browser/browserMenu";

type ExternalLinkContextMenuAction =
  | BrowserMenuAction
  | "copy-link"
  | "link-to-thread"
  | "unlink-from-thread";

type ExternalLinkContextMenuFailureOperation =
  | "show-link-context-menu"
  | "open-link-in-preview"
  | "open-link-external"
  | "copy-link"
  | "link-pull-request-to-thread"
  | "unlink-pull-request-from-thread";

const failureOperationOf = (
  action: ExternalLinkContextMenuAction,
): ExternalLinkContextMenuFailureOperation => {
  switch (action) {
    case "copy-link":
      return "copy-link";
    case "link-to-thread":
      return "link-pull-request-to-thread";
    case "unlink-from-thread":
      return "unlink-pull-request-from-thread";
    case "open-in:integrated":
      return "open-link-in-preview";
    default:
      return "open-link-external";
  }
};

async function externalLinkContextMenuItems(
  options: {
    readonly canOpenInPreview: boolean;
    readonly threadLinkAction?: "link-to-thread" | "unlink-from-thread" | undefined;
  },
  m: M,
): Promise<readonly ContextMenuItem<ExternalLinkContextMenuAction>[]> {
  const items = [
    ...browserMenuItems(m, options.canOpenInPreview, await readInstalledBrowsers()),
    { id: "copy-link", label: m(msg("Copy Link")) } as const,
  ];
  if (options.threadLinkAction === undefined) return items;
  return [
    {
      id: options.threadLinkAction,
      label:
        options.threadLinkAction === "link-to-thread"
          ? m(msg("Link to thread"))
          : m(msg("Unlink from thread")),
    },
    ...items,
  ];
}

interface ShowExternalLinkContextMenuOptions {
  readonly href: string;
  readonly position: { readonly x: number; readonly y: number };
  readonly canOpenInPreview?: boolean;
  readonly threadLinkAction?: "link-to-thread" | "unlink-from-thread" | undefined;
  readonly showContextMenu: (
    items: readonly ContextMenuItem<ExternalLinkContextMenuAction>[],
    position: { readonly x: number; readonly y: number },
  ) => Promise<ExternalLinkContextMenuAction | null>;
  readonly openInPreview: (href: string) => Promise<void>;
  readonly openExternal: (href: string, browserId: string | null) => Promise<void>;
  readonly copyLink: (href: string) => Promise<unknown>;
  readonly updateThreadLink?: (href: string, linked: boolean) => Promise<void>;
  readonly reportFailure: (
    operation: ExternalLinkContextMenuFailureOperation,
    cause: unknown,
  ) => void;
}

function resolveExternalWebLink(href: string | null | undefined): URL | null {
  if (!href) return null;
  try {
    const url = new URL(href.startsWith("//") ? `https:${href}` : href);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url;
  } catch {
    return null;
  }
}

export function resolveExternalWebLinkHref(href: string | null | undefined): string | null {
  return resolveExternalWebLink(href)?.href ?? null;
}

export function resolveExternalWebLinkHost(href: string | undefined): string | null {
  return resolveExternalWebLink(href)?.hostname || null;
}

export async function showExternalLinkContextMenu({
  href,
  position,
  canOpenInPreview = true,
  threadLinkAction,
  showContextMenu,
  openInPreview,
  openExternal,
  copyLink,
  updateThreadLink,
  reportFailure,
}: ShowExternalLinkContextMenuOptions): Promise<void> {
  const m = await getMessages();
  let action: ExternalLinkContextMenuAction | null;
  try {
    action = await showContextMenu(
      await externalLinkContextMenuItems({ canOpenInPreview, threadLinkAction }, m),
      position,
    );
  } catch (cause) {
    reportFailure("show-link-context-menu", cause);
    return;
  }

  try {
    if (action === null) return;
    if (action === "open-in:integrated") {
      await openInPreview(href);
    } else if (isBrowserMenuAction(action)) {
      await openExternal(href, browserIdOf(action));
    } else if (action === "copy-link") {
      await copyLink(href);
    } else if (action === "link-to-thread" || action === "unlink-from-thread") {
      await updateThreadLink?.(href, action === "link-to-thread");
    }
  } catch (cause) {
    if (action) reportFailure(failureOperationOf(action), cause);
  }
}
