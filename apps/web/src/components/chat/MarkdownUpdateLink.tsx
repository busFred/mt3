import { formatUpdateLink, updateLinkHref, type UpdateLink } from "@t3tools/shared/updateLinks";
import { useGT } from "gt-react";
import { type MouseEvent, type ReactNode, use } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { useLayoutMode } from "../../hooks/useSettings";
import { SideThreadsOpenContext } from "../../hooks/useSideThreadTrigger";
import { readLocalApi } from "../../localApi";
import { useOpenUpdatePage } from "../updatePage/useOpenUpdatePage";
import { useUpdatePageActions } from "../updatePage/useUpdatePageActions";

/** A link to an update page: a click opens the page, Ctrl or the middle button to the side. */
export function MarkdownUpdateLink({
  link,
  label,
  className,
  children,
}: {
  readonly link: UpdateLink;
  readonly label: string;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const canOpen = use(SideThreadsOpenContext);
  const hasTabs = useLayoutMode() === "vscode";
  const openPage = useOpenUpdatePage();
  const { copyLink } = useUpdatePageActions(link);
  const open = (mode: "preview" | "side") => openPage(link, link.pageId, mode);
  if (!canOpen) return <span>{children}</span>;
  const openMenu = async (event: MouseEvent) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    const clicked = await api.contextMenu.show(
      [
        ...(hasTabs
          ? [
              { id: "chat" as const, label: gt`Open with session` },
              { id: "tab" as const, label: gt`Open in new tab` },
            ]
          : [
              {
                id: "open" as const,
                label: gt({ context: "verb, open the linked page" })`Open`,
              },
            ]),
        { id: "side", label: gt`Open to the side` },
        { id: "copy", label: gt`Copy link`, separatorBefore: true },
      ] as const,
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (clicked === "copy") void copyLink({ id: link.pageId, name: label });
    else if (clicked === "chat" || clicked === "tab") openPage(link, link.pageId, "kept", clicked);
    else if (clicked) open(clicked === "side" ? "side" : "preview");
  };
  return (
    <a
      href={updateLinkHref(link)}
      className={className}
      draggable={false}
      data-markdown-copy={formatUpdateLink(link, label)}
      onClick={(event) => {
        event.preventDefault();
        open(event.ctrlKey || event.metaKey ? "side" : "preview");
      }}
      onMouseDown={(event) => {
        // Keeps the browser's autoscroll from starting under a middle click.
        if (event.button === 1) event.preventDefault();
      }}
      onAuxClick={(event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        open("side");
      }}
      onContextMenu={(event) => void openMenu(event)}
    >
      {children}
    </a>
  );
}
