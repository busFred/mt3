import { type ThreadLongWait, threadLongWaitOf } from "@t3tools/contracts/threadTags";

import { useDeadlinePassed } from "../../hooks/useDeadline";
import { useClientSettings } from "../../hooks/useSettings";
import type { LongWait } from "./needsYouSurface";

interface Wait {
  /** When it began. Null where the server does not say. */
  readonly since: string | null | undefined;
  readonly tags: ReadonlyArray<string> | undefined;
}

export function longWaitDeadline({ since, tags }: Wait, setting: number | null): number | null {
  const limit: ThreadLongWait | null = threadLongWaitOf(tags) ?? setting;
  if (since == null || limit === null || limit === "never") return null;
  const began = Date.parse(since);
  return Number.isFinite(began) ? began + limit * 60_000 : null;
}

/** Whether a session has waited for the user for too long, and whether they looked at it since. */
export function useLongWait(
  wait: Wait & { readonly lastVisitedAt: string | null | undefined },
): LongWait | null {
  const setting = useClientSettings((settings) => settings.longWaitMinutes);
  const isLong = useDeadlinePassed(longWaitDeadline(wait, setting));
  if (!isLong || wait.since == null) return null;
  return wait.lastVisitedAt != null && Date.parse(wait.lastVisitedAt) >= Date.parse(wait.since)
    ? "opened"
    : "unopened";
}

/** Whether any of these sessions has waited too long. */
export function useAnyLongWait(waits: ReadonlyArray<Wait>): boolean {
  const setting = useClientSettings((settings) => settings.longWaitMinutes);
  const deadlines = waits.flatMap((wait) => longWaitDeadline(wait, setting) ?? []);
  return useDeadlinePassed(deadlines.length === 0 ? null : Math.min(...deadlines));
}
