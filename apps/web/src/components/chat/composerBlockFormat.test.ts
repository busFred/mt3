import { describe, expect, it } from "vite-plus/test";

import { insertComposerLink, toggleComposerBlock } from "./composerBlockFormat";

// `|` marks the caret, `⟨` and `⟩` the ends of a selection.
function read(text: string) {
  const start = text.search(/[|⟨]/);
  const value = text.replace(/[|⟨]/, "");
  const end = value.indexOf("⟩");
  return { value: value.replace("⟩", ""), start, end: end < 0 ? start : end };
}
const show = (edit: { value: string; start: number; end: number } | null) =>
  edit &&
  (edit.start === edit.end
    ? `${edit.value.slice(0, edit.start)}|${edit.value.slice(edit.start)}`
    : `${edit.value.slice(0, edit.start)}⟨${edit.value.slice(edit.start, edit.end)}⟩${edit.value.slice(edit.end)}`);
const toggle = (text: string, format: Parameters<typeof toggleComposerBlock>[2]) => {
  const { value, start, end } = read(text);
  return show(toggleComposerBlock(value, { start, end }, format));
};

describe("composer block formats", () => {
  it("turns lines into a list and back, with the caret on the same letter", () => {
    expect(toggle("a|b", "bulletList")).toBe("- a|b");
    expect(toggle("- a|b", "bulletList")).toBe("a|b");
    expect(toggle("- a|b", "taskList")).toBe("- [ ] a|b");
    expect(toggle("- [x] a|b", "bulletList")).toBe("- a|b");
    expect(toggle("|", "bulletList")).toBe("- |");
    expect(toggle("> a|b", "bulletList")).toBe("- a|b");
  });

  it("counts on from the list above and renumbers the one below", () => {
    expect(toggle("1. a\n⟨b\n- c⟩\n2. d", "orderedList")).toBe("1. a\n2. ⟨b\n3. c⟩\n4. d");
  });

  it("keeps nested items nested under a wider number", () => {
    expect(toggle("⟨- a⟩\n  - b\n- c", "orderedList")).toBe("1. ⟨a⟩\n   - b\n- c");
  });

  it("quotes lines and adds a fence longer than any in the text", () => {
    expect(toggle("⟨a\nb⟩", "blockquote")).toBe("> ⟨a\n> b⟩");
    expect(toggle("> ⟨a\n> b⟩", "blockquote")).toBe("⟨a\nb⟩");
    expect(toggle("x\n⟨a ```\nb⟩", "codeBlock")).toBe("x\n````\n⟨a ```\nb⟩\n````");
    expect(toggle("x\n````\n⟨a ```\nb⟩\n````", "codeBlock")).toBe("x\n⟨a ```\nb⟩");
  });

  it("leaves code alone", () => {
    expect(toggle("```\na|\n```", "bulletList")).toBeNull();
    expect(toggle("⟨x\n```\na\n```⟩", "bulletList")).toBe("- ⟨x\n```\na\n```⟩");
  });

  it("selects the address of a new link", () => {
    const link = (text: string) => {
      const { value, start, end } = read(text);
      return show(insertComposerLink(value, { start, end }));
    };
    expect(link("see ⟨docs⟩ now")).toBe("see [docs](⟨url⟩) now");
    expect(link("see |")).toBe("see [text](⟨url⟩)");
  });
});
