import { describe, it } from "@effect/vitest";

import { Provider, Story, Thread } from "../testkit/story/Story.ts";

const FIGURE = "**Sizes**\n\n```figure\nSizes.\n\nFile  Size\na     1\n```\n\nIt got smaller.";
const NOTE = /^Figure 1 of your last answer was not drawn: [^\n]+\n\nUser message:\ngo on$/;

describe("Spec: The agent learns which of its figures was not drawn", () => {
  it.effect("with the next message, once", () => {
    const thread = Thread.ref("figure-note");
    return Story.make({ name: "figure-note", settings: { figuresAndUpdatesEnabled: true } })(
      Story.runningTurn(thread, "report"),
      Story.emit(Provider.assistantMessage(thread, FIGURE)),
      Story.emit(Provider.turnCompleted(thread)),
      Story.runs(thread, ["completed"]),
      Story.when(Thread.send(thread, "go on")),
      Story.turnStarts(thread, NOTE),
      Story.emit(Provider.assistantMessage(thread, "Done.")),
      Story.emit(Provider.turnCompleted(thread)),
      Story.when(Thread.send(thread, "thanks")),
      Story.turnStarts(thread, "thanks"),
      Story.emit(Provider.turnCompleted(thread)),
    );
  });

  it.effect("never while figures are switched off", () => {
    const thread = Thread.ref("figure-off");
    return Story.make({ name: "figure-off", settings: { figuresAndUpdatesEnabled: false } })(
      Story.runningTurn(thread, "report"),
      Story.emit(Provider.assistantMessage(thread, FIGURE)),
      Story.emit(Provider.turnCompleted(thread)),
      Story.when(Thread.send(thread, "go on")),
      Story.turnStarts(thread, "go on"),
      Story.emit(Provider.turnCompleted(thread)),
    );
  });
});
