import { SESSION_DRAFTS_MAX, SessionDraftError } from "@t3tools/contracts/sessionDrafts";
import type {
  SessionDraft,
  SessionDraftId,
  SessionDraftListResult,
  SessionDraftOpenInput,
  SessionDraftOpenResult,
  SessionDraftRemoveInput,
  SessionDraftRemoveResult,
  SessionDraftSaveInput,
} from "@t3tools/contracts/sessionDrafts";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ChatAttachment,
  ChatAttachmentId,
  getProviderAttachmentLimitError,
} from "@t3tools/contracts/chatAttachment";
import { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import {
  remapComposerContextAttachments,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import {
  createPendingAttachmentId,
  parseAttachmentFileExtension,
  removeAttachmentFiles,
  resolveAttachmentPathById,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { attachmentIsPendingUpload } from "../orchestration-v2/AttachmentClaims.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";

const PREVIEW_MAX_CHARS = 200;

/**
 * Messages a person keeps on a session for later. They are in no event and no projection, and
 * their files are outside the attachments folder, because agents read all three.
 */
export class SessionDraftService extends Context.Service<
  SessionDraftService,
  {
    readonly subscribe: (
      threadId: ThreadId,
    ) => Stream.Stream<SessionDraftListResult, SessionDraftError>;
    readonly save: (input: SessionDraftSaveInput) => Effect.Effect<SessionDraft, SessionDraftError>;
    readonly open: (
      input: SessionDraftOpenInput,
    ) => Effect.Effect<SessionDraftOpenResult, SessionDraftError>;
    readonly remove: (
      input: SessionDraftRemoveInput,
    ) => Effect.Effect<SessionDraftRemoveResult, SessionDraftError>;
    readonly deleteForThread: (threadId: ThreadId) => Effect.Effect<void, SessionDraftError>;
  }
>()("t3/sessionDrafts/SessionDraftService") {}

interface ListRow {
  readonly id: SessionDraftId;
  readonly preview: string;
  readonly fileCount: number;
  readonly sendAt: string | null;
  readonly sendingAt: string | null;
  readonly error: string | null;
  readonly revision: number;
  readonly createdAt: string;
}

interface DraftRow extends ListRow {
  readonly text: string;
  readonly contextJson: string | null;
  readonly attachmentsJson: string;
}

const DraftContent = Schema.Struct({
  context: Schema.NullOr(Schema.fromJsonString(OrchestrationMessageContext)),
  attachments: Schema.fromJsonString(Schema.Array(ChatAttachment)),
});
const encodeContent = Schema.encodeEffect(DraftContent);
const decodeContent = Schema.decodeUnknownEffect(DraftContent);

const toDraft = ({ sendingAt, ...row }: ListRow): SessionDraft => ({
  id: row.id,
  preview: row.preview,
  fileCount: row.fileCount,
  sendAt: row.sendAt,
  isSending: sendingAt !== null,
  error: row.error,
  revision: row.revision,
  createdAt: row.createdAt,
});

const previewOf = (text: string) =>
  (
    assistantCitationsToPlainText(
      composerFileLinksToPlainText(
        replaceComposerContextReferences(text, (reference) => reference.label),
      ),
    )
      .split(/\r?\n/)
      .find((line) => line.trim() !== "") ?? ""
  )
    .trim()
    .slice(0, PREVIEW_MAX_CHARS);

const failed = (message: string, cause?: unknown) =>
  new SessionDraftError({
    message,
    reason: "failed",
    ...(cause === undefined ? {} : { cause }),
  });

const changedElsewhere = () =>
  new SessionDraftError({
    message: "This draft was changed, sent or removed in the meantime.",
    reason: "changed",
  });

const missingFile = () =>
  failed("A file of this draft is no longer on the server. Attach it again.");

const parseSendAt = (sendAt: string | null) => {
  if (sendAt === null) return Effect.succeed(null);
  const time = DateTime.make(sendAt);
  return Option.isNone(time)
    ? Effect.fail(failed("The time for this draft is not a valid date and time."))
    : Effect.succeed(DateTime.formatIso(DateTime.toUtc(time.value)));
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { attachmentsDir, stateDir } = yield* ServerConfig.ServerConfig;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const locks = yield* KeyedLock.make<ThreadId>();
  // Every change re-emits the lists, so slow subscribers need only the newest signal.
  const changes = yield* PubSub.sliding<void>(1);
  const notifyChanged = PubSub.publish(changes, undefined).pipe(Effect.asVoid);

  const draftsDir = path.join(stateDir, "drafts");
  const folderOf = (id: string) => path.join(draftsDir, id);
  const removeFolder = (id: string) =>
    fileSystem
      .remove(folderOf(id), { recursive: true, force: true })
      .pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not remove a draft's files.", { draftId: id, cause }),
        ),
      );
  const removeUploads = (attachments: ReadonlyArray<ChatAttachment>) =>
    Effect.forEach(
      attachments,
      ({ id }) => {
        const upload = resolveAttachmentPathById({ attachmentsDir, attachmentId: id });
        return upload === null
          ? Effect.void
          : removeAttachmentFiles(fileSystem, upload).pipe(Effect.ignore);
      },
      { discard: true },
    );

  const listColumns = sql`draft_id AS "id", preview,
    json_array_length(attachments_json) AS "fileCount", send_at AS "sendAt",
    sending_at AS "sendingAt", error, revision, created_at AS "createdAt"`;
  const draftColumns = sql`${listColumns}, text, context_json AS "contextJson",
    attachments_json AS "attachmentsJson"`;

  const list = Effect.fn("SessionDraftService.list")(function* (threadId: ThreadId) {
    const rows = yield* sql<ListRow>`
      SELECT ${listColumns} FROM session_drafts
      WHERE thread_id = ${threadId} ORDER BY created_at, draft_id
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => failed("Could not read this session's drafts.", cause)),
    );
    return { drafts: rows.map(toDraft) };
  });

  const read = (threadId: ThreadId, id: SessionDraftId) =>
    sql<DraftRow>`
      SELECT ${draftColumns} FROM session_drafts
      WHERE draft_id = ${id} AND thread_id = ${threadId}
    `.pipe(
      Effect.map((rows) => rows[0]),
      Effect.mapError((cause) => failed("Could not read the draft.", cause)),
    );

  const isTaken = (id: SessionDraftId) =>
    sql`SELECT draft_id FROM session_drafts WHERE draft_id = ${id}`.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.mapError((cause) => failed("Could not read the draft.", cause)),
    );

  const subscribe: SessionDraftService["Service"]["subscribe"] = (threadId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribe before reading so a change between the two is not lost.
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(list(threadId)),
          Stream.fromSubscription(subscription).pipe(Stream.mapEffect(() => list(threadId))),
        ).pipe(
          // The signal is for all sessions; send only what changed on this one.
          Stream.changesWith((before, after) => JSON.stringify(before) === JSON.stringify(after)),
        );
      }),
    );

  const copyUploadsToFolder = Effect.fn("SessionDraftService.copyUploadsToFolder")(function* (
    id: SessionDraftId,
    attachments: ReadonlyArray<ChatAttachment>,
  ) {
    if (attachments.length === 0) return;
    const folder = folderOf(id);
    yield* fileSystem.makeDirectory(folder, { recursive: true, mode: 0o700 });
    for (const attachment of attachments) {
      const upload = attachmentIsPendingUpload(attachment)
        ? resolveAttachmentPathById({ attachmentsDir, attachmentId: attachment.id })
        : null;
      if (upload === null) return yield* missingFile();
      yield* fileSystem.copyFile(upload, path.join(folder, path.basename(upload)));
    }
  });

  /** The draft's content with fresh uploads in the attachments folder, as the box has them. */
  const withFreshUploads = Effect.fn("SessionDraftService.withFreshUploads")(function* (
    row: DraftRow,
  ) {
    // A decoding error would quote the draft, so it goes no further.
    const { attachments, context } = yield* decodeContent({
      context: row.contextJson,
      attachments: row.attachmentsJson,
    }).pipe(Effect.mapError(() => failed("The stored draft cannot be read by this version.")));
    const fresh = attachments.map((attachment) => ({
      ...attachment,
      id: ChatAttachmentId.make(
        createPendingAttachmentId(parseAttachmentFileExtension(attachment.id) ?? undefined),
      ),
    }));
    yield* Effect.forEach(
      attachments,
      Effect.fnUntraced(function* (attachment, index) {
        const stored = resolveAttachmentPathById({
          attachmentsDir: folderOf(row.id),
          attachmentId: attachment.id,
        });
        if (stored === null) return yield* missingFile();
        const upload = path.join(attachmentsDir, `${fresh[index]!.id}${path.extname(stored)}`);
        yield* fileSystem
          .copyFile(stored, upload)
          .pipe(Effect.mapError((cause) => failed("Could not copy the draft's files.", cause)));
      }),
      { discard: true },
    ).pipe(Effect.onError(() => removeUploads(fresh)));
    const remapped = remapComposerContextAttachments(context ?? undefined, attachments, fresh);
    return {
      text: row.text,
      attachments: fresh,
      ...(remapped === undefined ? {} : { context: remapped }),
    };
  });

  const save: SessionDraftService["Service"]["save"] = Effect.fn("SessionDraftService.save")(
    function* (input) {
      const { threadId, id, attachments } = input;
      const existing = yield* read(threadId, id);
      if (existing !== undefined) return toDraft(existing);
      if (yield* isTaken(id)) return yield* failed("This draft belongs to another session.");
      const sendAt = yield* parseSendAt(input.sendAt);
      if (input.text.trim() === "" && attachments.length === 0) {
        return yield* failed("An empty message cannot be saved as a draft.");
      }
      const limit = getProviderAttachmentLimitError(attachments);
      if (limit) return yield* failed(limit);
      const shell = yield* threads
        .getThreadShell(threadId)
        .pipe(Effect.mapError((cause) => failed("Could not read the session.", cause)));
      if (shell === null || shell.deletedAt != null) {
        return yield* failed("This session no longer exists.");
      }
      const { drafts } = yield* list(threadId);
      if (drafts.length >= SESSION_DRAFTS_MAX) {
        return yield* failed(
          `A session keeps at most ${SESSION_DRAFTS_MAX} drafts. Send or remove one first.`,
        );
      }
      const content = yield* encodeContent({ context: input.context ?? null, attachments }).pipe(
        Effect.mapError(() => failed("This draft cannot be stored.")),
      );
      const now = DateTime.formatIso(yield* DateTime.now);
      const saved = yield* copyUploadsToFolder(id, attachments).pipe(
        Effect.andThen(sql<ListRow>`
          INSERT INTO session_drafts
            (draft_id, thread_id, text, preview, context_json, attachments_json, send_at, created_at)
          VALUES (${id}, ${threadId}, ${input.text}, ${previewOf(input.text)}, ${content.context},
            ${content.attachments}, ${sendAt}, ${now})
          RETURNING ${listColumns}
        `),
        Effect.mapError((cause) =>
          cause._tag === "SessionDraftError" ? cause : failed("Could not save the draft.", cause),
        ),
        Effect.onError(() => removeFolder(id)),
      );
      yield* removeUploads(attachments);
      yield* notifyChanged;
      return toDraft(saved[0]!);
    },
    (effect, input) => locks.withLock(input.threadId, effect.pipe(Effect.uninterruptible)),
  );

  const open: SessionDraftService["Service"]["open"] = Effect.fn("SessionDraftService.open")(
    function* ({ threadId, id }) {
      const row = yield* read(threadId, id);
      if (row === undefined || row.sendingAt !== null) return yield* changedElsewhere();
      return { draft: toDraft(row), ...(yield* withFreshUploads(row)) };
    },
    (effect, input) => locks.withLock(input.threadId, effect),
  );

  const remove: SessionDraftService["Service"]["remove"] = Effect.fn("SessionDraftService.remove")(
    function* ({ threadId, id, revision }) {
      const removed = yield* sql`
        DELETE FROM session_drafts
        WHERE draft_id = ${id} AND thread_id = ${threadId} AND revision = ${revision}
          AND sending_at IS NULL
        RETURNING draft_id
      `.pipe(Effect.mapError((cause) => failed("Could not remove the draft.", cause)));
      if (removed.length === 0) return yield* changedElsewhere();
      yield* removeFolder(id);
      yield* notifyChanged;
      return { id };
    },
    (effect, input) => locks.withLock(input.threadId, effect.pipe(Effect.uninterruptible)),
  );

  const deleteForThread: SessionDraftService["Service"]["deleteForThread"] = Effect.fn(
    "SessionDraftService.deleteForThread",
  )(
    function* (threadId) {
      const removed = yield* sql<{ readonly id: string }>`
        DELETE FROM session_drafts WHERE thread_id = ${threadId} RETURNING draft_id AS "id"
      `.pipe(Effect.mapError((cause) => failed("Could not delete the session's drafts.", cause)));
      if (removed.length === 0) return;
      yield* Effect.forEach(removed, ({ id }) => removeFolder(id), { discard: true });
      yield* notifyChanged;
    },
    (effect, threadId) => locks.withLock(threadId, effect.pipe(Effect.uninterruptible)),
  );

  // Before anyone can save, so no folder belongs to a save in progress.
  yield* Effect.gen(function* () {
    if (!(yield* fileSystem.exists(draftsDir))) return;
    const rows = yield* sql<{ readonly id: string }>`SELECT draft_id AS "id" FROM session_drafts`;
    const kept = new Set(rows.map((row) => row.id));
    const folders = yield* fileSystem.readDirectory(draftsDir);
    yield* Effect.forEach(
      folders.filter((folder) => !kept.has(folder)),
      removeFolder,
      { discard: true },
    );
  }).pipe(
    Effect.catch((cause) => Effect.logWarning("Could not clean up the drafts folder.", { cause })),
  );

  // An older version deletes a session without knowing its drafts.
  yield* forkParked(
    Effect.gen(function* () {
      const rows = yield* sql<{
        readonly threadId: ThreadId;
      }>`SELECT DISTINCT thread_id AS "threadId" FROM session_drafts`;
      for (const { threadId } of rows) {
        const shell = yield* threads.getThreadShell(threadId);
        if (shell === null || shell.deletedAt != null) yield* deleteForThread(threadId);
      }
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not remove the drafts of deleted sessions.", { cause }),
      ),
    ),
  );

  return SessionDraftService.of({ subscribe, save, open, remove, deleteForThread });
});

export const layer = Layer.effect(SessionDraftService, make);
