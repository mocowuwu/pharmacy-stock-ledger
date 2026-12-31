import "server-only";

import { isNotNull, notInArray, and, asc, desc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  attendanceSessions,
  attendanceOvertime,
  accessLevels, accessLevelUsers, clinicEmployees, clinicShiftDays, clinicShifts, closedDays, employeePay, items, payExceptions, payProfiles, payrollLines, payrolls,
  services, timeEntries, userPermissions, users,
} from "@/db/schema";
import { instantAt } from "@/lib/attendance/schedule";
import { can, PERMISSION_TEMPLATES } from "@/lib/auth/permissions";
import { branchesOfUsers } from "@/lib/branches/access";
import { allBranches } from "@/lib/branches/branches";
import { archiveAccessLevel, assignLevel, saveAccessLevel, type LevelInput } from "@/lib/clinic/access";
import { endAppointment } from "@/lib/clinic/checkout";
import { loadShifts } from "@/lib/clinic/book";
import { futureVisits, saveEmployee, saveWeek, setClosedDay, type EmployeeInput, type WeekInput } from "@/lib/clinic/catalogue";
import { ClinicError } from "@/lib/clinic/errors";
import { loadOptions } from "@/lib/clinic/options";
import { CLINIC_REPORTS } from "@/lib/clinic/reporting/catalogue";
import { minutesFrom } from "@/lib/clinic/scheduling";
import {
  archivePayProfile, nextPeriod, recalculatePayroll, runPayroll, saveEmployeePay, savePayExceptions, savePayProfile, voidPayroll,
  type EmployeePayInput, type ExceptionInput, type PayrollInput, type PayRules,
} from "@/lib/clinic/payroll";
import { clockIn, clockOut, entryMinutes, openEntry, saveTimeEntry, voidTimeEntry, type EntryInput } from "@/lib/clinic/timeclock";
import { addDays, pharmacyTimezone, today } from "@/lib/format/date";
import { createUser, setUserStatus } from "../users";
import { assertClinics, clinicRead, clinicWrite } from "./write";

/* ---------------------------------------------------------------- people */

/** Saves somebody, and when they stop working here what becomes of their visits. */
export async function writeEmployeeRecord(input: EmployeeInput & { cancelFuture?: boolean; suspend?: boolean }) {
  const saved = await clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      const [before] = await tx.select({ branchId: clinicEmployees.branchId }).from(clinicEmployees).where(eq(clinicEmployees.userId, input.userId));
      const week = await tx.select({ branchId: clinicShifts.branchId }).from(clinicShifts).where(eq(clinicShifts.userId, input.userId));
      assertClinics(session, [input.details?.branchId, ...(input.week ?? []).map((w) => w.branchId)], [before?.branchId ?? null, ...week.map((w) => w.branchId)]);
      const row = await saveEmployee(tx, input, session.user.id);
      let cancelled = 0;
      if (!input.active && input.cancelFuture) {
        for (const visit of (await futureVisits(tx, input.userId)).filter((v) => !v.shared)) {
          // Deposits stay with the clinic as credit the client can spend.
          await endAppointment(tx, { ticketId: visit.id, as: "cancelled", reason: row.displayName, refund: "credit" }, session.user.id);
          cancelled += 1;
        }
      }
      return { row, cancelled };
    },
    ({ row, cancelled }) => ({
      action: "employee_saved", entityType: "employees", entityId: row.userId,
      after: { name: row.displayName, active: row.active, onBook: row.onBook, contractor: row.contractor, cancelled },
    }),
  );
  if (!input.active && input.suspend) await setUserStatus(input.userId, "suspended");
  return { cancelled: saved.cancelled };
}

/**
 * Which reports somebody may open, out of those their permissions allow; null
 * is all of them. It only ever takes away: a report on the list that their
 * permissions do not cover stays shut.
 */
export async function writeReportList(userId: string, list: string[] | null) {
  const reports = list && CLINIC_REPORTS.filter((key) => list.includes(key));
  await clinicWrite(
    "users.manage",
    async (tx) => {
      const [person] = await tx.select({ isOwner: users.isOwner }).from(users).where(eq(users.id, userId));
      if (person?.isOwner) throw new ClinicError("owner_reports");
      const [row] = await tx.update(clinicEmployees).set({ reports, updatedAt: new Date() }).where(eq(clinicEmployees.userId, userId)).returning({ id: clinicEmployees.userId });
      if (!row) throw new ClinicError("employee_not_found");
    },
    () => ({ action: "report_list_saved", entityType: "employees", entityId: userId, after: { reports } }),
  );
}

export async function writeWeek(userId: string, week: WeekInput) {
  await clinicWrite("clinic.manage", async (tx, session) => {
    const before = await tx.select({ branchId: clinicShifts.branchId }).from(clinicShifts).where(eq(clinicShifts.userId, userId));
    assertClinics(session, week.map((w) => w.branchId), before.map((w) => w.branchId));
    await saveWeek(tx, userId, week);
  }, () => ({
    action: "week_saved", entityType: "employees", entityId: userId, after: { week },
  }));
}

/**
 * The hours, over some days, of everybody who works at the clinic that is open
 * or may, with days off and closures. A day spent at another one says where.
 */
export async function teamSchedule(from: string, days: number) {
  const { db, session } = await clinicRead("clinic.manage");
  const list = Array.from({ length: days }, (_, i) => addDays(from, i));
  const [everybody, shiftOf, exceptions, closed, places] = await Promise.all([
    db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, home: clinicEmployees.branchId, isOwner: users.isOwner }).from(clinicEmployees)
      .innerJoin(users, eq(users.id, clinicEmployees.userId))
      .where(eq(clinicEmployees.active, true)).orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName)),
    loadShifts(db, list),
    db.select().from(clinicShiftDays).where(inArray(clinicShiftDays.day, list)),
    db.select().from(closedDays).where(gte(closedDays.day, from)).orderBy(asc(closedDays.day)),
    allBranches(db),
  ]);
  const here = session.branch.id;
  const opens = await branchesOfUsers(db, everybody.map((p) => p.id));
  const people = everybody.filter((p) => p.home === here || (!p.isOwner && opens.get(p.id)!.includes(here)) || list.some((day) => shiftOf(p.id, day)?.branchId === here));
  const shut = closed.filter((c) => c.branchId === here);
  return {
    days: list, here, clinics: session.branches.length > 1 ? session.branches.map(({ id, name }) => ({ id, name })) : [],
    closed: shut.map(({ day, reason }) => ({ day, reason, everywhere: places.length > 1 && places.every((b) => closed.some((c) => c.day === day && c.branchId === b.id)) })),
    people: people.map(({ id, name, home }) => ({
      id, name, home,
      days: list.map((day) => {
        const own = exceptions.find((e) => e.userId === id && e.day === day);
        const shift = shiftOf(id, day);
        return { day, shift, elsewhere: shift && shift.branchId !== here ? (places.find((b) => b.id === shift.branchId)?.name ?? "") : null, differs: own != null, reason: own?.reason ?? null };
      }),
    })),
  };
}

export async function employeeFuture(userId: string) {
  const { db } = await clinicRead("clinic.manage");
  const visits = await futureVisits(db, userId);
  return { alone: visits.filter((v) => !v.shared).length, shared: visits.filter((v) => v.shared).length };
}

/** Shuts the clinic that is open for a day, or every one this person may open. */
export async function writeClosedDay({ everywhere, ...input }: Omit<Parameters<typeof setClosedDay>[1], "branchIds"> & { everywhere?: boolean }) {
  return clinicWrite("clinic.manage", async (tx, session) => {
    const branchIds = everywhere ? session.branches.map((b) => b.id) : [session.branch.id];
    await setClosedDay(tx, { ...input, branchIds }, session.user.id);
    return branchIds;
  }, (clinics) => ({
    action: input.closed ? "day_closed" : "day_opened", entityType: "settings", after: { day: input.day, reason: input.reason, clinics },
  }));
}

/* ------------------------------------------------------------ access levels */

export async function listAccess() {
  const { db } = await clinicRead("users.manage");
  const [levels, people] = await Promise.all([
    db.select().from(accessLevels).where(isNull(accessLevels.archivedAt)).orderBy(asc(accessLevels.name)),
    db
      .select({ id: users.id, name: users.fullName, username: users.username, isOwner: users.isOwner, levelId: accessLevelUsers.levelId })
      .from(users)
      .leftJoin(accessLevelUsers, eq(accessLevelUsers.userId, users.id))
      .where(and(eq(users.status, "active"), ne(users.kind, "attendee")))
      .orderBy(asc(users.fullName)),
  ]);
  return {
    levels, people,
    /** Ready-made starting points for a new level. */
    starts: Object.entries(PERMISSION_TEMPLATES).map(([key, permissions]) => ({ key, permissions: [...permissions] as string[] })),
  };
}

export async function writeAccessLevel(input: LevelInput) {
  return clinicWrite("users.manage", (tx, session) => saveAccessLevel(tx, input, session.user.id), (l) => ({
    action: "access_level_saved", entityType: "access_levels", entityId: l.id, after: { name: l.name, permissions: l.permissions, people: l.people },
  }));
}

export async function removeAccessLevel(id: string) {
  return clinicWrite("users.manage", (tx, session) => archiveAccessLevel(tx, id, session.user.id), (l) => ({
    action: "access_level_archived", entityType: "access_levels", entityId: l.id, after: { name: l.name },
  }));
}

export async function setAccessLevel(input: { userId: string; levelId: string | null; permissions?: string[] }) {
  return clinicWrite("users.manage", (tx, session) => assignLevel(tx, input, session.user.id), () => ({
    action: "access_level_given", entityType: "users", entityId: input.userId,
    after: { levelId: input.levelId, ...(input.levelId ? null : { permissions: input.permissions }) },
  }));
}

/** One person's level and what they may do now. */
export async function readAccess(userId: string) {
  const [{ levels, people, starts }, { db }] = await Promise.all([listAccess(), clinicRead("users.manage")]);
  const own = await db.select({ permission: userPermissions.permission }).from(userPermissions).where(eq(userPermissions.userId, userId));
  return { levels, starts, person: people.find((p) => p.id === userId) ?? null, permissions: own.map((p) => p.permission) };
}

/** An account for somebody new, on a level or a ready-made starting point. The password is handed over once and kept nowhere. */
export async function addLogin(input: { fullName: string; username: string; access: string }) {
  const { session } = await clinicRead("users.manage");
  const { levels, starts } = await listAccess();
  const level = levels.find((l) => l.id === input.access);
  const made = await createUser({
    username: input.username, fullName: input.fullName, locale: session.user.locale === "en" ? "en" : "id", isPharmacist: false,
    permissions: level?.permissions ?? starts.find((s) => s.key === input.access)?.permissions ?? [],
  });
  if (level) await setAccessLevel({ userId: made.userId, levelId: level.id });
  return made;
}

/* --------------------------------------------------------------- time clock */

/** Whether the person signed in is on the clock; null for somebody not on staff here. */
export async function myClock() {
  const { session, db } = await clinicRead("clinic.view");
  const [me] = await db.select({ active: clinicEmployees.active }).from(clinicEmployees).where(eq(clinicEmployees.userId, session.user.id));
  if (!me?.active) return null;
  return { since: (await openEntry(db, session.user.id))?.inAt ?? null };
}

export async function punchClock(input: { on: boolean; comment?: string | null }) {
  return clinicWrite(
    "clinic.view",
    (tx, session) => (input.on ? clockIn(tx, session.user.id) : clockOut(tx, session.user.id, input.comment)),
    (e) => ({ action: input.on ? "clocked_in" : "clocked_out", entityType: "time_entries", entityId: e.id }),
  );
}

const localDay = (column: unknown, zone: string) => sql<string>`(${column} at time zone ${zone})::date`;

/** Hours worked: everybody's for a manager, one's own for anybody else. */
export async function listTime(filter: { from: string; to: string; employeeId?: string | null }) {
  const { session, db } = await clinicRead("clinic.view");
  const all = can(session.grant, "clinic.manage");
  const zone = pharmacyTimezone();
  const only = all ? filter.employeeId : session.user.id;
  const [rows, people] = await Promise.all([
    db
      .select({
        id: timeEntries.id, userId: timeEntries.userId, name: clinicEmployees.displayName, inAt: timeEntries.inAt, outAt: timeEntries.outAt,
        comment: timeEntries.comment, day: sql<string>`${localDay(timeEntries.inAt, zone)}::text`, minutes: sql<number | null>`${entryMinutes}`,
        by: users.fullName, fixed: sql<boolean>`${timeEntries.createdBy} <> ${timeEntries.userId}`,
      })
      .from(timeEntries)
      .innerJoin(clinicEmployees, eq(clinicEmployees.userId, timeEntries.userId))
      .innerJoin(users, eq(users.id, timeEntries.createdBy))
      .where(
        and(
          isNull(timeEntries.voidedAt),
          sql`${localDay(timeEntries.inAt, zone)} between ${filter.from} and ${filter.to}`,
          only ? eq(timeEntries.userId, only) : undefined,
        ),
      )
      .orderBy(desc(timeEntries.inAt)),
    all
      ? db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName }).from(clinicEmployees)
          .where(eq(clinicEmployees.active, true)).orderBy(asc(clinicEmployees.displayName))
      : Promise.resolve([]),
  ]);
  return { rows, people, mayEdit: all };
}
export type TimeRow = Awaited<ReturnType<typeof listTime>>["rows"][number];

export type TimeInput = { id?: string | null; userId: string; day: string; inMinute: number; outMinute: number | null; comment?: string | null };

/** Times are the clinic's, not the browser's; an end before the start is the next day. */
export async function writeTimeEntry(input: TimeInput) {
  const minute = (n: number) => Number.isInteger(n) && n >= 0 && n <= 1440;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(input.day) || !minute(input.inMinute) || (input.outMinute != null && !minute(input.outMinute))) {
    throw new ClinicError("invalid_time");
  }
  const entry = (): EntryInput => {
    const zone = pharmacyTimezone();
    const inAt = instantAt(input.day, input.inMinute, zone);
    const span = input.outMinute == null ? null : (input.outMinute - input.inMinute + 1440) % 1440;
    return { id: input.id, userId: input.userId, inAt, outAt: span == null ? null : minutesFrom(inAt, span), comment: input.comment };
  };
  return clinicWrite("clinic.manage", (tx, session) => saveTimeEntry(tx, entry(), session.user.id), (e) => ({
    action: input.id ? "time_corrected" : "time_added", entityType: "time_entries", entityId: e.id,
    after: { userId: e.userId, in: e.inAt, out: e.outAt, replaces: e.replacesId },
  }));
}

export async function removeTimeEntry(id: string) {
  return clinicWrite("clinic.manage", (tx, session) => voidTimeEntry(tx, id, session.user.id), (e) => ({
    action: "time_voided", entityType: "time_entries", entityId: e.id, after: { userId: e.userId, in: e.inAt, out: e.outAt },
  }));
}

/* ------------------------------------------------------------------ payroll */

export async function listPayrolls() {
  const { db } = await clinicRead("clinic.payroll");
  // Whose hours come from attendance rather than the time clock.
  const linked = db.select({ id: employeePay.attendanceUserId }).from(employeePay).where(isNotNull(employeePay.attendanceUserId));
  const onAttendance = db.select({ id: employeePay.userId }).from(employeePay).where(isNotNull(employeePay.attendanceUserId));
  const [runs, next, [open], [attending], [waiting]] = await Promise.all([
    db
      .select({
        id: payrolls.id, from: payrolls.fromDay, to: payrolls.toDay, payDay: payrolls.payDay, comment: payrolls.comment, by: users.fullName,
        people: sql<number>`(select count(*)::int from clinic.payroll_lines l where l.payroll_id = "clinic"."payrolls"."id")`,
        total: sql<number>`(select coalesce(sum(l.total), 0) from clinic.payroll_lines l where l.payroll_id = "clinic"."payrolls"."id")`.mapWith(Number),
      })
      .from(payrolls)
      .innerJoin(users, eq(users.id, payrolls.createdBy))
      .where(isNull(payrolls.voidedAt))
      .orderBy(desc(payrolls.toDay))
      .limit(100),
    nextPeriod(db),
    db.select({ n: sql<number>`count(*)::int` }).from(timeEntries)
      .where(and(isNull(timeEntries.outAt), isNull(timeEntries.voidedAt), notInArray(timeEntries.userId, onAttendance))),
    db.select({ n: sql<number>`count(*)::int` }).from(attendanceSessions)
      .where(and(isNull(attendanceSessions.checkOutAt), inArray(attendanceSessions.userId, linked))),
    db.select({ n: sql<number>`count(*)::int` }).from(attendanceOvertime)
      .where(and(eq(attendanceOvertime.status, "pending"), inArray(attendanceOvertime.userId, linked))),
  ]);
  return { runs, next: { ...next, payDay: today() }, today: today(), stillIn: open.n + attending.n, pendingOvertime: waiting.n };
}

export async function readPayroll(id: string) {
  const { db } = await clinicRead("clinic.payroll");
  const [run] = await db
    .select({ run: payrolls, by: users.fullName }).from(payrolls).innerJoin(users, eq(users.id, payrolls.createdBy)).where(eq(payrolls.id, id));
  if (!run) return null;
  const [people, [later]] = await Promise.all([
    db
      .select({ line: payrollLines, name: clinicEmployees.displayName })
      .from(payrollLines)
      .innerJoin(clinicEmployees, eq(clinicEmployees.userId, payrollLines.userId))
      .where(eq(payrollLines.payrollId, id))
      .orderBy(asc(clinicEmployees.displayName)),
    db.select({ id: payrolls.id }).from(payrolls).where(and(isNull(payrolls.voidedAt), sql`${payrolls.fromDay} > ${run.run.toDay}`)).limit(1),
  ]);
  return { ...run.run, by: run.by, latest: !later && !run.run.voidedAt, people: people.map(({ line, name }) => ({ ...line, name })) };
}
export type PayrollRun = NonNullable<Awaited<ReturnType<typeof readPayroll>>>;

const runAudit = (action: string) => (r: { id: string; fromDay: string; toDay: string }) =>
  ({ action, entityType: "payrolls", entityId: r.id, after: { from: r.fromDay, to: r.toDay } });

export async function createPayroll(input: PayrollInput) {
  return (await clinicWrite("clinic.payroll", (tx, s) => runPayroll(tx, input, s.user.id), runAudit("payroll_run"))).id;
}
export async function redoPayroll(id: string) {
  return (await clinicWrite("clinic.payroll", (tx, s) => recalculatePayroll(tx, id, s.user.id), runAudit("payroll_recalculated"))).id;
}
export async function dropPayroll(id: string) {
  await clinicWrite("clinic.payroll", (tx, s) => voidPayroll(tx, id, s.user.id), runAudit("payroll_voided"));
}

/** Rates for everybody at a glance, the shared profiles, and one person's own. */
export async function readRates() {
  const { db } = await clinicRead("clinic.payroll");
  const [people, profiles, general, options, offered] = await Promise.all([
    db
      .select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, contractor: clinicEmployees.contractor, pay: employeePay, profile: payProfiles.name })
      .from(clinicEmployees)
      .leftJoin(employeePay, eq(employeePay.userId, clinicEmployees.userId))
      .leftJoin(payProfiles, eq(payProfiles.id, employeePay.profileId))
      .where(eq(clinicEmployees.active, true))
      .orderBy(asc(clinicEmployees.displayName)),
    db.select().from(payProfiles).where(isNull(payProfiles.archivedAt)).orderBy(asc(payProfiles.name)),
    exceptionRows(db, null),
    loadOptions(db),
    db.select({ id: services.id, name: services.name }).from(services).where(isNull(services.archivedAt)).orderBy(asc(services.name)),
  ]);
  return { people, profiles, general, options: options.payroll, services: offered };
}

function exceptionRows(db: Awaited<ReturnType<typeof clinicRead>>["db"], userId: string | null) {
  return db
    .select({
      serviceId: payExceptions.serviceId, itemId: payExceptions.itemId, percent: payExceptions.percent, value: payExceptions.value,
      name: sql<string>`coalesce(${services.name}, ${items.genericName} || coalesce(' ' || ${items.strength}, ''))`,
    })
    .from(payExceptions)
    .leftJoin(services, eq(services.id, payExceptions.serviceId))
    .leftJoin(items, eq(items.id, payExceptions.itemId))
    .where(userId ? eq(payExceptions.userId, userId) : isNull(payExceptions.userId))
    .orderBy(sql`5`);
}

export async function readEmployeePay(userId: string) {
  const { db } = await clinicRead("clinic.payroll");
  const [[person], [pay], profiles, exceptions, offered, attendees] = await Promise.all([
    db.select({ name: clinicEmployees.displayName, contractor: clinicEmployees.contractor }).from(clinicEmployees).where(eq(clinicEmployees.userId, userId)),
    db.select().from(employeePay).where(eq(employeePay.userId, userId)),
    db.select({ id: payProfiles.id, name: payProfiles.name }).from(payProfiles).where(isNull(payProfiles.archivedAt)).orderBy(asc(payProfiles.name)),
    exceptionRows(db, userId),
    db.select({ id: services.id, name: services.name }).from(services).where(isNull(services.archivedAt)).orderBy(asc(services.name)),
    // Attendance accounts nobody else is already paid for.
    db.select({ id: users.id, name: users.fullName }).from(users)
      .where(and(
        eq(users.kind, "attendee"),
        sql`not exists (select 1 from clinic.employee_pay p where p.attendance_user_id = "users"."id" and p.user_id <> ${userId})`,
      ))
      .orderBy(asc(users.fullName)),
  ]);
  if (!person) return null;
  return { ...person, pay: pay ?? null, profiles, exceptions, services: offered, attendees };
}

export async function writeEmployeePay(input: EmployeePayInput) {
  await clinicWrite("clinic.payroll", (tx, s) => saveEmployeePay(tx, input, s.user.id), (p) => ({
    action: "pay_saved", entityType: "employees", entityId: p.userId,
    after: { attendanceUserId: p.attendanceUserId, hourly: p.hourly, fixed: p.fixed, higherOf: p.higherOf, profileId: p.profileId, service: p.service, product: p.product, packageSale: p.packageSale },
  }));
}

export async function writePayProfile(input: PayRules & { id?: string | null; name: string }) {
  await clinicWrite("clinic.payroll", (tx) => savePayProfile(tx, input), (p) => ({
    action: "pay_profile_saved", entityType: "pay_profiles", entityId: p.id, after: { name: p.name, service: p.service, product: p.product, packageSale: p.packageSale },
  }));
}

export async function removePayProfile(id: string) {
  await clinicWrite("clinic.payroll", (tx) => archivePayProfile(tx, id), (p) => ({
    action: "pay_profile_archived", entityType: "pay_profiles", entityId: p.id, after: { name: p.name },
  }));
}

/** Rates for single services and products that apply to everybody. */
export async function writeGeneralExceptions(list: ExceptionInput[]) {
  await clinicWrite("clinic.payroll", (tx) => savePayExceptions(tx, null, list), () => ({
    action: "pay_exceptions_saved", entityType: "pay_profiles", after: { list },
  }));
}

