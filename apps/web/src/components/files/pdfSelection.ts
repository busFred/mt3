/** Words marked in the PDF viewer, with the text of their pages around them. */
export interface PdfSelection {
  readonly range: Range;
  readonly startPage: number;
  readonly endPage: number;
  readonly before: string;
  readonly marked: string;
  readonly after: string;
}

const AROUND = 800;

/** pdf.js ends each line of a page with a `<br>`, which a range leaves out of its text. */
function pageText(range: Range): string {
  const content = range.cloneContents();
  for (const lineBreak of content.querySelectorAll("br")) lineBreak.replaceWith("\n");
  return content.textContent;
}

export function readPdfSelection(viewer: HTMLElement): PdfSelection | null {
  const selection = viewer.ownerDocument.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const parts = Array.from(viewer.querySelectorAll<HTMLElement>("[data-pdf-page]"))
    .filter((layer) => range.intersectsNode(layer))
    .map((layer) => {
      const marked = range.cloneRange();
      if (!layer.contains(range.startContainer)) marked.setStart(layer, 0);
      if (!layer.contains(range.endContainer)) marked.setEnd(layer, layer.childNodes.length);
      return { layer, marked, text: pageText(marked), page: Number(layer.dataset.pdfPage) };
    })
    .filter(({ text }) => text.trim() !== "");
  const first = parts[0];
  const last = parts.at(-1);
  if (!first || !last) return null;
  const before = viewer.ownerDocument.createRange();
  before.setStart(first.layer, 0);
  before.setEnd(first.marked.startContainer, first.marked.startOffset);
  const after = viewer.ownerDocument.createRange();
  after.setStart(last.marked.endContainer, last.marked.endOffset);
  after.setEnd(last.layer, last.layer.childNodes.length);
  return {
    range,
    startPage: first.page,
    endPage: last.page,
    before: pageText(before).slice(-AROUND),
    marked: parts.map(({ text }) => text).join("\n"),
    after: pageText(after).slice(0, AROUND),
  };
}
