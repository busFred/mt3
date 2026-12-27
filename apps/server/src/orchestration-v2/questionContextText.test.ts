import { NodeId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ThreadStreamItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { isPhoneAppUserAgent, streamItemWithContextInQuestions } from "./questionContextText.ts";

type Card = Extract<OrchestrationV2TurnItem, { readonly type: "user_input_request" }>;

const at = DateTime.makeUnsafe("2026-08-13T00:00:00.000Z");
const card = (over: Partial<Card>) =>
  ({
    id: TurnItemId.make("card"),
    type: "user_input_request",
    threadId: ThreadId.make("thread"),
    nodeId: NodeId.make("node"),
    status: "waiting",
    questions: [
      { id: "a", header: "A", question: "Which one?", options: [] },
      { id: "b", header: "B", question: "And when?", options: [] },
    ],
    startedAt: at,
    updatedAt: at,
    ...over,
  }) as unknown as Card;

const questionsOf = (payload: Card) => {
  const sent = streamItemWithContextInQuestions({
    kind: "event",
    sequence: 1,
    event: { type: "turn-item.updated", payload },
  } as unknown as OrchestrationV2ThreadStreamItem) as unknown as {
    readonly event: { readonly payload: Card };
  };
  return sent.event.payload;
};

describe("the phone apps' question cards", () => {
  it("show each context above its question and name what only the computer can show", () => {
    const sent = questionsOf(
      card({
        context: [
          { type: "markdown", markdown: "| a | b |\n| - | - |\n| 1 | 2 |" },
          { type: "html", attachmentId: "page", title: "Mock-up", height: 10 },
        ],
        questions: [
          { id: "a", header: "A", question: "Which one?", options: [] },
          {
            id: "b",
            header: "B",
            question: "And when?",
            options: [],
            context: [
              {
                type: "markdown",
                markdown:
                  "See ![the list](/home/me/list.png), ![](</tmp/a b.png>) and ![web](https://example.com/a.png)\n\n```md\n![kept](/a.png)\n```",
              },
            ],
          },
        ],
      }),
    );
    expect("context" in sent).toBe(false);
    expect(sent.questions.map((question) => question.question)).toEqual([
      "| a | b |\n| - | - |\n| 1 | 2 |\n\n*Page: Mock-up (shown on the computer)*\n\n---\n\nWhich one?",
      "See *Picture: the list (shown on the computer)*, *Picture (shown on the computer)* and ![web](https://example.com/a.png)\n\n```md\n![kept](/a.png)\n```\n\n---\n\nAnd when?",
    ]);
    expect(sent.questions.some((question) => "context" in question)).toBe(false);
  });

  it("stay as they are without a context", () => {
    const plain = card({});
    expect(questionsOf(plain)).toBe(plain);
  });

  it("are told apart from a browser on a phone", () => {
    expect(isPhoneAppUserAgent("okhttp/5.4.0")).toBe(true);
    expect(isPhoneAppUserAgent("T3%20Code/12 CFNetwork/1568.100.1 Darwin/24.0.0")).toBe(true);
    expect(isPhoneAppUserAgent("Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile")).toBe(false);
    expect(isPhoneAppUserAgent(undefined)).toBe(false);
  });
});
