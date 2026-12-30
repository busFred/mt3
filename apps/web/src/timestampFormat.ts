import type { ClientSettings, DateFormat, TimestampFormat } from "@t3tools/contracts/settings";
import { mSource, getLocale, msg } from "gt-react";

import { DEFAULT_LOCALE } from "./i18n/locales";
import type { MessageResolver } from "./i18n/messages";

/** How the user wants times and dates written. */
export interface DateTimeFormat {
  readonly time: TimestampFormat;
  readonly date: DateFormat;
}

const dateTimeFormats = new Map<string, DateTimeFormat>();

/** A settings selector: the same two choices give the same object. */
export function dateTimeFormatOf(
  settings: Pick<ClientSettings, "timestampFormat" | "dateFormat">,
): DateTimeFormat {
  const { timestampFormat: time, dateFormat: date } = settings;
  const key = `${time}|${date}`;
  let format = dateTimeFormats.get(key);
  if (!format) {
    format = { time, date };
    dateTimeFormats.set(key, format);
  }
  return format;
}

function getTimestampFormatOptions(
  timestampFormat: TimestampFormat,
  includeSeconds: boolean,
): Intl.DateTimeFormatOptions {
  const baseOptions: Intl.DateTimeFormatOptions = {
    hour: "numeric",
    minute: "2-digit",
    ...(includeSeconds ? { second: "2-digit" } : {}),
  };

  if (timestampFormat === "locale") {
    return baseOptions;
  }

  return {
    ...baseOptions,
    hour12: timestampFormat === "12-hour",
  };
}

function resolveTimestampLocale(systemLocale: string | null | undefined): string | undefined {
  const tag = systemLocale?.trim();
  if (!tag) return undefined;

  try {
    // Reject structurally invalid tags; let ICU fall back for valid tags it lacks data for.
    Intl.DateTimeFormat.supportedLocalesOf([tag]);
    return tag;
  } catch {
    return undefined;
  }
}

function readHostSystemLocale(): string | null {
  if (typeof window === "undefined") return null;
  return window.desktopBridge?.getSystemLocale() ?? null;
}

const timestampLocale = resolveTimestampLocale(readHostSystemLocale());

const WEEKDAY_INDEXES = [0, 1, 2, 3, 4, 5, 6] as const;
type WeekdayIndex = (typeof WEEKDAY_INDEXES)[number];

type LocaleWithWeekInfo = Intl.Locale & {
  readonly weekInfo?: { readonly firstDay: number };
  getWeekInfo?: () => { readonly firstDay: number };
};

/**
 * First weekday of a locale as a `Date#getDay` index (0 is Sunday), or
 * `undefined` when the runtime has no week data, so callers keep their own
 * default.
 */
function resolveWeekStartsOn(locale: string | undefined): WeekdayIndex | undefined {
  try {
    const resolved: LocaleWithWeekInfo = new Intl.Locale(
      locale ?? Intl.DateTimeFormat().resolvedOptions().locale,
    );
    // Week info counts Monday as 1 and Sunday as 7.
    const firstDay = resolved.getWeekInfo?.().firstDay ?? resolved.weekInfo?.firstDay;
    return firstDay === undefined ? undefined : WEEKDAY_INDEXES[firstDay % 7];
  } catch {
    return undefined;
  }
}

export const weekStartsOn = resolveWeekStartsOn(timestampLocale);

// A formatter keeps the default zone it was built in, so default-zone formatters run in UTC
// on the wall-clock time, which Date reads from the current zone.
function wallClockAsUtc(date: Date): Date {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
}

const timestampFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getTimestampFormatter(
  timestampFormat: TimestampFormat,
  includeSeconds: boolean,
  timeZone = "UTC",
  locale = timestampLocale,
): Intl.DateTimeFormat {
  const cacheKey = `${timestampFormat}:${includeSeconds ? "seconds" : "minutes"}:${timeZone}:${locale ?? ""}`;
  const cachedFormatter = timestampFormatterCache.get(cacheKey);
  if (cachedFormatter) {
    return cachedFormatter;
  }

  const hourCycle =
    timestampFormat === "locale" && locale !== timestampLocale
      ? getTimestampFormatter(timestampFormat, includeSeconds).resolvedOptions().hourCycle
      : undefined;
  const formatter = new Intl.DateTimeFormat(locale, {
    ...getTimestampFormatOptions(timestampFormat, includeSeconds),
    ...(hourCycle === undefined ? {} : { hourCycle }),
    timeZone,
  });
  timestampFormatterCache.set(cacheKey, formatter);
  return formatter;
}

function formatTime(date: Date, timestampFormat: TimestampFormat, timeZone?: string): string {
  return timeZone
    ? getTimestampFormatter(timestampFormat, false, timeZone).format(date)
    : getTimestampFormatter(timestampFormat, false).format(wallClockAsUtc(date));
}

export function resolveHour12(timestampFormat: TimestampFormat): boolean {
  return getTimestampFormatter(timestampFormat, false).resolvedOptions().hour12 ?? false;
}

export function parseTimestampDate(isoDate: string): Date | null {
  const date = new Date(isoDate);
  return Number.isNaN(date.getTime()) ? null : date;
}

// English keeps its ordinal day-before-month form; other UI languages use their own long date.
const monthNameFormatter = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const longDateFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getLongDateFormatter(locale: string): Intl.DateTimeFormat {
  let formatter = longDateFormatterCache.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    longDateFormatterCache.set(locale, formatter);
  }
  return formatter;
}

function ordinalSuffix(day: number): string {
  const lastTwo = day % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return "th";
  switch (day % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

export function formatChatTimestampTooltip(
  isoDate: string,
  format: DateTimeFormat,
  resolve: MessageResolver = mSource,
): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  const time = formatTime(date, format.time);
  if (format.date !== "locale") {
    return `${time}, ${writeDate(calendarDay(date, undefined), format.date, true)}`;
  }
  const locale = getLocale();
  if (locale !== DEFAULT_LOCALE) {
    const longDate = getLongDateFormatter(locale).format(wallClockAsUtc(date));
    return resolve(
      msg({ context: "message time, then its date" })`${{ time }}, ${{ date: longDate }}`,
    );
  }
  const day = date.getDate();
  const month = monthNameFormatter.format(wallClockAsUtc(date));
  const year = date.getFullYear();
  return `${time}, ${day}${ordinalSuffix(day)} ${month} ${year}`;
}

export function formatFullTimestamp(isoDate: string, format: DateTimeFormat): string {
  const date = new Date(isoDate);
  if (format.date !== "locale" && !Number.isNaN(date.getTime())) {
    const time = getTimestampFormatter(format.time, true).format(wallClockAsUtc(date));
    return `${writeDate(calendarDay(date, undefined), format.date, true)} ${time}`;
  }
  return date.toLocaleString(
    timestampLocale,
    format.time === "locale" ? undefined : { hour12: format.time === "12-hour" },
  );
}

export function formatShortTimestamp(
  isoDate: string,
  timestampFormat: TimestampFormat,
  locale?: string,
): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  return getTimestampFormatter(timestampFormat, false, "UTC", locale).format(wallClockAsUtc(date));
}

const dateTimeFormatterCache = new Map<TimestampFormat, Intl.DateTimeFormat>();

export function formatDateTimeTimestamp(isoDate: string, format: DateTimeFormat): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  if (format.date !== "locale") return formatDateAndTime(date, format, undefined);
  let formatter = dateTimeFormatterCache.get(format.time);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(timestampLocale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
      ...(format.time === "locale" ? {} : { hour12: format.time === "12-hour" }),
    });
    dateTimeFormatterCache.set(format.time, formatter);
  }
  return formatter.format(wallClockAsUtc(date));
}

/** A wall-clock `H:MM` or `HH:MM` that names no date or zone, such as a daily schedule's time. */
export function formatTimeOfDay(timeOfDay: string, timestampFormat: TimestampFormat): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeOfDay);
  if (!match) return timeOfDay;
  // Default-zone formatters run in UTC, so the host zone cannot shift the wall time.
  return getTimestampFormatter(timestampFormat, false).format(
    Date.UTC(2000, 0, 1, Number(match[1]), Number(match[2])),
  );
}

const numericDateOptions: Intl.DateTimeFormatOptions = { month: "numeric", day: "numeric" };
const numericDateWithYearOptions: Intl.DateTimeFormatOptions = {
  ...numericDateOptions,
  year: "numeric",
};
const numericDateFormatter = new Intl.DateTimeFormat(timestampLocale, {
  ...numericDateOptions,
  timeZone: "UTC",
});
const numericDateWithYearFormatter = new Intl.DateTimeFormat(timestampLocale, {
  ...numericDateWithYearOptions,
  timeZone: "UTC",
});

interface CalendarDay {
  year: number;
  month: number;
  day: number;
  /** Days since the epoch, so differences are whole days across DST shifts. */
  index: number;
}

function toCalendarDay(year: number, month: number, day: number): CalendarDay {
  return { year, month, day, index: Date.UTC(year, month - 1, day) / 86_400_000 };
}

function calendarDay(date: Date, timeZone: string | undefined): CalendarDay {
  if (!timeZone) return toCalendarDay(date.getFullYear(), date.getMonth() + 1, date.getDate());
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((entry) => entry.type === type)?.value);
  return toCalendarDay(part("year"), part("month"), part("day"));
}

const shortMonthFormatter = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });

function writeDate(
  { year, month, day }: CalendarDay,
  dateFormat: Exclude<DateFormat, "locale">,
  withYear: boolean,
): string {
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  const monthName = shortMonthFormatter.format(Date.UTC(year, month - 1, day));
  switch (dateFormat) {
    case "YYYY-MM-DD":
      return withYear ? `${year}-${mm}-${dd}` : `${mm}-${dd}`;
    case "MM/DD/YYYY":
      return withYear ? `${mm}/${dd}/${year}` : `${mm}/${dd}`;
    case "DD/MM/YYYY":
      return withYear ? `${dd}/${mm}/${year}` : `${dd}/${mm}`;
    case "DD.MM.YYYY":
      return withYear ? `${dd}.${mm}.${year}` : `${dd}.${mm}.`;
    case "MMM D, YYYY":
      return withYear ? `${monthName} ${day}, ${year}` : `${monthName} ${day}`;
    case "D MMM YYYY":
      return withYear ? `${day} ${monthName} ${year}` : `${day} ${monthName}`;
  }
}

const EXAMPLE_DAY = toCalendarDay(2026, 12, 30);

/** The choices in Settings after the system's own, each shown as an example. */
export const DATE_FORMAT_EXAMPLES = (
  ["YYYY-MM-DD", "MM/DD/YYYY", "DD/MM/YYYY", "DD.MM.YYYY", "MMM D, YYYY", "D MMM YYYY"] as const
).map((value) => ({ value, label: writeDate(EXAMPLE_DAY, value, true) }));

function formatDate(
  date: Date,
  dateFormat: DateFormat,
  timeZone: string | undefined,
  withYear = true,
): string {
  if (dateFormat !== "locale") return writeDate(calendarDay(date, timeZone), dateFormat, withYear);
  if (!timeZone) {
    return (withYear ? numericDateWithYearFormatter : numericDateFormatter).format(
      wallClockAsUtc(date),
    );
  }
  return new Intl.DateTimeFormat(timestampLocale, {
    ...(withYear ? numericDateWithYearOptions : numericDateOptions),
    timeZone,
  }).format(date);
}

function formatDateAndTime(
  date: Date,
  format: DateTimeFormat,
  timeZone: string | undefined,
): string {
  return `${formatDate(date, format.date, timeZone)} ${formatTime(date, format.time, timeZone)}`;
}

/** The time alone today, else the date and the time. */
export function formatDayAwareTimestamp(
  isoDate: string,
  format: DateTimeFormat,
  nowMs: number = Date.now(),
  timeZone?: string,
): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  return calendarDay(date, timeZone).index === calendarDay(new Date(nowMs), timeZone).index
    ? formatTime(date, format.time, timeZone)
    : formatDateAndTime(date, format, timeZone);
}

const WEEKDAY_FORMAT = new Intl.DateTimeFormat(timestampLocale, {
  weekday: "short",
  timeZone: "UTC",
});

/** A past time with its weekday, or with its date once that weekday is not this week's any more. */
export function formatWeekdayTimestamp(
  isoDate: string,
  format: DateTimeFormat,
  nowMs: number,
): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  const daysAgo =
    calendarDay(new Date(nowMs), undefined).index - calendarDay(date, undefined).index;
  return daysAgo < 7
    ? `${WEEKDAY_FORMAT.format(wallClockAsUtc(date))} ${formatTime(date, format.time)}`
    : formatDayAwareTimestamp(isoDate, format, nowMs);
}

/** `timeZone` overrides the system's current zone. */
export function formatUpcomingTimestamp(
  isoDate: string,
  format: DateTimeFormat,
  nowMs: number = Date.now(),
  timeZone?: string,
  resolve: MessageResolver = mSource,
): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  const time = formatTime(date, format.time, timeZone);

  const today = calendarDay(new Date(nowMs), timeZone);
  const targetDay = calendarDay(date, timeZone);
  const dayDiff = targetDay.index - today.index;

  if (dayDiff < 0) {
    return formatDayAwareTimestamp(isoDate, format, nowMs, timeZone);
  }
  if (dayDiff === 0) return time;
  if (dayDiff === 1) return resolve(msg`tomorrow at ${{ time }}`);
  return formatDateAndTime(date, format, timeZone);
}

/** A past time in a narrow list: the time of today, a day of this week, or else the date. */
export function formatTimeOrDay(isoDate: string, format: DateTimeFormat, nowMs: number): string {
  const date = parseTimestampDate(isoDate);
  if (!date) return "";
  const today = calendarDay(new Date(nowMs), undefined);
  const day = calendarDay(date, undefined);
  const daysAgo = today.index - day.index;
  return daysAgo <= 0
    ? formatTime(date, format.time)
    : daysAgo < 7
      ? WEEKDAY_FORMAT.format(wallClockAsUtc(date))
      : formatDate(date, format.date, undefined, day.year !== today.year);
}
