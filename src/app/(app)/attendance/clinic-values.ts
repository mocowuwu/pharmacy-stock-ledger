import { INDONESIAN_TIMEZONES, otherTimezones, timezoneLabel } from "@/lib/format/timezones";
import { formatClock } from "@/lib/attendance/schedule";
import type { WeekDay } from "./WeekEditor";

type ScheduleRow = { weekday: number; isOff: boolean; startMinute: number | null; endMinute: number | null };

/** The rows as the week editor shows them. A day with no row is off for a clinic, "as the clinic" for a person. */
export function weekForEditor(rows: readonly ScheduleRow[], blank: "off" | "inherit"): WeekDay[] {
  return [1, 2, 3, 4, 5, 6, 7].map((weekday) => {
    const row = rows.find((r) => r.weekday === weekday);
    if (!row) return { weekday, mode: blank, start: "08:00", end: "16:00" };
    if (row.isOff || row.startMinute == null || row.endMinute == null) {
      return { weekday, mode: "off", start: "08:00", end: "16:00" };
    }
    return { weekday, mode: "work", start: formatClock(row.startMinute), end: formatClock(row.endMinute) };
  });
}

/** Monday to Saturday, 08:00 to 16:00: a starting point, not a rule. */
export const DEFAULT_CLINIC_WEEK: WeekDay[] = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  mode: weekday === 7 ? "off" : "work",
  start: "08:00",
  end: "16:00",
}));

export function timezoneChoices() {
  return [...INDONESIAN_TIMEZONES.map((z) => z.zone as string), ...otherTimezones()].map((zone) => ({
    zone,
    label: timezoneLabel(zone),
  }));
}
