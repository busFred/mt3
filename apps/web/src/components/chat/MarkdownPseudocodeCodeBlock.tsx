import { useGT } from "gt-react";
import { CodeIcon, ScrollTextIcon } from "lucide-react";
import { lazy, Suspense, use } from "react";

import type { DiffThemeName } from "../../lib/diffRendering";
import { loadOptionalChunk } from "../../lib/chunkReloadGuard";
import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { MarkdownCodeBlock, SuspenseShikiCodeBlock } from "./MarkdownCodeBlock";
import { findRevealRef, MarkdownFindContext } from "./markdownFindContext";
import { useTimelineRowState } from "./timelineRowState";

const PseudocodeBlock = lazy(() => loadOptionalChunk(() => import("./PseudocodeBlock")));

export function MarkdownPseudocodeCodeBlock({
  code,
  copyMarkdown,
  language,
  fenceTitle,
  theme,
  codeTheme,
  math,
  isStreaming,
}: {
  code: string;
  /** What a selection that holds the drawn block copies. */
  copyMarkdown: string;
  language: string;
  fenceTitle: string | null;
  theme: "light" | "dark";
  codeTheme: DiffThemeName;
  math: boolean;
  /** Its end is still to come, so there is nothing to draw yet. */
  isStreaming: boolean;
}) {
  const gt = useGT();
  const [showCode, setShowCode] = useTimelineRowState(`source:${code}`, false);
  const searching = use(MarkdownFindContext);
  const sourceRevealRef = findRevealRef(() => setShowCode(true));
  const canDraw = !isStreaming && code.trim().length > 0;
  const isDrawn = canDraw && !showCode;
  const toggleLabel = showCode ? gt`Show pseudocode` : gt`Show code`;
  const plainCode = (
    <pre>
      <code>{code}</code>
    </pre>
  );
  const highlightedCode = (
    <RenderErrorBoundary resetKeys={[code, language, codeTheme, isStreaming]} fallback={plainCode}>
      <Suspense fallback={plainCode}>
        <SuspenseShikiCodeBlock
          className={`language-${language}`}
          code={code}
          themeName={codeTheme}
          isStreaming={isStreaming}
        />
      </Suspense>
    </RenderErrorBoundary>
  );
  return (
    <div className="chat-markdown-pseudocode">
      <MarkdownCodeBlock
        code={code}
        language={language}
        fenceTitle={fenceTitle}
        theme={theme}
        isStreaming={isStreaming}
        canWrap={!isDrawn}
        title={isDrawn ? <span>{fenceTitle}</span> : undefined}
        viewToggle={
          canDraw ? (
            <SharedTooltipTrigger
              render={
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  onClick={() => setShowCode(!showCode)}
                  aria-label={toggleLabel}
                />
              }
              label={toggleLabel}
            >
              {showCode ? <ScrollTextIcon className="size-3" /> : <CodeIcon className="size-3" />}
            </SharedTooltipTrigger>
          ) : null
        }
      >
        {isDrawn ? (
          <RenderErrorBoundary resetKeys={[code, math]} fallback={highlightedCode}>
            <Suspense
              fallback={
                <pre data-thread-find-ignore>
                  <code>{code}</code>
                </pre>
              }
            >
              <PseudocodeBlock source={code} math={math} copyMarkdown={copyMarkdown}>
                {highlightedCode}
              </PseudocodeBlock>
            </Suspense>
            {searching ? (
              <pre ref={sourceRevealRef} hidden aria-hidden>
                {code}
              </pre>
            ) : null}
          </RenderErrorBoundary>
        ) : (
          highlightedCode
        )}
      </MarkdownCodeBlock>
    </div>
  );
}
