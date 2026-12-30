import type { DateFormat } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  DATE_FORMAT_EXAMPLES,
  formatChatTimestampTooltip,
  formatDateTimeTimestamp,
  formatDayAwareTimestamp,
  formatFullTimestamp,
  formatTimeOrDay,
  formatUpcomingTimestamp,
} from "./timestampFormat";

const written = (date: DateFormat) => ({ time: "24-hour", date }) as const;
const local = (...parts: [number, number, number, number, number]) => new Date(...parts);

describe("timestamps in an explicit time zone", () => {
  // 23:00 UTC on July 1 is 7 PM on July 1 in New York, whatever the host zone.
  const now = Date.parse("2026-07-01T23:00:00.000Z");
  const zone = "America/New_York";
  const format = { time: "12-hour", date: "YYYY-MM-DD" } as const;

  it("picks the day from the calendar in that zone", () => {
    expect(formatUpcomingTimestamp("2026-07-02T00:30:00.000Z", format, now, zone)).not.toMatch(
      /tomorrow/,
    );
    expect(formatUpcomingTimestamp("2026-07-02T05:30:00.000Z", format, now, zone)).toMatch(
      /^tomorrow at /,
    );
    expect(formatDayAwareTimestamp("2026-07-01T03:30:00.000Z", format, now, zone)).toMatch(
      /^2026-06-30 11:30/,
    );
  });
});

describe("the chosen date format", () => {
  const now = local(2026, 11, 30, 0, 5).getTime();
  const at = (...parts: Parameters<typeof local>) => local(...parts).toISOString();
  const minuteBeforeMidnight = at(2026, 11, 29, 23, 59);

  it.each([
    ["YYYY-MM-DD", "2026-12-29 23:59", "2025-03-04 09:07"],
    ["MM/DD/YYYY", "12/29/2026 23:59", "03/04/2025 09:07"],
    ["DD/MM/YYYY", "29/12/2026 23:59", "04/03/2025 09:07"],
    ["DD.MM.YYYY", "29.12.2026 23:59", "04.03.2025 09:07"],
    ["MMM D, YYYY", "Dec 29, 2026 23:59", "Mar 4, 2025 09:07"],
    ["D MMM YYYY", "29 Dec 2026 23:59", "4 Mar 2025 09:07"],
  ] as const)("%s stands before the time of every day but today", (date, lastNight, lastYear) => {
    const format = written(date);
    expect(formatDayAwareTimestamp(at(2026, 11, 30, 0, 1), format, now)).toBe("00:01");
    expect(formatDayAwareTimestamp(minuteBeforeMidnight, format, now)).toBe(lastNight);
    expect(formatDayAwareTimestamp(at(2025, 2, 4, 9, 7), format, now)).toBe(lastYear);
  });

  it("follows the system by default, with the year and without a word for the day", () => {
    const text = formatDayAwareTimestamp(minuteBeforeMidnight, written("locale"), now);
    expect(text).toContain("2026");
    expect(text).not.toMatch(/yesterday/i);
  });

  it("rules the hint and the other dates too", () => {
    const format = written("DD.MM.YYYY");
    expect(formatChatTimestampTooltip(minuteBeforeMidnight, format)).toBe("23:59, 29.12.2026");
    expect(formatDateTimeTimestamp(minuteBeforeMidnight, format)).toBe("29.12.2026 23:59");
    expect(formatFullTimestamp(minuteBeforeMidnight, format)).toBe("29.12.2026 23:59:00");
    expect(formatUpcomingTimestamp(at(2027, 0, 2, 8, 0), format, now)).toBe("02.01.2027 08:00");
  });

  it("leaves this year out of a narrow list", () => {
    const format = written("D MMM YYYY");
    expect(formatTimeOrDay(at(2026, 11, 1, 8, 0), format, now)).toBe("1 Dec");
    expect(formatTimeOrDay(at(2025, 11, 1, 8, 0), format, now)).toBe("1 Dec 2025");
    expect(formatTimeOrDay(at(2026, 11, 28, 8, 0), format, now)).toMatch(/^\p{L}+/u);
  });

  it("is shown in Settings as an example", () => {
    expect(DATE_FORMAT_EXAMPLES.map(({ label }) => label)).toEqual([
      "2026-12-30",
      "12/30/2026",
      "30/12/2026",
      "30.12.2026",
      "Dec 30, 2026",
      "30 Dec 2026",
    ]);
  });
});
