import { localSnoozeDate, localSnoozeTime } from "@t3tools/client-runtime/state/thread-settled";
import type { TimestampFormat } from "@t3tools/contracts/settings";

import { formatTimeOfDay } from "../../timestampFormat";

/** `2026-12-28 09:00` in this computer's time zone. */
export function formatDraftTime(sendAt: string, timestampFormat: TimestampFormat): string {
  const date = new Date(sendAt);
  return `${localSnoozeDate(date)} ${formatTimeOfDay(localSnoozeTime(date), timestampFormat)}`;
}
