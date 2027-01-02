import { serializeEditorDoc } from "@t3tools/client-runtime/composer-editor/rich-text-doc";
import { clearAllComposerDraftHistory } from "@t3tools/client-runtime/composer-editor/draft-history-cache";
import type { Editor } from "@tiptap/core";
import { createRef, useState } from "react";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../test/render";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "./ComposerPromptEditorTiptap";

const undo = "{Control>}z{/Control}";
const redo = "{Control>}{Shift>}z{/Shift}{/Control}";

function Box(props: {
  initial: string;
  shown: Set<string>;
  moves: string[];
  editorRef: React.RefObject<ComposerPromptEditorHandle | null>;
  ready: (setText: (text: string) => void) => void;
}) {
  const [text, setText] = useState(props.initial);
  props.ready(setText);
  return (
    <ComposerPromptEditorTiptap
      editorRef={props.editorRef}
      draftKey="picture-undo"
      value={text}
      cursor={text.length}
      richTextEnabled
      contextRecords={new Map()}
      skills={[]}
      disabled={false}
      placeholder=""
      onChange={(next) => setText(next)}
      onPaste={() => {}}
      onCommandKeyDown={() => false}
      readUnnamedPictures={() => [...props.shown]}
      onMovePictures={({ pictureIds, joins }) => {
        props.moves.push(`${joins ? "+" : "-"}${pictureIds.join()}`);
        for (const id of pictureIds) {
          if (joins) props.shown.add(id);
          else props.shown.delete(id);
        }
      }}
    />
  );
}

async function openBox(initial: string, shown: Set<string>) {
  const moves: string[] = [];
  const editorRef = createRef<ComposerPromptEditorHandle>();
  let setText!: (text: string) => void;
  const screen = await render(
    <Box
      initial={initial}
      shown={shown}
      moves={moves}
      editorRef={editorRef}
      ready={(set) => {
        setText = set;
      }}
    />,
  );
  const dom = screen.container.querySelector<HTMLElement & { editor: Editor }>(".ProseMirror")!;
  const { editor } = dom;
  await act(() => editor.commands.focus("end"));
  act(() => editor.view.focus());
  await expect.poll(() => editor.view.hasFocus()).toBe(true);
  return {
    screen,
    editorRef,
    setText: (text: string) => act(() => setText(text)),
    press: async (keys: string) => {
      moves.length = 0;
      await userEvent.keyboard(keys);
      return [serializeEditorDoc(editor.state.doc).value, ...moves];
    },
  };
}

it("keeps moving pictures with undo after the box was closed and opened again", async () => {
  clearAllComposerDraftHistory();
  const shown = new Set(["image_a"]);
  const first = await openBox("ok", shown);
  expect(await first.press("{Control>}a{/Control}{Delete}")).toEqual(["", "-image_a"]);
  await first.press("new");
  await first.screen.unmount();

  const second = await openBox("new", shown);
  expect(await second.press(undo)).toEqual([""]);
  expect(await second.press(undo)).toEqual(["ok", "+image_a"]);
  expect(await second.press(redo)).toEqual(["", "-image_a"]);
  await second.press(undo);
  await second.screen.unmount();

  const third = await openBox("ok", shown);
  expect(await third.press(redo)).toEqual(["", "-image_a"]);
  expect(await third.press(undo)).toEqual(["ok", "+image_a"]);
  await third.screen.unmount();
});

it("undoes text and pictures that came from outside the box in one step", async () => {
  clearAllComposerDraftHistory();
  const box = await openBox("ok", new Set());
  await act(() => box.editorRef.current!.notePictures(["image_b"], true));
  await box.setText("ok words");
  expect(await box.press(undo)).toEqual(["ok", "-image_b"]);
  expect(await box.press(redo)).toEqual(["ok words", "+image_b"]);
  await box.screen.unmount();
});
