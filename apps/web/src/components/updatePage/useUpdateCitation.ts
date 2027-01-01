import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import { MessageId } from "@t3tools/contracts/baseSchemas";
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
  const { link, prefix, suffix } = place;
  const words = { text: diff, start: 0, end: 0, prefix, suffix };
  /** The cited words as a page marks them, which has the attributes of a message. */
  const citation: AssistantCitation = {
    version: 1,
    environmentId: link.environmentId,
    threadId: link.threadId,
    messageId: MessageId.make(`update:${link.pageId}`),
    ...words,
  };
  const open = (mode: "preview" | "side") => {
    askForSection(link, link.pageId, place.sectionId, words);
    openPage(link, link.pageId, mode);
  };
  const handlers = {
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
  return { open, handlers, citation };
}
