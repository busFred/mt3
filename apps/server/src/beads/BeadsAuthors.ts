/**
 * Which session wrote a note. bd names the writer of an entry: `BEADS_ACTOR`, which mt3 sets to the
 * session's id. Notes from before have a name, which counts only where one single session fits. Of a
 * saved fact bd names nobody, so the session that ran `bd remember` is looked for. Nothing is guessed:
 * a note with no clear writer has none.
 */
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { BeadsError, type BeadsOwner } from "@t3tools/contracts/beads";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

export interface Author {
  readonly projectId: ProjectId;
  /** The session's name now. */
  readonly session: string;
}

export interface Authors {
  /** By what stands in the notes, an id or a name. */
  readonly writers: ReadonlyMap<string, Author>;
  /** By the fact's key. */
  readonly facts: ReadonlyMap<string, Author>;
}

export class BeadsAuthors extends Context.Service<
  BeadsAuthors,
  {
    readonly find: (input: {
      readonly owner: BeadsOwner;
      readonly writers: ReadonlySet<string>;
      readonly facts: ReadonlyMap<string, string>;
    }) => Effect.Effect<Authors, BeadsError>;
  }
>()("t3/beads/BeadsAuthors") {}

interface Session {
  readonly threadId: string;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly parentId: string | null;
  readonly groupId: string | null;
}

/** Without what a shell, JSON or bd's own shortening adds. */
const plain = (text: string) => text.replace(/\\n|["'\\\s]+/g, " ");

/** What `bd remember` prints, with and without `--json`, or how it was called; with the fact itself. */
function saysItWrote(key: string, value: string): (text: string) => boolean {
  const name = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `\\b(?:Remembered|Updated) \\[${name}\\]|"key":\\s*"${name}"|--key[= ]["']?${name}(?=["'\\s]|$)`,
  );
  const beginning = plain(value).trim().slice(0, 60).trim();
  return (text) => pattern.test(text) && plain(text).includes(beginning);
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const find: BeadsAuthors["Service"]["find"] = Effect.fn("BeadsAuthors.find")(
    function* ({ owner, writers, facts }) {
      if (writers.size === 0 && facts.size === 0) return { writers: new Map(), facts: new Map() };
      // Deleted sessions too: what they wrote is still there.
      const sessions = new Map(
        (yield* sql<Session>`
          SELECT thread_id AS "threadId", project_id AS "projectId", title,
            json_extract(payload_json, '$.lineage.parentThreadId') AS "parentId",
            json_extract(payload_json, '$.group.id') AS "groupId"
          FROM orchestration_v2_projection_threads
        `).map((session) => [session.threadId, session] as const),
      );
      const titles = new Map<string, Set<string>>();
      const members = new Set<string>();
      for (const session of sessions.values()) {
        titles.set(session.threadId, new Set([session.title]));
        if (owner.kind === "group" && session.groupId === owner.id) members.add(session.threadId);
      }
      // One session at a time, so that the events of thousands of them hold nothing up.
      for (const threadId of sessions.keys()) {
        const before = yield* sql<{
          readonly title: string | null;
          readonly groupId: string | null;
        }>`
          SELECT DISTINCT json_extract(payload_json, '$.title') AS title,
            json_extract(payload_json, '$.group.id') AS "groupId"
          FROM orchestration_events
          WHERE aggregate_kind = 'thread' AND stream_id = ${threadId}
            AND event_type IN ('thread.created', 'thread.metadata-updated', 'thread.tags-updated')
        `;
        for (const { title, groupId } of before) {
          if (title !== null) titles.get(threadId)?.add(title);
          if (owner.kind === "group" && groupId === owner.id) members.add(threadId);
        }
      }
      // What a session started writes to the book of that session.
      const isMember = ({ threadId }: Session) => {
        if (owner.kind !== "group") return true;
        const seen = new Set<string>();
        for (let next: string | null = threadId; next !== null && !seen.has(next);) {
          if (members.has(next)) return true;
          seen.add(next);
          next = sessions.get(next)?.parentId ?? null;
        }
        return false;
      };
      const possible = [...sessions.values()].filter(isMember);

      const byWriter = new Map<string, Author>();
      for (const writer of writers) {
        const byId = sessions.get(writer);
        const [one, another] =
          byId === undefined
            ? possible.filter(({ threadId }) => titles.get(threadId)?.has(writer))
            : [byId];
        if (one === undefined || another !== undefined) continue;
        byWriter.set(writer, { projectId: one.projectId, session: one.title });
      }

      const byFact = new Map<string, Author & { readonly at: string }>();
      if (facts.size > 0) {
        const writes = [...facts].map(([key, value]) => [key, saysItWrote(key, value)] as const);
        for (const { threadId, projectId, title } of possible) {
          const commands = yield* sql<{ readonly text: string; readonly at: string }>`
            SELECT coalesce(json_extract(payload_json, '$.input'), '') || char(10)
                || coalesce(json_extract(payload_json, '$.output'), '') AS text,
              updated_at AS at
            FROM orchestration_v2_projection_turn_items
            WHERE thread_id = ${threadId} AND type = 'command_execution'
              AND instr(json_extract(payload_json, '$.input'), 'remember') > 0
          `;
          for (const { text, at } of commands) {
            for (const [key, isIt] of writes) {
              // The last one wrote what stands there now.
              if ((byFact.get(key)?.at ?? "") <= at && isIt(text)) {
                byFact.set(key, { projectId, session: title, at });
              }
            }
          }
        }
      }
      return { writers: byWriter, facts: byFact };
    },
    Effect.catch((cause) =>
      Effect.logWarning("The writers of notes were not found", { cause }).pipe(
        Effect.andThen(
          new BeadsError({
            failure: "failed",
            message: "The sessions of this machine could not be read.",
          }),
        ),
      ),
    ),
  );
  return BeadsAuthors.of({ find });
});

export const layer = Layer.effect(BeadsAuthors, make);
