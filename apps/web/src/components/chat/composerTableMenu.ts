import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import {
  addTableColumn,
  addTableRow,
  removeTable,
  removeTableColumn,
  removeTableRow,
  tableCellAt,
  type TableCellPlace,
} from "@t3tools/client-runtime/composer-editor/tables";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { msg, useMessages } from "gt-react";
import type { MouseEvent } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { isElementOfAnyWindow } from "../../lib/ownerWindow";
import { readLocalApi } from "../../localApi";
import { addToTextMenu } from "../../textMenu";

const COMMANDS = {
  "table-row-above": (tr, place) => addTableRow(tr, place, place.row),
  "table-row-below": (tr, place) => addTableRow(tr, place, place.row + 1),
  "table-column-left": (tr, place) => addTableColumn(tr, place, place.column),
  "table-column-right": (tr, place) => addTableColumn(tr, place, place.column + 1),
  "table-remove-row": removeTableRow,
  "table-remove-column": removeTableColumn,
  "table-remove": removeTable,
} satisfies Record<string, (tr: Transaction, place: TableCellPlace) => Transaction>;

type TableAction = keyof typeof COMMANDS;

/** Opens the rows for a table in the menu of a right-click. False when it was not on a cell. */
export function useTableMenu() {
  const m = useMessages();
  return (editor: Editor, event: MouseEvent<HTMLElement>): boolean => {
    if (event.defaultPrevented || !editor.isEditable) return false;
    const { view, state } = editor;
    const cell = isElementOfAnyWindow(event.target) ? event.target.closest("td") : null;
    const pos =
      contextMenuSourceOf(event) === "keyboard"
        ? state.selection.from
        : cell && view.dom.contains(cell)
          ? view.posAtDOM(cell, 0)
          : null;
    const place = pos === null ? null : tableCellAt(state.doc.resolve(pos));
    if (!place) return false;
    const items: ContextMenuItem<TableAction>[] = [
      { id: "table-row-above", label: m(msg("Add row above")) },
      { id: "table-row-below", label: m(msg("Add row below")) },
      { id: "table-column-left", label: m(msg("Add column left")) },
      { id: "table-column-right", label: m(msg("Add column right")) },
      { id: "table-remove-row", label: m(msg("Remove row")), separatorBefore: true },
      { id: "table-remove-column", label: m(msg("Remove column")) },
      { id: "table-remove", label: m(msg("Remove table")) },
    ];
    const onPick = (id: string | null | undefined) => {
      // The text can change while the menu is open.
      if (!id || !(id in COMMANDS) || editor.isDestroyed || editor.state.doc !== state.doc) return;
      editor.view.focus();
      editor.view.dispatch(COMMANDS[id as TableAction](editor.state.tr, place));
    };
    if (addToTextMenu({ items, onPick })) return true;
    event.preventDefault();
    void readLocalApi()
      ?.contextMenu.show(items, { x: event.clientX, y: event.clientY }, "mouse")
      .then(onPick);
    return true;
  };
}
