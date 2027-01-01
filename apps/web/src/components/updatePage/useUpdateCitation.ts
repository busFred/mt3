import { parseUpdateCitationSectionId } from "@t3tools/shared/updateLinks";
import { type MouseEvent, use } from "react";

import { SideThreadsOpenContext } from "~/hooks/useSideThreadTrigger";
import { askForSection } from "./sectionJump";
import { useOpenUpdatePage } from "./useOpenUpdatePage";

/** Opens the page of a citation at its words; null when it cites no page or none can open here. */
export function useUpdateCitation({
  sectionId,
  diff,
}: {
  readonly sectionId: string;
  readonly diff: string;
}) {
  const canOpen = use(SideThreadsOpenContext);
  const openPage = useOpenUpdatePage();
  const place = parseUpdateCitationSectionId(sectionId);
  if (place === null || !canOpen) return null;
  const open = (mode: "preview" | "side") => {
    const { link, prefix, suffix } = place;
    askForSection(link, link.pageId, place.sectionId, {
      text: diff,
      start: 0,
      end: 0,
      prefix,
      suffix,
    });
    openPage(link, link.pageId, mode);
  };
  return {
    onClick: (event: MouseEvent) => open(event.ctrlKey || event.metaKey ? "side" : "preview"),
    // Keeps the browser's autoscroll from starting under a middle click.
    onMouseDown: (event: MouseEvent) => {
      if (event.button === 1) event.preventDefault();
    },
    onAuxClick: (event: MouseEvent) => {
      if (event.button !== 1) return;
      event.preventDefault();
      open("side");
    },
  };
}
