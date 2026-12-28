import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { PDF_SOURCE_TEXT_MAX_LENGTH } from "@t3tools/contracts/project";
import { createContext, type ReactNode } from "react";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { buildPdfReviewComment, buildPdfSourceReviewComment } from "~/reviewCommentContext";
import { projectEnvironment } from "~/state/projects";
import { serverEnvironment } from "~/state/server";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import { nextFileCommentId } from "./fileCommentAnnotations";
import type { PdfSelection } from "./pdfSelection";

type QuotePdf = (selection: PdfSelection, focusComposer: boolean) => void;

/** Puts words marked in a PDF into the message. Null where the PDF belongs to no message. */
export const PdfQuoteContext = createContext<QuotePdf | null>(null);

// Both ends of a long mark place it; the server doesn't need what lies between.
const bothEnds = (text: string) =>
  text.length <= PDF_SOURCE_TEXT_MAX_LENGTH
    ? text
    : text.slice(0, PDF_SOURCE_TEXT_MAX_LENGTH / 2) + text.slice(-PDF_SOURCE_TEXT_MAX_LENGTH / 2);

export function PdfQuotes(props: {
  readonly environmentId: EnvironmentId;
  readonly draftTarget: ScopedThreadRef | DraftId;
  /** The name of an attached PDF, or its path on the machine when `cwd` is set. */
  readonly filePath: string | null;
  /** The workspace the PDF is opened from, so that its LaTeX source can be looked for. */
  readonly cwd: string | null;
  /** The words are in the message, whose box takes the cursor. */
  readonly onQuoted?: () => void;
  readonly children: ReactNode;
}) {
  const { environmentId, draftTarget, filePath, cwd } = props;
  const addReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const findsSource = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
    (config) => config?.environment.capabilities.pdfSourceSearch === true,
  );
  const findSource = useAtomQueryRunner(projectEnvironment.findPdfSource, {
    reportFailure: false,
    refresh: true,
  });
  const quote = async (selection: PdfSelection, focus: boolean) => {
    if (filePath === null) return;
    const { startPage, endPage, before, marked, after } = selection;
    const mark = { id: nextFileCommentId(), pdfPath: filePath, startPage, endPage, marked };
    const result =
      cwd === null || !findsSource
        ? null
        : await findSource({
            environmentId,
            input: { cwd, relativePath: filePath, before, marked: bothEnds(marked), after },
          });
    const source = result?._tag === "Success" ? result.value.source : null;
    addReviewComment(
      draftTarget,
      source ? buildPdfSourceReviewComment({ ...mark, source }) : buildPdfReviewComment(mark),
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
