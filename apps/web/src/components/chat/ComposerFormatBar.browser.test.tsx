import type { Editor } from "@tiptap/core";
import { createRef, useState } from "react";
import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  ComposerPromptEditorTiptap,
  type ComposerPromptEditorHandle,
} from "../ComposerPromptEditorTiptap";
import { ComposerFormatBar } from "./ComposerFormatBar";

function MessageBox({ value, listAssist = true }: { value: string; listAssist?: boolean }) {
  const [prompt, setPrompt] = useState({ value, cursor: value.length });
  const [editor, setEditor] = useState<Editor | null>(null);
  const [editorRef] = useState(() => createRef<ComposerPromptEditorHandle>());
  return (
    <div style={{ width: 700 }}>
      <ComposerFormatBar
        editor={editor}
        editorRef={editorRef}
        attach={null}
        disabled={false}
        answer={null}
      />
      <ComposerPromptEditorTiptap
        editorRef={editorRef}
        value={prompt.value}
        cursor={prompt.cursor}
        richTextEnabled
        listAssist={listAssist}
        onEditor={setEditor}
        contextRecords={new Map()}
        skills={[]}
        disabled={false}
        placeholder=""
        onChange={(next, cursor) => setPrompt({ value: next, cursor })}
        onPaste={() => {}}
        onCommandKeyDown={() => false}
      />
      <output>{prompt.value}</output>
    </div>
  );
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const text = () => page.getByRole("textbox");
const markdown = () => expect.poll(() => document.querySelector("output")!.textContent);

describe("ComposerFormatBar", () => {
  it.each([
    ["Bold", "**some words**"],
    ["Code", "`some words`"],
    ["Code block", "```\nsome words\n```"],
    ["Quote", "> some words"],
    ["Bulleted list", "- some words"],
    ["Numbered list", "1. some words"],
    ["Task list", "- [ ] some words"],
  ])("%s turns on and off, one undo step each, with the focus in the text", async (name, on) => {
    await using _view = await render(<MessageBox value="some words" />);
    await userEvent.click(text());
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
    await button(name).click();
    await markdown().toBe(on);
    await expect.element(button(name)).toHaveAttribute("aria-pressed", "true");
    await expect.element(text()).toHaveFocus();
    await button(name).click();
    await markdown().toBe("some words");
    await userEvent.keyboard("{ControlOrMeta>}z{/ControlOrMeta}");
    await markdown().toBe(on);
    await userEvent.keyboard("{ControlOrMeta>}z{/ControlOrMeta}");
    await markdown().toBe("some words");
  });

  it("keeps the marked words marked and types on in the style", async () => {
    await using _view = await render(<MessageBox value="some words" />);
    await userEvent.click(text());
    await userEvent.keyboard("{End}{Shift>}{ControlOrMeta>}{ArrowLeft}{/ControlOrMeta}{/Shift}");
    await button("Task list").click();
    await userEvent.keyboard("tasks");
    await markdown().toBe("- [ ] some tasks");
    await userEvent.keyboard("{Enter}");
    await button("Bold").click();
    await userEvent.keyboard("now");
    await markdown().toBe("- [ ] some tasks\n- [ ] **now**");
  });

  it("starts a list in an empty message", async () => {
    await using _view = await render(<MessageBox value="" />);
    await userEvent.click(text());
    await button("Bulleted list").click();
    await userEvent.keyboard("one{Enter}two");
    await markdown().toBe("- one\n- two");
  });

  it("leaves the address of a link marked", async () => {
    await using _view = await render(<MessageBox value="docs" />);
    await userEvent.click(text());
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
    await button("Link").click();
    await userEvent.keyboard("https://example.com");
    await markdown().toBe("[docs](https://example.com)");
  });

  it("starts a plain line below a list without List assist", async () => {
    await using _view = await render(<MessageBox value={"1. one\n2. two"} listAssist={false} />);
    await userEvent.click(text());
    await userEvent.keyboard("{ControlOrMeta>}{End}{/ControlOrMeta}{Enter}plain");
    await markdown().toBe("1. one\n2. two\n\nplain");
  });

  it("is one stop for Tab, with arrow keys between its buttons", async () => {
    await using _view = await render(<MessageBox value="" />);
    (button("Bold").element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(button("Italic")).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    await expect.element(button("List assist")).toHaveFocus();
    await userEvent.keyboard("{Tab}");
    await expect.element(text()).toHaveFocus();
  });
});
