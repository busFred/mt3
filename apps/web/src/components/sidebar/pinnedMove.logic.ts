import {
  planSidebarGroupMove,
  planSidebarThreadDrop,
  resolveSidebarDropTarget,
} from "../Sidebar.logic";

/** One row of Pinned: a session, or a whole group at the one key it stands at. */
export interface PinnedRow {
  readonly id: string;
  /** Its listed sessions, in their order. */
  readonly members: readonly string[];
}

interface MoveInput {
  readonly rows: readonly PinnedRow[];
  readonly moved: string;
  /** The one whose place the moved one takes. */
  readonly over: string;
  /** By the id of a row, and of a session of a group. */
  readonly keysById: ReadonlyMap<string, string | null | undefined>;
  readonly writable: ReadonlySet<string>;
}

interface PinnedMove {
  /** The listed sessions, in their new order. */
  readonly order: readonly string[];
  readonly assignments: readonly { readonly id: string; readonly orderKey: string }[];
  /** New keys for the sessions of a group that moves, which only the phone and the other layout read. */
  readonly memberAssignments: PinnedMove["assignments"];
}

const neighbours = (ids: readonly string[], index: number) => ({
  before: ids[index - 1] ?? null,
  after: ids[index + 1] ?? null,
});

/** Moves a session or a whole group among the rows of Pinned: a group is one row like any other. */
export function planPinnedRowMove(input: MoveInput): PinnedMove | null {
  const { rows, moved, over, keysById } = input;
  const byId = new Map(rows.map((row) => [row.id, row]));
  const isWritable = ({ id, members }: PinnedRow) =>
    input.writable.has(id) || members.some((member) => input.writable.has(member));
  const target = resolveSidebarDropTarget(
    rows.map(({ id }) => ({ kind: "thread", key: id, section: "pinned" })),
    moved,
    over,
  );
  const plan =
    target &&
    planSidebarThreadDrop({
      activeKey: moved,
      activeSection: "pinned",
      target,
      pinnedOrder: rows.map(({ id }) => id),
      pinnedKeysById: keysById,
      reorderableKeys: new Set(rows.filter(isWritable).map(({ id }) => id)),
      activeOrder: [],
      activeKeysById: new Map(),
    });
  if (plan?.kind !== "reorder-pinned") return null;
  const placed = new Map([
    ...keysById,
    ...plan.assignments.map((to) => [to.id, to.orderKey] as const),
  ]);
  return {
    order: plan.order.flatMap((id) => byId.get(id)?.members ?? []),
    assignments: plan.assignments,
    memberAssignments: plan.assignments.flatMap(({ id }) => {
      const members = byId
        .get(id)!
        .members.filter(
          (key) => key !== id && keysById.get(key) != null && input.writable.has(key),
        );
      const bounds = neighbours(plan.order, plan.order.indexOf(id));
      return (
        planSidebarGroupMove({
          members,
          target: { section: "pinned", bounds },
          keysById: placed,
          reorderableKeys: input.writable,
        }) ?? []
      );
    }),
  };
}

/** Moves a session among the sessions of its group. Their keys order only them, and stay near the group. */
export function planPinnedMemberMove(input: MoveInput): PinnedMove | null {
  const { rows, moved, over, keysById } = input;
  const at = rows.findIndex(({ members }) => members.includes(moved));
  const group = rows[at];
  if (!group?.members.includes(over)) return null;
  const members = group.members
    .filter((key) => key !== moved)
    .toSpliced(group.members.indexOf(over), 0, moved);
  const around = neighbours(
    rows.map(({ id }) => id),
    at,
  );
  const index = members.indexOf(moved);
  const below = members.slice(index + 1).find((key) => keysById.get(key) != null);
  const keys = (moving: readonly string[], bounds: typeof around) =>
    planSidebarGroupMove({
      members: moving,
      target: { section: "pinned", bounds },
      keysById,
      reorderableKeys: input.writable,
    });
  const assignments =
    keys([moved], { before: members[index - 1] ?? around.before, after: below ?? around.after }) ??
    keys(members, around);
  return (
    assignments && {
      order: rows.flatMap((row) => (row === group ? members : row.members)),
      assignments,
      memberAssignments: [],
    }
  );
}
