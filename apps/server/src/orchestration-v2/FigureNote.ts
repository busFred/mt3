import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { figureProblems, figureProblemsNote } from "@t3tools/shared/figure";
import * as Effect from "effect/Effect";

import * as ServerSettings from "../serverSettings.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import { latestStartedRun } from "./RestartBackgroundNote.ts";

/** What was wrong with the figures of the answer before `run`; empty when nothing was. */
export const figureNote = Effect.fn("FigureNote.figureNote")(function* (
  run: OrchestrationV2Run,
  runs: ReadonlyArray<OrchestrationV2Run>,
) {
  const settings = yield* ServerSettings.ServerSettingsService;
  if (!(yield* settings.getSettings).figuresAndUpdatesEnabled) return "";
  const previous = latestStartedRun(
    runs.filter((candidate) => candidate.id !== run.id),
    run.providerThreadId,
  );
  if (previous?.status !== "completed") return "";
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const { turnItems } = yield* store.getThreadRecords(run.threadId, ["turnItems"], {
    turnItemRunIds: [previous.id],
    turnItemTypes: ["assistant_message"],
  });
  return turnItems
    .flatMap((item) =>
      item.type === "assistant_message" && item.parentItemId === null
        ? [figureProblemsNote(figureProblems(item.text))]
        : [],
    )
    .filter((note) => note !== "")
    .join("\n");
});
