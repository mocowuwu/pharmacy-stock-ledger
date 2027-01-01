/**
 * The minutes somebody is paid for on each day, out of the two places hours
 * are recorded: the clinic's time clock and attendance check-ins.
 *
 * One rule, a day at a time, so no hour is ever paid twice:
 *
 * - hours a manager wrote into the time clock win -- it is how a day is put right;
 * - otherwise attendance wins: regular time plus approved overtime, checked
 *   against where the person was;
 * - a day attendance knows nothing about is the time clock's, as before.
 *
 * Attendance's day wins even when it comes to nothing (overtime still waiting
 * for a decision), or clocking in by hand would get round the decision.
 */
export type ClockMinutes = { day: string; minutes: number; byManager: boolean };
export type AttendedMinutes = { day: string; minutes: number };
export type HoursSource = "manager" | "attendance" | "clock";
export type PaidDay = { day: string; minutes: number; source: HoursSource };

export function paidDays(clock: readonly ClockMinutes[], attended: readonly AttendedMinutes[]): PaidDay[] {
  const clocked = new Map<string, { minutes: number; byManager: boolean }>();
  for (const entry of clock) {
    const day = clocked.get(entry.day) ?? { minutes: 0, byManager: false };
    clocked.set(entry.day, { minutes: day.minutes + entry.minutes, byManager: day.byManager || entry.byManager });
  }
  const checked = new Map<string, number>();
  for (const stretch of attended) checked.set(stretch.day, (checked.get(stretch.day) ?? 0) + stretch.minutes);

  return [...new Set([...clocked.keys(), ...checked.keys()])].sort().map((day): PaidDay => {
    const own = clocked.get(day);
    if (own?.byManager) return { day, minutes: own.minutes, source: "manager" };
    const seen = checked.get(day);
    if (seen !== undefined) return { day, minutes: seen, source: "attendance" };
    return { day, minutes: own!.minutes, source: "clock" };
  });
}
