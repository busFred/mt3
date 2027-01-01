import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ComposerContextId } from "@t3tools/contracts/composerContext";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import type { ComposerImageAttachment } from "../../composerDraftStore";
import {
  __resetClientSettingsPersistenceForTests,
  __setClientSettingsForTests,
} from "../../hooks/useSettings";
import { imageContextReference } from "../../lib/composerContextRecords";
import {
  ComposerContextActionsContext,
  composerContextRecordsFromDraft,
} from "../composerContextPresentation";
import {
  type ComposerPromptEditorHandle,
  ComposerPromptEditorTiptap,
} from "../ComposerPromptEditorTiptap";
import { ExpandedImageDialog } from "./ExpandedImageDialog";

const picture = (id: string, name: string): ComposerImageAttachment => ({
  type: "image",
  id,
  name,
  mimeType: "image/png",
  sizeBytes: 1,
  previewUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
  file: new File(["x"], name, { type: "image/png" }),
});
const LONG_WORDS = "why the date and the time do not have to stand in two boxes ".repeat(6).trim();
const PICTURES = [picture("one", "one.png"), picture("two", "image.png")];
const records = composerContextRecordsFromDraft({ terminalContexts: [], images: PICTURES });
const link = (words: string, id: string) => `![${words}](t3-context://v1/image/image_${id})`;

function setup(value: string) {
  const editorRef: { current: ComposerPromptEditorHandle | null } = { current: null };
  const actions = {
    environmentId: null,
    expandImage: vi.fn((_imageId: string) => {}),
    replacePicture: vi.fn(),
    retirePicture: vi.fn(),
    expandVideo: () => {},
    openFile: () => {},
    openMention: () => {},
    openPullRequest: () => {},
  };
  function MessageBox() {
    const [prompt, setPrompt] = useState({ value, cursor: value.length });
    const [isLarge, setIsLarge] = useState(false);
    actions.expandImage.mockImplementation(() => setIsLarge(true));
    return (
      <ComposerContextActionsContext value={actions}>
        <ComposerPromptEditorTiptap
          editorRef={editorRef}
          value={prompt.value}
          cursor={prompt.cursor}
          richTextEnabled
          contextRecords={records}
          skills={[]}
          disabled={false}
          placeholder=""
          onChange={(next, cursor) => setPrompt({ value: next, cursor })}
          onPaste={() => {}}
        />
        <output>{prompt.value}</output>
        {isLarge ? (
          <ExpandedImageDialog
            preview={{ images: [{ src: PICTURES[0]!.previewUrl, name: "one.png" }], index: 0 }}
            onClose={() => setIsLarge(false)}
          />
        ) : null}
      </ComposerContextActionsContext>
    );
  }
  const attach = (...ids: string[]) => {
    const insertion = editorRef.current!.captureAttachmentInsertion()!;
    insertion.insert(
      PICTURES.filter(({ id }) => ids.includes(id)).map((image) => imageContextReference(image, 2)),
      true,
    );
    return insertion.replacedPictures();
  };
  return { MessageBox, actions, attach };
}

const MARKED_LABEL = ".ProseMirror-selectednode, .composer-chip-range-selected";
const text = () => page.getByRole("textbox").first();
const markdown = () => expect.poll(() => document.querySelector("output")!.textContent);
const markLastWord = async () => {
  await userEvent.click(text());
  await userEvent.keyboard(
    "{ControlOrMeta>}{End}{/ControlOrMeta}{Shift>}{ControlOrMeta>}{ArrowLeft}{/ControlOrMeta}{/Shift}",
  );
};
const undo = () => userEvent.keyboard("{ControlOrMeta>}z{/ControlOrMeta}");

it("gives the marked words to the first picture, in one undo step", async () => {
  const { MessageBox, attach } = setup("see **the** button");
  await using _view = await render(<MessageBox />);
  await markLastWord();
  expect(attach("one", "two")).toEqual([]);
  await markdown().toBe(`see **the** ${link("button", "one")} ${link("Picture 2", "two")} `);
  await undo();
  await markdown().toBe("see **the** button");
});

it("keeps several marked lines in the text", async () => {
  const { MessageBox, attach } = setup("one\ntwo");
  await using _view = await render(<MessageBox />);
  await userEvent.click(text());
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
  attach("one");
  await markdown().toBe(`one\ntwo ${link("one.png", "one")} `);
});

it("puts a new picture over a marked label and keeps its words", async () => {
  const { MessageBox, attach } = setup(`the ${link("close button", "one")}`);
  await using _view = await render(<MessageBox />);
  await userEvent.click(text());
  // The editor hears of a selection after the key, so each step waits for the last one.
  for (const [keys, marked] of [
    ["{ControlOrMeta>}a{/ControlOrMeta}", 1],
    ["{ArrowRight}", 0],
    ["{Shift>}{ArrowLeft}{/Shift}", 1],
  ] as const) {
    await userEvent.keyboard(keys);
    await expect.poll(() => document.querySelectorAll(MARKED_LABEL).length).toBe(marked);
  }
  expect(attach("two")).toEqual(["image_one"]);
  await markdown().toBe(`the ${link("close button", "two")} `);
  await undo();
  await markdown().toBe(`the ${link("close button", "one")}`);
});

const caretKeys = async (...keys: string[]) => {
  for (const key of keys) await userEvent.keyboard(key);
};
const quote = (comment?: string) =>
  serializeAssistantCitation({
    version: 1,
    environmentId: EnvironmentId.make("environment-one"),
    threadId: ThreadId.make("thread-one"),
    messageId: MessageId.make("message-one"),
    text: "It costs nothing, so send it again whenever the server asks for it",
    start: 0,
    end: 65,
    prefix: "",
    suffix: "",
    ...(comment === undefined ? {} : { comment }),
  });

it.each([
  ["a picture", "Description", (words: string) => link(words, "one")],
  ["a quote", "Comment on the quote", quote],
])("edits the words of %s where they stand", async (_kind, name, label) => {
  const { MessageBox } = setup(`the ${label("button")} here ${label("button")}`);
  await using _view = await render(<MessageBox />);
  const words = page.getByRole("textbox", { name, exact: true });
  const both = (first: string) => `the ${label(first)} here ${label("button")}`;
  await userEvent.click(words.first());
  // In one go: a pause would make two undo steps of it.
  await userEvent.keyboard("{Home}{Backspace}my {End} x");
  await markdown().toBe(both("my button x"));
  await undo();
  await markdown().toBe(both("button"));
  await expect.element(words.first()).toHaveFocus();
  await userEvent.keyboard("{ControlOrMeta>}y{/ControlOrMeta}");
  await caretKeys("{Enter}", "!");
  await markdown().toBe(`the ${label("my button x")}! here ${label("button")}`);

  await caretKeys("{ArrowLeft}", "{ArrowLeft}");
  await expect.element(words.first()).toHaveFocus();
  await caretKeys("s", "{Home}", "{ArrowLeft}", "X");
  await markdown().toBe(`the X${label("my button xs")}! here ${label("button")}`);
  await caretKeys("{ArrowRight}", "a ", "{Escape}", "{Backspace}");
  await markdown().toBe(`the X! here ${label("button")}`);
});

it("opens the comment of a quote from its plain label in the VS Code-like layout", async () => {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, layoutMode: "vscode" });
  using _settings = { [Symbol.dispose]: () => __resetClientSettingsPersistenceForTests() };
  const { MessageBox } = setup(`the ${quote()} here`);
  await using _view = await render(<MessageBox />);
  const uncommented = page.getByRole("button", { name: /^Add comment to citation, It costs/ });
  const commented = page.getByRole("button", { name: /^Edit citation comment, It costs/ });
  const field = page.getByRole("textbox", { name: "Comment on selected text" });
  await userEvent.dblClick(uncommented);
  await expect.element(field).toHaveFocus();
  await userEvent.keyboard("why{Enter}");
  await markdown().toBe(`the ${quote("why")} here`);
  await expect.element(field).not.toBeInTheDocument();
  // The caret stands behind the label, from where Shift+Tab goes to it.
  await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
  await expect.element(commented).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(field).toHaveTextContent("why");
  await userEvent.keyboard("{Escape}");
  await undo();
  await markdown().toBe(`the ${quote()} here`);
  await expect.element(uncommented).toBeVisible();
});

it("takes pasted lines as words of a label, and gives an emptied picture its file name", async () => {
  const { MessageBox } = setup(`the ${link("button", "one")}`);
  await using _view = await render(<MessageBox />);
  const words = page.getByRole("textbox", { name: "Description" });
  await userEvent.click(words);
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", "**two**\nlines");
  words
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await markdown().toBe(`the ${link("**two** lines", "one")}`);
  await userEvent.keyboard("{Shift>}{Home}{/Shift}{Backspace}");
  await markdown().toBe(`the ${link("one.png", "one")}`);
  await userEvent.keyboard("one [[or] two");
  await markdown().toBe(`the ${link("one or two", "one")}`);
  await undo();
  await undo();
  await undo();
  await markdown().toBe(`the ${link("button", "one")}`);
});

it("takes only the words of a copied label into another one", async () => {
  const { MessageBox } = setup(`the ${link("button", "one")}`);
  await using _view = await render(<MessageBox />);
  const pasteLabels = (field: Element) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", ` of ${link("the menu", "two")}`);
    field.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  };
  const words = page.getByRole("textbox", { name: "Description" });
  await userEvent.click(words);
  await userEvent.keyboard("{End}");
  pasteLabels(words.element());
  await markdown().toBe(`the ${link("button of the menu", "one")}`);
  await page.getByRole("button", { name: "Edit description" }).click();
  const field = page.getByRole("dialog").getByRole("textbox", { name: "Description" });
  await expect.element(field).toHaveFocus();
  pasteLabels(field.element());
  await expect.element(field).toHaveValue("button of the menu of the menu");
});

it("changes the words in the label's window with Enter, and not with Escape", async () => {
  const { MessageBox, actions } = setup(`the ${link("button", "one")} here`);
  await using _view = await render(<MessageBox />);
  const pencil = page.getByRole("button", { name: "Edit description" });
  await pencil.click();
  const field = page.getByRole("dialog").getByRole("textbox", { name: "Description" });
  await expect.element(field).toHaveFocus();
  // The key right behind Escape or Enter is for the text, though the window is still closing.
  await userEvent.keyboard("other{Escape}!");
  await markdown().toBe(`the ${link("button", "one")}! here`);
  await expect.element(field).not.toBeInTheDocument();
  await pencil.click();
  await expect.element(field).toHaveValue("button");
  await userEvent.keyboard(" that closes{Enter}?");
  await markdown().toBe(`the ${link("button that closes", "one")}?! here`);
  await undo();
  await markdown().toBe(`the ${link("button that closes", "one")}! here`);
  await undo();
  await markdown().toBe(`the ${link("button", "one")}! here`);
  await pencil.click();
  await page.getByRole("button", { name: "Remove" }).click();
  await markdown().toBe("the button! here");
  expect(actions.retirePicture).toHaveBeenCalledWith("image_one" as ComposerContextId);
  expect(actions.expandImage).not.toHaveBeenCalled();
});

it("keeps the words that are being typed while the picture is large, and shows them in full", async () => {
  const { MessageBox } = setup(`the ${link("one.png", "one")}`);
  await using _view = await render(<MessageBox />);
  const field = page.getByRole("textbox", { name: "Description", includeHidden: true });
  await page.getByRole("button", { name: "Image attachment, one.png", exact: false }).click();
  await field.fill(LONG_WORDS);

  for (const close of [
    () => userEvent.keyboard("{Escape}"),
    () => page.getByRole("button", { name: "Close image preview" }).click(),
  ]) {
    await page.getByRole("button", { name: "Preview one.png" }).click();
    await expect
      .element(page.getByRole("button", { name: "Close image preview" }))
      .toBeInTheDocument();
    await close();
    await expect.element(field).toHaveFocus();
    await expect.element(field).toHaveValue(LONG_WORDS);
  }

  await userEvent.keyboard("!");
  await page.elementLocator(document.body).click({ position: { x: 2, y: 2 } });
  await markdown().toBe(`the ${link(`${LONG_WORDS}!`, "one")}`);
  const words = page.getByRole("textbox", { name: "Description" });
  await expect.element(words).toHaveTextContent(`${LONG_WORDS}!`);
  const box = text().element().getBoundingClientRect();
  expect(words.element().getClientRects().length).toBeGreaterThan(1);
  expect(words.element().getBoundingClientRect().right).toBeLessThanOrEqual(box.right);
});
