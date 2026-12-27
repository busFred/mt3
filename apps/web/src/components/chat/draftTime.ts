import {
  localSnoozeDate,
  localSnoozeTime,
  resolveCustomSnooze,
} from "@t3tools/client-runtime/state/thread-settled";
import type { TimestampFormat } from "@t3tools/contracts/settings";

import { formatTimeOfDay } from "../../timestampFormat";

/** `2026-12-28 09:00` in this computer's time zone. */
export function formatDraftTime(sendAt: string, timestampFormat: TimestampFormat): string {
  const at = new Date(sendAt);
  return `${localSnoozeDate(at)} ${formatTimeOfDay(localSnoozeTime(at), timestampFormat)}`;
}

/** What the time field holds: `2026-12-28 09:00`, whatever the time format. */
export const draftTimeText = (at: Date) => `${localSnoozeDate(at)} ${localSnoozeTime(at)}`;

export const isAhead = (sendAt: string | null, now: Date): sendAt is string =>
  sendAt !== null && Date.parse(sendAt) > now.getTime();

/** By the clock on the wall, so a clock change overnight does not move them. */
export function quickDraftTimes(now: Date) {
  const at = (daysAhead: number, hour: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead, hour);
  return {
    inOneHour: new Date(now.getTime() + 60 * 60_000),
    tonight: at(0, 20),
    tomorrow: at(1, 9),
  };
}

/** Takes what is typed, or a `datetime-local` value. */
export function resolveDraftTime(
  text: string,
  now: Date,
):
  | { readonly sendAt: string; readonly problem?: never }
  | { readonly problem: "unreadable" | "skipped" | "past" } {
  const match = /^(\d{4}-\d{2}-\d{2})[T\s]+(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return { problem: "unreadable" };
  const date = match[1]!;
  const time = `${match[2]!.padStart(2, "0")}:${match[3]}`;
  const wanted = new Date(`${date}T${time}:00`);
  if (Number.isNaN(wanted.getTime()) || localSnoozeDate(wanted) !== date) {
    return { problem: "unreadable" };
  }
  // The clock jumped over it.
  if (localSnoozeTime(wanted) !== time) return { problem: "skipped" };
  const sendAt = resolveCustomSnooze({ mode: "date", date, time }, now);
  return sendAt === null ? { problem: "past" } : { sendAt };
}
