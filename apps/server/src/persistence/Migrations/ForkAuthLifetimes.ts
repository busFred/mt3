import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Fork-only schema, kept out of the numbered ledger: the migrator skips every id up to the
 * highest recorded, so a fork id would hide upstream's next migration. Each step is idempotent
 * and runs after the numbered migrations.
 */
const missingParts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    readonly pairingLifetime: number;
    readonly sessionWindow: number;
    readonly appInvites: number;
    readonly optOuts: number;
    readonly keptOnTasks: number;
    readonly gatePlaces: number;
    readonly lastThreads: number;
    readonly sessionDrafts: number;
    readonly sessionUnsent: number;
    readonly sessionPins: number;
    readonly sessionUpdates: number;
    readonly sessionUpdateVersions: number;
    readonly archivedUpdates: number;
    readonly groupPins: number;
  }>`
    SELECT
      (SELECT COUNT(*) FROM pragma_table_info('auth_pairing_links')
        WHERE name = 'session_lifetime_json') AS "pairingLifetime",
      (SELECT COUNT(*) FROM pragma_table_info('auth_sessions')
        WHERE name = 'renewal_window_json') AS "sessionWindow",
      (SELECT COUNT(*) FROM sqlite_master
        WHERE type = 'table' AND name = 'auth_app_invites') AS "appInvites",
      (SELECT COUNT(*) FROM sqlite_master
        WHERE type = 'table' AND name = 'peer_link_opt_outs') AS "optOuts",
      (SELECT COUNT(*) FROM pragma_table_info('scheduled_tasks')
        WHERE name = 'kept_on_settled_at') AS "keptOnTasks",
      (SELECT COUNT(*) FROM pragma_table_info('scheduled_tasks')
        WHERE name = 'gate_place_json') AS "gatePlaces",
      (SELECT COUNT(*) FROM pragma_table_info('scheduled_tasks')
        WHERE name = 'last_thread_id') AS "lastThreads",
      (SELECT COUNT(*) FROM sqlite_master
        WHERE type = 'table' AND name = 'session_drafts') AS "sessionDrafts",
      (SELECT COUNT(*) FROM sqlite_master
        WHERE type = 'table' AND name = 'session_unsent') AS "sessionUnsent",
      (SELECT COUNT(*) FROM sqlite_master
        WHERE type = 'table' AND name = 'session_pins') AS "sessionPins",
      (SELECT COUNT(*) FROM sqlite_master
        WHERE type = 'table' AND name = 'session_updates') AS "sessionUpdates",
      (SELECT COUNT(*) FROM sqlite_master
        WHERE type = 'table' AND name = 'session_update_versions') AS "sessionUpdateVersions",
      (SELECT COUNT(*) FROM pragma_table_info('session_updates')
        WHERE name = 'archived_at') AS "archivedUpdates",
      (SELECT COUNT(*) FROM sqlite_master
        WHERE type = 'table' AND name = 'group_pins_moved') AS "groupPins"
  `;
  return {
    pairingLifetime: row?.pairingLifetime === 0,
    sessionWindow: row?.sessionWindow === 0,
    appInvites: row?.appInvites === 0,
    optOuts: row?.optOuts === 0,
    keptOnTasks: row?.keptOnTasks === 0,
    gatePlaces: row?.gatePlaces === 0,
    lastThreads: row?.lastThreads === 0,
    sessionDrafts: row?.sessionDrafts === 0,
    sessionUnsent: row?.sessionUnsent === 0,
    sessionPins: row?.sessionPins === 0,
    sessionUpdates: row?.sessionUpdates === 0,
    sessionUpdateVersions: row?.sessionUpdateVersions === 0,
    archivedUpdates: row?.archivedUpdates === 0,
    groupPins: row?.groupPins === 0,
  };
});

export const forkSchemaPending = missingParts.pipe(
  Effect.map(
    (missing) =>
      missing.pairingLifetime ||
      missing.sessionWindow ||
      missing.appInvites ||
      missing.optOuts ||
      missing.keptOnTasks ||
      missing.gatePlaces ||
      missing.lastThreads ||
      missing.sessionDrafts ||
      missing.sessionUnsent ||
      missing.sessionPins ||
      missing.sessionUpdates ||
      missing.sessionUpdateVersions ||
      missing.archivedUpdates ||
      missing.groupPins,
  ),
);

export const applyForkSchema = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const missing = yield* missingParts;
  if (missing.optOuts) {
    yield* sql`CREATE TABLE peer_link_opt_outs (environment_id TEXT PRIMARY KEY)`;
  }
  if (missing.pairingLifetime) {
    yield* sql`ALTER TABLE auth_pairing_links ADD COLUMN session_lifetime_json TEXT`;
  }
  // A sliding session's window (renewing device or peer link); NULL keeps the server default.
  if (missing.sessionWindow) {
    yield* sql`ALTER TABLE auth_sessions ADD COLUMN renewal_window_json TEXT`;
  }
  // The settling or archiving during which someone turned the task on again.
  if (missing.keptOnTasks) {
    yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN kept_on_settled_at TEXT`;
  }
  // The only place a gate script an agent set may run in, how often a gate could not run, and
  // the scripts agents set before.
  if (missing.gatePlaces) {
    yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN gate_failures INTEGER NOT NULL DEFAULT 0`;
    yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN gates_retired_json TEXT`;
    yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN gate_place_json TEXT`;
  }
  // Where the last run went, for a task whose runs each start a thread of their own.
  if (missing.lastThreads) {
    yield* sql`ALTER TABLE scheduled_tasks ADD COLUMN last_thread_id TEXT`;
  }
  // Kept out of the events and projections, which agents and linked machines read.
  if (missing.sessionDrafts) {
    yield* sql`
      CREATE TABLE session_drafts (
        draft_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        text TEXT NOT NULL,
        preview TEXT NOT NULL,
        context_json TEXT,
        attachments_json TEXT NOT NULL,
        send_at TEXT,
        sending_at TEXT,
        attempt INTEGER NOT NULL DEFAULT 1,
        revision INTEGER NOT NULL DEFAULT 1,
        error TEXT,
        created_at TEXT NOT NULL
      )
    `;
  }
  if (missing.sessionUnsent) {
    yield* sql`
      CREATE TABLE session_unsent (
        thread_id TEXT PRIMARY KEY,
        folder TEXT NOT NULL,
        text TEXT NOT NULL,
        context_json TEXT,
        attachments_json TEXT NOT NULL,
        writer TEXT NOT NULL,
        revision INTEGER NOT NULL,
        updated_at TEXT NOT NULL
      )
    `;
  }
  if (missing.sessionPins) {
    yield* sql`
      CREATE TABLE session_pins (
        thread_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        is_own INTEGER NOT NULL,
        preview TEXT NOT NULL,
        sent_at TEXT NOT NULL,
        PRIMARY KEY (thread_id, message_id)
      )
    `;
  }
  // The text comes last: a list of all pages then never reads it from the file.
  if (missing.sessionUpdates) {
    yield* sql`
      CREATE TABLE session_updates (
        update_id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        title TEXT NOT NULL,
        revision INTEGER NOT NULL,
        opened_revision INTEGER NOT NULL DEFAULT 0,
        unread_revision INTEGER NOT NULL DEFAULT 0,
        position INTEGER NOT NULL,
        settled_at TEXT,
        updated_at TEXT NOT NULL,
        sections_json TEXT NOT NULL,
        UNIQUE (thread_id, name_key)
      )
    `;
  }
  // Counts only while it is not older than `settled_at`: an older server opens a page again without
  // clearing it.
  if (missing.archivedUpdates) {
    yield* sql`ALTER TABLE session_updates ADD COLUMN archived_at TEXT`;
  }
  if (missing.sessionUpdateVersions) {
    yield* sql`
      CREATE TABLE session_update_versions (
        update_id TEXT NOT NULL,
        section_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        heading TEXT NOT NULL,
        written_at TEXT NOT NULL,
        text TEXT NOT NULL,
        PRIMARY KEY (update_id, section_id, revision)
      )
    `;
  }
  // A group was pinned through its sessions, at the smallest of their keys. Once, each member gets that
  // pin as the group's own. The empty table marks it as done. Dated as the pin was, it loses against a
  // change made on a machine that had this update before.
  if (missing.groupPins) {
    yield* sql`CREATE TABLE group_pins_moved (moved_at TEXT)`;
    yield* sql`
      WITH pins AS (
        SELECT
          json_extract(payload_json, '$.group.id') AS group_id,
          MIN(json_extract(payload_json, '$.pinOrderKey')) AS order_key,
          json_extract(payload_json, '$.pinnedAt') AS pinned_at
        FROM orchestration_v2_projection_threads
        WHERE deleted_at IS NULL AND archived_at IS NULL AND json_valid(payload_json)
          AND json_extract(payload_json, '$.group.id') IS NOT NULL
          AND json_extract(payload_json, '$.pinnedAt') IS NOT NULL
          AND json_extract(payload_json, '$.pinOrderKey') IS NOT NULL
        GROUP BY 1
      )
      UPDATE orchestration_v2_projection_threads
      SET payload_json = json_set(
        payload_json,
        '$.group.pin',
        json_object('at', pins.pinned_at, 'by', 'stored', 'orderKey', pins.order_key)
      )
      FROM pins
      WHERE deleted_at IS NULL AND json_valid(payload_json)
        AND json_extract(payload_json, '$.group.id') = pins.group_id
    `;
  }
  // The invite's pairing code lives in the secret store under `secret_name`.
  if (missing.appInvites) {
    yield* sql`
      CREATE TABLE auth_app_invites (
        id TEXT PRIMARY KEY,
        environment_id TEXT NOT NULL,
        label TEXT NOT NULL,
        urls_json TEXT NOT NULL,
        secret_name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        revoked_at TEXT
      )
    `;
  }
});
