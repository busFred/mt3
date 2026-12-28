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

const EMPTY = "|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n";
const SMALL = "| a | b |\n| --- | --- |\n| 1 | 2 |\n";

function MessageBox({ value }: { value: string }) {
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
const markdown = () => expect.poll(() => document.querySelector("output")!.textContent);
const cell = (words: string) => page.getByRole("cell", { name: words, exact: true });
const head = (words: string) => page.getByRole("columnheader", { name: words, exact: true });
const paste = (plain: string, html = "") => {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", plain);
  if (html) clipboardData.setData("text/html", html);
  document
    .querySelector(".composer-tiptap")!
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
};

describe("tables in the message box", () => {
  it("puts one in, goes through it with Tab, and takes each step back on its own", async () => {
    await using _screen = await render(<MessageBox value="above" />);
    await userEvent.click(page.getByRole("textbox"));
    await button("Table").click();
    await markdown().toBe(`above\n\n${EMPTY}`);
    await userEvent.keyboard(
      "x|y{Tab}{Tab}{Shift>}{Tab}{/Shift}two{Tab}{Tab}{Tab}{Tab}end{Tab}new",
    );
    const filled = "above\n\n| x\\|y | two |  |\n| --- | --- | --- |\n|  |  | end |\n";
    await markdown().toBe(`${filled}| new |  |  |\n`);
    await userEvent.keyboard("{Control>}z{/Control}");
    await markdown().toBe(`${filled}|  |  |  |\n`);
    await userEvent.keyboard("{Control>}z{/Control}");
    await markdown().toBe(filled);
    await userEvent.keyboard("{Control>}zzzz{/Control}");
    await markdown().toBe("above");
    await userEvent.keyboard("{Control>}y{/Control}");
    await markdown().toBe(`above\n\n${EMPTY}`);
  });

  it("breaks a line in a cell with Enter, and arrow keys leave it to lines above and below", async () => {
    await using _screen = await render(<MessageBox value={SMALL} />);
    await userEvent.click(cell("1"));
    await userEvent.keyboard("{End}{Enter}**x** y");
    await markdown().toBe("| a | b |\n| --- | --- |\n| 1<br>**x** y | 2 |\n");
    await userEvent.keyboard("{ArrowDown}below");
    await markdown().toBe("| a | b |\n| --- | --- |\n| 1<br>**x** y | 2 |\n\nbelow");
    await userEvent.click(head("a"));
    await userEvent.keyboard("{ArrowUp}above");
    await markdown().toBe("above\n\n| a | b |\n| --- | --- |\n| 1<br>**x** y | 2 |\n\nbelow");
  });

  it("grows by its strips and by the rows of the right-click menu, one undo step each", async () => {
    await using _screen = await render(<MessageBox value={SMALL} />);
    await expect.element(button("Add row")).not.toBeInTheDocument();
    await userEvent.click(cell("1"));
    await button("Add row").click();
    await button("Add column").click();
    await userEvent.keyboard("c");
    const grown = "| a | b | c |\n| --- | --- | --- |\n| 1 | 2 |  |\n|  |  |  |\n";
    await markdown().toBe(grown);
    await userEvent.click(cell("2"), { button: "right" });
    await page.getByRole("menuitem", { name: "Remove column" }).click();
    await markdown().toBe("| a | c |\n| --- | --- |\n| 1 |  |\n|  |  |\n");
    await userEvent.keyboard("{Control>}z{/Control}");
    await markdown().toBe(grown);
    await userEvent.click(head("a"), { button: "right" });
    await page.getByRole("menuitem", { name: "Remove table" }).click();
    await markdown().toBe("");
    await userEvent.keyboard("{Control>}z{/Control}");
    await markdown().toBe(grown);
  });

  const web =
    "<p>See <a href='https://a.example/'>this</a></p><table><tr><th>a<th>b</tr><tr><td>1<td><a href='https://b.example/'>2</a></tr></table><p>end</p>";
  it.each([
    [
      "a web page",
      "See this\n\na\tb\n1\t2\n\nend",
      web,
      "See [this](https://a.example/)\n\n| a | b |\n| --- | --- |\n| 1 | [2](https://b.example/) |\n\nend",
    ],
    [
      "a spreadsheet",
      '"x\ny"\tb\n1\t2',
      "<table><tr><td>x<br>y<td>b</tr><tr><td>1<td>2</tr></table>",
      "| x<br>y | b |\n| --- | --- |\n| 1 | 2 |\n",
    ],
    ["tabbed text", "a\tb|c\n1\t2\n", "", "| a | b\\|c |\n| --- | --- |\n| 1 | 2 |\n"],
    ["Markdown", "|a|b|\n|-|-|\n|1|2|", "", SMALL],
    ["code", "var\tx = 1\nvar\ty = 2", "", "var\tx = 1\nvar\ty = 2"],
    ["code with tabs in front", "a\tb\n\tc", "", "a\tb\n\tc"],
    [
      "a code view",
      "1\tif x\n2\tpass",
      "<table><tr><td data-line-number=1><td>if x</tr><tr><td data-line-number=2><td>pass</tr></table><code></code>",
      "1\tif x\n2\tpass",
    ],
  ])("pastes from %s", async (_name, plain, html, expected) => {
    await using _screen = await render(<MessageBox value="" />);
    await userEvent.click(page.getByRole("textbox"));
    paste(plain, html);
    await markdown().toBe(expected);
  });

  it("fills the cells from the caret on with pasted rows, and keeps pasted lines in one cell", async () => {
    await using _screen = await render(<MessageBox value={SMALL} />);
    await userEvent.click(cell("2"));
    paste("x\ty\nz\tw");
    await markdown().toBe("| a | b |  |\n| --- | --- | --- |\n| 1 | x | y |\n|  | z | w |\n");
    await userEvent.click(cell("1"));
    await userEvent.keyboard("{End}");
    paste("2\n3");
    await markdown().toBe("| a | b |  |\n| --- | --- | --- |\n| 12<br>3 | x | y |\n|  | z | w |\n");
    await userEvent.click(cell("w"));
    await userEvent.keyboard("{End}");
    paste("var\tx = 1\nvar\ty = 2");
    await markdown().toBe(
      "| a | b |  |\n| --- | --- | --- |\n| 12<br>3 | x | y |\n|  | z | wvar\tx = 1<br>var\ty = 2 |\n",
    );
  });

  it("goes into the first of several marked cells with Enter instead of sending", async () => {
    await using _screen = await render(<MessageBox value={SMALL} />);
    await userEvent.click(cell("2"));
    await userEvent.click(cell("1"), { modifiers: ["Shift"] });
    await expect.poll(() => document.querySelectorAll(".selectedCell").length).toBe(2);
    await userEvent.keyboard("{Enter}x");
    await markdown().toBe("| a | b |\n| --- | --- |\n| x1 | 2 |\n");
  });

  it("makes one of a typed head with Enter behind its line of dashes", async () => {
    await using _screen = await render(<MessageBox value="" />);
    await userEvent.click(page.getByRole("textbox"));
    await userEvent.keyboard("| a | b |{Enter}|---|--:|{Enter}1");
    await markdown().toBe("| a | b |\n| --- | ---: |\n| 1 |  |\n");
    await userEvent.keyboard(" | 2 |{Enter}| 3 | 4 |{Enter}{Enter}end");
    const typed = "| a | b |\n| --- | ---: |\n| 1 | 2 |\n| 3 | 4 |\n";
    await markdown().toBe(`${typed}\nend`);
    await userEvent.click(cell("4"));
    await userEvent.keyboard("{End}|");
    await markdown().toBe(`${typed.replace("4", "4\\|")}\nend`);
  });
});
