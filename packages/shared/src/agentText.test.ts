import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "vite-plus/test";

import {
  answeredCardOfMessage,
  answeredCardText,
  answerMessageText,
  answerTextToShow,
  carriedMessages,
  carriedMessagesText,
} from "./agentText.ts";

const id = "async-answer:ask-user:1";
const FOOT = "\n>\n> Asked in item turn-item:ask-user:1";
const QUOTE = `> Renew it before Sunday?
>
> Until you answer: No renewal.
>
> Options: Yes, today (Recommended) · Not now`;

type Card = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;
const card = (answers: Record<string, unknown>) =>
  ({
    type: "user_input_request",
    id: "turn-item:ask-user:1",
    questions: [
      {
        id: "0",
        header: "Parts",
        question: "Which parts?",
        options: [
          { label: "Red, dark", description: "" },
          { label: "Blue", description: "", value: "b" },
        ],
        multiSelect: true,
      },
      {
        id: "1",
        header: "When",
        question: "When?\n\nUntil you answer: Tomorrow.",
        options: [],
      },
    ],
    questionAnswer: { requestId: "ask-user:1", answers, attachmentsByQuestionId: {} },
  }) as unknown as Card;

const written = (asked: Card) => ({ id, text: answerMessageText(asked, asked.questionAnswer!) });

describe("answeredCardOfMessage", () => {
  it.each([
    ["Yes, today (Recommended)", "Yes, today (Recommended)", ""],
    ["Not now\n\nbut next week", "Not now", "but next week"],
    ["I'll do it\n\nafter lunch", null, "I'll do it\n\nafter lunch"],
  ])("reads the message of a card that is not loaded: %j", (answer, picked, words) => {
    const labels = ["Yes, today (Recommended)", "Not now"];
    expect(answeredCardOfMessage({ id, text: `${answer}\n\n${QUOTE}${FOOT}` })).toEqual({
      requestId: "ask-user:1",
      itemId: "turn-item:ask-user:1",
      answeredAt: null,
      questions: [
        {
          id: "0",
          question: "Renew it before Sunday?",
          assumption: "No renewal.",
          options: labels.map((label) => ({ label, picked: label === picked })),
          words,
          noneSelected: false,
          attachments: [],
        },
      ],
    });
  });

  it("takes several questions from the card, whatever the labels hold", () => {
    const asked = card({ "0": ["Red, dark", "b", "and gray"], "1": "tonight" });
    const read = answeredCardOfMessage(written(asked), asked)!;
    expect(read.questions).toMatchObject([
      {
        header: "Parts",
        question: "Which parts?",
        options: [
          { label: "Red, dark", picked: true },
          { label: "Blue", picked: true },
        ],
        words: "and gray",
      },
      { question: "When?", assumption: "Tomorrow.", options: [], words: "tonight" },
    ]);
    expect(answeredCardText(read)).toBe("Red, dark, Blue\n\nand gray\n\ntonight");
  });

  it("puts notes at their options, picked or not", () => {
    const text = `Not now\n\nNote on "Yes, today (Recommended)" (not chosen): on Monday\nNote on "Not now": sorry\n\nask again\n\n${QUOTE}${FOOT}`;
    const read = answeredCardOfMessage({ id, text })!;
    expect(read.questions[0]).toMatchObject({
      options: [
        { picked: false, note: "on Monday" },
        { picked: true, note: "sorry" },
      ],
      words: "ask again",
    });
    // Editing and copying give the answer as it was sent.
    expect(`${answeredCardText(read)}\n\n${QUOTE}${FOOT}`).toBe(text);
  });

  it("shows what is sent once the text of a waiting answer was changed", () => {
    const asked = card({ "0": ["b"], "1": "tonight" });
    const { text } = written(asked);
    expect(answeredCardOfMessage({ id, text }, asked)?.questions[0]?.header).toBe("Parts");
    expect(
      answeredCardOfMessage({ id, text: text.replace("Blue", "Red, dark") }, asked)?.questions,
    ).toMatchObject([
      { options: [{ picked: true }, { picked: false }], words: "" },
      { question: "When?", words: "tonight" },
    ]);
    expect(answeredCardOfMessage({ id, text: "Neither, wait for me" }, asked)).toBeNull();
  });

  it("leaves the item's id out of a text that it cannot read", () => {
    const asked = card({ "0": ["b"], "1": "tonight" });
    const { text } = written({ ...asked, questions: [...asked.questions].reverse() });
    expect(answeredCardOfMessage({ id, text })).toBeNull();
    expect(text).toContain("Asked in item");
    expect(answerTextToShow({ id, text })).toBe(text.slice(0, text.indexOf("\n>\n> Asked in")));
    expect(answerTextToShow({ id: "message:1", text })).toBe(text);
  });

  it("shows a picture in the words by its name alone, and typed words as typed", () => {
    const asked = card({ "1": 'like a.png (attached image 2: "a.png") (attached image: "b.png")' });
    const withPicture = {
      ...asked,
      questionAnswer: {
        ...asked.questionAnswer!,
        attachmentsByQuestionId: { "1": [{ name: "a.png" } as never] },
      },
    };
    const read = answeredCardOfMessage(written(withPicture), withPicture)!;
    expect(read.questions[0]?.words).toBe('like a.png (attached image: "b.png")');
  });

  it("leaves a text alone that a person typed", () => {
    expect(answeredCardOfMessage({ id: "message:1", text: `ok\n\n${QUOTE}${FOOT}` })).toBeNull();
    expect(answeredCardOfMessage({ id, text: `ok\n\n${QUOTE}` })).toBeNull();
    // Two quotes, and only the last is known to be the question.
    expect(
      answeredCardOfMessage({ id, text: `> your words\n\nare right\n\n${QUOTE}${FOOT}` }),
    ).toBeNull();
  });
});

describe("carriedMessages", () => {
  const batch = `[T3 Code: 2 queued messages from T3 Code and other agents, not the user, sent together by T3 Code, oldest first.]

[T3 Code: message 1 of 2, sent 2026-12-26T16:31:07.455Z by T3 Code about finished delegated tasks.]
Delegated task "Fix the list" [completed] in child thread thread:1 (…ab12):
Done.

Two files.

Delegated task [failed] in child thread thread:2 (…cd34). Use task_status with taskId node:2 to read the result.

[T3 Code: message 2 of 2, sent 2026-12-26T16:32:07.455Z by the agent in T3 thread "thread:3" on linked environment "env".]
[T3 Code: files sent with this message, numbered as attached to this prompt: 1 "a.png".]
Look:
\\[T3 Code: message 3 of 3, sent by nobody.]`;

  it("reads who sent what, and the agent's own copy of a header", () => {
    const messages = carriedMessages({ text: batch, batchedMessageCount: 2 })!;
    expect(messages).toEqual([
      {
        id: "0",
        sentAt: "2026-12-26T16:31:07.455Z",
        sender: { kind: "server" },
        text: expect.any(String),
        tasks: [
          {
            id: "0",
            title: "Fix the list",
            status: "completed",
            threadId: "thread:1",
            result: "Done.\n\nTwo files.",
          },
          { id: "1", title: undefined, status: "failed", threadId: "thread:2", result: undefined },
        ],
      },
      {
        id: "1",
        sentAt: "2026-12-26T16:32:07.455Z",
        sender: { kind: "agent", threadId: "thread:3", environmentId: "env" },
        text: "Look:\n[T3 Code: message 3 of 3, sent by nobody.]",
      },
    ]);
    expect(carriedMessagesText(messages)).toMatch(/^Fix the list\nDone\./);
  });

  it("reads a late message, and nothing without the record of it", () => {
    const text = `[T3 Code: sent 2026-12-26T16:31:07Z, before newer messages you already have, by the agent in T3 thread "t".]\nHello`;
    expect(carriedMessages({ text, batchedMessageCount: 1 })?.[0]?.text).toBe("Hello");
    expect(carriedMessages({ text })).toBeNull();
    expect(carriedMessages({ text: batch, batchedMessageCount: 3 })).toBeNull();
  });
});
