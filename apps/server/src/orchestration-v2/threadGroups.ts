// oxlint-disable effecttsgo/node-builtin-import -- newGroupFor is a pure synchronous helper that mints the group id with randomUUID
import { newerEntries } from "@t3tools/shared/everywhereSettings";
import { graphemePrefix } from "@t3tools/shared/graphemes";
import { placeNewGroup } from "@t3tools/shared/groupPins";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as NodeCrypto from "node:crypto";

import {
  isListedThreadLineage,
  type OrchestrationV2ThreadShell,
  type ThreadGroup,
} from "@t3tools/contracts/orchestrationV2";

import type { ServerSettingsService } from "../serverSettings.ts";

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

/**
 * `newGroupFor`, with the thread's place in Pinned before any thread is in the group, so its row does
 * not jump. Undefined also when that place could not be kept: the group would leave Pinned.
 */
export const startGroupFor = Effect.fn("threadGroups.startGroupFor")(
  function* (
    thread: Parameters<typeof newGroupFor>[0] &
      Pick<OrchestrationV2ThreadShell, "id" | "pinnedAt" | "pinOrderKey">,
    settings: ServerSettingsService["Service"],
  ) {
    const group = newGroupFor(thread);
    if (group === undefined) return undefined;
    const { everywhere } = yield* settings.getSettings;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const placed = newerEntries(placeNewGroup(everywhere, group.id, [thread], now), everywhere);
    const keys = Object.keys(placed);
    if (keys.length === 0) return group;
    const saved = yield* settings.updateSettings({ everywhere: placed });
    return keys.every((key) => saved.everywhere[key] !== undefined) ? group : undefined;
  },
  Effect.tapError((error) => Effect.logWarning("Could not keep a pinned thread's place", error)),
  Effect.orElseSucceed(() => undefined),
);
