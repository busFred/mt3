import * as Effect from "effect/Effect";

import * as BeadsTold from "../../../beads/BeadsTold.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { NotesToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(NotesToolkit, {
  t3_notes_read: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
      const told = yield* BeadsTold.BeadsTold;
      return yield* told.state(thread.threadId);
    }),
  ),
});
