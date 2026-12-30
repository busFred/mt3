import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { isDelegatedAppThread } from "@t3tools/contracts/orchestrationV2";
import {
  SESSION_UPDATE_HEADING_MAX,
  SESSION_UPDATE_NAME_MAX,
  SESSION_UPDATE_PAGE_MAX_CHARS,
  SESSION_UPDATE_SECTION_MAX_CHARS,
  SESSION_UPDATE_SECTIONS_MAX,
  SESSION_UPDATE_TITLE_MAX,
  SESSION_UPDATE_VERSIONS_MAX,
  SESSION_UPDATES_MAX,
  SessionUpdateError,
  SessionUpdateId,
  SessionUpdateRow,
  SessionUpdateSectionId,
} from "@t3tools/contracts/sessionUpdates";
import type {
  SessionUpdateActionResult,
  SessionUpdateDeleteInput,
  SessionUpdateMark,
  SessionUpdateMarkUnreadInput,
  SessionUpdateMoveInput,
  SessionUpdateOpenInput,
  SessionUpdateOpenResult,
  SessionUpdatesEvent,
  SessionUpdateSetSettledInput,
  SessionUpdateVersion,
  SessionUpdateVersionsInput,
  SessionUpdateVersionsResult,
} from "@t3tools/contracts/sessionUpdates";
import { figureProblems } from "@t3tools/shared/figure";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";

interface WriteInput {
  readonly page: string;
  readonly title?: string | undefined;
  readonly sections?:
    | ReadonlyArray<{ readonly heading: string; readonly text: string }>
    | undefined;
  readonly remove?: ReadonlyArray<string> | undefined;
  readonly order?: ReadonlyArray<string> | undefined;
}

interface WriteResult {
  /** The session that keeps the page: a side chat writes to its parent's. */
  readonly threadId: ThreadId;
  readonly id: SessionUpdateId;
  readonly name: string;
  readonly outcome: "created" | "changed" | "unchanged";
  /** The owner had settled the page, and this change opened it again. */
  readonly isReopened: boolean;
  readonly sections: ReadonlyArray<{ readonly heading: string; readonly mark: SessionUpdateMark }>;
}

/** What an agent may know of a page. The owner's order and what they opened are never in it. */
interface AgentPage {
  readonly name: string;
  readonly title: string;
  readonly asOf: string;
  readonly isSettled: boolean;
}

/**
 * Pages agents keep about the topics of a session, for its owner to read. A page belongs to the main
 * session: side chats write to their parent's pages, and a delegated child has none.
 */
export class SessionUpdateService extends Context.Service<
  SessionUpdateService,
  {
    /** The rows of all sessions that have pages. Empty while updates are switched off. */
    readonly subscribe: Stream.Stream<SessionUpdatesEvent, SessionUpdateError>;
    readonly open: (
      input: SessionUpdateOpenInput,
    ) => Effect.Effect<SessionUpdateOpenResult, SessionUpdateError>;
    readonly markUnread: (
      input: SessionUpdateMarkUnreadInput,
    ) => Effect.Effect<SessionUpdateActionResult, SessionUpdateError>;
    readonly setSettled: (
      input: SessionUpdateSetSettledInput,
    ) => Effect.Effect<SessionUpdateActionResult, SessionUpdateError>;
    readonly move: (
      input: SessionUpdateMoveInput,
    ) => Effect.Effect<SessionUpdateActionResult, SessionUpdateError>;
    readonly delete: (
      input: SessionUpdateDeleteInput,
    ) => Effect.Effect<SessionUpdateActionResult, SessionUpdateError>;
    readonly versions: (
      input: SessionUpdateVersionsInput,
    ) => Effect.Effect<SessionUpdateVersionsResult, SessionUpdateError>;
    /** An agent's change to one page: all of it or nothing. */
    readonly write: (
      callerThreadId: ThreadId,
      input: WriteInput,
    ) => Effect.Effect<WriteResult, SessionUpdateError>;
    /** For agents, sorted by name. */
    readonly list: (
      callerThreadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<AgentPage>, SessionUpdateError>;
    readonly read: (
      callerThreadId: ThreadId,
      page: string,
    ) => Effect.Effect<
      AgentPage & {
        readonly threadId: ThreadId;
        readonly id: SessionUpdateId;
        readonly sections: ReadonlyArray<{ readonly heading: string; readonly text: string }>;
      },
      SessionUpdateError
    >;
    readonly deleteForThread: (threadId: ThreadId) => Effect.Effect<void, SessionUpdateError>;
  }
>()("t3/sessionUpdates/SessionUpdateService") {}

const StoredSection = Schema.Struct({
  id: SessionUpdateSectionId,
  heading: Schema.String,
  text: Schema.String,
  /** The page's revision that brought the section, and the one that last changed it. */
  addedIn: Schema.Int,
  changedIn: Schema.Int,
  updatedAt: Schema.String,
});
type StoredSection = typeof StoredSection.Type;
const StoredSections = Schema.fromJsonString(Schema.Array(StoredSection));
/** Those without their text, for the list. */
const StoredOutline = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: StoredSection.fields.id,
      heading: Schema.String,
      addedIn: Schema.Int,
      changedIn: Schema.Int,
    }),
  ),
);
const decodeOutline = Schema.decodeOption(StoredOutline);
const encodeSections = Schema.encodeEffect(StoredSections);
const decodeSections = Schema.decodeEffect(StoredSections);

interface ListRow {
  readonly threadId: ThreadId;
  readonly id: SessionUpdateId;
  readonly name: string;
  readonly revision: number;
  readonly openedRevision: number;
  readonly settledAt: string | null;
  readonly archived: number;
  readonly updatedAt: string;
  readonly outlineJson: string;
}

interface PageRow extends ListRow {
  readonly title: string;
  readonly sectionsJson: string;
}

const sameRows = Schema.toEquivalence(Schema.Array(SessionUpdateRow));
const isUpdateError = Schema.is(SessionUpdateError);
const failed = (message: string) => (cause: unknown) =>
  new SessionUpdateError({ message, reason: "failed", cause });
const refused = (message: string) => new SessionUpdateError({ message, reason: "refused" });
const missing = () =>
  new SessionUpdateError({ message: "This page no longer exists.", reason: "missing" });

const markSince = (since: number, addedIn: number, changedIn: number): SessionUpdateMark | null =>
  addedIn > since ? "new" : changedIn > since ? "changed" : null;

const toRow = (row: ListRow): SessionUpdateRow => ({
  id: row.id,
  name: row.name,
  mark: markSince(row.openedRevision, 1, row.revision),
  isSettled: row.settledAt !== null,
  ...(row.archived === 1 ? { isArchived: true } : {}),
  updatedAt: row.updatedAt,
  revision: row.revision,
  // A page this version cannot read still has its row.
  outline: Option.getOrElse(decodeOutline(row.outlineJson), () => []).map((section) => ({
    id: section.id,
    heading: section.heading,
    mark: markSince(row.openedRevision, section.addedIn, section.changedIn),
  })),
});

const toAgentPage = (row: Pick<PageRow, "name" | "title" | "updatedAt" | "settledAt">) => ({
  name: row.name,
  title: row.title,
  asOf: row.updatedAt,
  isSettled: row.settledAt !== null,
});

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/** Agents name pages and sections from memory, so spacing and capitals do not make a second one. */
const keyOf = (text: string) => oneLine(text).toLowerCase();
const quoted = (names: ReadonlyArray<string>) => names.map((name) => `"${name}"`).join(", ");

const tooLong = (what: string, length: number, limit: number) =>
  refused(`${what} is ${length} characters long, the limit is ${limit}.`);

const checkName = (name: string) =>
  name === ""
    ? Effect.fail(refused("The page has no name."))
    : name.length > SESSION_UPDATE_NAME_MAX
      ? Effect.fail(tooLong(`The page name "${name}"`, name.length, SESSION_UPDATE_NAME_MAX))
      : Effect.void;

const checkTitle = (title: string | undefined) =>
  title === ""
    ? Effect.fail(refused("The title is empty."))
    : title !== undefined && title.length > SESSION_UPDATE_TITLE_MAX
      ? Effect.fail(tooLong("The title", title.length, SESSION_UPDATE_TITLE_MAX))
      : Effect.void;

const checkSections = Effect.fn("SessionUpdateService.checkSections")(function* (
  sections: ReadonlyArray<{ readonly heading: string; readonly text: string }>,
) {
  const seen = new Set<string>();
  for (const [index, { heading, text }] of sections.entries()) {
    if (heading === "") return yield* refused(`Section ${index + 1} has no heading.`);
    if (heading.length > SESSION_UPDATE_HEADING_MAX) {
      return yield* tooLong(
        `The heading of section ${index + 1}`,
        heading.length,
        SESSION_UPDATE_HEADING_MAX,
      );
    }
    if (seen.has(keyOf(heading))) return yield* refused(`Two sections are called "${heading}".`);
    seen.add(keyOf(heading));
    if (text.trim() === "") {
      return yield* refused(
        `The section "${heading}" has no text. To take it off the page, name it in \`remove\`.`,
      );
    }
    if (text.length > SESSION_UPDATE_SECTION_MAX_CHARS) {
      return yield* tooLong(
        `The section "${heading}"`,
        text.length,
        SESSION_UPDATE_SECTION_MAX_CHARS,
      );
    }
    // The page shows the heading above the text, so a figure that comes first has a headline.
    const [problem] = figureProblems(`## ${heading}\n\n${text}`);
    if (problem !== undefined) {
      const figure = `Figure ${problem.figure} of the section "${heading}"`;
      return yield* refused(
        problem.kind === "refused"
          ? `${figure} cannot be drawn: ${problem.reason}`
          : `${figure} stands alone. ${problem.reason}`,
      );
    }
  }
});

/** The page's sections after the change. Those that stay as they are keep all their fields. */
const applyChange = Effect.fn("SessionUpdateService.applyChange")(function* (
  before: ReadonlyArray<StoredSection>,
  input: Required<Pick<WriteInput, "sections" | "remove">> & Pick<WriteInput, "order">,
  revision: number,
  now: string,
) {
  const changes = new Map(
    (input.sections ?? []).map((section) => [keyOf(section.heading), section]),
  );
  const removed = new Set((input.remove ?? []).map(keyOf));
  for (const heading of input.remove ?? []) {
    const key = keyOf(heading);
    if (changes.has(key)) {
      return yield* refused(`The section "${heading}" is both changed and removed.`);
    }
    if (!before.some((section) => keyOf(section.heading) === key)) {
      return yield* refused(
        `The page has no section "${heading}" to remove. It has: ${quoted(before.map((section) => section.heading))}.`,
      );
    }
  }
  const kept = before
    .filter((section) => !removed.has(keyOf(section.heading)))
    .map((section) => {
      const change = changes.get(keyOf(section.heading));
      changes.delete(keyOf(section.heading));
      return change === undefined ||
        (change.text === section.text && change.heading === section.heading)
        ? section
        : { ...section, ...change, changedIn: revision, updatedAt: now };
    });
  const added = [...changes.values()].map((section, index): StoredSection => ({
    ...section,
    id: SessionUpdateSectionId.make(`${revision}-${index}`),
    addedIn: revision,
    changedIn: revision,
    updatedAt: now,
  }));
  const sections = [...kept, ...added];
  if (sections.length === 0) return yield* refused("A page needs at least one section.");
  if (sections.length > SESSION_UPDATE_SECTIONS_MAX) {
    return yield* refused(
      `The page would have ${sections.length} sections, the limit is ${SESSION_UPDATE_SECTIONS_MAX}.`,
    );
  }
  const length = sections.reduce((total, { text }) => total + text.length, 0);
  if (length > SESSION_UPDATE_PAGE_MAX_CHARS) {
    return yield* tooLong("The whole page", length, SESSION_UPDATE_PAGE_MAX_CHARS);
  }
  if (input.order === undefined) return sections;
  const byKey = new Map(sections.map((section) => [keyOf(section.heading), section]));
  const ordered = [...new Set(input.order.map(keyOf))].flatMap((key) => byKey.get(key) ?? []);
  if (ordered.length !== sections.length || input.order.length !== sections.length) {
    return yield* refused(
      `\`order\` must name every section once. They are: ${quoted(sections.map((section) => section.heading))}.`,
    );
  }
  return ordered;
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const settings = yield* ServerSettings.ServerSettingsService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const locks = yield* KeyedLock.make<ThreadId>();
  const changes = yield* PubSub.unbounded<ThreadId>();

  const listColumns = sql`thread_id AS "threadId", update_id AS "id", name, revision,
    opened_revision AS "openedRevision", settled_at AS "settledAt",
    CASE WHEN archived_at >= settled_at THEN 1 ELSE 0 END AS "archived", updated_at AS "updatedAt",
    CASE WHEN json_valid(sections_json) THEN (
      SELECT json_group_array(json_object('id', value ->> 'id', 'heading', value ->> 'heading',
        'addedIn', value ->> 'addedIn', 'changedIn', value ->> 'changedIn'))
      FROM json_each(sections_json)
    ) ELSE '[]' END AS "outlineJson"`;
  const pageColumns = sql`${listColumns}, title, sections_json AS "sectionsJson"`;
  const listOrder = sql`settled_at IS NOT NULL, settled_at DESC, position`;

  const rowsOf = (threadId: ThreadId) =>
    sql<ListRow>`
      SELECT ${listColumns} FROM session_updates WHERE thread_id = ${threadId} ORDER BY ${listOrder}
    `.pipe(Effect.mapError(failed("Could not read this session's updates.")));

  const snapshot = Effect.fn("SessionUpdateService.snapshot")(function* () {
    const rows = yield* sql<ListRow>`
      SELECT ${listColumns} FROM session_updates ORDER BY thread_id, ${listOrder}
    `.pipe(NodeSqliteClient.readOnly, Effect.mapError(failed("Could not read the updates.")));
    const sessions = new Map<ThreadId, Array<SessionUpdateRow>>();
    for (const row of rows) {
      const pages = sessions.get(row.threadId);
      if (pages === undefined) sessions.set(row.threadId, [toRow(row)]);
      else pages.push(toRow(row));
    }
    return {
      type: "snapshot" as const,
      sessions: Array.from(sessions, ([threadId, pages]) => ({ threadId, pages })),
    };
  });

  const live: SessionUpdateService["Service"]["subscribe"] = Stream.unwrap(
    Effect.gen(function* () {
      // Subscribe before reading so a change between the two is not lost.
      const subscription = yield* PubSub.subscribe(changes);
      return Stream.concat(
        Stream.fromEffect(snapshot()),
        Stream.fromSubscription(subscription).pipe(
          Stream.mapEffect((threadId) =>
            Effect.map(rowsOf(threadId), (rows) => ({
              type: "session" as const,
              threadId,
              pages: rows.map(toRow),
            })),
          ),
        ),
      );
    }),
  );

  const subscribe: SessionUpdateService["Service"]["subscribe"] = Stream.unwrap(
    Effect.gen(function* () {
      const later = yield* settings.subscribeChanges;
      const first = yield* settings.getSettings.pipe(
        Effect.mapError(failed("Could not read the settings.")),
      );
      return Stream.concat(Stream.succeed(first), later).pipe(
        Stream.map(({ figuresAndUpdatesEnabled }) => figuresAndUpdatesEnabled),
        Stream.changes,
        Stream.switchMap((isOn) =>
          isOn ? live : Stream.succeed({ type: "snapshot" as const, sessions: [] }),
        ),
      );
    }),
  );

  /** One change to a session's pages at a time, and what is stored of it is never half of it. */
  const changing = <A, E>(threadId: ThreadId, change: Effect.Effect<A, E>) =>
    locks.withLock(
      threadId,
      Effect.gen(function* () {
        const before = (yield* rowsOf(threadId)).map(toRow);
        const result = yield* sql
          .withTransaction(change)
          .pipe(
            Effect.mapError((cause) =>
              isUpdateError(cause)
                ? cause
                : failed("Could not change this session's updates.")(cause),
            ),
          );
        if (!sameRows(before, (yield* rowsOf(threadId)).map(toRow))) {
          yield* PubSub.publish(changes, threadId);
        }
        return result;
      }).pipe(Effect.uninterruptible),
    );

  const pageOf = Effect.fn("SessionUpdateService.pageOf")(function* (
    threadId: ThreadId,
    id: SessionUpdateId,
  ) {
    const [row] = yield* sql<PageRow>`
      SELECT ${pageColumns} FROM session_updates WHERE update_id = ${id} AND thread_id = ${threadId}
    `.pipe(Effect.mapError(failed("Could not read the page.")));
    return row ?? (yield* missing());
  });

  const sectionsOf = (row: PageRow) =>
    decodeSections(row.sectionsJson).pipe(
      // A decoding error would quote the page, so it goes no further.
      Effect.mapError(() => failed("The stored page cannot be read by this version.")(undefined)),
    );

  const open: SessionUpdateService["Service"]["open"] = Effect.fn("SessionUpdateService.open")(
    ({ threadId, id, marksSince }) =>
      changing(
        threadId,
        Effect.gen(function* () {
          const row = yield* pageOf(threadId, id);
          const since = Math.min(row.openedRevision, marksSince ?? row.openedRevision);
          yield* sql`
            UPDATE session_updates
            SET opened_revision = revision, unread_revision = ${since}
            WHERE update_id = ${id} AND opened_revision < revision
          `;
          const counts = yield* sql<{ readonly sectionId: string; readonly count: number }>`
            SELECT section_id AS "sectionId", COUNT(*) AS "count" FROM session_update_versions
            WHERE update_id = ${id} GROUP BY section_id
          `;
          const earlier = new Map(counts.map(({ sectionId, count }) => [sectionId, count]));
          const { outline: _outline, ...listed } = toRow({ ...row, openedRevision: since });
          return {
            ...listed,
            title: row.title,
            marksSince: since,
            sections: (yield* sectionsOf(row)).map((section) => ({
              id: section.id,
              heading: section.heading,
              text: section.text,
              mark: markSince(since, section.addedIn, section.changedIn),
              updatedAt: section.updatedAt,
              earlierVersions: earlier.get(section.id) ?? 0,
            })),
          };
        }),
      ),
  );

  const markUnread: SessionUpdateService["Service"]["markUnread"] = Effect.fn(
    "SessionUpdateService.markUnread",
  )(({ threadId, id }) =>
    changing(
      threadId,
      Effect.gen(function* () {
        yield* pageOf(threadId, id);
        yield* sql`
          UPDATE session_updates SET opened_revision = unread_revision
          WHERE update_id = ${id} AND opened_revision = revision
        `;
        return { id };
      }),
    ),
  );

  const setSettled: SessionUpdateService["Service"]["setSettled"] = Effect.fn(
    "SessionUpdateService.setSettled",
  )(({ threadId, id, isSettled, isArchived }) =>
    changing(
      threadId,
      Effect.gen(function* () {
        const row = yield* pageOf(threadId, id);
        const now = DateTime.formatIso(yield* DateTime.now);
        const settledAt = isSettled ? (row.settledAt ?? now) : null;
        const archives = isSettled && (isArchived ?? row.archived === 1);
        if (settledAt === row.settledAt && archives === (row.archived === 1)) return { id };
        yield* sql`
          UPDATE session_updates
          SET settled_at = ${settledAt}, archived_at = ${archives ? now : null}
          WHERE update_id = ${id}
        `;
        return { id };
      }),
    ),
  );

  const move: SessionUpdateService["Service"]["move"] = Effect.fn("SessionUpdateService.move")(
    ({ threadId, id, beforeId }) =>
      changing(
        threadId,
        Effect.gen(function* () {
          if (id === beforeId) return { id };
          yield* pageOf(threadId, id);
          // Settled pages keep their place between the others, for when they are opened again.
          const rows = yield* sql<{ readonly id: SessionUpdateId }>`
            SELECT update_id AS "id" FROM session_updates
            WHERE thread_id = ${threadId} ORDER BY position
          `;
          const others = rows.map((row) => row.id).filter((other) => other !== id);
          const at = beforeId === null ? others.length : others.indexOf(beforeId);
          if (at < 0) return yield* missing();
          yield* Effect.forEach(
            others.toSpliced(at, 0, id),
            (moved, position) =>
              sql`UPDATE session_updates SET position = ${position} WHERE update_id = ${moved}`,
            { discard: true },
          );
          return { id };
        }),
      ),
  );

  const remove: SessionUpdateService["Service"]["delete"] = Effect.fn(
    "SessionUpdateService.delete",
  )(({ threadId, id }) =>
    changing(
      threadId,
      Effect.gen(function* () {
        yield* pageOf(threadId, id);
        yield* sql`DELETE FROM session_update_versions WHERE update_id = ${id}`;
        yield* sql`DELETE FROM session_updates WHERE update_id = ${id}`;
        return { id };
      }),
    ),
  );

  const versions: SessionUpdateService["Service"]["versions"] = Effect.fn(
    "SessionUpdateService.versions",
  )(function* ({ threadId, id, sectionId }) {
    yield* pageOf(threadId, id);
    return {
      versions: yield* sql<SessionUpdateVersion>`
        SELECT heading, text, written_at AS "writtenAt" FROM session_update_versions
        WHERE update_id = ${id} AND section_id = ${sectionId} ORDER BY revision DESC
      `.pipe(Effect.mapError(failed("Could not read the earlier versions."))),
    };
  });

  const sessionOf = Effect.fn("SessionUpdateService.sessionOf")(function* (threadId: ThreadId) {
    const read = (id: ThreadId) =>
      threads.getThreadShell(id).pipe(Effect.mapError(failed("Could not read the session.")));
    const caller = yield* read(threadId);
    if (caller !== null && (isDelegatedAppThread(caller) || caller.lineage.workflowStep === true)) {
      return yield* refused(
        "Only the main session keeps update pages. Put what is new in your result, for the agent that gave you this task.",
      );
    }
    const parentId = caller?.lineage.sideChat === true ? caller.lineage.parentThreadId : null;
    const session = parentId === null ? caller : yield* read(parentId);
    if (session === null || session.deletedAt != null) {
      return yield* refused("The session of this page no longer exists.");
    }
    return session.id;
  });

  const pageNamed = (threadId: ThreadId, name: string) =>
    sql<PageRow>`
      SELECT ${pageColumns} FROM session_updates
      WHERE thread_id = ${threadId} AND name_key = ${keyOf(name)}
    `.pipe(
      Effect.map((rows) => rows[0]),
      Effect.mapError(failed("Could not read the page.")),
    );

  const agentPages = (threadId: ThreadId) =>
    sql<Pick<PageRow, "name" | "title" | "updatedAt" | "settledAt">>`
      SELECT name, title, updated_at AS "updatedAt", settled_at AS "settledAt"
      FROM session_updates WHERE thread_id = ${threadId} ORDER BY name_key
    `.pipe(
      Effect.map((rows) => rows.map(toAgentPage)),
      Effect.mapError(failed("Could not read this session's updates.")),
    );

  const noPageNamed = Effect.fn("SessionUpdateService.noPageNamed")(function* (
    threadId: ThreadId,
    name: string,
    advice = "",
  ) {
    const pages = yield* agentPages(threadId);
    const known = pages.length === 0 ? "" : ` There is: ${quoted(pages.map((page) => page.name))}.`;
    return yield* refused(`There is no page "${name}".${advice}${known}`);
  });

  const storeVersions = (id: SessionUpdateId, replaced: ReadonlyArray<StoredSection>) =>
    Effect.forEach(
      replaced,
      Effect.fnUntraced(function* (section) {
        yield* sql`
          INSERT INTO session_update_versions
            (update_id, section_id, revision, heading, written_at, text)
          VALUES (${id}, ${section.id}, ${section.changedIn}, ${section.heading},
            ${section.updatedAt}, ${section.text})
        `;
        yield* sql`
          DELETE FROM session_update_versions
          WHERE update_id = ${id} AND section_id = ${section.id} AND revision NOT IN (
            SELECT revision FROM session_update_versions
            WHERE update_id = ${id} AND section_id = ${section.id}
            ORDER BY revision DESC LIMIT ${SESSION_UPDATE_VERSIONS_MAX}
          )
        `;
      }),
      { discard: true },
    );

  const create = Effect.fn("SessionUpdateService.create")(function* (
    threadId: ThreadId,
    page: { readonly name: string; readonly title: string },
    sections: ReadonlyArray<StoredSection>,
    now: string,
  ) {
    const [last] = yield* sql<{ readonly count: number; readonly position: number | null }>`
      SELECT COUNT(*) AS "count", MAX(position) AS "position" FROM session_updates
      WHERE thread_id = ${threadId}
    `;
    if (last !== undefined && last.count >= SESSION_UPDATES_MAX) {
      return yield* refused(
        `The session has ${last.count} pages already, which is the limit. Add to one of them.`,
      );
    }
    const id = SessionUpdateId.make(yield* random.uuidV4());
    yield* sql`
      INSERT INTO session_updates
        (update_id, thread_id, name, name_key, title, revision, position, updated_at, sections_json)
      VALUES (${id}, ${threadId}, ${page.name}, ${keyOf(page.name)}, ${page.title}, 1,
        ${(last?.position ?? -1) + 1}, ${now}, ${yield* encodeSections(sections)})
    `;
    return id;
  });

  const write: SessionUpdateService["Service"]["write"] = Effect.fn("SessionUpdateService.write")(
    function* (callerThreadId, input) {
      const name = oneLine(input.page);
      const title = input.title === undefined ? undefined : oneLine(input.title);
      const change = {
        sections: (input.sections ?? []).map(({ heading, text }) => ({
          heading: oneLine(heading),
          text,
        })),
        remove: input.remove ?? [],
        order: input.order,
      };
      yield* checkName(name);
      yield* checkTitle(title);
      yield* checkSections(change.sections);
      const threadId = yield* sessionOf(callerThreadId);
      return yield* changing(
        threadId,
        Effect.gen(function* () {
          // Again under the lock: the session may have been deleted with its pages since.
          yield* sessionOf(threadId);
          const now = DateTime.formatIso(yield* DateTime.now);
          const row = yield* pageNamed(threadId, name);
          if (row === undefined) {
            if (title === undefined || change.sections.length === 0) {
              return yield* noPageNamed(
                threadId,
                name,
                " A new page needs `title` and its `sections`.",
              );
            }
            const sections = yield* applyChange([], change, 1, now);
            return {
              threadId,
              id: yield* create(threadId, { name, title }, sections, now),
              name,
              outcome: "created" as const,
              isReopened: false,
              sections: sections.map(({ heading }) => ({ heading, mark: "new" as const })),
            };
          }
          const before = yield* sectionsOf(row);
          const revision = row.revision + 1;
          const after = yield* applyChange(before, change, revision, now);
          const isUnchanged =
            (title ?? row.title) === row.title &&
            after.length === before.length &&
            after.every((section, index) => section === before[index]);
          const page = { threadId, id: row.id, name: row.name };
          if (isUnchanged) {
            return { ...page, outcome: "unchanged" as const, isReopened: false, sections: [] };
          }
          const kept = new Set(after.map((section) => section.id));
          const changed = new Set(
            after.filter((section) => section.changedIn === revision).map((section) => section.id),
          );
          yield* storeVersions(
            row.id,
            before.filter((section) => changed.has(section.id)),
          );
          yield* Effect.forEach(
            before.filter((section) => !kept.has(section.id)),
            (section) => sql`
              DELETE FROM session_update_versions
              WHERE update_id = ${row.id} AND section_id = ${section.id}
            `,
            { discard: true },
          );
          yield* sql`
            UPDATE session_updates
            SET title = ${title ?? row.title}, revision = ${revision}, settled_at = NULL,
              archived_at = NULL, updated_at = ${now}, sections_json = ${yield* encodeSections(after)}
            WHERE update_id = ${row.id}
          `;
          return {
            ...page,
            outcome: "changed" as const,
            isReopened: row.settledAt !== null,
            sections: after.flatMap((section) => {
              const mark = markSince(row.revision, section.addedIn, section.changedIn);
              return mark === null ? [] : [{ heading: section.heading, mark }];
            }),
          };
        }),
      );
    },
  );

  const list: SessionUpdateService["Service"]["list"] = Effect.fn("SessionUpdateService.list")(
    function* (callerThreadId) {
      return yield* agentPages(yield* sessionOf(callerThreadId));
    },
  );

  const read: SessionUpdateService["Service"]["read"] = Effect.fn("SessionUpdateService.read")(
    function* (callerThreadId, name) {
      const threadId = yield* sessionOf(callerThreadId);
      const row = yield* pageNamed(threadId, name);
      if (row === undefined) return yield* noPageNamed(threadId, oneLine(name));
      return {
        ...toAgentPage(row),
        threadId,
        id: row.id,
        sections: (yield* sectionsOf(row)).map(({ heading, text }) => ({ heading, text })),
      };
    },
  );

  const deleteForThread: SessionUpdateService["Service"]["deleteForThread"] = Effect.fn(
    "SessionUpdateService.deleteForThread",
  )(function* (threadId) {
    yield* changing(
      threadId,
      Effect.gen(function* () {
        yield* sql`
          DELETE FROM session_update_versions WHERE update_id IN (
            SELECT update_id FROM session_updates WHERE thread_id = ${threadId}
          )
        `;
        yield* sql`DELETE FROM session_updates WHERE thread_id = ${threadId}`;
      }),
    );
  });

  // An older version deletes a session without knowing its pages.
  yield* forkParked(
    Effect.gen(function* () {
      const rows = yield* sql<{ readonly threadId: ThreadId }>`
        SELECT DISTINCT thread_id AS "threadId" FROM session_updates
      `;
      for (const { threadId } of rows) {
        const shell = yield* threads.getThreadShell(threadId);
        if (shell === null || shell.deletedAt != null) yield* deleteForThread(threadId);
      }
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not remove the updates of deleted sessions.", { cause }),
      ),
    ),
  );

  return SessionUpdateService.of({
    subscribe,
    open,
    markUnread,
    setSettled,
    move,
    delete: remove,
    versions,
    write,
    list,
    read,
    deleteForThread,
  });
});

export const layer = Layer.effect(SessionUpdateService, make);
