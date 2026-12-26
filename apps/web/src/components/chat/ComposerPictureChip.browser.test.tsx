import type { ComposerContextId } from "@t3tools/contracts/composerContext";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import type { ComposerImageAttachment } from "../../composerDraftStore";
import { imageContextReference } from "../../lib/composerContextRecords";
import {
  ComposerContextActionsContext,
  composerContextRecordsFromDraft,
} from "../composerContextPresentation";
import {
  type ComposerPromptEditorHandle,
  ComposerPromptEditorTiptap,
} from "../ComposerPromptEditorTiptap";

const picture = (id: string, name: string): ComposerImageAttachment => ({
  type: "image",
  id,
  name,
  mimeType: "image/png",
  sizeBytes: 1,
  previewUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACw=",
  file: new File(["x"], name, { type: "image/png" }),
});
const PICTURES = [picture("one", "one.png"), picture("two", "image.png")];
const records = composerContextRecordsFromDraft({ terminalContexts: [], images: PICTURES });
const link = (words: string, id: string) => `![${words}](t3-context://v1/image/image_${id})`;

function setup(value: string) {
  const editorRef: { current: ComposerPromptEditorHandle | null } = { current: null };
  const actions = {
    environmentId: null,
    expandImage: vi.fn(),
    replacePicture: vi.fn(),
    retirePicture: vi.fn(),
    expandVideo: () => {},
    openFile: () => {},
    openMention: () => {},
    openPullRequest: () => {},
  };
  function MessageBox() {
    const [prompt, setPrompt] = useState({ value, cursor: value.length });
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
      </ComposerContextActionsContext>
    );
  }
  const attach = (...ids: string[]) => {
    const insertion = editorRef.current!.captureAttachmentInsertion()!;
    insertion.insert(
      PICTURES.filter(({ id }) => ids.includes(id)).map((image) => imageContextReference(image, 2)),
    );
    return insertion.replacedPictures();
  };
  return { MessageBox, actions, attach };
}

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
  await userEvent.keyboard(
    "{ControlOrMeta>}a{/ControlOrMeta}{ArrowRight}{Shift>}{ArrowLeft}{/Shift}",
  );
  expect(attach("two")).toEqual(["image_one"]);
  await markdown().toBe(`the ${link("close button", "two")} `);
  await undo();
  await markdown().toBe(`the ${link("close button", "one")}`);
});

it("changes the words in the label's window with Enter, and not with Escape", async () => {
  const { MessageBox, actions } = setup(`the ${link("button", "one")} here`);
  await using _view = await render(<MessageBox />);
  const chip = (name: string) =>
    page.getByRole("button", { name: `Image attachment, ${name}`, exact: false });
  await chip("button").click();
  const field = page.getByRole("textbox", { name: "Description" });
  await expect.element(field).toHaveFocus();
  await userEvent.keyboard("other{Escape}");
  await markdown().toBe(`the ${link("button", "one")} here`);
  await expect.element(field).not.toBeInTheDocument();
  await chip("button").click();
  await expect.element(field).toHaveValue("button");
  await userEvent.keyboard("close button{Enter}");
  await markdown().toBe(`the ${link("close button", "one")} here`);
  await expect.element(text()).toHaveFocus();
  await undo();
  await markdown().toBe(`the ${link("button", "one")} here`);
  await chip("button").click();
  await page.getByRole("button", { name: "Remove" }).click();
  await markdown().toBe("the button here");
  expect(actions.retirePicture).toHaveBeenCalledWith("image_one" as ComposerContextId);
  expect(actions.expandImage).not.toHaveBeenCalled();
});
