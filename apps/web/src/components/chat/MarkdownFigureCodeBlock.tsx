import { lazy, Suspense, type ReactNode } from "react";

import { loadOptionalChunk } from "../../lib/chunkReloadGuard";
import { RenderErrorBoundary } from "../RenderErrorBoundary";
import type { FigurePlace } from "./figureFiles";

const FigureBlock = lazy(() => loadOptionalChunk(() => import("./FigureBlock")));

export const isFigureFence = (language: string) => language.toLowerCase() === "figure";
/** Cheap, for every answer: the reader is loaded only for one that may hold a figure. */
export const mayHoldFigure = (text: string) => /(?:```|~~~)[ \t]*figure/i.test(text);

export function MarkdownFigureCodeBlock({
  code,
  copyMarkdown,
  environmentId,
  folder,
  isStreaming,
  children,
}: FigurePlace & {
  code: string;
  /** What a selection that holds the drawn figure copies. */
  copyMarkdown: string;
  /** Its end is still to come, so there is nothing to draw yet. */
  isStreaming: boolean;
  /** The code, shown when it cannot be drawn. */
  children: ReactNode;
}) {
  const text = (
    <pre data-thread-find-ignore className="text-xs whitespace-pre-wrap text-muted-foreground">
      <code>{code}</code>
    </pre>
  );
  return (
    <div className="chat-markdown-figure">
      {isStreaming ? (
        text
      ) : (
        <RenderErrorBoundary resetKeys={[code]} fallback={children}>
          <Suspense fallback={text}>
            <FigureBlock
              source={code}
              copyMarkdown={copyMarkdown}
              environmentId={environmentId}
              folder={folder}
              waiting={text}
            >
              {children}
            </FigureBlock>
          </Suspense>
        </RenderErrorBoundary>
      )}
    </div>
  );
}
