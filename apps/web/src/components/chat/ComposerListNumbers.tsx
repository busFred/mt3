import type { Editor } from "@tiptap/core";
import { listNumberAt, setListNumber } from "@t3tools/client-runtime/composer-editor/list-numbers";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { msg, T, useMessages } from "gt-react";
import { type MouseEvent, useId, useRef, useState } from "react";

import { contextMenuSourceOf } from "../../contextMenuSource";
import { isElementOfAnyWindow } from "../../lib/ownerWindow";
import { readLocalApi } from "../../localApi";
import { addToTextMenu } from "../../textMenu";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Popover, PopoverPopup } from "../ui/popover";

type ListNumberAction = "list-continue" | "list-restart" | "list-number";

const setNumber = (editor: Editor, itemPos: number, number: number) => {
  editor.view.focus();
  editor.view.dispatch(setListNumber(editor.state, itemPos, number));
};

/** A number stands outside its item, in the margin of the list. */
const clickedItem = (target: Element, y: number) =>
  target.matches("ol, ul")
    ? [...target.children].find((item) => y < item.getBoundingClientRect().bottom)
    : target.closest("li");

/** The rows for the numbers of a list in the menu of a right-click, and the item to ask a number for. */
export function useListNumberMenu() {
  const m = useMessages();
  const [asked, setAsked] = useState<{ itemPos: number; number: number } | null>(null);

  const openMenu = (editor: Editor, event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented || !editor.isEditable) return;
    const { view, state } = editor;
    const isKeyboard = contextMenuSourceOf(event) === "keyboard";
    const item = isElementOfAnyWindow(event.target) && clickedItem(event.target, event.clientY);
    const pos = isKeyboard ? state.selection.from : item ? view.posAtDOM(item, 0) : null;
    const place = pos === null ? null : listNumberAt(state.doc.resolve(pos));
    if (!place) return;
    const { itemPos, number, nextNumber } = place;
    const items: ContextMenuItem<ListNumberAction>[] = [
      {
        id: "list-continue",
        label: m(msg("Continue the list above")),
        disabled: nextNumber === null || nextNumber === number,
      },
      { id: "list-restart", label: m(msg("Start again at 1")), disabled: number === 1 },
      { id: "list-number", label: m(msg("Start at another number…")) },
    ];
    const onPick = (id: string | null | undefined) => {
      // The text can change while the menu is open.
      if (editor.isDestroyed || editor.state.doc !== state.doc) return;
      if (id === "list-continue" && nextNumber !== null) setNumber(editor, itemPos, nextNumber);
      if (id === "list-restart") setNumber(editor, itemPos, 1);
      if (id === "list-number") setAsked({ itemPos, number });
    };
    if (addToTextMenu({ items, onPick })) return;
    // The menu of words belongs to the browser, with its spelling and paste. The number has none.
    const { target } = event;
    if (isKeyboard || (isElementOfAnyWindow(target) && target.closest("p"))) return;
    event.preventDefault();
    void readLocalApi()
      ?.contextMenu.show(items, { x: event.clientX, y: event.clientY }, "mouse")
      .then(onPick);
  };
  return { openMenu, asked, close: () => setAsked(null) };
}

export function ListNumberWindow({
  editor,
  place: { asked, close },
}: {
  editor: Editor;
  place: Pick<ReturnType<typeof useListNumberMenu>, "asked" | "close">;
}) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const focusText = () => {
    if (!editor.isDestroyed) editor.view.focus();
  };
  return (
    <Popover
      open={asked !== null}
      onOpenChange={(open, { reason }) => {
        if (open) return;
        close();
        // Closing takes a moment, in which the next keys already belong to the text.
        if (reason === "escape-key") focusText();
      }}
    >
      <PopoverPopup
        anchor={() => {
          const item = asked && !editor.isDestroyed ? editor.view.nodeDOM(asked.itemPos) : null;
          return isElementOfAnyWindow(item) ? item : editor.view.dom;
        }}
        align="start"
        padding="compact"
        initialFocus={() => {
          inputRef.current?.select();
          return inputRef.current;
        }}
        finalFocus={() => {
          focusText();
          return false;
        }}
      >
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            // A form around the message box would send it.
            event.stopPropagation();
            const number = Number(inputRef.current?.value);
            if (asked && Number.isInteger(number)) setNumber(editor, asked.itemPos, number);
            close();
            focusText();
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") event.stopPropagation();
          }}
        >
          <Label htmlFor={inputId}>
            <T>Start at</T>
          </Label>
          <Input
            key={asked?.itemPos}
            ref={inputRef}
            id={inputId}
            type="number"
            size="sm"
            className="w-24"
            min={0}
            max={999_999_999}
            required
            defaultValue={asked?.number}
          />
          <Button type="submit" size="sm" variant="outline">
            <T>Set</T>
          </Button>
        </form>
      </PopoverPopup>
    </Popover>
  );
}
