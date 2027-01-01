import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { PDF_SOURCE_TEXT_MAX_LENGTH } from "@t3tools/contracts/project";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import { type ComponentProps, createContext, type ReactNode, useRef } from "react";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { resolveShortcutCommand, shortcutLabelForCommand } from "~/keybindings";
import { buildPdfReviewComment, buildPdfSourceReviewComment } from "~/reviewCommentContext";
import { copyReviewComment, type CopyCitationOptions } from "~/lib/copyCitation";
import { projectEnvironment } from "~/state/projects";
import { primaryServerKeybindingsAtom, serverEnvironment } from "~/state/server";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { nextFileCommentId } from "./fileCommentAnnotations";
import { FileQuoteActionContext, type QuoteFileSelection } from "./fileQuoteAction";
import type { PdfSelection } from "./pdfSelection";

type QuotePdf = (
  selection: PdfSelection,
  focusComposer: boolean,
  copies: CopyCitationOptions | undefined,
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
  /** For a window over the message: it closes, and the message box takes the cursor. */
  readonly onQuoted?: () => void;
  readonly children: ReactNode;
}) {
  const { environmentId, draftTarget, filePath, isAttached, cwd, projectId } = props;
  const addReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const findsSource = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.pdfSourceSearch === true,
  );
  const findSource = useAtomQueryRunner(projectEnvironment.findPdfSource, {
    reportFailure: false,
    refresh: true,
  });
  const quote: QuotePdf = async (selection, focusComposer, copies) => {
    const focus = focusComposer || props.onQuoted !== undefined;
    if (filePath === null) return;
    const { startPage, endPage, before, marked, after } = selection;
    const mark = { id: nextFileCommentId(), pdfPath: filePath, startPage, endPage, marked };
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
    const quoteOf = (pathOf: (path: string) => string) =>
      source
        ? buildPdfSourceReviewComment({ ...mark, source: { ...source, path: pathOf(source.path) } })
        : buildPdfReviewComment({ ...mark, pdfPath: isAttached ? filePath : pathOf(filePath) });
    if (copies) {
      // Another session reads from another folder.
      const absolute = (path: string) => (cwd === null ? path : resolvePathLinkTarget(path, cwd));
      await copyReviewComment(
        quoteOf(absolute),
        { environmentId, projectId, cwd: cwd ?? undefined },
        copies,
      );
      return;
    }
    addReviewComment(
      draftTarget,
      quoteOf((path) => path),
      { focus },
    );
    if (focus) props.onQuoted?.();
  };
  return (
    <PdfQuoteContext value={filePath === null ? null : (...args) => void quote(...args)}>
      {props.children}
    </PdfQuoteContext>
  );
}

const FILE_SHORTCUT = { context: { fileFocus: true } };

/** A window that shows an attached file. Its marked PDF words can be quoted with the shortcut too. */
export function AttachedPdfQuotes({
  children,
  ...props
}: Omit<ComponentProps<typeof PdfQuotes>, "isAttached">) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const quoteSelection = useRef<QuoteFileSelection | null>(null);
  const quoteAction = {
    shortcutLabel: shortcutLabelForCommand(keybindings, "file.quoteSelection", FILE_SHORTCUT),
    quoteSelection,
  };
  return (
    <FileQuoteActionContext value={quoteAction}>
      <PdfQuotes {...props} isAttached>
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
