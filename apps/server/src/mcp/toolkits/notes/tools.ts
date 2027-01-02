import { BeadsCounts } from "@t3tools/contracts/beads";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as BeadsTold from "../../../beads/BeadsTold.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const NotesReadTool = Tool.make("t3_notes_read", {
  description:
    "Says which notes (beads) this thread has now, whether `bd` can read them, and how to call it. Use it when `bd` fails or you are unsure which notes are yours. Setting notes up or moving them is the user's, in Settings > Beads.",
  success: Schema.Struct({
    state: Schema.Literals([
      "ready",
      "trouble",
      "elsewhere",
      "notSetUp",
      "noProgram",
      "none",
      "declined",
    ]),
    /** Null unless ready. */
    counts: Schema.NullOr(BeadsCounts),
    problem: Schema.NullOr(Schema.String),
    instructions: Schema.String,
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext, BeadsTold.BeadsTold],
})
  .annotate(Tool.Title, "Read which notes are yours")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWithoutNotes);

export const NotesToolkit = Toolkit.make(NotesReadTool);
