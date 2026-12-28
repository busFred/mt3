import { describe, expect, it } from "vite-plus/test";

import { joinUnsentTexts } from "./unsentTexts.ts";

describe("joinUnsentTexts", () => {
  it("writes what both start with once and loses nothing else", () => {
    expect(joinUnsentTexts("Plan\n\nOne. Two.", "Plan\n\nOne. Three.\n\nFour")).toBe(
      "Plan\n\nOne. Two.\n\nThree.\n\nFour",
    );
    expect(joinUnsentTexts("make it red", "make it blue")).toBe("make it red\n\nmake it blue");
    expect(joinUnsentTexts("Half a sen", "Half a sentence.")).toBe("Half a sentence.");
  });

  it("quotes the message that only the second one replies to", () => {
    const join = (first: string, second: string) => joinUnsentTexts(first, second, "“Done”");
    expect(join("One. Two.", "One. Three.")).toBe("One. Two.\n\n“Done”\n\nThree.");
    expect(join("One. Two.", "One.")).toBe("One. Two.\n\n“Done”");
    expect(join("One.", "One. Two.")).toBe("One.\n\n“Done”\n\nTwo.");
    expect(join("", "One.")).toBe("“Done”\n\nOne.");
    expect(join("Half a sen", "Half a sentence.")).toBe("Half a sen\n\n“Done”\n\nHalf a sentence.");
  });

  it("does not cut into a code block, a table or a link", () => {
    const code = (last: string) => `\`\`\`\na. b\n\n${last}\n\`\`\``;
    expect(joinUnsentTexts(code("one"), code("two"))).toBe(`${code("one")}\n\n${code("two")}`);
    expect(joinUnsentTexts("| a |\n| 1 |", "| a |\n| 2 |")).toBe("| a |\n| 1 |\n\n| a |\n| 2 |");
    expect(joinUnsentTexts("[Mr. A](x) one", "[Mr. A](x) two")).toBe(
      "[Mr. A](x) one\n\n[Mr. A](x) two",
    );
  });
});
