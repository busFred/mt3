import { describe, expect, it } from "vite-plus/test";

import { endsWithQuestion, type QuestionOnCard } from "./unaskedQuestion.ts";

describe("endsWithQuestion", () => {
  it.each([
    ["a plain question at the end", "The tests pass.\n\nShould I merge it?"],
    ["a question with a view after it", "Done.\n\nMerge now? I would wait for the Windows run."],
    [
      "options under the question",
      "Two ways are left.\n\nWhich one do you want?\n\n1. Keep it\n2. Drop it",
    ],
    ["options with a colon", "**Which one do you want?**:\n\n- Keep it\n\n- Drop it"],
    [
      "a last list of open questions",
      "Open points:\n\n- Is the old name still used?\n- The icon is missing",
    ],
    [
      "a question about code and a link",
      "Should I delete `a?.b` and close [PR 12](https://x.test/12)?",
    ],
    ["a question about an address", "Is it still https://x.test/a?b=1?"],
    ["a table after the question", "Which row is right?\n\n| a | b |\n| - | - |\n| 1 | 2 |"],
    ["bold, and full-width and Arabic marks", "Fertig.\n\n**本当に消しますか？**"],
    ["an Arabic question", "انتهى.\n\nهل أكمل؟"],
  ])("asks: %s", (_name, reply) => {
    expect(endsWithQuestion(reply)).toBe(true);
  });

  it.each([
    ["no question", "Merged. Nothing is left."],
    ["a question answered further down", "Should it be on by default?\n\nI left it off."],
    ["a rhetorical heading", "Fixed.\n\n## What changed?\nThe cache is read once."],
    ["Why? Because", "It was slow. Why? Because every row was read twice."],
    ["a longer one with because", "Why does it matter? Because the phone app reads it."],
    ["The catch?", "It works. The catch? It needs a restart."],
    ["the user's question in quotes", 'You asked "can it run offline?" and it can.'],
    ["a block quote", "Answered:\n\n> Can it run offline?"],
    [
      "an address with a query",
      "See https://x.test/list?page=2 and [the list](https://x.test/?a=1).",
    ],
    ["code", "Use `a?.b` or `ok ? 1 : 2`.\n\n```ts\nconst ask = 'really?';\n```"],
    ["an open code block", "Run this:\n\n```sh\necho 'sure?'"],
    ["code outside code marks", "The field is now name?: string (?) everywhere."],
    ["a table cell", "Result:\n\n| Check | Works? |\n| - | - |\n| Merge | yes |"],
    [
      "a list after an answered question",
      "Is it safe? Yes, checked on both.\n\n- Linux\n- Windows",
    ],
  ])("does not ask: %s", (_name, reply) => {
    expect(endsWithQuestion(reply)).toBe(false);
  });

  const MERGE: QuestionOnCard = {
    question: "Merge PR 12 into main now?",
    options: ["Merge it", "Wait for the Windows run"],
  };
  const NAME: QuestionOnCard = {
    question: "`Ask on a card` fits best. Which name should the button get?",
    options: ["Ask on a card", "Remind the agent"],
  };
  const BACKUP: QuestionOnCard = {
    question: "Should I back up the database before deleting it?",
    options: ["Back it up", "Delete it without a backup"],
  };
  const ICON: QuestionOnCard = {
    question: "Both icons fit the button. Which one do you prefer?",
    options: ["Sun", "Moon"],
  };
  const VIEW: QuestionOnCard = { question: "What do you think?", options: [] };
  const SECRET: QuestionOnCard = { names: "GitHub token enter paste sign log secret" };
  const CARDS = [MERGE, NAME, BACKUP, ICON, VIEW, SECRET];

  it.each([
    ["the same question", "Your card waits.\n\nShould I merge PR 12 into main?"],
    ["the last of its sentences", "So: which name should the button get?"],
    ["its own words, though they name nothing", "Both are drawn.\n\n**Which one do you prefer?**"],
    ["a short one in its own words", "The draft is ready. What do you think?"],
    ["its options", "Should I merge it, or wait for the Windows run?"],
    ["its options as a list", "Which one?\n\n- Merge it\n- Wait for the Windows run"],
    ["a question that points at it", "Can you answer the question on the card?"],
    ["a short one beside a word about it", "The card is above. Which one do you want?"],
    ["what another kind of card asks for", "Could you paste the GitHub token?"],
  ])("is on a card: %s", (_name, reply) => {
    expect(endsWithQuestion(reply, CARDS)).toBe(false);
  });

  it.each([
    ["another subject", "The merge waits for your card.\n\nShould I delete the old branch?"],
    ["another number", "Should I merge PR 13 into main?"],
    ["another step for the same thing", "Should I close PR 12?"],
    ["a part of what the card asks", "Should I delete the database?"],
    ["the other order", "Should I merge main into PR 12?"],
    ["one option by itself", "Should I delete it without a backup?"],
    ["words of two cards", "Should the button wait?"],
    ["an offer in the sentence before", "I could close the issue too. Want me to do that?"],
    ["options of its own", "Two icons fit:\n\n1. A bell\n2. A flag\n\nWhich one do you want?"],
    ["its words with options of its own", "- A star\n- A heart\n\nWhich one do you prefer?"],
    ["one of two", "Should I merge PR 12 into main? And should I close the issue?"],
  ])("is on no card: %s", (_name, reply) => {
    expect(endsWithQuestion(reply, CARDS)).toBe(true);
  });
});
