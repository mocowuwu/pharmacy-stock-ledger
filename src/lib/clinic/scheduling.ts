import { addDay, isoWeekday } from "@/lib/attendance/schedule";
import type { RuleLevel } from "./enums";

/**
 * The scheduling rules, as pure functions over spans of time.
 *
 * Nothing here reads a database or a clock: the caller loads what is on the
 * book and says what "now" is. The server decides with these, the booking page
 * offers slots with them, and the tests drive them directly.
 */

export type Span = { start: Date; end: Date };

export function overlaps(a: Span, b: Span): boolean {
  return a.start < b.end && b.start < a.end;
}

/** Something already on the book: a ticket's line or a time block. */
export type Busy = Span & {
  employeeId: string | null;
  resourceId: string | null;
  kind: "ticket" | "block";
};

export type RuleKey = "overlap" | "notWorking" | "past" | "oddHours" | "limitation" | "resource";
export type RuleSet = Record<RuleKey, RuleLevel>;

export type BookingIssue = {
  rule: RuleKey;
  level: "warn" | "block";
  /** The day it is about, `YYYY-MM-DD`; a recurring booking has several. */
  day: string;
  /** Whose time, or which service or room: data, shown as it is. */
  subject: string;
  /** The other clinic somebody is at that day, when that is why. */
  elsewhere?: string;
};

export type ProposedLine = Span & {
  day: string;
  startMinute: number;
  employeeId: string;
  employeeName: string;
  serviceName: string;
  resourceId: string | null;
  resourceName: string | null;
  /** The service needs a room or machine; false when it needs none. */
  needsResource: boolean;
  /** The room is not available at that hour, whoever else is in it. */
  resourceClosed?: boolean;
  /** Whether this person is allowed to do this service. */
  allowed: boolean;
  /** Their working hours that day in minutes, null on a day off. */
  shift: Shift | null;
  /** The clinic they are at instead that day, when it is not this one. */
  elsewhere?: string | null;
  /** While something sets or soaks in, the person is free and the room is not. */
  free?: Span | null;
};

/** A working day, with the break or the gap of a split shift taken out. */
export type Shift = { start: number; end: number; breakStart?: number | null; breakEnd?: number | null };

/** The times somebody is needed for: all of it, or the two ends of it. */
export function handsOn(line: Span & { free?: Span | null }): Span[] {
  if (!line.free) return [{ start: line.start, end: line.end }];
  return [{ start: line.start, end: line.free.start }, { start: line.free.end, end: line.end }].filter((s) => s.end > s.start);
}

/** When the person is free during a service, or null when they never are. */
export function freeWindow(
  start: Date, minutes: number, service: { setupMinutes: number; processingMinutes: number },
): Span | null {
  const from = Math.min(service.setupMinutes, minutes);
  const to = Math.min(from + service.processingMinutes, minutes);
  return to > from ? { start: minutesFrom(start, from), end: minutesFrom(start, to) } : null;
}

/** Before 07:00 or after 22:00 is nearly always a mistyped hour. */
const ODD_BEFORE = 7 * 60;
const ODD_AFTER = 22 * 60;
const MAX_AHEAD_DAYS = 730;

/**
 * Everything wrong with a proposed booking, one entry per rule and subject.
 *
 * `off` rules say nothing. The padding around an appointment counts against
 * other bookings but not against the working day: cleaning up after the last
 * client may run past the end of a shift.
 */
export function bookingIssues(
  lines: readonly ProposedLine[],
  busy: readonly Busy[],
  rules: RuleSet,
  now: { instant: Date; day: string },
  padding: { before: number; after: number } = { before: 0, after: 0 },
): BookingIssue[] {
  const found = new Map<string, BookingIssue>();
  const add = (rule: RuleKey, day: string, subject: string, elsewhere?: string | null) => {
    const level = rules[rule];
    if (level === "off") return;
    found.set(`${rule}|${day}|${subject}`, { rule, level, day, subject, ...(elsewhere && { elsewhere }) });
  };

  const first = Math.min(...lines.map((l) => l.start.getTime()));
  const last = Math.max(...lines.map((l) => l.end.getTime()));

  lines.forEach((line, index) => {
    const padded: Span = {
      start: line.start.getTime() === first ? minutesFrom(line.start, -padding.before) : line.start,
      end: line.end.getTime() === last ? minutesFrom(line.end, padding.after) : line.end,
    };
    const others = lines.filter((_, i) => i !== index);
    const needed = handsOn({ ...padded, free: line.free });

    if (
      busy.some((b) => b.employeeId === line.employeeId && needed.some((n) => overlaps(b, n))) ||
      others.some((o) => o.employeeId === line.employeeId && handsOn(o).some((a) => handsOn(line).some((b) => overlaps(a, b))))
    ) {
      add("overlap", line.day, line.employeeName);
    }

    const endMinute = line.startMinute + minutesBetween(line.start, line.end);
    const rest = line.shift?.breakStart != null
      ? { start: minutesFrom(line.start, line.shift.breakStart - line.startMinute), end: minutesFrom(line.start, line.shift.breakEnd! - line.startMinute) }
      : null;
    if (
      !line.shift || line.startMinute < line.shift.start || endMinute > line.shift.end ||
      (rest && handsOn(line).some((n) => overlaps(n, rest)))
    ) {
      add("notWorking", line.day, line.employeeName, line.elsewhere);
    }
    if (line.start < now.instant || line.day > addDay(now.day, MAX_AHEAD_DAYS)) {
      add("past", line.day, line.day);
    }
    if (line.startMinute < ODD_BEFORE || endMinute > ODD_AFTER) {
      add("oddHours", line.day, line.serviceName);
    }
    if (!line.allowed) add("limitation", line.day, `${line.employeeName} – ${line.serviceName}`);

    if (line.needsResource && !line.resourceId) {
      add("resource", line.day, line.serviceName);
    } else if (
      line.resourceId &&
      (line.resourceClosed || busy.some((b) => b.resourceId === line.resourceId && overlaps(b, padded)) ||
        others.some((o) => o.resourceId === line.resourceId && overlaps(o, line)))
    ) {
      add("resource", line.day, line.resourceName ?? line.serviceName);
    }
  });
  return [...found.values()];
}

export function minutesFrom(at: Date, minutes: number): Date {
  return new Date(at.getTime() + minutes * 60_000);
}

export function minutesBetween(from: Date, to: Date): number {
  return Math.round((to.getTime() - from.getTime()) / 60_000);
}

/** The first of the rooms a service can use that is free for the whole span. */
export function pickResource(
  candidates: readonly string[],
  busy: readonly Busy[],
  span: Span,
): string | null {
  return (
    candidates.find((id) => !busy.some((b) => b.resourceId === id && overlaps(b, span))) ?? null
  );
}

/* -------------------------------------------------------------- recurrence */

export type Recurrence = {
  frequency: "weekly" | "monthly";
  /** Every N weeks or months. */
  interval: number;
  /** ISO weekdays, weekly only. Empty means the first day's own. */
  weekdays: number[];
  until: string;
};

/** A year of weekly visits; past that somebody has mistyped the end date. */
export const MAX_OCCURRENCES = 53;

/**
 * The days a recurrence lands on, the first included.
 *
 * Monthly keeps the day of the month and skips months that have no such day,
 * rather than sliding the 31st onto the 1st.
 */
export function occurrences(firstDay: string, rule: Recurrence): string[] {
  const interval = Math.max(1, Math.trunc(rule.interval));
  const days: string[] = [];

  if (rule.frequency === "monthly") {
    const [year, month, date] = firstDay.split("-").map(Number);
    for (let i = 0; days.length < MAX_OCCURRENCES; i += interval) {
      const at = new Date(Date.UTC(year, month - 1 + i, date));
      const day = at.toISOString().slice(0, 10);
      const monthStart = new Date(Date.UTC(year, month - 1 + i, 1)).toISOString().slice(0, 10);
      if (monthStart > rule.until) break;
      if (at.getUTCDate() === date && day <= rule.until) days.push(day);
    }
    return days;
  }

  const weekdays = new Set(rule.weekdays.length ? rule.weekdays : [isoWeekday(firstDay)]);
  const monday = addDay(firstDay, 1 - isoWeekday(firstDay));
  for (let week = 0; days.length < MAX_OCCURRENCES; week += interval) {
    const start = addDay(monday, week * 7);
    if (start > rule.until) break;
    for (let d = 1; d <= 7; d += 1) {
      const day = addDay(start, d - 1);
      if (weekdays.has(d) && day >= firstDay && day <= rule.until) days.push(day);
    }
  }
  return days.slice(0, MAX_OCCURRENCES);
}

/* ------------------------------------------------------------- free slots */

/**
 * Start times, in minutes after midnight, at which `duration` fits.
 *
 * `busy` is what already occupies this person, as minutes of the same day.
 */
export function freeStarts(input: {
  shift: Shift | null;
  busy: ReadonlyArray<{ start: number; end: number }>;
  duration: number;
  interval: number;
  /** Nothing before this minute: the notice period, on the first day it bites. */
  notBefore?: number;
}): number[] {
  if (!input.shift || input.duration <= 0) return [];
  const { breakStart, breakEnd } = input.shift;
  const busy = breakStart != null && breakEnd != null ? [...input.busy, { start: breakStart, end: breakEnd }] : input.busy;
  const starts: number[] = [];
  for (let at = input.shift.start; at + input.duration <= input.shift.end; at += input.interval) {
    if (input.notBefore != null && at < input.notBefore) continue;
    if (!busy.some((b) => at < b.end && b.start < at + input.duration)) starts.push(at);
  }
  return starts;
}
