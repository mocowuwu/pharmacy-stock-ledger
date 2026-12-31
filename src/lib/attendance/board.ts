import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  attendanceClinics,
  attendanceDevices,
  attendanceFlags,
  attendanceOvertime,
  attendanceProfiles,
  attendanceSchedules,
  attendanceSessions,
  users,
} from "@/db/schema";
import { clinicSchedule } from "./link";
import { addDay, resolveWeek, shiftOn, type DayWeek, type Shift, type Week } from "./schedule";
import { addSummaries, summariseSession, type SessionSummary } from "./summary";

/**
 * What the owner's attendance screens read: every clinic on one page, and a
 * period added up per person. Takes an executor and no session, like the
 * reports, so the arithmetic is tested against a real database.
 */

export type PersonStatus =
  /** No shift today. */
  | "off"
  /** The shift has not started yet. */
  | "not_yet"
  /** The shift started past the grace period and they have not checked in. */
  | "missing"
  /** The whole shift passed without a check-in. */
  | "absent"
  /** Checked in now. */
  | "in"
  /** Checked in and out today. */
  | "out";

export type BoardPerson = {
  userId: string;
  fullName: string;
  username: string;
  suspended: boolean;
  device: { status: string; code: string; name: string } | null;
  shift: Shift | null;
  /** Minutes after the shift's start that still count as on time: theirs, or the clinic's. */
  graceMinutes: number;
  status: PersonStatus;
  firstIn: Date | null;
  lastOut: Date | null;
  /** Each stretch between a check-in and its check-out (null while still in), oldest first. */
  spans: Array<{ start: Date; end: Date | null }>;
  /** Live: where the newest report placed them. Null when not on shift. */
  insideNow: boolean | null;
  lastContactAt: Date | null;
  summary: ReturnType<typeof addSummaries>;
  openFlags: number;
  pendingOvertime: number;
};

export type BoardClinic = {
  clinic: typeof attendanceClinics.$inferSelect;
  people: BoardPerson[];
  totals: {
    people: number;
    scheduled: number;
    present: number;
    inNow: number;
    late: number;
    missing: number;
    workedMinutes: number;
    openFlags: number;
  };
};

type Roster = Awaited<ReturnType<typeof rosterOf>>;

/** Every attendee with a clinic, their week, and their current phone. */
async function rosterOf(db: Database, days: readonly string[]) {
  const people = await db
    .select({
      userId: users.id,
      fullName: users.fullName,
      username: users.username,
      status: users.status,
      clinicId: attendanceProfiles.clinicId,
      graceMinutes: attendanceProfiles.graceMinutes,
      employeeId: attendanceProfiles.employeeId,
    })
    .from(attendanceProfiles)
    .innerJoin(users, eq(users.id, attendanceProfiles.userId))
    .where(eq(users.kind, "attendee"))
    .orderBy(asc(users.fullName));

  const schedules = await db.select().from(attendanceSchedules);
  const devices = await db
    .select()
    .from(attendanceDevices)
    .where(inArray(attendanceDevices.status, ["approved", "pending"]))
    .orderBy(asc(attendanceDevices.requestedAt));

  // Somebody linked to a staff member works the hours the clinic gives them.
  const schedule = await clinicSchedule(db, days);
  const weeks = new Map<string, Week | DayWeek>();
  for (const person of people) {
    weeks.set(
      person.userId,
      person.employeeId ? schedule.week(person.employeeId) : resolveWeek(
        schedules.filter((s) => s.clinicId === person.clinicId && s.userId === null),
        schedules.filter((s) => s.userId === person.userId),
      ),
    );
  }
  const deviceOf = new Map<string, (typeof devices)[number]>();
  for (const device of devices) {
    const current = deviceOf.get(device.userId);
    // The approved phone wins over a newer request waiting beside it.
    if (!current || current.status !== "approved") deviceOf.set(device.userId, device);
  }
  /** The place somebody belongs to on a day: the one at the location their schedule names, or their own. */
  const placeOn = (person: (typeof people)[number], day: string) => {
    const branchId = person.employeeId ? schedule.day(person.employeeId, day)?.branchId : undefined;
    return (branchId && schedule.placeOf.get(branchId)?.id) || person.clinicId;
  };
  return { people, weeks, deviceOf, placeOn };
}

async function sessionsOn(db: Database, from: string, to: string, userIds: string[]) {
  if (userIds.length === 0) return { sessions: [], claims: [] };
  const sessions = await db
    .select()
    .from(attendanceSessions)
    .where(
      and(
        gte(attendanceSessions.workDate, from),
        lte(attendanceSessions.workDate, to),
        inArray(attendanceSessions.userId, userIds),
      ),
    )
    .orderBy(asc(attendanceSessions.checkInAt));
  const claims =
    sessions.length === 0
      ? []
      : await db
          .select()
          .from(attendanceOvertime)
          .where(
            inArray(
              attendanceOvertime.sessionId,
              sessions.map((s) => s.id),
            ),
          );
  return { sessions, claims };
}

function statusFor(
  shift: Shift | null,
  graceMinutes: number,
  sessions: Array<{ checkOutAt: Date | null }>,
  now: Date,
): PersonStatus {
  if (sessions.some((s) => s.checkOutAt === null)) return "in";
  if (sessions.length > 0) return "out";
  if (!shift) return "off";
  if (now < shift.start) return "not_yet";
  if (now >= shift.end) return "absent";
  return now.getTime() > shift.start.getTime() + graceMinutes * 60_000 ? "missing" : "not_yet";
}

/** Every clinic, and everyone at it, on one day. */
/**
 * The clinics, each with how many active attendees work there and its own
 * week (the clinic's schedule rows, not anyone's own days).
 *
 * The count is a correlated subquery written out with aliases. On a select
 * from one table drizzle drops the table name from an interpolated column,
 * so `${attendanceClinics.id}` inside the subquery rendered as a bare "id"
 * -- which Postgres read as users.id, and every clinic counted nobody.
 */
export async function clinicsWithHeadcount(db: Database, options: { includeArchived?: boolean } = {}) {
  const rows = await db
    .select({
      clinic: attendanceClinics,
      people: sql<number>`(
        select count(*)::int from attendance_profiles p
        inner join users u on u.id = p.user_id
        where p.clinic_id = attendance_clinics.id and u.status = 'active' and u.kind = 'attendee'
      )`,
    })
    .from(attendanceClinics)
    .where(options.includeArchived ? undefined : isNull(attendanceClinics.archivedAt))
    .orderBy(asc(attendanceClinics.name));
  const schedules = await db.select().from(attendanceSchedules).where(isNull(attendanceSchedules.userId));
  return rows.map((row) => ({
    ...row.clinic,
    people: row.people,
    week: schedules.filter((s) => s.clinicId === row.clinic.id),
  }));
}

export async function dayBoard(db: Database, day: string, now: Date = new Date()): Promise<BoardClinic[]> {
  const clinics = await db
    .select()
    .from(attendanceClinics)
    .where(isNull(attendanceClinics.archivedAt))
    .orderBy(asc(attendanceClinics.name));
  const roster: Roster = await rosterOf(db, [day]);
  const { sessions, claims } = await sessionsOn(
    db,
    day,
    day,
    roster.people.map((p) => p.userId),
  );
  const flags = await db
    .select({ userId: attendanceFlags.userId, sessionId: attendanceFlags.sessionId })
    .from(attendanceFlags)
    .where(isNull(attendanceFlags.reviewedAt));
  const pendingClaims = await db
    .select({ userId: attendanceOvertime.userId })
    .from(attendanceOvertime)
    .where(eq(attendanceOvertime.status, "pending"));

  return clinics.map((clinic) => {
    const people: BoardPerson[] = roster.people
      .filter((p) => roster.placeOn(p, day) === clinic.id)
      .map((person) => {
        const grace = person.graceMinutes ?? clinic.graceMinutes;
        const shift = shiftOn(roster.weeks.get(person.userId) ?? {}, day, clinic.timezone);
        const mine = sessions.filter((s) => s.userId === person.userId);
        const parts: SessionSummary[] = mine.map((s) =>
          summariseSession(
            s,
            claims.filter((c) => c.sessionId === s.id),
            now,
          ),
        );
        const open = mine.find((s) => s.checkOutAt === null) ?? null;
        const device = roster.deviceOf.get(person.userId);
        const closed = mine.filter((s) => s.checkOutAt !== null);
        return {
          userId: person.userId,
          fullName: person.fullName,
          username: person.username,
          suspended: person.status !== "active",
          device: device ? { status: device.status, code: device.code, name: device.name } : null,
          shift,
          graceMinutes: grace,
          status: statusFor(shift, grace, mine, now),
          firstIn: mine[0]?.checkInAt ?? null,
          lastOut: open ? null : (closed[closed.length - 1]?.checkOutAt ?? null),
          spans: mine.map((s) => ({ start: s.checkInAt, end: s.checkOutAt })),
          insideNow: open ? open.lastInsideAt.getTime() >= open.lastContactAt.getTime() : null,
          lastContactAt: open?.lastContactAt ?? null,
          summary: addSummaries(parts),
          openFlags: flags.filter((f) => f.userId === person.userId).length,
          pendingOvertime: pendingClaims.filter((c) => c.userId === person.userId).length,
        };
      });

    // Who needs looking at first: on shift but not in, then flagged, then the rest.
    const order: Record<PersonStatus, number> = {
      missing: 0,
      in: 1,
      not_yet: 2,
      out: 3,
      absent: 4,
      off: 5,
    };
    people.sort(
      (a, b) =>
        order[a.status] - order[b.status] ||
        b.openFlags - a.openFlags ||
        a.fullName.localeCompare(b.fullName),
    );

    return {
      clinic,
      people,
      totals: {
        people: people.length,
        scheduled: people.filter((p) => p.shift !== null).length,
        present: people.filter((p) => p.status === "in" || p.status === "out").length,
        inNow: people.filter((p) => p.status === "in").length,
        late: people.filter((p) => p.summary.lateCount > 0).length,
        missing: people.filter((p) => p.status === "missing" || p.status === "absent").length,
        workedMinutes: people.reduce((sum, p) => sum + p.summary.workedMinutes, 0),
        openFlags: people.reduce((sum, p) => sum + p.openFlags, 0),
      },
    };
  });
}

export type PeriodRow = {
  userId: string;
  fullName: string;
  username: string;
  clinicId: string;
  clinicName: string;
  daysWorked: number;
  daysScheduled: number;
  daysAbsent: number;
  /** Every day in the period that had a shift, worked or not. */
  scheduledDays: string[];
  totals: ReturnType<typeof addSummaries>;
  days: Array<{
    workDate: string;
    shift: Shift | null;
    firstIn: Date | null;
    lastOut: Date | null;
    summary: ReturnType<typeof addSummaries>;
  }>;
};

/**
 * A period, per person and per day. A scheduled day with no check-in is
 * absent once it has passed; today, still running, is not counted absent.
 */
export async function periodReport(
  db: Database,
  from: string,
  to: string,
  today: string,
  now: Date = new Date(),
): Promise<PeriodRow[]> {
  const clinics = await db.select().from(attendanceClinics);
  const clinicById = new Map(clinics.map((c) => [c.id, c]));
  const asked: string[] = [];
  for (let day = from; day <= to; day = addDay(day, 1)) asked.push(day);
  const roster = await rosterOf(db, asked);
  const { sessions, claims } = await sessionsOn(
    db,
    from,
    to,
    roster.people.map((p) => p.userId),
  );

  const rows: PeriodRow[] = [];
  for (const person of roster.people) {
    const clinic = clinicById.get(person.clinicId);
    if (!clinic) continue;
    const mine = sessions.filter((s) => s.userId === person.userId);
    const week = roster.weeks.get(person.userId) ?? {};
    const days: PeriodRow["days"] = [];
    const scheduledDays: string[] = [];
    let scheduled = 0;
    let absent = 0;
    for (let day = from; day <= to; day = addDay(day, 1)) {
      const shift = shiftOn(week, day, clinic.timezone);
      const onDay = mine.filter((s) => s.workDate === day);
      if (shift) {
        scheduled += 1;
        scheduledDays.push(day);
        if (onDay.length === 0 && day < today) absent += 1;
      }
      if (onDay.length === 0) continue;
      const summary = addSummaries(
        onDay.map((s) =>
          summariseSession(
            s,
            claims.filter((c) => c.sessionId === s.id),
            now,
          ),
        ),
      );
      const last = onDay[onDay.length - 1];
      days.push({
        workDate: day,
        shift,
        firstIn: onDay[0].checkInAt,
        lastOut: last.checkOutAt,
        summary,
      });
    }
    const all = mine.map((s) =>
      summariseSession(
        s,
        claims.filter((c) => c.sessionId === s.id),
        now,
      ),
    );
    const totals = addSummaries(all);
    // A late arrival is counted once per day, not once per stretch of the day.
    totals.lateCount = days.filter((d) => d.summary.lateCount > 0).length;
    rows.push({
      userId: person.userId,
      fullName: person.fullName,
      username: person.username,
      clinicId: clinic.id,
      clinicName: clinic.name,
      daysWorked: days.length,
      daysScheduled: scheduled,
      daysAbsent: absent,
      scheduledDays,
      totals,
      days,
    });
  }
  rows.sort((a, b) => a.clinicName.localeCompare(b.clinicName) || a.fullName.localeCompare(b.fullName));
  return rows;
}
