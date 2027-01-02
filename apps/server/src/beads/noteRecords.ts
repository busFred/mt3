/** Notes as `bd export --all` writes them: comparing two lists, and handing entries to another one. */
import { canonicalizeJson } from "@t3tools/contracts/canonicalDigest";
import { notesName } from "@t3tools/shared/beadsBooks";
import { pinToken } from "@t3tools/shared/workspaces";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const Dependency = Schema.StructWithRest(
  Schema.Struct({
    issue_id: Schema.String,
    depends_on_id: Schema.String,
    type: Schema.optionalKey(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Json)],
);
const Comment = Schema.Record(Schema.String, Schema.Json);

/** Every field bd has, also those of a later version: what is not known here is compared and kept too. */
const Entry = Schema.StructWithRest(
  Schema.Struct({
    _type: Schema.Literal("issue"),
    id: Schema.String,
    title: Schema.String,
    status: Schema.optionalKey(Schema.String),
    issue_type: Schema.optionalKey(Schema.String),
    created_by: Schema.optionalKey(Schema.String),
    created_at: Schema.optionalKey(Schema.String),
    updated_at: Schema.optionalKey(Schema.String),
    ephemeral: Schema.optionalKey(Schema.Boolean),
    notes: Schema.optionalKey(Schema.String),
    metadata: Schema.optionalKey(Schema.Json),
    dependencies: Schema.optionalKey(Schema.Array(Dependency)),
    comments: Schema.optionalKey(Schema.Array(Comment)),
    labels: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  [Schema.Record(Schema.String, Schema.Json)],
);
export type Entry = typeof Entry.Type;
type Dependency = typeof Dependency.Type;
const Fact = Schema.Struct({
  _type: Schema.Literal("memory"),
  key: Schema.String,
  value: Schema.String,
});
export type Fact = typeof Fact.Type;

const decodeLine = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Union([Entry, Fact])));

export interface Records {
  readonly entries: ReadonlyMap<string, Entry>;
  readonly facts: ReadonlyMap<string, string>;
}

/** Fails on a line it cannot read: a note that is passed over would be lost without a word. */
export const readRecords = Effect.fn("beads.readRecords")(function* (text: string) {
  const entries = new Map<string, Entry>();
  const facts = new Map<string, string>();
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    const record = yield* decodeLine(line);
    if (record._type === "issue") entries.set(record.id, record);
    else facts.set(record.key, record.value);
  }
  return { entries, facts } satisfies Records;
});

export const isFinished = ({ status }: Entry) => status === "closed" || status === "tombstone";

const inAnyOrder = (values: ReadonlyArray<unknown> | undefined) =>
  (values ?? []).map((value) => canonicalizeJson(value)).sort();
/** bd gives labels, comments and links in no order that holds. */
const comparable = ({ labels, comments, dependencies, ...entry }: Entry) =>
  canonicalizeJson({
    ...entry,
    labels: inAnyOrder(labels),
    comments: inAnyOrder(comments),
    dependencies: inAnyOrder(dependencies),
  });

/** The name of the first note that is not the same in both, or null. */
export function firstDifference(left: Records, right: Records): string | null {
  for (const id of new Set([...left.entries.keys(), ...right.entries.keys()])) {
    const [one, other] = [left.entries.get(id), right.entries.get(id)];
    if (!one || !other || comparable(one) !== comparable(other)) return id;
  }
  for (const key of new Set([...left.facts.keys(), ...right.facts.keys()])) {
    if (left.facts.get(key) !== right.facts.get(key)) return key;
  }
  return null;
}

const jsonObject = (value: Schema.Json | undefined): Readonly<Record<string, Schema.Json>> => {
  const read = typeof value === "string" ? parseObject(value) : value;
  return typeof read === "object" && read !== null && !Array.isArray(read)
    ? (read as Readonly<Record<string, Schema.Json>>)
    : {};
};
const decodeObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);
const parseObject = (text: string) => {
  const read = decodeObject(text);
  return read._tag === "Some" ? read.value : {};
};

/** Says in an entry that was given where it comes from, so giving it again finds it. */
const ORIGIN = "mt3_given_from";
const originOf = (from: HandOver["from"], id: string) => `${from.bookId}/${id}`;

export interface HandOver {
  readonly from: { readonly bookId: string; readonly name: string };
  readonly all: Records;
  /** The entries and facts that go to this list. */
  readonly entries: ReadonlySet<string>;
  readonly facts: ReadonlySet<string>;
  readonly to: {
    readonly prefix: string;
    readonly statuses: ReadonlySet<string>;
    readonly types: ReadonlySet<string>;
    readonly records: Records;
  };
  /** Where an entry that does not go to this list is from now on, in words. */
  readonly whereIs: (id: string) => string;
}

/** The same each time, so an entry that was given before a stop is found instead of made twice. */
export function givenId(
  bookId: string,
  prefix: string,
  entry: Entry,
  goes: (id: string) => boolean,
) {
  const token = (id: string) => pinToken(`${bookId}/${id}`).slice(-8);
  const [, root, child] = /^(.*?)(\.[\d.]+)?$/s.exec(entry.id) ?? [];
  const kind = entry.ephemeral === true ? "wisp-" : "";
  // bd reads `x.1` as a child of `x`, which has to be there then.
  return root !== undefined && child !== undefined && goes(root)
    ? `${prefix}-${kind}${token(root)}${child}`
    : `${prefix}-${kind}${token(entry.id)}`;
}

/** What another list gets. */
export interface Sent {
  readonly entries: ReadonlyArray<Entry>;
  readonly facts: ReadonlyMap<string, string>;
}

/** The entries as the other list gets them, and each fact's key there. */
export function handOver({ from, all, entries, facts, to, whereIs }: HandOver): Sent {
  const goes = (id: string) => entries.has(id);
  const newId = (id: string) => givenId(from.bookId, to.prefix, all.entries.get(id)!, goes);
  const given = [...entries].flatMap((id): Array<Entry> => {
    const entry = all.entries.get(id);
    if (entry === undefined) return [];
    const said = [`From the notes of ${from.name}, there called ${id}.`];
    const { status, issue_type: type } = entry;
    if (status !== undefined && !to.statuses.has(status)) said.push(`Its status was ${status}.`);
    if (type !== undefined && !to.types.has(type)) said.push(`Its type was ${type}.`);
    const links = entry.dependencies ?? [];
    for (const link of links) {
      const other = all.entries.get(link.depends_on_id);
      if (other === undefined || goes(other.id)) continue;
      const how = link.type === "blocks" ? "Waits for" : `Linked (${link.type ?? "related"}) to`;
      said.push(`${how} ${other.id}, ${other.title}: ${whereIs(other.id)}.`);
    }
    return [
      {
        ...entry,
        id: newId(id),
        ...(status !== undefined && !to.statuses.has(status) ? { status: "open" } : {}),
        ...(type !== undefined && !to.types.has(type) ? { issue_type: "task" } : {}),
        notes: [entry.notes, said.join("\n")].filter(Boolean).join("\n\n"),
        metadata: { ...jsonObject(entry.metadata), [ORIGIN]: originOf(from, id) },
        dependencies: links.flatMap((link): Array<Dependency> =>
          goes(link.depends_on_id)
            ? [{ ...link, issue_id: newId(id), depends_on_id: newId(link.depends_on_id) }]
            : // Such as `external:`, which no list holds itself.
              all.entries.has(link.depends_on_id)
              ? []
              : [{ ...link, issue_id: newId(id) }],
        ),
        comments: (entry.comments ?? []).map((comment) => ({ ...comment, issue_id: newId(id) })),
      },
    ];
  });
  const givenFacts = new Map<string, string>();
  for (const key of facts) {
    const value = all.facts.get(key);
    if (value === undefined) continue;
    const isFree = (name: string) => {
      const there = givenFacts.get(name) ?? to.records.facts.get(name);
      return there === undefined || there === value;
    };
    const other = `${key}-from-${notesName(from.name) ?? from.bookId}`;
    // A project's own fact of the same name says something else and stays.
    const name = [key, other].find(isFree) ?? `${other}-${pinToken(value).slice(-8)}`;
    givenFacts.set(name, value);
  }
  return { entries: given, facts: givenFacts };
}

/** One line for each, as `bd import` reads them. */
export const importText = ({ entries, facts }: Sent) =>
  [
    ...entries.map((entry) => ({ ...entry })),
    ...[...facts].map(([key, value]) => ({ _type: "memory", key, value })),
  ]
    .map((record) => `${JSON.stringify(record)}\n`)
    .join("");

const COUNTED = /^(?:updated_at|.*_count)$/;
const hasAll = (
  wanted: ReadonlyArray<unknown> | undefined,
  there: ReadonlyArray<unknown> | undefined,
) => {
  const found = new Set(inAnyOrder(there));
  return inAnyOrder(wanted).every((value) => found.has(value));
};

/** The name of the first note that did not arrive as it was sent, or null. */
export function notArrived(sent: Sent, there: Records): string | null {
  for (const entry of sent.entries) {
    const arrived = there.entries.get(entry.id);
    const origin = jsonObject(entry.metadata)[ORIGIN];
    if (arrived === undefined || jsonObject(arrived.metadata)[ORIGIN] !== origin) return entry.id;
    // An agent of the project changed it in the meantime, so it is there and newer.
    if ((arrived.updated_at ?? "") > (entry.updated_at ?? "")) continue;
    const { labels, comments, dependencies, metadata, ...fields } = entry;
    const isSame =
      Object.entries(fields).every(
        ([name, value]) =>
          COUNTED.test(name) || canonicalizeJson(value) === canonicalizeJson(arrived[name] ?? null),
      ) &&
      canonicalizeJson(jsonObject(metadata)) === canonicalizeJson(jsonObject(arrived.metadata)) &&
      hasAll(labels, arrived.labels) &&
      hasAll(comments, arrived.comments) &&
      hasAll(dependencies, arrived.dependencies);
    if (!isSame) return entry.id;
  }
  for (const [key, value] of sent.facts) if (there.facts.get(key) !== value) return key;
  return null;
}
