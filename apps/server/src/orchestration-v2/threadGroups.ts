// oxlint-disable effecttsgo/node-builtin-import -- newGroupFor is a pure synchronous helper that mints the group id with randomUUID
import { graphemePrefix } from "@t3tools/shared/graphemes";
import * as DateTime from "effect/DateTime";
import * as NodeCrypto from "node:crypto";

import {
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
  type ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";

const NAME_MAX_LENGTH = 80;

/** A thread title as a group name: one line, within the length limit, never empty. */
const groupName = (title: string) =>
  graphemePrefix(title.replace(/[\p{Cc}\s]+/gu, " ").trim(), NAME_MAX_LENGTH).trim() ||
  "Thread group";

/** False for a thread that thread lists show under another thread or run, so it shares no group. */
export const canShareGroup = (
  thread: Pick<OrchestrationV2ThreadShell, "lineage" | "delegatedFrom" | "workflowRun">,
) =>
  isListedThreadLineage(thread.lineage) &&
  thread.delegatedFrom == null &&
  thread.workflowRun == null;

type PinnedMember = Pick<
  OrchestrationV2ThreadShell,
  "id" | "pinnedAt" | "pinOrderKey" | "createdAt" | "snoozedUntil"
>;

/**
 * The member that takes the group's pin over from `leaving`: the pinned one next to it, else the
 * oldest one, awake before snoozed. Undefined when another member was pinned before `leaving`, as the
 * group stands at that one's place.
 */
export function groupPinHeir<Member extends PinnedMember>(
  leaving: Pick<PinnedMember, "id" | "pinnedAt" | "pinOrderKey">,
  members: ReadonlyArray<Member>,
  nowMs: number,
): Member | undefined {
  const rank = ({ id, pinnedAt, pinOrderKey }: typeof leaving) =>
    `${pinOrderKey == null ? 1 : 0} ${pinnedAt && DateTime.formatIso(pinnedAt)} ${pinOrderKey} ${id}`;
  const pinned = members.filter(({ pinnedAt }) => pinnedAt != null);
  if (pinned.some((member) => rank(member) < rank(leaving))) return undefined;
  const byKey = pinned.toSorted((left, right) =>
    (left.pinOrderKey ?? "~") < (right.pinOrderKey ?? "~") ? -1 : 1,
  );
  const asleep = ({ snoozedUntil }: Member) =>
    snoozedUntil != null && DateTime.toEpochMillis(snoozedUntil) > nowMs;
  return (
    byKey.find(({ pinOrderKey }) => (pinOrderKey ?? "~") >= (leaving.pinOrderKey ?? "")) ??
    byKey.at(-1) ??
    members.toSorted(
      (left, right) =>
        Number(asleep(left)) - Number(asleep(right)) ||
        DateTime.toEpochMillis(left.createdAt) - DateTime.toEpochMillis(right.createdAt),
    )[0]
  );
}

/**
 * A new group for an ungrouped thread and the thread it just launched or forked, named after it.
 * Undefined unless the thread can share a group. The id is new each time, so a thread the user
 * took out of a group never rejoins the threads it left there.
 */
export const newGroupFor = (
  thread: Pick<OrchestrationV2ThreadShell, "title" | "lineage" | "delegatedFrom" | "workflowRun">,
): ThreadGroup | undefined =>
  canShareGroup(thread)
    ? { id: NodeCrypto.randomUUID(), name: groupName(thread.title) }
    : undefined;
