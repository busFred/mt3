import {
  addTableColumn,
  addTableRow,
  type TableCellPlace,
} from "@t3tools/client-runtime/composer-editor/tables";
import type { Transaction } from "@tiptap/pm/state";
import { NodeViewContent, type NodeViewProps, NodeViewWrapper } from "@tiptap/react";
import { useGT } from "gt-react";
import { PlusIcon } from "lucide-react";

/** A table in the message box. While the caret is in it, its strips add a column or a row. */
export function ComposerTableNodeView({ editor, getPos }: NodeViewProps) {
  const gt = useGT();
  const add = (command: (tr: Transaction, place: TableCellPlace, index: number) => Transaction) => {
    const tablePos = getPos();
    if (tablePos === undefined || !editor.isEditable) return;
    const table = editor.state.doc.nodeAt(tablePos)!;
    const end = command === addTableRow ? table.childCount : table.firstChild!.childCount;
    editor.view.dispatch(command(editor.state.tr, { tablePos, row: 0, column: 0 }, end));
  };
  const strip = (axis: "column" | "row", label: string, onClick: () => void) => (
    <button
      type="button"
      contentEditable={false}
      tabIndex={-1}
      data-table-add={axis}
      aria-label={label}
      // The caret stays in the table.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      <PlusIcon aria-hidden="true" />
    </button>
  );
  return (
    <NodeViewWrapper className="composer-table">
      <div className="composer-table-scroll">
        <NodeViewContent<"table"> as="table" />
      </div>
      {strip("column", gt`Add column`, () => add(addTableColumn))}
      {strip("row", gt`Add row`, () => add(addTableRow))}
    </NodeViewWrapper>
  );
}
