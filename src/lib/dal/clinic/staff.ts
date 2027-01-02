import "server-only";

import { and, asc, desc, eq, gte, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  accessLevels, accessLevelUsers, clinicEmployees, clinicShiftDays, clinicShifts, closedDays, employeePay, items, payExceptions, payProfiles, payrollLines, payrolls,
  services, timeEntries, userPermissions, users,
} from "@/db/schema";
import type { Database } from "@/db";
import { instantAt } from "@/lib/attendance/schedule";
import type { ActiveSession } from "@/lib/auth/session";
import { can, PERMISSION_TEMPLATES } from "@/lib/auth/permissions";
import { branchesOfUsers } from "@/lib/branches/access";
import { allBranches } from "@/lib/branches/branches";
import { clinicsSeparate, listedAt, staffListedAt } from "@/lib/branches/separate";
import { archiveAccessLevel, assignLevel, saveAccessLevel, type LevelInput } from "@/lib/clinic/access";
import { endAppointment } from "@/lib/clinic/checkout";
import { loadShifts } from "@/lib/clinic/book";
import { futureVisits, saveEmployee, saveWeek, setClosedDay, type EmployeeInput, type WeekInput } from "@/lib/clinic/catalogue";
import { ClinicError } from "@/lib/clinic/errors";
import { loadOptions } from "@/lib/clinic/options";
import { CLINIC_REPORTS } from "@/lib/clinic/reporting/catalogue";
import { minutesFrom } from "@/lib/clinic/scheduling";
import {
  archivePayProfile, exceptionsAt, nextPeriod, payrollWarnings, recalculatePayroll, runPayroll, sameRuns, saveEmployeePay, savePayExceptions, savePayProfile, voidPayroll, workedDays,
  type EmployeePayInput, type ExceptionInput, type PayrollInput, type PayRules, type PayScope,
} from "@/lib/clinic/payroll";
import { clockIn, clockOut, entryMinutes, saveTimeEntry, voidTimeEntry, type EntryInput } from "@/lib/clinic/timeclock";
import { addDays, pharmacyTimezone, today } from "@/lib/format/date";
import { assertKnown, isMine, mine } from "../branches";
import { createUser, setUserStatus } from "../users";
import { assertClinics, assertMyStaff, clinicRead, clinicWrite, onStaff } from "./write";

/* ---------------------------------------------------------------- people */

/** Saves somebody, and when they stop working here what becomes of their visits. */
export async function writeEmployeeRecord(input: EmployeeInput & { cancelFuture?: boolean; suspend?: boolean }) {
  const saved = await clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      await assertMyStaff(tx, session, [input.userId]);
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
    async (tx, session) => {
      await assertMyStaff(tx, session, [userId]);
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
    await assertMyStaff(tx, session, [userId]);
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
  const { db, session } = await clinicRead("clinic.manage");
  await assertMyStaff(db, session, [userId]);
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

export async function punchClock(input: { on: boolean; comment?: string | null }) {
  return clinicWrite(
    onStaff,
    async (tx, session) => {
      if (!input.on) return clockOut(tx, session.user.id, input.comment);
      // Hiding the button is not enough: a screen opened before the switch still has it.
      if (!(await loadOptions(tx, session.branch.id)).timeClock.button) throw new ClinicError("clock_off");
      return clockIn(tx, session.user.id);
    },
    (e) => ({ action: input.on ? "clocked_in" : "clocked_out", entityType: "time_entries", entityId: e.id }),
  );
}

const localDay = (column: unknown, zone: string) => sql<string>`(${column} at time zone ${zone})::date`;

/** Hours worked: everybody's for a manager, one's own for anybody else. */
export async function listTime(filter: { from: string; to: string; employeeId?: string | null }) {
  const { session, db } = await clinicRead(onStaff);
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
          only ? eq(timeEntries.userId, only) : staffListedAt(session.branch.id),
        ),
      )
      .orderBy(desc(timeEntries.inAt)),
    all
      ? db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName }).from(clinicEmployees)
          .where(and(eq(clinicEmployees.active, true), staffListedAt(session.branch.id))).orderBy(asc(clinicEmployees.displayName))
      : Promise.resolve([]),
  ]);
  // What attendance check-ins count for, on the days they are what is paid.
  const paid = await workedDays(db, filter.from, filter.to, only || undefined);
  const ids = [...paid].filter(([, days]) => days.some((day) => day.source === "attendance")).map(([id]) => id);
  const names = ids.length
    ? await db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName }).from(clinicEmployees).where(and(inArray(clinicEmployees.userId, ids), only ? undefined : staffListedAt(session.branch.id)))
    : [];
  const attended = names.flatMap((person) =>
    paid.get(person.id)!.flatMap((day) => (day.source === "attendance" ? [{ userId: person.id, name: person.name, day: day.day, minutes: day.minutes }] : [])));
  return { rows, attended, people, mayEdit: all };
}
export type TimeRow = Awaited<ReturnType<typeof listTime>>["rows"][number];

async function assertMyEntry(tx: Database, session: ActiveSession, id: string) {
  const [entry] = await tx.select({ userId: timeEntries.userId }).from(timeEntries).where(eq(timeEntries.id, id));
  await assertMyStaff(tx, session, [entry?.userId]);
}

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
  return clinicWrite("clinic.manage", async (tx, session) => {
    await assertMyStaff(tx, session, [input.userId]);
    if (input.id) await assertMyEntry(tx, session, input.id);
    return saveTimeEntry(tx, entry(), session.user.id);
  }, (e) => ({
    action: input.id ? "time_corrected" : "time_added", entityType: "time_entries", entityId: e.id,
    after: { userId: e.userId, in: e.inAt, out: e.outAt, replaces: e.replacesId },
  }));
}

export async function removeTimeEntry(id: string) {
  return clinicWrite("clinic.manage", async (tx, session) => {
    await assertMyEntry(tx, session, id);
    return voidTimeEntry(tx, id, session.user.id);
  }, (e) => ({
    action: "time_voided", entityType: "time_entries", entityId: e.id, after: { userId: e.userId, in: e.inAt, out: e.outAt },
  }));
}

/* ------------------------------------------------------------------ payroll */

/** The clinic whose pay is worked out here: the open one while the clinics are kept separate, none of them by name while they are one. */
const scopeOf = async (db: Database, session: ActiveSession): Promise<PayScope> => ((await clinicsSeparate(db)) ? session.branch.id : null);
/** Of a run that paid everybody, a separate clinic sees its own people. */
const ownLines = (db: Database, scope: PayScope, userId: SQL | AnyPgColumn, run: SQL | AnyPgColumn) =>
  scope ? sql`(${run} is not null or ${userId} in ${db.select({ id: clinicEmployees.userId }).from(clinicEmployees).where(staffListedAt(scope))})` : sql`true`;

export async function listPayrolls() {
  const { db, session } = await clinicRead("clinic.payroll");
  const scope = await scopeOf(db, session);
  const theirs = ownLines(db, scope, sql`l.user_id`, sql`"clinic"."payrolls"."branch_id"`);
  const [runs, next, [open]] = await Promise.all([
    db
      .select({
        id: payrolls.id, from: payrolls.fromDay, to: payrolls.toDay, payDay: payrolls.payDay, comment: payrolls.comment, by: users.fullName,
        people: sql<number>`(select count(*)::int from clinic.payroll_lines l where l.payroll_id = "clinic"."payrolls"."id" and ${theirs})`,
        total: sql<number>`(select coalesce(sum(l.total), 0) from clinic.payroll_lines l where l.payroll_id = "clinic"."payrolls"."id" and ${theirs})`.mapWith(Number),
      })
      .from(payrolls)
      .innerJoin(users, eq(users.id, payrolls.createdBy))
      .where(and(isNull(payrolls.voidedAt), sameRuns(scope)))
      .orderBy(desc(payrolls.toDay))
      .limit(100),
    nextPeriod(db, scope),
    db.select({ n: sql<number>`count(*)::int` }).from(timeEntries).innerJoin(clinicEmployees, eq(clinicEmployees.userId, timeEntries.userId))
      .where(and(isNull(timeEntries.outAt), isNull(timeEntries.voidedAt), staffListedAt(session.branch.id))),
  ]);
  return { runs, next: { ...next, payDay: today() }, today: today(), stillIn: open.n };
}

export async function readPayroll(id: string) {
  const { db, session } = await clinicRead("clinic.payroll");
  const scope = await scopeOf(db, session);
  const [run] = await db
    .select({ run: payrolls, by: users.fullName }).from(payrolls).innerJoin(users, eq(users.id, payrolls.createdBy)).where(and(eq(payrolls.id, id), or(isNull(payrolls.branchId), mine(session, payrolls.branchId))));
  if (!run) return null;
  const [people, [later]] = await Promise.all([
    db
      .select({ line: payrollLines, name: clinicEmployees.displayName })
      .from(payrollLines)
      .innerJoin(clinicEmployees, eq(clinicEmployees.userId, payrollLines.userId))
      .where(and(eq(payrollLines.payrollId, id), ownLines(db, scope, payrollLines.userId, sql`${run.run.branchId}::uuid`)))
      .orderBy(asc(clinicEmployees.displayName)),
    db.select({ id: payrolls.id }).from(payrolls).where(and(isNull(payrolls.voidedAt), sameRuns(run.run.branchId), sql`${payrolls.fromDay} > ${run.run.toDay}`)).limit(1),
  ]);
  /** Made for everybody, before the clinics went separate ways: one of them cannot take it back for all. */
  const together = scope != null && run.run.branchId == null;
  return { ...run.run, by: run.by, together, latest: !later && !run.run.voidedAt && !together, people: people.map(({ line, name }) => ({ ...line, name })) };
}
export type PayrollRun = NonNullable<Awaited<ReturnType<typeof readPayroll>>>;

const runAudit = (action: string) => (r: { id: string; fromDay: string; toDay: string }) =>
  ({ action, entityType: "payrolls", entityId: r.id, after: { from: r.fromDay, to: r.toDay } });

/** What a run over these days would leave out, to be read before it is made. */
export async function readPayrollWarnings(from: string, to: string) {
  const { db, session } = await clinicRead("clinic.payroll");
  const day = /^\d{4}-\d{2}-\d{2}$/u;
  if (!day.test(from) || !day.test(to) || from > to) return { pendingOvertime: 0, openStretches: 0, unlinked: 0 };
  return payrollWarnings(db, from, to, await scopeOf(db, session));
}

export async function createPayroll(input: PayrollInput) {
  return (await clinicWrite("clinic.payroll", async (tx, s) => runPayroll(tx, input, s.user.id, await scopeOf(tx, s)), runAudit("payroll_run"))).id;
}
export async function redoPayroll(id: string) {
  return (await clinicWrite("clinic.payroll", async (tx, s) => { await assertOwnRun(tx, s, id); return recalculatePayroll(tx, id, s.user.id); }, runAudit("payroll_recalculated"))).id;
}
export async function dropPayroll(id: string) {
  await clinicWrite("clinic.payroll", async (tx, s) => { await assertOwnRun(tx, s, id); return voidPayroll(tx, id, s.user.id); }, runAudit("payroll_voided"));
}

async function assertOwnRun(tx: Database, session: ActiveSession, id: string) {
  const [run] = await tx.select({ at: payrolls.branchId }).from(payrolls).where(eq(payrolls.id, id));
  if (!run || (run.at && !isMine(session, run.at))) throw new ClinicError("not_found");
  if (!run.at && (await scopeOf(tx, session))) throw new ClinicError("payroll_shared");
}

/** Everything at this clinic that can be paid its own rate for. */
const payable = (db: Database, at: string) =>
  db.select({ id: services.id, name: services.name }).from(services).where(and(isNull(services.archivedAt), listedAt(services, at))).orderBy(asc(services.name));

/** Rates for everybody at a glance, the shared profiles, and one person's own. */
export async function readRates() {
  const { db, session } = await clinicRead("clinic.payroll");
  const at = session.branch.id;
  const [people, profiles, general, options, offered] = await Promise.all([
    db
      .select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, contractor: clinicEmployees.contractor, pay: employeePay, profile: payProfiles.name })
      .from(clinicEmployees)
      .leftJoin(employeePay, eq(employeePay.userId, clinicEmployees.userId))
      .leftJoin(payProfiles, eq(payProfiles.id, employeePay.profileId))
      .where(and(eq(clinicEmployees.active, true), staffListedAt(at)))
      .orderBy(asc(clinicEmployees.displayName)),
    db.select().from(payProfiles).where(and(isNull(payProfiles.archivedAt), listedAt(payProfiles, at))).orderBy(asc(payProfiles.name)),
    exceptionRows(db, null, at),
    loadOptions(db, at),
    payable(db, at),
  ]);
  return { people, profiles, general, options: options.payroll, services: offered };
}

function exceptionRows(db: Awaited<ReturnType<typeof clinicRead>>["db"], userId: string | null, at: string) {
  return db
    .select({
      serviceId: payExceptions.serviceId, itemId: payExceptions.itemId, percent: payExceptions.percent, value: payExceptions.value,
      name: sql<string>`coalesce(${services.name}, ${items.genericName} || coalesce(' ' || ${items.strength}, ''))`,
    })
    .from(payExceptions)
    .leftJoin(services, eq(services.id, payExceptions.serviceId))
    .leftJoin(items, eq(items.id, payExceptions.itemId))
    .where(and(userId ? eq(payExceptions.userId, userId) : isNull(payExceptions.userId), exceptionsAt(db, at)))
    .orderBy(sql`5`);
}

export async function readEmployeePay(userId: string) {
  const { db, session } = await clinicRead("clinic.payroll");
  const at = session.branch.id;
  const [[person], [pay], profiles, exceptions, offered] = await Promise.all([
    db.select({ name: clinicEmployees.displayName, contractor: clinicEmployees.contractor }).from(clinicEmployees).where(and(eq(clinicEmployees.userId, userId), staffListedAt(session.branches.map((b) => b.id)))),
    db.select().from(employeePay).where(eq(employeePay.userId, userId)),
    // The one they are on is offered whosever list it is on, or saving would take them off it.
    db.select({ id: payProfiles.id, name: payProfiles.name }).from(payProfiles)
      .where(and(isNull(payProfiles.archivedAt), or(listedAt(payProfiles, at), inArray(payProfiles.id, db.select({ id: employeePay.profileId }).from(employeePay).where(eq(employeePay.userId, userId))))))
      .orderBy(asc(payProfiles.name)),
    exceptionRows(db, userId, at),
    payable(db, at),
  ]);
  if (!person) return null;
  return { ...person, pay: pay ?? null, profiles, exceptions, services: offered };
}

export async function writeEmployeePay(input: EmployeePayInput) {
  await clinicWrite("clinic.payroll", async (tx, s) => { await assertMyStaff(tx, s, [input.userId]); return saveEmployeePay(tx, input, s.user.id, s.branch.id); }, (p) => ({
    action: "pay_saved", entityType: "employees", entityId: p.userId,
    after: { hourly: p.hourly, fixed: p.fixed, higherOf: p.higherOf, profileId: p.profileId, service: p.service, product: p.product, packageSale: p.packageSale, cutServiceBps: p.cutServiceBps, cutProductBps: p.cutProductBps },
  }));
}

export async function writePayProfile(input: PayRules & { id?: string | null; name: string }) {
  await clinicWrite("clinic.payroll", async (tx, s) => { await assertKnown(tx, s, payProfiles, [input.id]); return savePayProfile(tx, input, s.branch.id); }, (p) => ({
    action: "pay_profile_saved", entityType: "pay_profiles", entityId: p.id, after: { name: p.name, service: p.service, product: p.product, packageSale: p.packageSale },
  }));
}

export async function removePayProfile(id: string) {
  await clinicWrite("clinic.payroll", async (tx, s) => { await assertKnown(tx, s, payProfiles, [id]); return archivePayProfile(tx, id); }, (p) => ({
    action: "pay_profile_archived", entityType: "pay_profiles", entityId: p.id, after: { name: p.name },
  }));
}

/** Rates for single services and products that apply to everybody. */
export async function writeGeneralExceptions(list: ExceptionInput[]) {
  await clinicWrite("clinic.payroll", (tx, s) => savePayExceptions(tx, null, list, s.branch.id), () => ({
    action: "pay_exceptions_saved", entityType: "pay_profiles", after: { list },
  }));
}

