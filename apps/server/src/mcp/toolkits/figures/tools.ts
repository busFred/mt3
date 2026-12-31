import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as McpInvocationContext from "../../McpInvocationContext.ts";

const FigureGuideTool = Tool.make("figure_guide", {
  description:
    "Read the rules for ```figure blocks that your instructions leave out: a map or heatmap, points, a histogram, boxes, a status of work, several plots in one figure, a table from a file. Call it before you write one of these, once per session. A single plot of lines or bars with its table in the block does not need it.",
  success: Schema.Struct({ guide: Schema.String }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [McpInvocationContext.McpInvocationContext],
})
  .annotate(Tool.Title, "Read the rules for figures")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileFiguresOff);

export const FiguresToolkit = Toolkit.make(FigureGuideTool);
