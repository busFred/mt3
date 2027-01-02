import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  buildDocJson,
  serializeEditorDoc,
} from "@t3tools/client-runtime/composer-editor/rich-text-doc";
import type { Editor } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { createRef, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { updateClientSettings } from "../../hooks/useSettings";
import { ComposerContextActionsContext } from "../composerContextActions";
import { applyComposerFormat } from "./composerFormatCommands";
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
    paste: (text: string) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      return act(() =>
        editor.view.dom.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData, cancelable: true }),
        ),
      );
    },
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
  await expect.poll(() => [box.chips(), box.source()]).toEqual([[], []]);
  await userEvent.keyboard("A");
  expect(box.text()).toBe(`see [A the links start at](https://youtu.be/x?t=1) ok`);
  await userEvent.keyboard("{End}");
  await expect.poll(box.chips).toEqual(["A the links start at"]);
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(box.text()).toBe(`see ${WEB} ok`);
  await userEvent.keyboard("{Control>}a{/Control}");
  expect(box.text()).toBe(`see ${WEB} ok`);
  await userEvent.keyboard("{Delete}");
  expect(box.text()).toBe("");
});

it("leaves links and files standing when the settings say that they stay", async () => {
  await updateClientSettings({ composerCutTakesLinks: false });
  const value = `see ${WEB} and\n\n@notes.md and https://example.com ok`;
  await using box = await mountBox(value);
  await act(() => box.editor.commands.focus("end"));
  await expect.poll(() => box.editor.view.hasFocus()).toBe(true);
  await userEvent.keyboard("{Control>}a{/Control}{Delete}");
  expect(box.text()).toBe(`${WEB} https://example.com `);
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(box.text()).toBe(value);

  await updateClientSettings({ composerCutTakesAttachments: false });
  await userEvent.keyboard("{Control>}ax{/Control}");
  expect(box.text()).toBe(`${WEB} @notes.md https://example.com `);
  await userEvent.keyboard("{Control>}a{/Control}new");
  expect(box.text()).toBe(`${WEB} @notes.md https://example.com new`);

  // On its own each of them goes.
  const start = box.editor.state.doc.content.size - 1 - "https://example.com new".length;
  await act(() =>
    box.editor.commands.setTextSelection({ from: start, to: start + "https://example.com".length }),
  );
  await userEvent.keyboard("{Delete}");
  expect(box.text()).toBe(`${WEB} @notes.md  new`);

  await updateClientSettings({ composerCutTakesAttachments: true, composerCutTakesLinks: true });
  await userEvent.keyboard("{Control>}a{/Control}{Delete}");
  expect(box.text()).toBe("");
});

it("keeps files in each marked cell, also the only one in its cell", async () => {
  await updateClientSettings({ composerCutTakesFiles: false });
  await using box = await mountBox("| @notes.md | words |\n| --- | --- |\n| 1 | 2 |\n");
  await act(() => box.editor.commands.focus());
  await expect.poll(() => box.editor.view.hasFocus()).toBe(true);
  const mark = (from: number, to: number) =>
    act(() =>
      box.editor.view.dispatch(
        box.editor.state.tr.setSelection(CellSelection.create(box.editor.state.doc, from, to)),
      ),
    );
  const cells: number[] = [];
  box.editor.state.doc.descendants((node, pos) => {
    if (/^table(?:Cell|Header)$/u.test(node.type.name)) cells.push(pos);
  });
  await mark(cells[0]!, cells[1]!);
  await userEvent.keyboard("{Delete}");
  expect(box.text()).toBe("| @notes.md  |  |\n| --- | --- |\n| 1 | 2 |\n");
});

it.each([
  {
    settings: { composerCutTakesFiles: false },
    value: "see @notes.md or words",
    clip: "see or words",
  },
  {
    settings: { composerCutTakesLinks: false },
    value: `see ${WEB} or @notes.md`,
    clip: "see or @notes.md",
  },
])("a cut leaves what stays out of the clipboard: $clip", async ({ settings, value, clip }) => {
  await updateClientSettings({
    composerCutTakesFiles: true,
    composerCutTakesLinks: true,
    ...settings,
  });
  await using box = await mountBox(value);
  await act(() => box.editor.commands.focus("end"));
  await expect.poll(() => box.editor.view.hasFocus()).toBe(true);
  await userEvent.keyboard("{Control>}a{/Control}");
  const take = (type: "copy" | "cut") => {
    const clipboardData = new DataTransfer();
    box.editor.view.dom.dispatchEvent(
      new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true }),
    );
    return clipboardData.getData("text/plain");
  };
  expect(take("copy")).toBe(value);
  let cut = "";
  await act(() => {
    cut = take("cut");
  });
  expect(cut).toBe(clip);
  const kept = box.text().trim();
  expect(value).toContain(kept);
  expect(kept).not.toBe("");
});

it("keeps a file whose name is the beginning of the text that replaces it", async () => {
  await updateClientSettings({ composerCutTakesFiles: false, composerCutTakesLinks: true });
  await using box = await mountBox("see @notes.md now");
  await act(() => box.editor.commands.focus("end"));
  await expect.poll(() => box.editor.view.hasFocus()).toBe(true);
  await userEvent.keyboard("{Control>}a{/Control}");
  await act(() => box.editor.commands.insertContent("@notes.md.bak"));
  expect(box.text()).toBe("@notes.md @notes.md.bak");
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(box.text()).toBe("see @notes.md now");
});

it("takes a file out of the text only when its own line becomes code", async () => {
  await updateClientSettings({ composerCutTakesFiles: false, composerCutTakesLinks: true });
  const value = "- see @notes.md, now\n- @notes.md";
  await using box = await mountBox(value);
  await act(() => box.editor.commands.focus("end"));
  await expect.poll(() => box.editor.view.hasFocus()).toBe(true);
  const build = (markdown: string) => buildDocJson(markdown, () => null);
  await userEvent.keyboard("{Control>}a{/Control}");
  await act(() => applyComposerFormat(box.editor, "codeBlock", build));
  expect(box.text()).toBe(`\`\`\`\n${value}\n\`\`\``);

  await act(() => box.editor.commands.setContent(build("see @notes.md now")));
  await userEvent.keyboard("{Control>}a{/Control}");
  const code = (text: string) => ({ type: "codeBlock", content: [{ type: "text", text }] });
  await act(() =>
    box.editor.commands.insertContent([
      code("@notes.md.bak\ncat @notes.md"),
      { type: "paragraph", content: [{ type: "text", text: "after" }] },
    ]),
  );
  expect(box.text()).toMatch(/^@notes\.md /u);
  expect(box.text()).toContain("cat @notes.md");
});

it("draws a pasted link at once, with room to go on typing", async () => {
  await using box = await mountBox("");
  await act(() => box.editor.commands.focus("end"));
  await expect.poll(() => box.editor.view.hasFocus()).toBe(true);
  await box.paste(WEB);
  expect(box.chips()).toEqual(["the links start at"]);
  await userEvent.keyboard("next");
  expect(box.text()).toBe(`${WEB} next`);
  // A redraw from the words just typed can put the caret back.
  await expect
    .poll(
      async () => {
        await userEvent.keyboard("{Home}");
        return [box.editor.state.selection.from, box.chips()];
      },
      // One key took over a second on a busy computer.
      { timeout: 15_000 },
    )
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

it("draws a bare address as a link, and leaves code alone", async () => {
  await using box = await mountBox("");
  await act(() => box.editor.commands.focus("end"));
  await expect.poll(() => box.editor.view.hasFocus()).toBe(true);
  await box.paste("https://a.example/b_c?d=1");
  expect(box.chips()).toEqual(["https://a.example/b_c?d=1"]);
  const chip = box.getByRole("button", { name: /^Open/ });
  await expect.poll(() => chip.element().querySelector("svg")).toBeTruthy();
  const { bottom } = chip.element().querySelector("svg")!.getBoundingClientRect();
  const words = chip.element().lastElementChild!.getBoundingClientRect();
  expect(bottom).toBeGreaterThan(words.top + words.height / 2);
  await userEvent.click(box.getByRole("button", { name: /^Open/ }));
  expect(box.open.mock.lastCall).toEqual(["https://a.example/b_c?d=1"]);
  await userEvent.keyboard("or `https://no.example` ok");
  await expect.poll(box.chips).toHaveLength(1);
  expect(box.text()).toBe("https://a.example/b_c?d=1 or `https://no.example` ok");
});

it("turns the marked words into a link when an address is pasted over them", async () => {
  const value = "see the notes and **all of it**, or [a](https://b.example)";
  await using box = await mountBox(value);
  const mark = (words: string) => {
    let at = 0;
    box.editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text!.includes(words)) at = pos + node.text!.indexOf(words);
    });
    return act(() =>
      box.editor
        .chain()
        .focus()
        .setTextSelection({ from: at, to: at + words.length })
        .run(),
    );
  };
  await mark("the notes");
  await box.paste("https://n.example/x_(y)\n");
  const first =
    "see [the notes](<https://n.example/x_(y)>) and **all of it**, or [a](https://b.example)";
  expect(box.text()).toBe(first);
  expect(box.chips()).toEqual(["the notes", "a"]);
  await mark("of it");
  await box.paste("https://o.example");
  expect(box.text()).toBe(first.replace("of it", "[of it](https://o.example)"));
  // Tiptap gives the box the focus in the next frame.
  await expect.poll(() => box.editor.view.hasFocus()).toBe(true);
  await userEvent.keyboard("{Control>}z{/Control}");
  expect(box.text()).toBe(first);
  // Words that hold a link already are replaced, as before.
  await mark("or [a](https://b.example)");
  await box.paste("https://z.example");
  expect(box.text()).toContain("it**, https://z.example");
});

it("puts no link into the words of a link", async () => {
  await using box = await mountBox("see [the notes](https://a.example) ok");
  let at = 0;
  box.editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text!.includes("notes")) at = pos + node.text!.indexOf("notes");
  });
  await act(() =>
    box.editor
      .chain()
      .focus()
      .setTextSelection({ from: at, to: at + 5 })
      .run(),
  );
  await box.paste("https://z.example");
  expect(box.text()).not.toContain("[notes]");
  expect(box.text()).toContain("https://z.example");
});
