import {
  SESSION_DRAFTS_MAX,
  SESSION_PINS_MAX,
  SessionDraftError,
  SessionDraftId,
} from "@t3tools/contracts/sessionDrafts";
import type {
  SessionDraft,
  SessionDraftListResult,
  SessionDraftOpenInput,
  SessionDraftOpenResult,
  SessionDraftRemoveInput,
  SessionDraftRemoveResult,
  SessionDraftSaveInput,
  SessionDraftSendNowInput,
  SessionDraftSendNowResult,
  SessionDraftSetTimeInput,
  SessionDraftSetTimeResult,
  SessionUnsent,
  SessionUnsentOpenInput,
  SessionUnsentOpenResult,
  SessionUnsentSaveInput,
  SessionPin,
  SessionPinSetInput,
  SessionPinSetResult,
} from "@t3tools/contracts/sessionDrafts";
import { CommandId, MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  ChatAttachment,
  ChatAttachmentId,
  getProviderAttachmentLimitError,
} from "@t3tools/contracts/chatAttachment";
import { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import { assistantCitationsToPlainText } from "@t3tools/shared/assistantCitations";
import {
  ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
  remapComposerContextAttachments,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { trimMessageText } from "@t3tools/shared/model";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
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
import { isProviderSignOutPrompt } from "../orchestration-v2/CommandPolicy.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ThreadMessageIntake from "../orchestration-v2/ThreadMessageIntake.ts";
import { userFacingDispatchErrorMessage } from "../orchestration-v2/UserFacingErrors.ts";
import * as WorktreeSetupTracker from "../project/WorktreeSetupTracker.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import * as DueHint from "../scheduling/DueHint.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { forkParked } from "../serverActivation.ts";

const PREVIEW_MAX_CHARS = 200;

/** Whether the caller holds `providers:manage`, which sending a sign-out needs. */
interface DraftSender {
  readonly managesProviders: boolean;
}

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
    readonly setTime: (
      input: SessionDraftSetTimeInput,
      sender: DraftSender,
    ) => Effect.Effect<SessionDraftSetTimeResult, SessionDraftError>;
    /** Sends it as if typed now: it waits behind a running turn. */
    readonly sendNow: (
      input: SessionDraftSendNowInput,
      sender: DraftSender,
    ) => Effect.Effect<SessionDraftSendNowResult, SessionDraftError>;
    readonly remove: (
      input: SessionDraftRemoveInput,
    ) => Effect.Effect<SessionDraftRemoveResult, SessionDraftError>;
    /** Replaces what the box held. A box based on an older revision is refused as `changed`. */
    readonly saveUnsent: (
      input: SessionUnsentSaveInput,
    ) => Effect.Effect<SessionUnsent, SessionDraftError>;
    readonly openUnsent: (
      input: SessionUnsentOpenInput,
    ) => Effect.Effect<SessionUnsentOpenResult, SessionDraftError>;
    /** Pins a message, or takes its pin away. */
    readonly setPin: (
      input: SessionPinSetInput,
    ) => Effect.Effect<SessionPinSetResult, SessionDraftError>;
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

interface StoredContent {
  readonly text: string;
  readonly contextJson: string | null;
  readonly attachmentsJson: string;
}

interface UnsentRow extends StoredContent {
  readonly folder: string;
  readonly writer: string;
  readonly revision: number;
  readonly updatedAt: string;
}

interface DraftRow extends ListRow, StoredContent {
  readonly attempt: number;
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

const toUnsent = (row: UnsentRow): SessionUnsent => ({
  revision: row.revision,
  writer: row.writer,
  isEmpty: row.text === "" && row.attachmentsJson === "[]" && row.contextJson === null,
  updatedAt: row.updatedAt,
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
  const worktreeSetups = yield* WorktreeSetupTracker.WorktreeSetupTracker;
  const scheduler = yield* Scheduler.Scheduler;
  const scope = yield* Effect.scope;
  const intakeContext = yield* Effect.context<
    | ThreadManagement.ThreadManagementService
    | FileSystem.FileSystem
    | ServerConfig.ServerConfig
    | DocumentText.DocumentText
  >();
  const locks = yield* KeyedLock.make<ThreadId>();
  // Every change re-emits the lists, so slow subscribers need only the newest signal.
  const changes = yield* PubSub.sliding<void>(1);
  const due = DueHint.make();
  const notifyChanged = due.invalidate.pipe(
    Effect.andThen(PubSub.publish(changes, undefined)),
    Effect.asVoid,
  );

  /** Who opened a draft for editing. It counts only while the draft has the same revision. */
  const claims = new Map<SessionDraftId, { readonly claim: string; readonly revision: number }>();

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
  const removeUnusedFiles = Effect.fnUntraced(
    function* (folder: string, used: ReadonlyArray<ChatAttachment>) {
      const ids = new Set<string>(used.map(({ id }) => id));
      const names = yield* fileSystem.readDirectory(folderOf(folder));
      yield* Effect.forEach(
        names.filter((name) => !ids.has(path.parse(name).name)),
        (name) => fileSystem.remove(path.join(folderOf(folder), name), { force: true }),
        { discard: true },
      );
    },
    Effect.catch((cause) => Effect.logWarning("Could not remove unused files.", { cause })),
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
    attachments_json AS "attachmentsJson", attempt`;

  const readUnsent = (threadId: ThreadId) =>
    sql<UnsentRow>`
      SELECT folder, text, context_json AS "contextJson", attachments_json AS "attachmentsJson",
        writer, revision, updated_at AS "updatedAt"
      FROM session_unsent WHERE thread_id = ${threadId}
    `.pipe(
      Effect.map((rows) => rows[0]),
      Effect.mapError((cause) => failed("Could not read the unsent text.", cause)),
    );

  const list = Effect.fn("SessionDraftService.list")(function* (threadId: ThreadId) {
    const rows = yield* sql<ListRow>`
      SELECT ${listColumns} FROM session_drafts
      WHERE thread_id = ${threadId} ORDER BY created_at, draft_id
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => failed("Could not read this session's drafts.", cause)),
    );
    const unsent = yield* readUnsent(threadId);
    const pins = yield* sql<Omit<SessionPin, "isOwn"> & { readonly isOwn: number }>`
      SELECT message_id AS "messageId", is_own AS "isOwn", preview, sent_at AS "sentAt"
      FROM session_pins WHERE thread_id = ${threadId} ORDER BY sent_at, message_id
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.mapError((cause) => failed("Could not read this session's pins.", cause)),
    );
    return {
      drafts: rows.map(toDraft),
      ...(unsent && { unsent: toUnsent(unsent) }),
      ...(pins.length > 0 && { pins: pins.map((pin) => ({ ...pin, isOwn: pin.isOwn === 1 })) }),
    };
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
    id: string,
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

  // A decoding error would quote the draft, so it goes no further.
  const readContent = (row: StoredContent) =>
    decodeContent({ context: row.contextJson, attachments: row.attachmentsJson }).pipe(
      Effect.mapError(() => failed("The stored draft cannot be read by this version.")),
    );

  /** The draft's content with fresh uploads in the attachments folder, as the box has them. */
  const withFreshUploads = Effect.fn("SessionDraftService.withFreshUploads")(function* (
    row: StoredContent,
    folder: string,
  ) {
    const { attachments, context } = yield* readContent(row);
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
          attachmentsDir: folderOf(folder),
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
      const claimed = claims.get(id);
      return {
        draft: toDraft(row),
        ...(yield* withFreshUploads(row, row.id)),
        ...(claimed?.revision === row.revision ? { claim: claimed.claim } : {}),
      };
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
      claims.delete(id);
      yield* removeFolder(id);
      yield* notifyChanged;
      return { id };
    },
    (effect, input) => locks.withLock(input.threadId, effect.pipe(Effect.uninterruptible)),
  );

  const saveUnsent: SessionDraftService["Service"]["saveUnsent"] = Effect.fn(
    "SessionDraftService.saveUnsent",
  )(
    function* (input) {
      const { threadId, attachments } = input;
      const before = yield* readUnsent(threadId);
      if (input.revision !== (before?.revision ?? 0)) return yield* changedElsewhere();
      const limit = getProviderAttachmentLimitError(attachments);
      if (limit) return yield* failed(limit);
      const shell = yield* threads
        .getThreadShell(threadId)
        .pipe(Effect.mapError((cause) => failed("Could not read the session.", cause)));
      if (shell === null || shell.deletedAt != null) {
        return yield* failed("This session no longer exists.");
      }
      const content = yield* encodeContent({ context: input.context ?? null, attachments }).pipe(
        Effect.mapError(() => failed("This text cannot be stored.")),
      );
      const folder = before?.folder ?? `unsent-${createPendingAttachmentId()}`;
      const stored = (id: string) =>
        resolveAttachmentPathById({ attachmentsDir: folderOf(folder), attachmentId: id });
      // The box saves after each pause in typing; its files are copied only the first time.
      yield* copyUploadsToFolder(
        folder,
        attachments.filter(({ id }) => stored(id) === null),
      ).pipe(
        Effect.mapError((cause) =>
          cause._tag === "SessionDraftError" ? cause : failed("Could not copy the files.", cause),
        ),
      );
      const row: UnsentRow = {
        folder,
        text: input.text,
        contextJson: content.context,
        attachmentsJson: content.attachments,
        writer: input.writer,
        revision: input.revision + 1,
        updatedAt: DateTime.formatIso(yield* DateTime.now),
      };
      yield* sql`
        INSERT INTO session_unsent
          (thread_id, folder, text, context_json, attachments_json, writer, revision, updated_at)
        VALUES (${threadId}, ${folder}, ${row.text}, ${row.contextJson}, ${row.attachmentsJson},
          ${row.writer}, ${row.revision}, ${row.updatedAt})
        ON CONFLICT (thread_id) DO UPDATE SET text = excluded.text,
          context_json = excluded.context_json, attachments_json = excluded.attachments_json,
          writer = excluded.writer, revision = excluded.revision, updated_at = excluded.updated_at
      `.pipe(Effect.mapError((cause) => failed("Could not store the unsent text.", cause)));
      if (attachments.length === 0) yield* removeFolder(folder);
      else yield* removeUnusedFiles(folder, attachments);
      yield* PubSub.publish(changes, undefined);
      return toUnsent(row);
    },
    (effect, input) => locks.withLock(input.threadId, effect.pipe(Effect.uninterruptible)),
  );

  const openUnsent: SessionDraftService["Service"]["openUnsent"] = Effect.fn(
    "SessionDraftService.openUnsent",
  )(
    function* ({ threadId }) {
      const row = yield* readUnsent(threadId);
      if (row === undefined) return yield* changedElsewhere();
      const { attachments } = yield* readContent(row);
      return {
        unsent: toUnsent(row),
        storedIds: attachments.map(({ id }) => id),
        ...(yield* withFreshUploads(row, row.folder)),
      };
    },
    (effect, input) => locks.withLock(input.threadId, effect),
  );

  const refuseSignOut = (row: DraftRow, sender: DraftSender) =>
    !sender.managesProviders &&
    row.fileCount === 0 &&
    isProviderSignOutPrompt({ text: row.text, attachments: [] })
      ? Effect.fail(failed("Sending this needs the right to manage providers."))
      : Effect.void;

  const setTime: SessionDraftService["Service"]["setTime"] = Effect.fn(
    "SessionDraftService.setTime",
  )(
    function* ({ threadId, id, revision, claim, ...input }, sender) {
      const sendAt = yield* parseSendAt(input.sendAt);
      const row = yield* read(threadId, id);
      if (row === undefined) return yield* changedElsewhere();
      if (sendAt !== null) yield* refuseSignOut(row, sender);
      // Opening it for editing is no answer to why it did not go out.
      const error = claim === undefined ? null : row.error;
      const [updated] = yield* sql<ListRow>`
        UPDATE session_drafts SET send_at = ${sendAt}, error = ${error}, revision = revision + 1
        WHERE draft_id = ${id} AND revision = ${revision} AND sending_at IS NULL
        RETURNING ${listColumns}
      `.pipe(Effect.mapError((cause) => failed("Could not save the draft's time.", cause)));
      if (updated === undefined) return yield* changedElsewhere();
      if (claim === undefined) claims.delete(id);
      else claims.set(id, { claim, revision: updated.revision });
      yield* notifyChanged;
      return { ...toDraft(updated), ...(claim === undefined ? {} : { claim }) };
    },
    (effect, input) => locks.withLock(input.threadId, effect.pipe(Effect.uninterruptible)),
  );

  const removeSent = (id: SessionDraftId) =>
    sql`DELETE FROM session_drafts WHERE draft_id = ${id}`.pipe(
      Effect.tap(Effect.sync(() => claims.delete(id))),
      Effect.andThen(removeFolder(id)),
      Effect.andThen(notifyChanged),
      Effect.uninterruptible,
    );

  const deliver = Effect.fn("SessionDraftService.deliver")(function* (
    row: DraftRow,
    threadId: ThreadId,
    messageId: MessageId,
    creationSource: "web" | "server",
  ) {
    const shell = yield* threads.getThreadShell(threadId);
    if (shell?.archivedAt != null) return yield* failed("The session is archived.");
    const { text, ...content } = yield* withFreshUploads(row, row.id);
    yield* ThreadMessageIntake.dispatchCommand(
      {
        type: "message.dispatch",
        commandId: CommandId.make(`command:${messageId}`),
        messageId,
        threadId,
        createdBy: "user",
        creationSource,
        text: trimMessageText(text) || ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
        ...content,
        dispatchMode: { type: "queue_after_active" },
      },
      { managesProviders: false },
    ).pipe(Effect.provide(intakeContext));
    yield* removeUploads(content.attachments);
  });

  /**
   * Under the session's lock. The mark, and an id made from the draft and its attempt, keep a
   * restart between sending and deleting from sending twice: the second try finds the receipt of
   * the first. A refused id stays refused, so only a refusal starts a new attempt.
   */
  const send = Effect.fn("SessionDraftService.send")(function* (
    row: DraftRow,
    threadId: ThreadId,
    creationSource: "web" | "server",
  ) {
    const messageId = MessageId.make(`message:session-draft:${row.id}:${row.attempt}`);
    const isSent = threads.hasAcceptedReceipt(CommandId.make(`command:${messageId}`));
    if (row.sendingAt !== null && (yield* isSent)) {
      yield* removeSent(row.id);
      return { messageId };
    }
    yield* sql`
      UPDATE session_drafts
      SET sending_at = ${DateTime.formatIso(yield* DateTime.now)}, revision = revision + 1
      WHERE draft_id = ${row.id}
    `;
    yield* notifyChanged;
    const error = yield* deliver(row, threadId, messageId, creationSource).pipe(
      Effect.as(null),
      Effect.catch((cause) =>
        Effect.map(isSent, (sent) =>
          sent ? null : (userFacingDispatchErrorMessage(cause) ?? "The server refused it."),
        ),
      ),
    );
    if (error === null) {
      yield* removeSent(row.id);
      return { messageId };
    }
    yield* sql`
      UPDATE session_drafts
      SET sending_at = NULL, send_at = NULL, error = ${error}, attempt = attempt + 1,
        revision = revision + 1
      WHERE draft_id = ${row.id}
    `;
    yield* notifyChanged;
    return yield* failed(error);
  });

  const sendNow: SessionDraftService["Service"]["sendNow"] = Effect.fn(
    "SessionDraftService.sendNow",
  )(
    function* ({ threadId, id, revision }, sender) {
      const row = yield* read(threadId, id);
      if (row === undefined || row.revision !== revision || row.sendingAt !== null) {
        return yield* changedElsewhere();
      }
      yield* refuseSignOut(row, sender);
      // A message from the app also releases a queue the person paused, as one typed now does.
      return yield* send(row, threadId, "web").pipe(
        Effect.mapError((cause) =>
          cause._tag === "SessionDraftError" ? cause : failed("Could not send the draft.", cause),
        ),
      );
    },
    (effect, input) => locks.withLock(input.threadId, effect),
  );

  const isDue = (now: string) => sql`(sending_at IS NOT NULL OR send_at <= ${now})`;

  const sendDueOf = Effect.fn("SessionDraftService.sendDueOf")(
    function* (threadId: ThreadId) {
      const now = DateTime.formatIso(yield* DateTime.now);
      const rows = yield* sql<DraftRow>`
        SELECT ${draftColumns} FROM session_drafts
        WHERE thread_id = ${threadId} AND ${isDue(now)}
        ORDER BY sending_at IS NULL, send_at, created_at
      `;
      yield* Effect.forEach(
        rows,
        (row) =>
          send(row, threadId, "server").pipe(
            Effect.catchTags({
              SessionDraftError: ({ message }) =>
                Effect.logInfo("A timed draft was not sent.", { draftId: row.id, reason: message }),
            }),
          ),
        { discard: true },
      );
    },
    (effect, threadId) =>
      locks
        .withLock(threadId, effect)
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Could not send this session's timed drafts.", { threadId, cause }),
          ),
        ),
  );

  const sendDue = Effect.fn("SessionDraftService.sendDue")(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    if (yield* due.isIdle(nowMs)) return;
    const readVersion = yield* due.version;
    const now = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
    const sessions = yield* sql<{ readonly threadId: ThreadId }>`
      SELECT DISTINCT thread_id AS "threadId" FROM session_drafts WHERE ${isDue(now)}
    `;
    if (sessions.length === 0) {
      const [next] = yield* sql<{
        readonly sendAt: string | null;
      }>`SELECT MIN(send_at) AS "sendAt" FROM session_drafts`;
      const nextMs = next?.sendAt == null ? Infinity : Date.parse(next.sendAt);
      return yield* due.record(readVersion, nextMs, nowMs);
    }
    const busy = new Set(yield* locks.activeKeys);
    for (const { threadId } of sessions) {
      if (busy.has(threadId)) continue;
      // The server would hold the message back until then; the draft can still be changed.
      if (yield* worktreeSetups.workspaceIsHeld(threadId)) continue;
      const shell = yield* threads.getThreadShell(threadId);
      // Moving to another machine: a message would cancel the move, or be refused halfway.
      if (shell?.handoff?.state === "pending" || shell?.handoff?.state === "departing") continue;
      // On its own, so a session that is slow to answer does not hold up the others.
      yield* sendDueOf(threadId).pipe(Effect.forkIn(scope));
    }
  });

  const deleteForThread: SessionDraftService["Service"]["deleteForThread"] = Effect.fn(
    "SessionDraftService.deleteForThread",
  )(
    function* (threadId) {
      const removed = yield* sql<{ readonly id: string }>`
        DELETE FROM session_drafts WHERE thread_id = ${threadId} RETURNING draft_id AS "id"
      `.pipe(Effect.mapError((cause) => failed("Could not delete the session's drafts.", cause)));
      const unsent = yield* sql<{ readonly id: string }>`
        DELETE FROM session_unsent WHERE thread_id = ${threadId} RETURNING folder AS "id"
      `.pipe(Effect.mapError((cause) => failed("Could not delete the unsent text.", cause)));
      yield* sql`DELETE FROM session_pins WHERE thread_id = ${threadId}`.pipe(
        Effect.mapError((cause) => failed("Could not delete the session's pins.", cause)),
      );
      for (const { id } of removed) claims.delete(SessionDraftId.make(id));
      if (removed.length + unsent.length === 0) return;
      yield* Effect.forEach([...removed, ...unsent], ({ id }) => removeFolder(id), {
        discard: true,
      });
      yield* notifyChanged;
    },
    (effect, threadId) => locks.withLock(threadId, effect.pipe(Effect.uninterruptible)),
  );

  const setPin: SessionDraftService["Service"]["setPin"] = Effect.fn("SessionDraftService.setPin")(
    function* ({ threadId, pin, isPinned }) {
      if (isPinned) {
        const shell = yield* threads
          .getThreadShell(threadId)
          .pipe(Effect.mapError((cause) => failed("Could not read the session.", cause)));
        if (shell === null || shell.deletedAt != null) {
          return yield* failed("This session no longer exists.");
        }
        const stored = yield* sql`
          INSERT INTO session_pins (thread_id, message_id, is_own, preview, sent_at)
          SELECT ${threadId}, ${pin.messageId}, ${pin.isOwn ? 1 : 0}, ${pin.preview}, ${pin.sentAt}
          WHERE (SELECT COUNT(*) FROM session_pins
            WHERE thread_id = ${threadId} AND message_id != ${pin.messageId}) < ${SESSION_PINS_MAX}
          ON CONFLICT (thread_id, message_id) DO UPDATE SET preview = excluded.preview
          RETURNING message_id
        `.pipe(Effect.mapError((cause) => failed("Could not pin the message.", cause)));
        if (stored.length === 0) {
          return yield* failed(`A session keeps at most ${SESSION_PINS_MAX} pinned messages.`);
        }
      } else {
        yield* sql`
          DELETE FROM session_pins WHERE thread_id = ${threadId} AND message_id = ${pin.messageId}
        `.pipe(Effect.mapError((cause) => failed("Could not take the pin away.", cause)));
      }
      yield* PubSub.publish(changes, undefined);
      return { isPinned };
    },
    (effect, input) => locks.withLock(input.threadId, effect.pipe(Effect.uninterruptible)),
  );

  // Before anyone can save, so no folder belongs to a save in progress.
  yield* Effect.gen(function* () {
    if (!(yield* fileSystem.exists(draftsDir))) return;
    const rows = yield* sql<{ readonly id: string }>`
      SELECT draft_id AS "id" FROM session_drafts UNION ALL SELECT folder FROM session_unsent
    `;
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
      }>`
        SELECT thread_id AS "threadId" FROM session_drafts
        UNION SELECT thread_id FROM session_unsent
        UNION SELECT thread_id FROM session_pins
      `;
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

  yield* scheduler.register("session-drafts", sendDue());

  return SessionDraftService.of({
    subscribe,
    save,
    open,
    setTime,
    sendNow,
    remove,
    saveUnsent,
    openUnsent,
    setPin,
    deleteForThread,
  });
});

export const layer = Layer.effect(SessionDraftService, make);
