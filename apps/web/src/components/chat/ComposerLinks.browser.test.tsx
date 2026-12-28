import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { serializeEditorDoc } from "@t3tools/client-runtime/composer-editor/rich-text-doc";
import type { Editor } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { createRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { ComposerContextActionsContext } from "../composerContextActions";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";

const WEB = "[ the links start at](https://youtu.be/x?t=1)";
const FILE = "[the notes](docs/user/composer.md)";

function Box({ value, open }: { value: string; open: (target: string) => void }) {
  const [prompt, setPrompt] = useState({ value, cursor: value.length });
  const [editorRef] = useState(() => createRef<ComposerPromptEditorHandle>());
  return (
    <ComposerContextActionsContext
      value={{
        environmentId: EnvironmentId.make("local"),
        cwd: "/work",
        expandImage: () => {},
        expandVideo: () => {},
        openFile: () => {},
        openPullRequest: () => {},
        openMention: open,
        openLink: (_event, url) => open(url),
      }}
    >
      <ComposerPromptEditorTiptap
        editorRef={editorRef}
        value={prompt.value}
        cursor={prompt.cursor}
        richTextEnabled
        contextRecords={new Map()}
        skills={[]}
        disabled={false}
        placeholder=""
        onChange={(next, cursor) => setPrompt({ value: next, cursor })}
        onPaste={() => {}}
      />
    </ComposerContextActionsContext>
  );
}

async function mountBox(value: string) {
  const open = vi.fn<(target: string) => void>();
  const screen = await render(<Box value={value} open={open} />);
  const editor = screen.container.querySelector<HTMLElement & { editor: Editor }>(
    ".tiptap",
  )!.editor;
  return Object.assign(screen, {
    open,
    editor,
    text: () => serializeEditorDoc(editor.state.doc).value,
    source: () =>
      Array.from(
        editor.view.dom.querySelectorAll<HTMLElement>(".composer-link-source"),
        (part) => part.offsetWidth,
      ),
    chips: () =>
      Array.from(
        editor.view.dom.querySelectorAll<HTMLElement>("[data-composer-link-chip]"),
        (chip) => chip.innerText.trim(),
      ),
  });
}

it("shows a link as its words and opens what it leads to", async () => {
  const value = `see ${WEB} and ${FILE} or \`[no](x)\` ok`;
  await using box = await mountBox(value);
  expect(box.chips()).toEqual(["the links start at", "the notes"]);
  expect(box.source()).toEqual([0, 0]);
  expect(box.text()).toBe(value);
  await userEvent.click(box.getByText("the links start at"));
  await userEvent.click(box.getByText("the notes"));
  expect(box.open.mock.calls).toEqual([
    ["https://youtu.be/x?t=1"],
    ["/work/docs/user/composer.md"],
  ]);
  expect(box.chips()).toHaveLength(2);
});

it("shows the Markdown of a link while the caret is in it, and undo knows nothing of that", async () => {
  await using box = await mountBox(`see ${WEB} ok`);
  await userEvent.click(box.getByText("the links start at"), { modifiers: ["Control"] });
  expect(box.chips()).toEqual([]);
  expect(box.source()).toEqual([]);
  await userEvent.keyboard("A");
  expect(box.text()).toBe(`see [A the links start at](https://youtu.be/x?t=1) ok`);
  await userEvent.keyboard("{End}");
  expect(box.chips()).toEqual(["A the links start at"]);
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(box.text()).toBe(`see ${WEB} ok`);
  await userEvent.keyboard("{Control>}a{/Control}");
  expect(box.text()).toBe(`see ${WEB} ok`);
  await userEvent.keyboard("{Delete}");
  expect(box.text()).toBe("");
});

it("draws a pasted link at once, with room to go on typing", async () => {
  await using box = await mountBox("");
  await act(() => box.editor.commands.focus("end"));
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", WEB);
  await act(() =>
    box.editor.view.dom.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, cancelable: true }),
    ),
  );
  expect(box.chips()).toEqual(["the links start at"]);
  await userEvent.keyboard("next");
  expect(box.text()).toBe(`${WEB} next`);
  // A redraw from the words just typed can put the caret back.
  await expect
    .poll(async () => {
      await userEvent.keyboard("{Home}");
      return [box.editor.state.selection.from, box.chips()];
    })
    .toEqual([1, []]);
  await userEvent.keyboard("x ");
  expect(box.text()).toBe(`x ${WEB} next`);
});

it("opens the address as it is written, and names code in its words", async () => {
  const value = "[a `b` *c*](https://example.com/?q=*foo*&r=_x_) **[d](https://d.example)**";
  await using box = await mountBox(value);
  expect(box.chips()).toEqual(["a b c", "d"]);
  expect(box.source().every((width) => width === 0)).toBe(true);
  await userEvent.click(box.getByText("a b c"));
  expect(box.open.mock.lastCall).toEqual(["https://example.com/?q=*foo*&r=_x_"]);
  await userEvent.click(box.getByText("a b c"), { modifiers: ["Control"] });
  await expect.poll(box.chips).toEqual(["d"]);
  expect(box.text()).toBe(value);
});

it("shows the Markdown at the caret also after the draft changed under the keyboard", async () => {
  await using box = await mountBox(`${WEB} ok`);
  await act(() => box.editor.commands.focus("end"));
  await expect.poll(() => box.editor.view.hasFocus()).toBe(true);
  await act(() => {
    const { doc, plugins } = box.editor.state;
    box.editor.view.updateState(EditorState.create({ doc, plugins }));
  });
  await userEvent.keyboard("{Control>}{Home}{/Control}");
  await expect.poll(box.chips).toEqual([]);
});
