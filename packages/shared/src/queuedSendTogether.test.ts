import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { queuedSendAuthor } from "./queuedSendTogether.ts";

const at = DateTime.makeUnsafe("2026-01-01T10:00:00Z");

describe("queuedSendAuthor", () => {
  it.each([
    ["the user's message", {}, {}, "mine"],
    ["an agent's message", {}, { createdBy: "agent", creationSource: "mcp" }, "agents"],
    ["a scheduled task's message", {}, { scheduledTaskId: "task:1" }, "agents"],
    ["one that waits on an idle thread", { heldUntil: at, keepOnSettle: true }, {}, "mine"],
    ["one sent for later on purpose", { heldUntil: at }, {}, null],
    ["one being edited", { editingSince: at }, {}, null],
    ["one that asks for a result", { outputSchema: {} }, {}, null],
    ["a command", {}, { text: "/compact" }, null],
    ["an answer to a question", {}, { id: "async-answer:ask-user:1" }, null],
    ["a guest's message", {}, { context: { version: 1, guest: {}, records: [] } }, null],
    ["a finished task's result", {}, { createdBy: "agent", delegatedCompletion: {} }, null],
  ])("%s", (_name, run, message, author) => {
    expect(
      queuedSendAuthor(
        { status: "queued", ...run } as never,
        {
          id: "message:1",
          text: "Hello",
          createdBy: "user",
          creationSource: "web",
          ...message,
        } as never,
      ),
    ).toBe(author);
  });
});
