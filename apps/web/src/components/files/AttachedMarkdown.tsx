import { useState } from "react";
import { createPortal } from "react-dom";

import ChatMarkdown from "../ChatMarkdown";
import { pageColumnsKey } from "../chat/chatColumnsStore";
import { usePageColumns } from "../pageColumns/usePageColumns";
import { ScrollArea } from "../ui/scroll-area";
import { FILE_FLOW_CLASS, FILE_LANE, fileLaneStyle } from "./fileColumns";
import { selectRenderedContentOnSelectAll } from "./fileSurfaceChrome";
import { RenderedMarkdownFind } from "./RenderedMarkdownFind";

const wholeText = (content: HTMLElement) => content.querySelectorAll("[data-markdown-find-row]");

/** The rendered view of a Markdown file that is read at once. */
export function AttachedMarkdown(props: {
  readonly fileKey: string;
  /** Names the file for its own choice of columns. */
  readonly columnsKey: string;
  readonly text: string;
  /** Takes the columns button. Null before it is there; absent where the text has one column. */
  readonly columnsSlot: HTMLElement | null | undefined;
}) {
  const [content, setContent] = useState<HTMLElement | null>(null);
  const columns = usePageColumns({
    pageKey: pageColumnsKey("file", props.columnsKey),
    follows: null,
    scroller: content?.parentElement ?? null,
    content,
    flows: wholeText,
    keepsPlace: true,
    ...FILE_LANE,
  });
  return (
    <RenderedMarkdownFind
      fileKey={props.fileKey}
      content={props.text}
      rowCount={1}
      onPaint={columns.controller.paintHighlights}
    >
      <ScrollArea
        className="min-h-0 flex-1"
        style={fileLaneStyle(columns)}
        aria-keyshortcuts="Space Shift+Space"
        onKeyDown={selectRenderedContentOnSelectAll}
      >
        {props.columnsSlot === undefined ? null : columns.probe}
        {columns.notes}
        <div ref={setContent} className="relative py-5">
          <div className={FILE_FLOW_CLASS} data-columns-flow data-markdown-find-row={0}>
            <ChatMarkdown
              text={props.text}
              cwd={undefined}
              className="mx-auto max-w-(--file-lane) px-6"
            />
          </div>
        </div>
      </ScrollArea>
      {props.columnsSlot ? createPortal(columns.control, props.columnsSlot) : null}
    </RenderedMarkdownFind>
  );
}
