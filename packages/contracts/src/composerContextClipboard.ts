import * as Schema from "effect/Schema";

import { EnvironmentId, MessageId, ProjectId, ThreadId } from "./baseSchemas.ts";
import { COMPOSER_CONTEXT_MAX_RECORDS, ComposerContextRecord } from "./composerContext.ts";
import { ForwardCompatibleArray } from "./baseSchemas.ts";

export const COMPOSER_CONTEXT_CLIPBOARD_MIME = "web application/x-t3-context-fragment+json";

export const ComposerContextClipboardFragment = Schema.Struct({
  version: Schema.Literal(1),
  source: Schema.Struct({
    environmentId: EnvironmentId,
    threadId: Schema.optional(ThreadId),
    messageId: Schema.optional(MessageId),
    /** The folder that absolute paths of `projectId`'s files lie in. */
    cwd: Schema.optional(Schema.String),
    projectId: Schema.optional(ProjectId),
  }),
  // Bound raw input before forward-compatible decoding drops unknown records.
  records: Schema.Array(Schema.Unknown)
    .check(Schema.isMaxLength(COMPOSER_CONTEXT_MAX_RECORDS))
    .pipe(Schema.decodeTo(ForwardCompatibleArray(ComposerContextRecord))),
  /** What a message box pastes when the plain text beside it holds only the cited words. */
  citation: Schema.optional(Schema.String),
});
export type ComposerContextClipboardFragment = typeof ComposerContextClipboardFragment.Type;
