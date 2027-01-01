import { pinOrderKeyBetween, planPinnedReorder } from "@t3tools/client-runtime/state/thread-sort";

/** One entry of Pinned: a session, or a group with its sessions. */
export interface PinnedEntry {
  readonly id: string;
  /** The key it stands at. */
  readonly place: string | null;
  /** The session whose key is the group's place. It is written first, so a move is whole or not at all. */
  readonly holder: string | null;
  /** In their order. A group's pinned sessions that are put away come last. */
  readonly members: readonly {
    readonly key: string;
    readonly orderKey: string | null;
    readonly listed: boolean;
  }[];
}

interface PinnedMove {
  /** The listed sessions of the section, in their new order. */
  readonly order: readonly string[];
  readonly assignments: readonly { readonly id: string; readonly orderKey: string }[];
}

interface MoveInput {
  readonly entries: readonly PinnedEntry[];
  /** The one whose place the moved one takes. */
  readonly over: string;
  readonly moved: string;
  readonly takenKeys: ReadonlySet<string>;
  readonly writable: ReadonlySet<string>;
}

function moveTo<T>(list: readonly T[], from: number, to: number): T[] {
  const rest = list.toSpliced(from, 1);
  return rest.toSpliced(to, 0, list[from]!);
}

const isWithin = (key: string | null, lower: string | null, upper: string | null) =>
  key !== null && (lower === null || lower < key) && (upper === null || key < upper);

/** The keys an entry takes up between its neighbours. A key that got lost elsewhere is not one. */
function spanOf(entries: readonly PinnedEntry[], index: number) {
  const { place, members } = entries[index]!;
  const lower = entries[index - 1]?.place ?? null;
  const upper = entries[index + 1]?.place ?? null;
  const keys = members
    .map(({ orderKey }) => orderKey)
    .filter((key): key is string => isWithin(key, lower, upper))
    .concat(place ?? [])
    .toSorted();
  return { first: keys[0] ?? null, last: keys.at(-1) ?? null };
}

/** `count` free keys in a row from `first` on, below `upper`. */
function keysFrom(
  first: string | null,
  count: number,
  upper: string | null,
  taken: ReadonlySet<string>,
): string[] | null {
  const keys: string[] = [];
  let key = first;
  while (key !== null) {
    if (!taken.has(key)) keys.push(key);
    if (keys.length >= count) return keys;
    key = pinOrderKeyBetween(key, upper);
  }
  return null;
}

const holderFirst = (entry: PinnedEntry, assignments: PinnedMove["assignments"]) =>
  assignments.toSorted(
    (left, right) => Number(right.id === entry.holder) - Number(left.id === entry.holder),
  );

const listedOf = ({ members }: PinnedEntry) =>
  members.filter(({ listed }) => listed).map(({ key }) => key);

/** Moves a session or a whole group among the entries of Pinned. Null when the keys cannot be written. */
export function planPinnedEntryMove(input: MoveInput): PinnedMove | null {
  const { entries, takenKeys, writable } = input;
  const from = entries.findIndex(({ id }) => id === input.moved);
  const to = entries.findIndex(({ id }) => id === input.over);
  if (from === -1 || to === -1 || from === to) return null;
  const order = moveTo(entries, from, to);
  const written = (entry: PinnedEntry) => {
    const pinned = entry.members.filter(({ orderKey }) => orderKey !== null);
    // One of the listed ones at least, as the move shows on it until it is saved.
    return pinned.some(({ listed }) => listed) ? pinned : [entry.members[0]!, ...pinned];
  };
  const isWritable = (entry: PinnedEntry) => written(entry).every(({ key }) => writable.has(key));
  const spans = new Map(entries.map((entry, index) => [entry.id, spanOf(entries, index)]));
  const keysById = new Map<string, string | null>([
    ...[...takenKeys].map((key) => [`taken ${key}`, key] as const),
    ...order.map(({ id }, index) => {
      const { first, last } = spans.get(id)!;
      return [id, index < to ? last : first] as const;
    }),
  ]);
  const placed = new Map(
    planPinnedReorder({
      orderedIds: order
        .filter((entry) => isWritable(entry) || entry.place !== null)
        .map(({ id }) => id),
      keysById,
      movedId: input.moved,
      writableIds: new Set(order.filter(isWritable).map(({ id }) => id)),
    }).map(({ id, orderKey }) => [id, orderKey]),
  );
  // An entry without a key lists below all that have one, so nothing can take a key below it.
  const frozen = order.findIndex((entry) => entry.place === null && !isWritable(entry));
  const assignments: { id: string; orderKey: string }[] = [];
  for (const [index, entry] of order.entries()) {
    const first = placed.get(entry.id);
    if (first === undefined) continue;
    if (!isWritable(entry) || (frozen !== -1 && index > frozen)) return null;
    const next = order[index + 1];
    const upper = next ? (placed.get(next.id) ?? spans.get(next.id)!.first) : null;
    const members = written(entry);
    const keys = keysFrom(first, members.length, upper, takenKeys);
    if (keys === null) return null;
    assignments.push(
      ...holderFirst(
        entry,
        members.map(({ key }, at) => ({ id: key, orderKey: keys[at]! })),
      ),
    );
  }
  return assignments.length === 0 ? null : { order: order.flatMap(listedOf), assignments };
}

/** Moves a session among the sessions of its pinned group, which keeps its place. */
export function planPinnedMemberMove(input: MoveInput): PinnedMove | null {
  const { entries, takenKeys, writable } = input;
  const index = entries.findIndex(({ members }) => members.some(({ key }) => key === input.moved));
  const entry = entries[index];
  if (!entry) return null;
  const listed = entry.members.filter((member) => member.listed);
  const from = listed.findIndex(({ key }) => key === input.moved);
  const to = listed.findIndex(({ key }) => key === input.over);
  if (to === -1 || from === to) return null;
  const members = moveTo(listed, from, to);
  const lower = index === 0 ? null : spanOf(entries, index - 1).last;
  const upper = index === entries.length - 1 ? null : spanOf(entries, index + 1).first;
  const before = members[to - 1];
  const after = members[to + 1];
  const isBound = (key: string | null | undefined) => isWithin(key ?? null, lower, upper);
  const aboveKey = before ? before.orderKey : lower;
  const belowKey = after?.orderKey ?? upper;
  // Without a key of their own, sessions list below the others, oldest first.
  const fits = (!before || isBound(before.orderKey)) && (!after?.orderKey || isBound(belowKey));
  const single = fits
    ? keysFrom(pinOrderKeyBetween(aboveKey, belowKey), 1, belowKey, takenKeys)
    : null;
  const assignments = single
    ? [{ id: input.moved, orderKey: single[0]! }]
    : keysFrom(pinOrderKeyBetween(lower, upper), members.length, upper, takenKeys)?.map(
        (orderKey, at) => ({ id: members[at]!.key, orderKey }),
      );
  if (!assignments?.every(({ id }) => writable.has(id))) return null;
  return {
    order: entries.flatMap((other) =>
      other === entry ? members.map(({ key }) => key) : listedOf(other),
    ),
    assignments: holderFirst(entry, assignments),
  };
}
