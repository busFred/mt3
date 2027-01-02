/** What `bd` lists, as a Status page needs it. */
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BeadsBookId } from "@t3tools/contracts/beads";
import type { BeadsWorkEntry, BeadsWorkProof } from "@t3tools/contracts/beadsWork";
import * as Schema from "effect/Schema";

/** One call for the whole book; `--brief` leaves the long texts out. */
export const LIST_WORK = ["list", "--all", "--brief", "--limit", "0"] as const;
const MAX_TEXT = 300;

const ListedEntry = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  status: Schema.String,
  created_at: Schema.String,
  created_by: Schema.optional(Schema.String),
  assignee: Schema.optional(Schema.String),
  started_at: Schema.optional(Schema.String),
  closed_at: Schema.optional(Schema.String),
  close_reason: Schema.optional(Schema.String),
  dependencies: Schema.optional(
    Schema.Array(Schema.Struct({ depends_on_id: Schema.String, type: Schema.String })),
  ),
});
type ListedEntry = typeof ListedEntry.Type;
export const ListedWork = Schema.Array(ListedEntry);

/** `deferred` and `pinned` are left out: somebody put those aside on purpose. */
const STATUS: Readonly<Record<string, BeadsWorkEntry["status"]>> = {
  open: "open",
  blocked: "open",
  in_progress: "claimed",
  hooked: "claimed",
  closed: "closed",
};

const PULL_REQUEST =
  /https?:\/\/[^\s<>()"']+?\/(?:pull|pulls|pull-requests|merge_requests|pullrequest)\/(\d+)/;
/** With a digit and a letter, or a word such as "defaced" and a date would be one. */
const COMMIT = /\b(?=[0-9a-f]*\d)(?=\d*[a-f])[0-9a-f]{7,40}\b/;

/** What the reason for closing names. */
function proofIn(reason: string): BeadsWorkProof | null {
  const pullRequest = PULL_REQUEST.exec(reason);
  if (pullRequest) return { label: `#${pullRequest[1]}`, url: pullRequest[0] };
  const commit = COMMIT.exec(reason.replaceAll(/https?:\/\/\S+/g, " "));
  return commit ? { label: commit[0].slice(0, 10), url: null } : null;
}

export const shortened = (text: string) =>
  text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text;

/** What of a book belongs to these sessions. */
export function workOf(
  bookId: BeadsBookId,
  entries: ReadonlyArray<ListedEntry>,
  writers: ReadonlySet<string>,
  /** The book is the one of the group whose page it is. */
  isWhole: boolean,
): ReadonlyArray<BeadsWorkEntry> {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const session = (name: string | undefined) =>
    name !== undefined && writers.has(name) ? ThreadId.make(name) : null;
  const lastClosed = new Map<ThreadId, BeadsWorkEntry>();
  const work: BeadsWorkEntry[] = [];
  for (const entry of entries) {
    const status = STATUS[entry.status];
    if (status === undefined) continue;
    const madeBy = session(entry.created_by);
    const takenBy = session(entry.assignee);
    const found: BeadsWorkEntry = {
      bookId,
      id: entry.id,
      title: shortened(entry.title),
      status,
      madeBy,
      takenBy,
      claimedAs: status === "claimed" ? shortened(entry.assignee ?? "") || null : null,
      since:
        (status === "closed"
          ? entry.closed_at
          : status === "claimed"
            ? entry.started_at
            : undefined) ?? entry.created_at,
      waitsFor:
        status === "closed"
          ? []
          : (entry.dependencies ?? []).flatMap(({ depends_on_id, type }) => {
              const blocker = type === "blocks" ? byId.get(depends_on_id) : undefined;
              return blocker === undefined || blocker.status === "closed"
                ? []
                : [{ id: blocker.id, title: shortened(blocker.title) }];
            }),
      proof: status === "closed" ? proofIn(entry.close_reason ?? "") : null,
    };
    if (status === "closed") {
      const last = takenBy === null ? undefined : lastClosed.get(takenBy);
      if (takenBy !== null && (last === undefined || last.since < found.since)) {
        lastClosed.set(takenBy, found);
      }
    } else if (isWhole || madeBy !== null || takenBy !== null) {
      work.push(found);
    }
  }
  return [...work, ...lastClosed.values()];
}
