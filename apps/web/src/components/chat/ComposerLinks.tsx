import {
  type ComposerLink,
  composerLinkElements,
  composerLinkPosition,
} from "@t3tools/client-runtime/composer-editor/links";
import { resolveMarkdownFileLink } from "@t3tools/shared/markdownLinks";
import type { Editor } from "@tiptap/core";
import { T, useGT } from "gt-react";
import { LinkIcon } from "lucide-react";
import { type MouseEvent, use, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { isMacPlatform } from "~/lib/utils";
import { ComposerContextActionsContext } from "../composerContextActions";
import { ContextChip, ContextChipLabel } from "../ContextChip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { resolveExternalWebLinkHref, resolveExternalWebLinkHost } from "./externalLinkContextMenu";
import { MarkdownLinkFavicon } from "./MarkdownExternalLink";
import { WorkspaceEntryIcon } from "./WorkspaceEntryIcon";

/** Draws the links of the message box in the places the editor keeps for them. */
export function ComposerLinks({ editor }: { editor: Editor }) {
  const elements = composerLinkElements(editor);
  const links = useSyncExternalStore(elements.subscribe, elements.read);
  return Array.from(links, ([element, link]) =>
    createPortal(
      <ComposerLinkChip editor={editor} element={element} link={link} />,
      element,
      link.id,
    ),
  );
}

function ComposerLinkChip({
  editor,
  element,
  link: { label, destination },
}: {
  editor: Editor;
  element: HTMLElement;
  link: ComposerLink;
}) {
  const gt = useGT();
  const { cwd, environmentId, openLink, openMention } = use(ComposerContextActionsContext);
  const isMac = isMacPlatform(navigator.platform);
  const url = resolveExternalWebLinkHref(destination);
  const host = resolveExternalWebLinkHost(destination);
  const path = url ? null : (resolveMarkdownFileLink(destination, cwd)?.position.path ?? null);
  const edit = () => {
    const position = composerLinkPosition(editor.view, element);
    if (position !== null) editor.chain().focus().setTextSelection(position).run();
  };
  const onClick = (event: MouseEvent<HTMLElement>) => {
    if (isMac ? event.metaKey : event.ctrlKey) edit();
    else if (url && openLink) openLink(event, url);
    else if (path) openMention(path);
    else edit();
  };
  return (
    <SharedTooltipTrigger
      render={
        <ContextChip
          kind="mention"
          render={<button type="button" />}
          className="inline text-start [&_svg]:inline-block"
          aria-label={gt`Open ${{ destination }}`}
          data-composer-link-chip=""
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClick}
        >
          {host ? (
            <MarkdownLinkFavicon host={host} />
          ) : (
            <span className="me-[0.2em] inline-block align-[-0.125em]" aria-hidden>
              {path ? (
                <WorkspaceEntryIcon
                  path={path}
                  environmentId={environmentId}
                  cwd={cwd}
                  theme={
                    element.ownerDocument.documentElement.classList.contains("dark")
                      ? "dark"
                      : "light"
                  }
                />
              ) : (
                <LinkIcon />
              )}
            </span>
          )}
          <ContextChipLabel className="inline whitespace-normal [overflow-wrap:anywhere]">
            {label}
          </ContextChipLabel>
        </ContextChip>
      }
      label={
        <>
          <p className="[overflow-wrap:anywhere]">{destination}</p>
          <p>{isMac ? <T>⌘ and click to edit</T> : <T>Ctrl and click to edit</T>}</p>
        </>
      }
    />
  );
}
