import { formatClock } from "@/lib/attendance/schedule";

type Day = { weekday: number; isOff: boolean; startMinute: number | null; endMinute: number | null };

/**
 * A clinic's week in one line -- "Mon–Sat · 08:00–16:00" -- or, when the
 * days keep different hours, one group per set of hours. Runs of days are
 * joined; the names come from the caller, already translated.
 */
export function weekSummary(week: readonly Day[], dayName: (weekday: number) => string): string[] {
  const open = week
    .filter((d) => !d.isOff && d.startMinute != null && d.endMinute != null)
    .sort((a, b) => a.weekday - b.weekday);
  const byHours = new Map<string, number[]>();
  for (const d of open) {
    const key = `${formatClock(d.startMinute!)}–${formatClock(d.endMinute!)}`;
    byHours.set(key, [...(byHours.get(key) ?? []), d.weekday]);
  }
  return [...byHours.entries()].map(([hours, days]) => `${runs(days, dayName)} · ${hours}`);
}

function runs(days: number[], dayName: (weekday: number) => string): string {
  const parts: string[] = [];
  let start = days[0];
  let prev = days[0];
  for (const d of [...days.slice(1), Infinity]) {
    if (d === prev + 1) {
      prev = d;
      continue;
    }
    parts.push(start === prev ? dayName(start) : prev === start + 1 ? `${dayName(start)}, ${dayName(prev)}` : `${dayName(start)}–${dayName(prev)}`);
    start = d;
    prev = d;
  }
  return parts.join(", ");
}
