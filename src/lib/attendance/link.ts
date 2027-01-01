import { and, eq, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import type { Database } from "@/db/client";
import { attendanceClinics, attendanceOvertime, attendanceProfiles, attendanceSessions } from "@/db/schema";
import { loadShifts, type DayShift } from "@/lib/clinic/book";
import type { DayWeek } from "./schedule";
import { summariseSession } from "./summary";

/**
 * Where attendance meets the clinic. An attendance account linked to a staff
 * member works the hours the clinic's schedule gives that person -- week, odd
 * days, closed days and which location -- and what they check in is what
 * payroll counts.
 */

export type ScheduleOf = {
  /** The linked person's hours on the days asked for, as the clock times attendance judges by. */
  week: (employeeId: string) => DayWeek;
  day: (employeeId: string, day: string) => DayShift;
  /** The check-in place of a location, where one is linked to it. */
  placeOf: ReadonlyMap<string, typeof attendanceClinics.$inferSelect>;
};

export async function clinicSchedule(db: Database, days: readonly string[]): Promise<ScheduleOf> {
  const [shiftOf, places] = [
    await loadShifts(db, days),
    await db.select().from(attendanceClinics).where(and(isNotNull(attendanceClinics.branchId), isNull(attendanceClinics.archivedAt))),
  ];
  return {
    week: (employeeId) => (day) => {
      const shift = shiftOf(employeeId, day);
      return shift ? { start: shift.start, end: shift.end } : null;
    },
    day: shiftOf,
    placeOf: new Map(places.map((place) => [place.branchId!, place])),
  };
}

export type Attended = { userId: string; day: string; minutes: number };

/**
 * What each linked staff member checked in between two days, per day: regular
 * time plus approved overtime. A stretch still open is not counted -- nobody
 * knows yet how long it was.
 */
export async function attendedMinutes(db: Database, from: string, to: string, employeeIds?: readonly string[]): Promise<Attended[]> {
  if (employeeIds && employeeIds.length === 0) return [];
  const rows = await db
    .select({ employeeId: attendanceProfiles.employeeId, session: attendanceSessions })
    .from(attendanceSessions)
    .innerJoin(attendanceProfiles, and(isNotNull(attendanceProfiles.employeeId), eq(attendanceProfiles.userId, attendanceSessions.userId)))
    .where(
      and(
        gte(attendanceSessions.workDate, from), lte(attendanceSessions.workDate, to), isNotNull(attendanceSessions.checkOutAt),
        employeeIds ? inArray(attendanceProfiles.employeeId, [...employeeIds]) : undefined,
      ),
    );
  if (rows.length === 0) return [];
  const claims = await db.select().from(attendanceOvertime).where(inArray(attendanceOvertime.sessionId, rows.map((r) => r.session.id)));
  const now = new Date();
  return rows.map(({ employeeId, session }) => ({
    userId: employeeId!,
    day: session.workDate,
    minutes: summariseSession(session, claims.filter((c) => c.sessionId === session.id), now).workedMinutes,
  }));
}
