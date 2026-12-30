import { addDay, isoWeekday } from "@/lib/attendance/schedule";

/** Calendar labels from the reader's own language, no table of month names. */
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

export function longDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(utc(day));
}
export function shortDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(utc(day));
}
export function weekdayName(weekday: number, locale: string, width: "short" | "long" | "narrow" = "short"): string {
  // 4 January 2027 is a Monday.
  return new Intl.DateTimeFormat(locale, { weekday: width, timeZone: "UTC" }).format(utc(addDay("2027-01-04", weekday - 1)));
}
export function monthName(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(utc(day));
}
export const mondayOf = (day: string) => addDay(day, 1 - isoWeekday(day));

export function addMonths(day: string, months: number): string {
  const [y, m] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + months, 1)).toISOString().slice(0, 10);
}

/** 90 -> "1:30". */
export function duration(minutes: number): string {
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}
