import { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { runsHeldByEdit } from "./queuedRunEditHold.ts";

const queue = (
  ...entries: ReadonlyArray<{
    readonly id: string;
    readonly by?: "agent";
    readonly position?: number;
    readonly edited?: boolean;
    readonly answer?: boolean;
  }>
) => ({
  runs: entries.map(({ id, position, edited, answer }, index) => ({
    id: RunId.make(id),
    ordinal: index + 1,
    status: "queued" as const,
    ...(position === undefined ? {} : { queuePosition: position }),
    ...(edited ? { editingSince: DateTime.makeUnsafe("2026-01-01T10:00:00Z") } : {}),
    userMessageId: MessageId.make(answer ? `async-answer:${id}` : id),
  })),
  messages: entries.map(({ id, by, answer }) => ({
    id: MessageId.make(answer ? `async-answer:${id}` : id),
    createdBy: by ?? ("user" as const),
  })),
});

it.each([
  ["nothing without an edit", queue({ id: "a" }, { id: "b" }), []],
  [
    "the edited one and the person's own after it, not agents' or an answer",
    queue(
      { id: "before" },
      { id: "edited", edited: true },
      { id: "agent", by: "agent" },
      { id: "own" },
      { id: "answer", answer: true },
    ),
    ["edited", "own"],
  ],
  [
    "by the place a person gave them, not by age",
    queue({ id: "moved-down", position: 3 }, { id: "edited", position: 2, edited: true }),
    ["edited", "moved-down"],
  ],
])("holds back %s", (_, projection, held) => {
  expect([...runsHeldByEdit(projection)].toSorted()).toEqual(held.toSorted());
});
