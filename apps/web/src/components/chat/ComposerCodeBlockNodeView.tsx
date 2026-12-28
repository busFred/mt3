import {
  NodeViewContent,
  NodeViewWrapper,
  useEditorState,
  type NodeViewProps,
} from "@tiptap/react";
import { useGT } from "gt-react";
import { WrapTextIcon } from "lucide-react";
import { useState } from "react";

import { languageOfInfoString, withInfoStringLanguage } from "~/composer-code-languages";

import { useRenderedAppearance } from "../../hooks/useTheme";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { MarkdownCodeBlockFrame } from "./MarkdownCodeBlock";
import { ComposerCodeBlockLanguagePicker } from "./ComposerCodeBlockLanguagePicker";

export function ComposerCodeBlockNodeView({
  node,
  editor,
  getPos,
  updateAttributes,
}: NodeViewProps) {
  const resolvedTheme = useRenderedAppearance();
  const isEditable = useEditorState({
    editor,
    selector: ({ editor: current }) => current.isEditable,
  });
  const gt = useGT();
  const [wrapped, setWrapped] = useState(true);
  const wrapLabel = wrapped ? gt`Disable line wrap` : gt`Wrap lines`;
  const info = typeof node.attrs.language === "string" ? node.attrs.language : "";
  const language = languageOfInfoString(info);

  const changeLanguage = (next: string) => {
    if (!editor.isEditable) return;
    updateAttributes({ language: withInfoStringLanguage(info, next) });
    const position = getPos();
    if (typeof position === "number") {
      editor
        .chain()
        .focus(position + 1 + node.content.size)
        .run();
    }
  };

  return (
    <MarkdownCodeBlockFrame
      as={NodeViewWrapper}
      language={language || "text"}
      fenceTitle={null}
      theme={resolvedTheme}
      wrapped={wrapped}
      headerProps={{ contentEditable: false }}
      actions={
        <SharedTooltipTrigger
          label={wrapLabel}
          render={
            <Button
              type="button"
              variant={wrapped ? "secondary" : "ghost-muted"}
              size="icon-xs"
              aria-pressed={wrapped}
              // The caret stays in the text.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => setWrapped(!wrapped)}
              aria-label={wrapLabel}
            />
          }
        >
          <WrapTextIcon className="size-3" />
        </SharedTooltipTrigger>
      }
      title={
        <ComposerCodeBlockLanguagePicker
          language={language}
          theme={resolvedTheme}
          disabled={!isEditable}
          onChange={changeLanguage}
        />
      }
    >
      <div className="chat-markdown-shiki">
        <pre className="max-w-full overflow-x-auto px-3 pt-1 pb-2">
          <NodeViewContent<"code">
            as="code"
            className="block min-h-[1lh] font-mono text-inherit [overflow-wrap:anywhere]"
            // The component writes its own white-space into the style.
            style={{ whiteSpace: wrapped ? "pre-wrap" : "pre" }}
          />
        </pre>
      </div>
    </MarkdownCodeBlockFrame>
  );
}
