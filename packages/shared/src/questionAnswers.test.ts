import { describe, expect, it } from "vite-plus/test";

import {
  answerWithWords,
  noteOnOption,
  readQuestionAnswer,
  splitOptionNotes,
  wordsWithOptionNotes,
} from "./questionAnswers.ts";

const options = [
  { label: "The list" },
  { label: 'The "skills"\npage', value: "skills" },
  { label: "Same", value: "a" },
  { label: "Same", value: "b" },
];
const note = (optionValue: string, text: string, chosen = true) => ({
  ...noteOnOption(options, optionValue, text)!,
  chosen,
});

describe("notes on options", () => {
  it("are one line each before the words, in the order of the options", () => {
    const text = wordsWithOptionNotes(
      [note("b", "not yet", false), note("The list", "only after the test")],
      "start with 2",
    );
    expect(text).toBe(
      'Note on "The list": only after the test\nNote on "Same" (option 4, not chosen): not yet\n\nstart with 2',
    );
  });

  it("read back what was written: quotes, line breaks and equal labels", () => {
    const written = [
      { optionValue: "skills", chosen: true, text: 'first\n\nNote on "Same": no\n  indented' },
      { optionValue: "a", chosen: false, text: "one" },
      { optionValue: "b", chosen: true, text: "two: (not chosen): x" },
    ];
    const text = (words: string) =>
      wordsWithOptionNotes(
        written.map(({ optionValue, chosen, text }) => note(optionValue, text, chosen)),
        words,
      );
    for (const words of ["", 'for all\n\nNote on "Same" (option 3): mine']) {
      expect(splitOptionNotes(options, text(words))).toEqual({ notes: written, words });
    }
    expect(readQuestionAnswer(options, answerWithWords("skills", text("all")))).toEqual({
      picked: ["skills"],
      notes: written,
      words: "all",
    });
    expect(readQuestionAnswer(options, ["a", "b", text("all")])).toEqual({
      picked: ["a", "b"],
      notes: written,
      words: "all",
    });
  });

  it.each(['Note on "Another": x', 'Note on "Same" (option 9): x', 'Note on "The list": x\nmore'])(
    "leaves other words alone: %s",
    (words) => {
      expect(splitOptionNotes(options, words)).toEqual({ notes: [], words });
    },
  );
});
