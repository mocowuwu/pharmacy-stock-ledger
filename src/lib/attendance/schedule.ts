import { TZDate } from "@date-fns/tz";

/**
 * Which shift a moment belongs to.
 *
 * A clinic has a week of shifts; a person may have their own day that replaces
 * the clinic's. A weekday with neither is a day off. Times are minutes after
 * midnight in the clinic's timezone, and an end at or before the start runs
 * past midnight into the next day -- the work still counts toward the day it
 * started.
 */

export type WeekRow = {
  /** ISO weekday: 1 Monday ... 7 Sunday. */
  weekday: number;
  isOff: boolean;
  startMinute: number | null;
  endMinute: number | null;
};

export type Week = Partial<Record<number, { start: number; end: number } | null>>;

/**
 * The working week for one person: their own rows over the clinic's. A
 * person's "off" row makes the day off even when the clinic works it.
 */
export function resolveWeek(clinic: readonly WeekRow[], person: readonly WeekRow[] = []): Week {
  const week: Week = {};
  for (const rows of [clinic, person]) {
    for (const row of rows) {
      week[row.weekday] =
        row.isOff || row.startMinute == null || row.endMinute == null
          ? null
          : { start: row.startMinute, end: row.endMinute };
    }
  }
  return week;
}

/** Hours that differ from date to date, as the clinic's schedule does. */
export type DayWeek = (day: string) => { start: number; end: number } | null;

export type Shift = {
  /** `YYYY-MM-DD`, the day the shift starts on, in the clinic's timezone. */
  workDate: string;
  start: Date;
  end: Date;
};

/** ISO weekday of a calendar date (`YYYY-MM-DD`). */
export function isoWeekday(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return js === 0 ? 7 : js;
}

export function addDay(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** The calendar date an instant falls on in a timezone. */
export function localDay(instant: Date, timezone: string): string {
  const local = new TZDate(instant.getTime(), timezone);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`;
}

/** The instant a wall-clock time on a date happens in a timezone. */
export function instantAt(day: string, minute: number, timezone: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(new TZDate(y, m - 1, d, Math.floor(minute / 60), minute % 60, timezone).getTime());
}

/** The shift that starts on a given day, or null on a day off. */
export function shiftOn(week: Week | DayWeek, day: string, timezone: string): Shift | null {
  const slot = typeof week === "function" ? week(day) : week[isoWeekday(day)];
  if (!slot) return null;
  const start = instantAt(day, slot.start, timezone);
  const end = instantAt(slot.end > slot.start ? day : addDay(day, 1), slot.end, timezone);
  return { workDate: day, start, end };
}

/**
 * The shift a check-in at `at` belongs to.
 *
 * In order: a shift running right now (yesterday's overnight one included);
 * otherwise today's, if it has not started yet -- the person is early. A
 * check-in after today's shift has ended, or on a day off, belongs to no shift
 * and is unscheduled work, counted toward today.
 */
export function shiftFor(
  week: Week | DayWeek,
  at: Date,
  timezone: string,
): { workDate: string; shift: Shift | null } {
  const todayLocal = localDay(at, timezone);
  const yesterday = shiftOn(week, addDay(todayLocal, -1), timezone);
  if (yesterday && at >= yesterday.start && at < yesterday.end) {
    return { workDate: yesterday.workDate, shift: yesterday };
  }
  const today = shiftOn(week, todayLocal, timezone);
  if (today && at < today.end) return { workDate: todayLocal, shift: today };
  return { workDate: todayLocal, shift: null };
}

/** `"08:30"` -> 510; null when it is not a time of day. */
export function parseClock(input: string): number | null {
  const match = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/u.exec(input.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** 510 -> `"08:30"`. */
export function formatClock(minute: number): string {
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** An instant as a wall-clock time in a timezone: `08:03`. */
export function clockIn(instant: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: timezone,
  }).format(instant);
}
