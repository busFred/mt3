import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { PDF_SOURCE_TEXT_MAX_LENGTH } from "@t3tools/contracts/project";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { type ComponentProps, createContext, type ReactNode, useRef } from "react";

import type { DraftId } from "~/composerDraftStore";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { buildPdfReviewComment, buildPdfSourceReviewComment } from "~/reviewCommentContext";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { copyReviewComment, type CopyCitationOptions } from "~/lib/copyCitation";
import { projectEnvironment } from "~/state/projects";
import { primaryServerKeybindingsAtom, serverEnvironment } from "~/state/server";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { useCiteWithComment } from "../chat/useCiteWithComment";
import { nextFileCommentId } from "./fileCommentAnnotations";
import { FileQuoteActionContext, type QuoteFileSelection } from "./fileQuoteAction";
import type { PdfSelection } from "./pdfSelection";

type QuotePdf = (
  selection: PdfSelection,
  how:
    | { readonly anchor: AssistantCitationSourceAnchor }
    | { readonly copies: CopyCitationOptions },
) => void;

/** Puts words marked in a PDF into the message or, as a citation, into the clipboard. Null where the PDF belongs to no message. */
export const PdfQuoteContext = createContext<QuotePdf | null>(null);

// Both ends of a long mark place it; the server doesn't need what lies between.
const bothEnds = (text: string) =>
  text.length <= PDF_SOURCE_TEXT_MAX_LENGTH
    ? text
    : text.slice(0, PDF_SOURCE_TEXT_MAX_LENGTH / 2) + text.slice(-PDF_SOURCE_TEXT_MAX_LENGTH / 2);

export function PdfQuotes(props: {
  readonly environmentId: EnvironmentId;
  readonly draftTarget: ScopedThreadRef | DraftId;
  /** The PDF's path on the machine, or its name when it is attached. */
  readonly filePath: string | null;
  readonly isAttached: boolean;
  /** The workspace where its LaTeX source can lie. */
  readonly cwd: string | null;
  readonly projectId?: ProjectId | undefined;
  /** For a window over the message. */
  readonly isOverMessage?: boolean;
  /** The citation is in the message, and the box of its comment is closed. */
  readonly onQuoted?: () => void;
  readonly children: ReactNode;
}) {
  const { environmentId, draftTarget, filePath, isAttached, cwd, projectId } = props;
  const { cite, replace, commentBox } = useCiteWithComment({
    draftTarget,
    environmentId,
    isOverMessage: props.isOverMessage ?? false,
    onKept: props.onQuoted,
  });
  const findsSource = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.pdfSourceSearch === true,
  );
  const findSource = useAtomQueryRunner(projectEnvironment.findPdfSource, {
    reportFailure: false,
    refresh: true,
  });
  const quote = async (selection: PdfSelection, how: Parameters<QuotePdf>[1]) => {
    if (filePath === null) return;
    const { startPage, endPage, before, marked, after } = selection;
    const mark = { id: nextFileCommentId(), pdfPath: filePath, startPage, endPage, marked };
    const samePath = (path: string) => path;
    const pdfQuote = (pathOf: typeof samePath) =>
      buildPdfReviewComment({ ...mark, pdfPath: isAttached ? filePath : pathOf(filePath) });
    // Finding the source takes a while, and the box opens at once.
    if ("anchor" in how) cite(pdfQuote(samePath), how.anchor);
    const result =
      cwd === null || !findsSource
        ? null
        : await findSource({
            environmentId,
            input: {
              cwd,
              ...(isAttached ? {} : { relativePath: filePath }),
              before,
              marked: bothEnds(marked),
              after,
            },
          });
    const source = result?._tag === "Success" ? result.value.source : null;
    const sourceQuote = (pathOf: typeof samePath) =>
      source &&
      buildPdfSourceReviewComment({ ...mark, source: { ...source, path: pathOf(source.path) } });
    if ("anchor" in how) {
      const found = sourceQuote(samePath);
      if (found) replace(found);
      return;
    }
    // Another session reads from another folder.
    const absolute = (path: string) => (cwd === null ? path : resolvePathLinkTarget(path, cwd));
    await copyReviewComment(
      sourceQuote(absolute) ?? pdfQuote(absolute),
      { environmentId, projectId, cwd: cwd ?? undefined },
      how.copies,
    );
  };
  return (
    <PdfQuoteContext value={filePath === null ? null : (...args) => void quote(...args)}>
      {props.children}
      {commentBox}
    </PdfQuoteContext>
  );
}

const FILE_SHORTCUT = { context: { fileFocus: true } };

/** A window that shows an attached file. Its marked PDF words can be quoted with the shortcut too. */
export function AttachedPdfQuotes({
  children,
  ...props
}: Omit<ComponentProps<typeof PdfQuotes>, "isAttached" | "isOverMessage">) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const quoteSelection = useRef<QuoteFileSelection | null>(null);
  const quoteAction = {
    shortcutLabel: shortcutLabelForCommand(keybindings, "file.quoteSelection", FILE_SHORTCUT),
    quoteSelection,
  };
  return (
    <FileQuoteActionContext value={quoteAction}>
      <PdfQuotes {...props} isAttached isOverMessage>
        <div
          className="contents"
          onKeyDown={(event) => {
            const command = resolveShortcutCommand(event.nativeEvent, keybindings, FILE_SHORTCUT);
            const copies = command === "chat.copyCitation";
            if ((command !== "file.quoteSelection" && !copies) || event.nativeEvent.isComposing)
              return;
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) quoteSelection.current?.(copies);
          }}
        >
          {children}
        </div>
      </PdfQuotes>
    </FileQuoteActionContext>
  );
}
