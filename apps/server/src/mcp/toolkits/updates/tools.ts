import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { SESSION_UPDATE_NAME_MAX, SessionUpdateMark } from "@t3tools/contracts/sessionUpdates";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as ProviderContinuationRequests from "@t3tools/provider-core/server/ProviderContinuationRequests";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as SessionUpdateService from "../../../sessionUpdates/SessionUpdateService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProviderContinuationRequests.ProviderContinuationRequests,
    SessionUpdateService.SessionUpdateService,
  ],
};

const UpdateWriteTool = Tool.make("t3_update_write", {
  ...shared,
  description:
    "Write an update page: one topic of this session, kept for the user to read later. Rewrite it in place: pass only the sections that change, the others stay as they are. Link the page in your answer.",
  parameters: Schema.Struct({
    page: Schema.String.annotate({
      description: `Short name for the user's list, at most ${SESSION_UPDATE_NAME_MAX} characters. A name that exists changes that page.`,
    }),
    title: Schema.optional(Schema.String).annotate({
      description: "Usually the question the page answers. A new page needs it.",
    }),
    sections: Schema.optional(
      Schema.Array(Schema.Struct({ heading: Schema.String, text: Schema.String })),
    ).annotate({
      description:
        "Markdown under a heading, figures as ```figure blocks. A new page: all of them, in order. The first says what this is about and how it stands, for a reader who remembers nothing; then headings that fit the topic, kept from then on; Needed from you when something waits for the user.",
    }),
    remove: Schema.optional(Schema.Array(Schema.String)).annotate({
      description: "Headings to take off the page.",
    }),
    order: Schema.optional(Schema.Array(Schema.String)).annotate({
      description: "Every heading, only to change their order.",
    }),
  }),
  success: Schema.Struct({
    link: Schema.String,
    outcome: Schema.Literals(["created", "changed", "unchanged"]),
    sections: Schema.Array(Schema.Struct({ heading: Schema.String, mark: SessionUpdateMark })),
    message: Schema.String,
  }),
})
  .annotate(Tool.Title, "Write an update page")
  // It changes only what the caller's thread keeps for its user, so plan mode may use it.
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileUpdatesOff);

const pageFacts = {
  name: Schema.String,
  title: Schema.String,
  asOf: Schema.String,
  settled: Schema.Boolean,
} as const;

const UpdateReadTool = Tool.make("t3_update_read", {
  ...shared,
  description:
    "List this session's update pages, or read one, for example after your history was shortened. `settled`: the user put the page away.",
  parameters: Schema.Struct({
    page: Schema.optional(Schema.String).annotate({
      description: "The page's name. Leave it out for the list.",
    }),
  }),
  success: Schema.Struct({
    pages: Schema.optional(Schema.Array(Schema.Struct(pageFacts))),
    page: Schema.optional(
      Schema.Struct({
        ...pageFacts,
        link: Schema.String,
        sections: Schema.Array(Schema.Struct({ heading: Schema.String, text: Schema.String })),
      }),
    ),
  }),
})
  .annotate(Tool.Title, "Read update pages")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileUpdatesOff);

export const UpdatesToolkit = Toolkit.make(UpdateWriteTool, UpdateReadTool);
