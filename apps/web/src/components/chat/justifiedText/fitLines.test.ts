import { describe, expect, it } from "vite-plus/test";

import { type FittedLine, planLines, type TextBox } from "./fitLines";

const SPACE = 4;
const LETTER = 7;
const HYPHEN = 5;

/** Words of 7 px letters; `-` marks where one may be divided. */
function boxesOf(text: string): TextBox[] {
  return text.split(" ").flatMap((word, wordIndex, words) =>
    word.split("-").map((part, index, parts): TextBox => {
      const isEnd = index === parts.length - 1;
      const hasSpace = isEnd && wordIndex < words.length - 1;
      return {
        text: part,
        width: part.length * LETTER,
        letters: part.length,
        space: hasSpace ? SPACE : 0,
        spaceMoves: true,
        breakAfter: isEnd ? (hasSpace ? "space" : "none") : "hyphen",
        hyphen: HYPHEN,
        codePadding: 0,
        codeContinues: false,
      };
    }),
  );
}

const TEXT =
  "The con-nec-tion be-tween two com-put-ers is con-sid-ered in-ter-rupt-ed af-ter fif-teen sec-onds with-out an an-swer and the ap-pli-ca-tion then asks for every-thing that hap-pened since the last mes-sage it has seen in-stead of wait-ing for events that the serv-er has al-ready stopped send-ing to it";

/** Every space and letter of a filled line, as the browser draws it. */
function drawn(boxes: readonly TextBox[], line: FittedLine, column: number) {
  const own = boxes.slice(line.start, line.end);
  const inner = own.slice(0, -1);
  const spaces = inner.filter((box) => box.space > 0).length;
  const letters = own.reduce((sum, box) => sum + box.letters, 0);
  const hyphen = own.at(-1)!.breakAfter === "hyphen" ? HYPHEN : 0;
  const width =
    own.reduce((sum, box) => sum + box.width, 0) +
    hyphen +
    spaces * (SPACE + line.wordSpacing) +
    (letters + spaces) * line.letterSpacing;
  const fill = (column - width) / spaces;
  return { width, space: SPACE + line.wordSpacing + line.letterSpacing + Math.max(0, fill) };
}

describe("lines of justified text", () => {
  it.each([180, 240, 300, 420, 640])("keeps the limits in a column of %i px", (column) => {
    const boxes = boxesOf(TEXT);
    const plan = planLines(boxes, column)!;
    expect(plan.lines.at(-1)).toMatchObject({ letterSpacing: 0, wordSpacing: 0, short: 0 });
    let divided = 0;
    for (const line of plan.lines.slice(0, -1)) {
      const { width, space } = drawn(boxes, line, column);
      expect(width + line.short).toBeLessThanOrEqual(column + 0.01);
      expect(Math.abs(line.letterSpacing)).toBeLessThanOrEqual(0.02 * LETTER);
      if (line.short === 0) expect(space).toBeLessThanOrEqual(2 * SPACE);
      expect(space).toBeGreaterThanOrEqual(0.75 * SPACE);
      divided = boxes[line.end - 1]!.breakAfter === "hyphen" ? divided + 1 : 0;
      expect(divided).toBeLessThanOrEqual(2);
    }
  });

  it("moves the last line closer together rather than leave one word behind", () => {
    const boxes = boxesOf("I prepare it but publish nothing and it stays until you answer");
    const whole = boxes.reduce((sum, box) => sum + box.width + box.space, 0);
    const one = planLines(boxes, whole - 8)!;
    expect(one.lines).toHaveLength(1);
    expect(one.lines[0]!.letterSpacing).toBeLessThan(0);
    expect(Math.abs(one.lines[0]!.letterSpacing)).toBeLessThanOrEqual(0.02 * LETTER);
    expect(drawn(boxes, one.lines[0]!, whole - 8).width).toBeCloseTo(whole - 8);
    // Not closer than any other line may be, and not at all with room to spare.
    expect(planLines(boxes, whole - 40)!.lines).toHaveLength(2);
    expect(planLines(boxes, whole + 1)!.lines).toMatchObject([
      { letterSpacing: 0, wordSpacing: 0 },
    ]);
  });

  it("never divides more than two lines in a row, also when every word asks for it", () => {
    const boxes = boxesOf(Array(24).fill("abcde-fghij-klmno").join(" "));
    const { lines } = planLines(boxes, 150)!;
    const divided = lines.map((line) => boxes[line.end - 1]!.breakAfter === "hyphen");
    expect(divided.join()).not.toContain("true,true,true");
    expect(divided).toContain(true);
  });

  it("keeps the lines that are shown when text is added", () => {
    const boxes = boxesOf(TEXT);
    for (const column of [180, 240, 420]) {
      let shown = planLines(boxes.slice(0, 12), column)!;
      for (let count = 13; count <= boxes.length; count++) {
        const next = planLines(boxes.slice(0, count), column, shown)!;
        const kept = shown.lines.slice(0, -1);
        expect(next.lines.slice(0, kept.length)).toEqual(kept);
        shown = next;
      }
    }
  });

  it("gives up on a word that is wider than the column", () => {
    expect(planLines(boxesOf(`short ${"x".repeat(60)} words`), 180)).toBeNull();
  });
});
