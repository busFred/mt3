import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import type { SessionUpdateError, SessionUpdateId } from "@t3tools/contracts/sessionUpdates";
import { formatUpdateLink } from "@t3tools/shared/updateLinks";
import * as Effect from "effect/Effect";

import * as SessionUpdateService from "../../../sessionUpdates/SessionUpdateService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadAccess from "../../threadAccess.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { UpdatesToolkit } from "./tools.ts";

const toFailure = (error: SessionUpdateError) =>
  new OrchestratorMcpFailure({
    code: error.reason === "failed" ? "orchestration_error" : "invalid_request",
    message: error.message,
  });

const caller = Effect.gen(function* () {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
  // An agent may still have the tool from before the switch was turned off.
  if (scope.updates !== true) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "The user has switched update pages off. Put what is new in your answer.",
    });
  }
  return {
    threadId: thread.threadId,
    linkTo: (page: { readonly threadId: ThreadId; readonly id: SessionUpdateId; name: string }) =>
      formatUpdateLink(
        { environmentId: scope.environmentId, threadId: page.threadId, pageId: page.id },
        page.name,
      ),
  };
});

const sayWhatIsNew =
  "Say in your answer in one or two sentences what is new, with `link` as it is. Do not repeat the page there.";

export const layer = McpToolAccess.toLayer(UpdatesToolkit, {
  t3_update_write: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { threadId, linkTo } = yield* caller;
      const updates = yield* SessionUpdateService.SessionUpdateService;
      const written = yield* updates.write(threadId, input).pipe(Effect.mapError(toFailure));
      return {
        link: linkTo(written),
        outcome: written.outcome,
        sections: written.sections,
        message:
          written.outcome === "unchanged"
            ? "The page says this already, so nothing changed."
            : written.isReopened
              ? `The user had settled this page. It is open again. ${sayWhatIsNew}`
              : sayWhatIsNew,
      };
    }),
  ),
  t3_update_read: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { threadId: ownThreadId, linkTo } = yield* caller;
      let threadId = ownThreadId;
      if (input.threadId !== undefined) {
        const { scope, threads } = yield* ThreadAccess.readCaller();
        const shell = yield* ThreadAccess.findReadableThread(
          (id) => threads.getThreadShell(id).pipe(Effect.mapError(ThreadAccess.unavailable)),
          threads,
          scope,
          input.threadId,
        );
        threadId = shell.id;
      }
      const updates = yield* SessionUpdateService.SessionUpdateService;
      if (input.page === undefined) {
        const pages = yield* updates.list(threadId).pipe(Effect.mapError(toFailure));
        return { pages: pages.map(({ isSettled, ...page }) => ({ ...page, settled: isSettled })) };
      }
      const page = yield* updates.read(threadId, input.page).pipe(Effect.mapError(toFailure));
      return {
        page: {
          name: page.name,
          title: page.title,
          asOf: page.asOf,
          settled: page.isSettled,
          link: linkTo(page),
          sections: page.sections,
        },
      };
    }),
  ),
});
