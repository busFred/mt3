/**
 * Puts the notes of two machines together, from what both had last. `bd` lets the newer side win
 * without a word, and its `--strategy` also drops changes that nobody disputes. So what should come
 * out is worked out here, and `bd` is held to it.
 */
import type { BeadsConflict } from "@t3tools/contracts/beads";
import { canonicalizeJson, canonicalJsonDigest } from "@t3tools/contracts/canonicalDigest";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const Line = Schema.Union([
  Schema.Struct({ _type: Schema.Literal("memory"), key: Schema.String, value: Schema.String }),
  Schema.StructWithRest(Schema.Struct({ _type: Schema.Literal("issue"), id: Schema.String }), [
    Schema.Record(Schema.String, Schema.Json),
  ]),
]);
const decodeLine = Schema.decodeSync(Schema.fromJsonString(Line));

/** One fact of an entry by its name: a column, or one label, link or comment. */
type Entry = ReadonlyMap<string, Schema.Json>;
export interface Notes {
  readonly entries: ReadonlyMap<string, Entry>;
  readonly facts: ReadonlyMap<string, string>;
}

const LABEL = "label ";
const LINK = "link ";
const COMMENT = "comment ";

/** Counted or noted by each machine for itself. */
const NOT_NOTES = new Set([
  "_type",
  "dependency_count",
  "dependent_count",
  "comment_count",
  "is_blocked",
  "arrival_seq",
  "lease_expires_at",
  "heartbeat_at",
  "lease_granted_node",
]);
/** Follow from the others. Where both sides have one, the later counts, and nobody is asked. */
const TIMES = new Set(["updated_at", "created_at", "started_at"]);
/** `bd` writes these together, so they come from one side. */
const CLOSING = ["status", "close_reason", "closed_at", "closed_by_session"] as const;
const CLOSING_TIMES: ReadonlySet<string> = new Set(["closed_at", "closed_by_session"]);

type JsonObject = { readonly [key: string]: Schema.Json };
const isObject = (value: Schema.Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const listOf = (value: Schema.Json | undefined): ReadonlyArray<Schema.Json> =>
  Array.isArray(value) ? value : [];
const textOf = (value: Schema.Json | undefined) =>
  value === undefined ? "" : typeof value === "string" ? value : canonicalizeJson(value);

function entryOf(line: JsonObject): Entry {
  const entry = new Map<string, Schema.Json>();
  for (const [name, value] of Object.entries(line)) {
    if (name === "labels") {
      for (const label of listOf(value)) entry.set(`${LABEL}${textOf(label)}`, true);
    } else if (name === "dependencies") {
      for (const link of listOf(value)) {
        if (isObject(link)) entry.set(`${LINK}${textOf(link.depends_on_id)}`, link);
      }
    } else if (name === "comments") {
      for (const comment of listOf(value)) {
        if (isObject(comment)) entry.set(`${COMMENT}${textOf(comment.id)}`, comment);
      }
    } else if (!NOT_NOTES.has(name)) entry.set(name, value);
  }
  return entry;
}

/** Reads `bd export --all`. */
export function readNotes(jsonl: string): Notes {
  const entries = new Map<string, Entry>();
  const facts = new Map<string, string>();
  for (const text of jsonl.split("\n")) {
    if (text.trim() === "") continue;
    const line = decodeLine(text);
    if (line._type === "memory") facts.set(line.key, line.value);
    // One that bd keeps on this machine only.
    else if (line.ephemeral !== true) entries.set(line.id, entryOf(line));
  }
  return { entries, facts };
}

const named = (entry: Entry, start: string) =>
  [...entry].filter(([name]) => name.startsWith(start)).map(([name, value]) => ({ name, value }));

const entryLine = (entry: Entry) =>
  JSON.stringify({
    _type: "issue",
    ...Object.fromEntries([...entry].filter(([name]) => !name.includes(" "))),
    labels: named(entry, LABEL).map(({ name }) => name.slice(LABEL.length)),
    dependencies: named(entry, LINK).map(({ value }) => value),
    comments: named(entry, COMMENT).map(({ value }) => value),
  });

/** What counts of a fact when two are compared. */
function essence(name: string, value: Schema.Json | undefined): string | null {
  if (value === undefined) return null;
  if (isObject(value) && name.startsWith(LINK)) return textOf(value.type);
  if (isObject(value) && name.startsWith(COMMENT)) return textOf(value.text);
  return canonicalizeJson(value);
}
const isSame = (name: string, left: Entry | undefined, right: Entry | undefined) =>
  essence(name, left?.get(name)) === essence(name, right?.get(name));

const isTime = (name: string) => TIMES.has(name) || CLOSING_TIMES.has(name);
const namesOf = (...entries: ReadonlyArray<Entry | undefined>) =>
  new Set(entries.flatMap((entry) => [...(entry?.keys() ?? [])]));

/** Whether `entry` says anything else than before, other than when. */
const isChanged = (base: Entry, entry: Entry) =>
  [...namesOf(base, entry)].some((name) => !isTime(name) && !isSame(name, base, entry));

const later = (left: Schema.Json | undefined, right: Schema.Json | undefined) =>
  Date.parse(textOf(left)) > Date.parse(textOf(right)) ? left : (right ?? left);

type Side = "here" | "there";
interface Merged {
  readonly entry: Entry;
  /** What both changed to something else. */
  readonly disputed: ReadonlyArray<string>;
}

function mergeEntry(
  base: Entry | undefined,
  here: Entry,
  there: Entry,
  use: Side | undefined,
): Merged {
  const entry = new Map<string, Schema.Json>();
  const disputed: Array<string> = [];
  const chosen = use === "here" ? here : there;
  const put = (name: string, from: Entry) => {
    const value = from.get(name);
    if (value !== undefined) entry.set(name, value);
  };
  /** The side to take one or more facts from. */
  const pick = (names: ReadonlyArray<string>) => {
    const same = (left: Entry | undefined, right: Entry | undefined) =>
      names.every((name) => isTime(name) || isSame(name, left, right));
    if (same(here, there) || same(here, base)) return there;
    if (same(there, base)) return here;
    disputed.push(...names.filter((name) => !isTime(name) && !isSame(name, here, there)));
    return chosen;
  };
  for (const name of namesOf(here, there)) {
    if (name === CLOSING[0]) {
      const from = pick(CLOSING);
      for (const one of CLOSING) put(one, from);
    } else if (TIMES.has(name)) {
      const value =
        name === "created_at" ? there.get(name) : later(here.get(name), there.get(name));
      if (value !== undefined) entry.set(name, value);
    } else if (!CLOSING.some((one) => one === name)) put(name, pick([name]));
  }
  return { entry, disputed };
}

const FIELD_NAMES: Readonly<Record<string, string>> = {
  title: "Title",
  description: "Description",
  design: "Design",
  acceptance_criteria: "Done when",
  notes: "Notes",
  status: "Status",
  close_reason: "Closed because",
  assignee: "Taken by",
  priority: "Priority",
  issue_type: "Type",
  parent: "Part of",
};
const fieldName = (name: string) =>
  name.startsWith(LABEL)
    ? `Label ${name.slice(LABEL.length)}`
    : name.startsWith(LINK)
      ? `Link to ${name.slice(LINK.length)}`
      : name.startsWith(COMMENT)
        ? "Comment"
        : (FIELD_NAMES[name] ?? name.replaceAll("_", " "));

function wordsOf(entry: Entry, names: Iterable<string>): string {
  return [...names]
    .filter((name) => !isTime(name))
    .map((name) => {
      const value = entry.get(name);
      const said = name.startsWith(LABEL)
        ? value === undefined
          ? "removed"
          : "added"
        : (essence(name, value) ?? "");
      const plain = typeof value === "string" ? value : said;
      return `${fieldName(name)}: ${plain === "" ? "none" : plain}`;
    })
    .join("\n");
}

const LONG_TEXTS = ["title", "description", "design", "acceptance_criteria", "notes"];
const wholeText = (entry: Entry) =>
  wordsOf(entry, [
    ...LONG_TEXTS.filter((name) => textOf(entry.get(name)) !== ""),
    ...named(entry, COMMENT).map(({ name }) => name),
  ]);

export interface Answer {
  readonly kind: BeadsConflict["kind"];
  readonly id: string;
  readonly use: Side;
  readonly mark: string;
}

export interface MergePlan {
  /** Nothing is put together while there are any. */
  readonly open: ReadonlyArray<BeadsConflict>;
  readonly notes: Notes;
}

const dispute = (
  found: Pick<BeadsConflict, "kind" | "id" | "title">,
  here: BeadsConflict["here"],
  there: BeadsConflict["there"],
): BeadsConflict => ({
  ...found,
  here,
  there,
  mark: canonicalJsonDigest([found.kind, found.id, here.text, there.text]),
});
const sideOf = (entry: Entry | undefined, text: string | null): BeadsConflict["here"] => {
  const at = DateTime.make(textOf(entry?.get("updated_at")));
  return { by: "", at: Option.getOrNull(Option.map(at, DateTime.formatIso)), text };
};

/** Entries that a side linked to `id` since `base`. */
const newlyLinked = (id: string, base: Notes, side: Notes) =>
  [...side.entries].flatMap(([from, entry]) =>
    entry.has(`${LINK}${id}`) && !base.entries.get(from)?.has(`${LINK}${id}`) ? [from] : [],
  );

/**
 * `base` is null when nobody knows what both had; then whatever differs is asked. With `keepBoth` nobody
 * is: the text from there stays where it is, and the one from here is put beside it.
 */
export function mergeNotes(input: {
  readonly base: Notes | null;
  readonly here: Notes;
  readonly there: Notes;
  readonly answers: ReadonlyArray<Answer> | "keepBoth";
  readonly prefix: string;
  readonly now: string;
}): MergePlan {
  const { here, there, answers, prefix, now } = input;
  const base = input.base ?? {
    entries: new Map<string, Entry>(),
    facts: new Map<string, string>(),
  };
  const open: Array<BeadsConflict> = [];
  const entries = new Map<string, Entry>();
  const facts = new Map<string, string>();
  const unused: Array<{ readonly found: BeadsConflict; readonly text: string }> = [];

  /** The user's choice, or undefined when they have to be asked. */
  const settle = (found: BeadsConflict): Side | undefined => {
    const use =
      answers !== "keepBoth"
        ? answers.find(({ mark }) => mark === found.mark)?.use
        : // What one side deleted and the other changed is still wanted.
          found.there.text === null
          ? "here"
          : "there";
    if (use === undefined) open.push(found);
    else {
      const { text } = found[use === "here" ? "there" : "here"];
      if (text !== null) unused.push({ found, text });
    }
    return use;
  };

  for (const id of new Set([...here.entries.keys(), ...there.entries.keys()])) {
    const before = base.entries.get(id);
    const ours = here.entries.get(id);
    const theirs = there.entries.get(id);
    if (ours !== undefined && theirs !== undefined) {
      const first = mergeEntry(before, ours, theirs, undefined);
      if (first.disputed.length === 0) {
        entries.set(id, first.entry);
        continue;
      }
      const use = settle(
        dispute(
          { kind: "entry", id, title: textOf(theirs.get("title")) },
          sideOf(ours, wordsOf(ours, first.disputed)),
          sideOf(theirs, wordsOf(theirs, first.disputed)),
        ),
      );
      entries.set(id, mergeEntry(before, ours, theirs, use).entry);
      continue;
    }
    const left = (ours ?? theirs)!;
    // New on one side.
    if (before === undefined) {
      entries.set(id, left);
      continue;
    }
    const links = newlyLinked(id, base, ours === undefined ? there : here);
    if (!isChanged(before, left) && links.length === 0) continue;
    const text = [
      wordsOf(
        left,
        [...namesOf(before, left)].filter((name) => !isSame(name, before, left)),
      ),
      ...links.map((from) => `Linked from ${from}`),
    ]
      .filter((line) => line !== "")
      .join("\n");
    const kept = sideOf(left, text);
    const gone = sideOf(undefined, null);
    const use = settle(
      dispute(
        { kind: "entry", id, title: textOf(left.get("title")) },
        ours === undefined ? gone : kept,
        ours === undefined ? kept : gone,
      ),
    );
    if ((use === "here" ? ours : theirs) !== undefined) entries.set(id, left);
    // The whole entry would go, not only what was changed last.
    else if (use !== undefined)
      unused[unused.length - 1] = { ...unused.at(-1)!, text: wholeText(left) };
  }

  for (const key of new Set([...here.facts.keys(), ...there.facts.keys()])) {
    const before = base.facts.get(key);
    const ours = here.facts.get(key);
    const theirs = there.facts.get(key);
    const use =
      ours === theirs || ours === before
        ? "there"
        : theirs === before
          ? "here"
          : settle(
              dispute(
                { kind: "fact", id: key, title: key },
                sideOf(undefined, ours ?? null),
                sideOf(undefined, theirs ?? null),
              ),
            );
    const value = use === "here" ? ours : theirs;
    if (value !== undefined) facts.set(key, value);
  }

  for (const { found, text } of unused) {
    if (answers === "keepBoth" && found.kind === "fact") {
      facts.set(freeName(facts, found.id, text), text);
    } else keepUnused(entries, found, text, { prefix, now });
  }
  return { open, notes: withoutDeadLinks({ entries, facts }, [base, here, there]) };
}

/** Made of the text, so a third machine's finds its own place, and the same one is there only once. */
function freeName(facts: ReadonlyMap<string, string>, key: string, text: string) {
  const mark = canonicalJsonDigest(text);
  const names = [8, mark.length].map(
    (length) => `${key}-from-another-machine-${mark.slice(0, length)}`,
  );
  return names.find((name) => (facts.get(name) ?? text) === text) ?? names[1]!;
}

/**
 * The text that was not chosen stays to be read: as a comment, or as a finished entry when there is
 * nothing to comment on.
 */
function keepUnused(
  entries: Map<string, Entry>,
  { kind, id, title, mark }: BeadsConflict,
  text: string,
  { prefix, now }: { readonly prefix: string; readonly now: string },
) {
  const said = `Two machines changed this at the same time. This was not chosen:\n${text}`;
  const own = kind === "entry" ? entries.get(id) : undefined;
  if (own !== undefined) {
    const comment = `${mark.slice(0, 8)}-${mark.slice(8, 12)}-4${mark.slice(13)}-8000-000000000000`;
    entries.set(
      id,
      new Map(own).set(`${COMMENT}${comment}`, {
        id: comment,
        issue_id: id,
        author: "mt3",
        text: said,
        created_at: now,
      }),
    );
    return;
  }
  const kept = `${prefix}-kept${mark.slice(0, 8)}`;
  entries.set(
    kept,
    new Map<string, Schema.Json>([
      ["id", kept],
      ["title", `Not chosen: ${title}`.slice(0, 200)],
      ["description", said],
      ["status", "closed"],
      ["close_reason", "Kept to read"],
      ["closed_at", now],
      ["priority", 4],
      ["issue_type", "task"],
      ["created_at", now],
      ["created_by", "mt3"],
      ["updated_at", now],
    ]),
  );
}

/** `bd` drops a link to an entry that is deleted. One to another list stays. */
function withoutDeadLinks(notes: Notes, known: ReadonlyArray<Notes>): Notes {
  const isGone = (id: string) =>
    !notes.entries.has(id) && known.some(({ entries }) => entries.has(id));
  return {
    facts: notes.facts,
    entries: new Map(
      [...notes.entries].map(([id, entry]) => [
        id,
        new Map(
          [...entry].filter(([name]) => !name.startsWith(LINK) || !isGone(name.slice(LINK.length))),
        ),
      ]),
    ),
  };
}

export interface Repairs {
  readonly deleteEntries: ReadonlyArray<string>;
  readonly forgetFacts: ReadonlyArray<string>;
  /** Labels and links that an import would leave. */
  readonly removeLabels: ReadonlyArray<readonly [id: string, label: string]>;
  readonly removeLinks: ReadonlyArray<readonly [id: string, target: string]>;
  /** Lines for `bd import --allow-stale`. */
  readonly lines: ReadonlyArray<string>;
}

/**
 * What makes `is` say what it should. Null when it does. With `now`, each changed entry was changed then,
 * and `bd` takes it only if nobody wrote to it since.
 */
export function repairsOf(is: Notes, should: Notes, now?: DateTime.Utc): Repairs | null {
  const wrong = [...should.entries].filter(([id, entry]) => {
    const now = is.entries.get(id);
    return now === undefined || isChanged(now, entry);
  });
  const stamped = ([id, entry]: readonly [string, Entry]) => {
    const before = DateTime.make(textOf(is.entries.get(id)?.get("updated_at")));
    if (now === undefined || Option.isNone(before)) return entry;
    // The clock of the machine that wrote it last may be ahead.
    const at = DateTime.isGreaterThan(before.value, now)
      ? DateTime.add(before.value, { seconds: 1 })
      : now;
    return new Map(entry).set("updated_at", DateTime.formatIso(at));
  };
  const extras = (start: string) =>
    wrong.flatMap(([id, entry]) =>
      named(is.entries.get(id) ?? new Map(), start)
        .filter(({ name }) => !entry.has(name))
        .map(({ name }) => [id, name.slice(start.length)] as const),
    );
  const repairs: Repairs = {
    deleteEntries: [...is.entries.keys()].filter((id) => !should.entries.has(id)),
    forgetFacts: [...is.facts.keys()].filter((key) => !should.facts.has(key)),
    removeLabels: extras(LABEL),
    removeLinks: extras(LINK),
    lines: [
      ...wrong.map((one) => entryLine(stamped(one))),
      ...[...should.facts]
        .filter(([key, value]) => is.facts.get(key) !== value)
        .map(([key, value]) => JSON.stringify({ _type: "memory", key, value })),
    ],
  };
  return Object.values(repairs).every((list) => list.length === 0) ? null : repairs;
}
