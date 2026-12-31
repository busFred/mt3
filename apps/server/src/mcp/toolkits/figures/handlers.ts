import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { FIGURE_GUIDE } from "@t3tools/provider-core/server/runtimeInstructions";
import * as Effect from "effect/Effect";

import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { FiguresToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(FiguresToolkit, {
  figure_guide: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      // An agent may still have the tool from before the switch was turned off.
      if (scope.updates !== true) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "The user has switched figures off. Give the numbers as a table.",
        });
      }
      return { guide: FIGURE_GUIDE };
    }),
  ),
});
