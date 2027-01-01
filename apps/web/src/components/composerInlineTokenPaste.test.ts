import { threadChipCopyTarget } from "@t3tools/client-runtime/thread-reference";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import type { ComposerContextClipboardFragment } from "@t3tools/contracts/composerContextClipboard";
import {
  COMPOSER_CONTEXT_CLIPBOARD_MIME,
  encodeComposerContextFragment,
} from "@t3tools/shared/composerContextClipboard";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import { describe, expect, it } from "vite-plus/test";

import { importPastedComposerText, readPastedComposerClipboard } from "./composerInlineTokenPaste";

const thread = {
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make("thread-1"),
};
const clipboard = (data: Record<string, string>) =>
  readPastedComposerClipboard({ getData: (type) => data[type] ?? "" });
const chip = (title: string) =>
  `[${title}](t3-context://v1/thread/${threadContextRecord(thread, title).contextId})`;

/** Imports every record it is offered, as the composer does for a thread its agent can read. */
const importAll =
  (imported: Array<ComposerContextClipboardFragment>) =>
  (fragment: ComposerContextClipboardFragment) => {
    imported.push(fragment);
    return new Map(fragment.records.map((record) => [record.contextId, record.contextId]));
  };

describe("importPastedComposerText", () => {
  it("pastes a copied thread link back as the chip it was copied from", () => {
    const target = threadChipCopyTarget(thread, "Fix the login flow");
    const imported: Array<ComposerContextClipboardFragment> = [];
    const paste = clipboard({
      "text/plain": `See ${target.value}`,
      [COMPOSER_CONTEXT_CLIPBOARD_MIME]: encodeComposerContextFragment(target.fragment!)!,
    });
    expect(paste.hasCopiedContext).toBe(true);
    const { text } = importPastedComposerText(paste, importAll(imported));
    expect(text).toBe(`See ${chip("Fix the login flow")}`);
    expect(imported.map((fragment) => fragment.records)).toEqual([target.fragment!.records]);
  });

  it("only keeps the paste inline when it references the copied thread on its machine", () => {
    const target = threadChipCopyTarget(thread, "Fix the login flow");
    const other = "https://app.t3.codes/threads/env-2/thread-1";
    const paste = (text: string) =>
      clipboard({
        "text/plain": text,
        [COMPOSER_CONTEXT_CLIPBOARD_MIME]: encodeComposerContextFragment(target.fragment!)!,
      });
    expect(paste(other).hasCopiedContext).toBe(false);
    expect(paste(`${target.value} ${other}`).hasCopiedContext).toBe(true);
    expect(paste(`${other} ${target.value}`).hasCopiedContext).toBe(true);
  });

  it("makes a chip of a v2 link pasted without T3's clipboard format", () => {
    const { text } = importPastedComposerText(
      clipboard({ "text/plain": "[Login](t3-thread://v2/env-1/thread-1)" }),
      importAll([]),
    );
    expect(text).toBe(chip("Login"));
    const withBrackets = clipboard({
      "text/plain": String.raw`[Fix \[login\]](https://app.t3.codes/threads/env-1/thread-1)`,
    });
    expect(importPastedComposerText(withBrackets, importAll([])).text).toBe(chip("Fix login"));
  });

  it("pastes a copied citation as its chip, and as the words where no chip can stand", () => {
    const citation = `[Assistant quote](t3-citation://v1/env-1/thread-1/message-1?text=the+words&start=0&end=9&prefix=&suffix=)`;
    const copied = (pasted: string) => ({
      "text/plain": "the words",
      [COMPOSER_CONTEXT_CLIPBOARD_MIME]: encodeComposerContextFragment({
        version: 1,
        source: thread,
        records: [],
        citation: pasted,
      })!,
    });
    expect(clipboard(copied(citation))).toMatchObject({ text: citation, isCitation: true });
    const data = copied(citation);
    const read = { getData: (type: string) => data[type as keyof typeof data] ?? "" };
    expect(readPastedComposerClipboard(read, true).text).toBe("the words");
    expect(readPastedComposerClipboard(read, false, true).text).toBe("the words");
    // A web page can write this format too: what it pastes must not differ from the words it shows.
    expect(clipboard(copied(`${citation} and more`)).text).toBe("the words");
  });

  it("brings along what the comment on a citation names", () => {
    const attached = <Kind extends "image" | "file">(kind: Kind) => ({
      version: 1 as const,
      kind,
      contextId: ComposerContextId.make(`${kind}_a`),
      label: kind,
      attachmentId: kind,
      name: kind,
      mimeType: "text/plain",
      sizeBytes: 1,
    });
    const mention = threadContextRecord(thread, "Login");
    const cited = {
      version: 1 as const,
      kind: "review-comment" as const,
      contextId: ComposerContextId.make("review-comment_a"),
      label: "a.md L1",
      sectionId: "file:a.md",
      sectionTitle: "File comment",
      filePath: "a.md",
      startIndex: 0,
      endIndex: 0,
      rangeLabel: "L1",
      text: `![image](t3-context://v1/image/image_a) [file](t3-context://v1/file/file_a) ${chip("Login")}`,
      diff: "words",
    };
    const records = [cited, attached("image"), attached("file"), mention];
    const paste = clipboard({
      "text/plain": "[a.md L1](t3-context://v1/review-comment/review-comment_a) ok",
      [COMPOSER_CONTEXT_CLIPBOARD_MIME]: encodeComposerContextFragment({
        version: 1,
        source: { environmentId: thread.environmentId },
        records,
      })!,
    });
    const imported: Array<ComposerContextClipboardFragment> = [];
    const { pictureIds } = importPastedComposerText(paste, importAll(imported), true);
    expect(imported.map((fragment) => fragment.records)).toEqual([records]);
    expect(paste.unnamed).toEqual(new Set());
    // Undo of the paste takes them away again.
    expect(pictureIds).toEqual(["image_a", "file_a"]);
  });

  it("brings the pictures of a fully copied draft along, also when it had no text", () => {
    const picture = {
      version: 1 as const,
      kind: "image" as const,
      contextId: ComposerContextId.make("image_a"),
      label: "a.png",
      attachmentId: "a",
      name: "a.png",
      mimeType: "image/png",
      sizeBytes: 1,
    };
    const fragment = encodeComposerContextFragment({
      version: 1,
      source: { environmentId: thread.environmentId },
      records: [picture],
    })!;
    for (const text of ["", "words"]) {
      const data = { "text/plain": text, [COMPOSER_CONTEXT_CLIPBOARD_MIME]: fragment };
      const paste = clipboard(data);
      const unnamed: Array<ReadonlySet<string>> = [];
      expect(paste.hasCopiedContext).toBe(true);
      importPastedComposerText(paste, (_, ids) => {
        unnamed.push(ids);
        return new Map();
      });
      expect(unnamed).toEqual([new Set(["image_a"])]);
    }
  });

  it("imports CRLF and CR clipboard text with LF line breaks", () => {
    expect(
      importPastedComposerText(clipboard({ "text/plain": "x\r\n\r\ny\rz" }), () => new Map()).text,
    ).toBe("x\n\ny\nz");
  });
});
