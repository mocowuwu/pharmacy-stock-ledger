import "server-only";

import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  attendanceClinics,
  attendanceDevices,
  attendanceFlags,
  attendanceOvertime,
  attendancePings,
  attendanceProfiles,
  attendanceSchedules,
  attendanceSessions,
  clinicEmployees,
  clinicShifts,
  users,
} from "@/db/schema";
import { alias } from "drizzle-orm/pg-core";
import { recordAudit } from "@/lib/audit";
import { checkPasswordPolicy, generateTemporaryPassword, hashPassword } from "@/lib/auth/password";
import { revokeAllSessions } from "@/lib/auth/session";
import { isValidUsername, normaliseUsername } from "@/lib/accounts/rules";
import { can, type Grant, type Permission } from "@/lib/auth/permissions";
import { clinicsWithHeadcount, dayBoard, periodReport } from "@/lib/attendance/board";
import { suggestStaff } from "@/lib/attendance/match";
import { formatClock, parseClock } from "@/lib/attendance/schedule";
import {
  AttendanceRefusal,
  decideDevice,
  decideOvertime,
  reviewFlag,
  revokeDevice,
  sweep,
  weekFor,
} from "@/lib/attendance/service";
import { pharmacyTimezone, today } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { assertPermission, PermissionError } from "./session";

/**
 * The owner's side of attendance: clinics and their weeks, attendee accounts,
 * and the decisions -- phones, overtime, flags.
 *
 * Permissions, the audit log and form parsing live here; the rules live in
 * `src/lib/attendance/`. Three permissions, so the owner can hand parts of it
 * to a manager: `attendance.view` to look, `attendance.manage` to set up
 * clinics and accounts, `attendance.approve` to decide.
 */

export class AttendanceFormError extends Error {
  constructor(
    readonly code: string,
    readonly field?: string,
  ) {
    super(code);
    this.name = "AttendanceFormError";
  }
}

function assertMay(session: { grant: Grant }, permission: Permission) {
  if (!can(session.grant, permission)) throw new PermissionError(permission);
}

function wholeNumber(raw: string, field: string, min: number, max: number): number {
  const text = raw.trim();
  if (!/^\d+$/u.test(text)) throw new AttendanceFormError("invalid_number", field);
  const value = Number(text);
  if (value < min || value > max) throw new AttendanceFormError("out_of_range", field);
  return value;
}

/** Accepts `-8.6705, 115.2126` pasted from a map as well as separate fields. */
function coordinate(raw: string, field: string, limit: number): number {
  const text = raw.trim().replace(",", ".");
  if (!/^-?\d{1,3}(\.\d+)?$/u.test(text)) throw new AttendanceFormError("invalid_position", field);
  const value = Number(text);
  if (Math.abs(value) > limit) throw new AttendanceFormError("invalid_position", field);
  return value;
}

function validTimezone(zone: string): string {
  const text = zone.trim() || pharmacyTimezone();
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: text });
  } catch {
    throw new AttendanceFormError("invalid_timezone", "timezone");
  }
  return text;
}

/* ------------------------------------------------------------------ clinics */

export async function listClinics(options: { includeArchived?: boolean } = {}) {
  await assertPermission("attendance.view");
  return clinicsWithHeadcount(await getDb(), options);
}

export async function getClinic(id: string) {
  await assertPermission("attendance.view");
  if (!isUuid(id)) return null;
  const db = await getDb();
  const [clinic] = await db.select().from(attendanceClinics).where(eq(attendanceClinics.id, id)).limit(1);
  if (!clinic) return null;
  const week = await db
    .select()
    .from(attendanceSchedules)
    .where(and(eq(attendanceSchedules.clinicId, id), isNull(attendanceSchedules.userId)));
  return { clinic, week };
}

export type ClinicInput = Record<
  | "name"
  | "address"
  | "latitude"
  | "longitude"
  | "radiusM"
  | "maxAccuracyM"
  | "graceMinutes"
  | "overtimeMinMinutes"
  | "outsideLimitMinutes"
  | "pingMinutes"
  | "timezone",
  string
> & {
  /** The location whose check-in circle this is; blank for none. */
  branchId?: string;
};

function parseClinic(input: ClinicInput) {
  const name = input.name.trim();
  if (!name) throw new AttendanceFormError("required", "name");
  if (name.length > 80) throw new AttendanceFormError("too_long", "name");
  return {
    name,
    address: input.address.trim() || null,
    latitude: coordinate(input.latitude, "latitude", 90),
    longitude: coordinate(input.longitude, "longitude", 180),
    radiusM: wholeNumber(input.radiusM, "radiusM", 20, 5000),
    maxAccuracyM: wholeNumber(input.maxAccuracyM, "maxAccuracyM", 10, 1000),
    graceMinutes: wholeNumber(input.graceMinutes, "graceMinutes", 0, 240),
    overtimeMinMinutes: wholeNumber(input.overtimeMinMinutes, "overtimeMinMinutes", 0, 240),
    outsideLimitMinutes: wholeNumber(input.outsideLimitMinutes, "outsideLimitMinutes", 5, 720),
    pingMinutes: wholeNumber(input.pingMinutes, "pingMinutes", 2, 60),
    timezone: validTimezone(input.timezone),
    ...(input.branchId !== undefined && { branchId: isUuid(input.branchId) ? input.branchId : null }),
  };
}

export type WeekInput = Array<{ weekday: number; mode: "work" | "off" | "inherit"; start: string; end: string }>;

/** Parses a week from the form. `inherit` (a person's day that follows the clinic) writes no row. */
function parseWeek(input: WeekInput) {
  return input
    .filter((day) => day.mode !== "inherit" && day.weekday >= 1 && day.weekday <= 7)
    .map((day) => {
      if (day.mode === "off") return { weekday: day.weekday, isOff: true, startMinute: null, endMinute: null };
      const start = parseClock(day.start);
      const end = parseClock(day.end);
      if (start === null) throw new AttendanceFormError("invalid_time", `start${day.weekday}`);
      if (end === null) throw new AttendanceFormError("invalid_time", `end${day.weekday}`);
      if (start === end) throw new AttendanceFormError("empty_shift", `end${day.weekday}`);
      return { weekday: day.weekday, isOff: false, startMinute: start, endMinute: end };
    });
}

export async function saveClinic(id: string | null, input: ClinicInput, weekInput: WeekInput) {
  const session = await assertPermission("attendance.manage");
  const db = await getDb();
  const values = parseClinic(input);
  const week = parseWeek(weekInput);

  const [clash] = await db
    .select({ id: attendanceClinics.id })
    .from(attendanceClinics)
    .where(
      and(
        sql`lower(${attendanceClinics.name}) = ${values.name.toLowerCase()}`,
        id ? ne(attendanceClinics.id, id) : undefined,
      ),
    )
    .limit(1);
  if (clash) throw new AttendanceFormError("name_taken", "name");

  if (values.branchId) {
    const [linked] = await db
      .select({ id: attendanceClinics.id })
      .from(attendanceClinics)
      .where(and(eq(attendanceClinics.branchId, values.branchId), id ? ne(attendanceClinics.id, id) : undefined));
    if (linked) throw new AttendanceFormError("location_taken", "branchId");
  }

  let before: unknown = null;
  const clinicId = await db.transaction(async (tx) => {
    let target = id;
    if (target) {
      const [existing] = await tx.select().from(attendanceClinics).where(eq(attendanceClinics.id, target)).limit(1);
      if (!existing) throw new AttendanceFormError("not_found");
      before = existing;
      await tx
        .update(attendanceClinics)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(attendanceClinics.id, target));
    } else {
      const [created] = await tx
        .insert(attendanceClinics)
        .values({ ...values, createdBy: session.user.id })
        .returning({ id: attendanceClinics.id });
      target = created.id;
    }
    // The week is the clinic's configuration, not a record: replaced whole.
    // Days already worked keep the shift they were judged against.
    await tx
      .delete(attendanceSchedules)
      .where(and(eq(attendanceSchedules.clinicId, target), isNull(attendanceSchedules.userId)));
    if (week.length > 0) {
      await tx
        .insert(attendanceSchedules)
        .values(week.map((day) => ({ ...day, clinicId: target, updatedBy: session.user.id })));
    }
    return target;
  });

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: id ? "attendance.clinic_updated" : "attendance.clinic_created",
    entityType: "attendance_clinics",
    entityId: clinicId,
    before,
    after: { ...values, week },
  });
  return clinicId;
}

export async function setClinicArchived(id: string, archived: boolean) {
  const session = await assertPermission("attendance.manage");
  const db = await getDb();
  if (archived) {
    const [busy] = await db
      .select({ userId: attendanceProfiles.userId })
      .from(attendanceProfiles)
      .innerJoin(users, eq(users.id, attendanceProfiles.userId))
      .where(and(eq(attendanceProfiles.clinicId, id), eq(users.status, "active")))
      .limit(1);
    if (busy) throw new AttendanceFormError("clinic_has_people");
  }
  const [row] = await db
    .update(attendanceClinics)
    .set(
      archived
        ? { archivedAt: new Date(), archivedBy: session.user.id, updatedAt: new Date() }
        : { archivedAt: null, archivedBy: null, updatedAt: new Date() },
    )
    .where(eq(attendanceClinics.id, id))
    .returning({ id: attendanceClinics.id, name: attendanceClinics.name });
  if (!row) throw new AttendanceFormError("not_found");
  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: archived ? "attendance.clinic_archived" : "attendance.clinic_restored",
    entityType: "attendance_clinics",
    entityId: id,
    after: { name: row.name },
  });
}

/* ---------------------------------------------------------------- attendees */

export async function listAttendees() {
  await assertPermission("attendance.view");
  const db = await getDb();
  return db
    .select({
      id: users.id,
      username: users.username,
      fullName: users.fullName,
      status: users.status,
      mustChangePassword: users.mustChangePassword,
      lastLoginAt: users.lastLoginAt,
      clinicId: attendanceProfiles.clinicId,
      clinicName: attendanceClinics.name,
      phone: sql<string | null>`(
        select ${attendanceDevices.code} || ' · ' || ${attendanceDevices.name} from ${attendanceDevices}
        where ${attendanceDevices.userId} = ${users.id} and ${attendanceDevices.status} = 'approved'
        limit 1
      )`,
      waiting: sql<number>`(
        select count(*)::int from ${attendanceDevices}
        where ${attendanceDevices.userId} = ${users.id} and ${attendanceDevices.status} = 'pending'
      )`,
    })
    .from(users)
    .leftJoin(attendanceProfiles, eq(attendanceProfiles.userId, users.id))
    .leftJoin(attendanceClinics, eq(attendanceClinics.id, attendanceProfiles.clinicId))
    .where(eq(users.kind, "attendee"))
    .orderBy(asc(attendanceClinics.name), asc(users.fullName));
}

export async function getAttendee(id: string) {
  await assertPermission("attendance.view");
  if (!isUuid(id)) return null;
  const db = await getDb();
  const [row] = await db
    .select({
      id: users.id,
      username: users.username,
      fullName: users.fullName,
      locale: users.locale,
      status: users.status,
      mustChangePassword: users.mustChangePassword,
      lastLoginAt: users.lastLoginAt,
      profile: attendanceProfiles,
    })
    .from(users)
    .leftJoin(attendanceProfiles, eq(attendanceProfiles.userId, users.id))
    .where(and(eq(users.id, id), eq(users.kind, "attendee")))
    .limit(1);
  if (!row) return null;
  const week = await db.select().from(attendanceSchedules).where(eq(attendanceSchedules.userId, id));
  const devices = await db
    .select()
    .from(attendanceDevices)
    .where(eq(attendanceDevices.userId, id))
    .orderBy(desc(attendanceDevices.requestedAt));
  return { ...row, week, devices };
}

export type AttendeeInput = {
  username: string;
  fullName: string;
  locale: "id" | "en";
  clinicId: string;
  graceMinutes: string;
};

async function parseAttendee(input: AttendeeInput) {
  const username = normaliseUsername(input.username);
  if (!isValidUsername(username)) throw new AttendanceFormError("invalid_username", "username");
  const fullName = input.fullName.trim();
  if (!fullName) throw new AttendanceFormError("required", "fullName");
  if (!isUuid(input.clinicId)) throw new AttendanceFormError("required", "clinicId");
  const db = await getDb();
  const [clinic] = await db
    .select({ id: attendanceClinics.id })
    .from(attendanceClinics)
    .where(and(eq(attendanceClinics.id, input.clinicId), isNull(attendanceClinics.archivedAt)))
    .limit(1);
  if (!clinic) throw new AttendanceFormError("required", "clinicId");
  const graceMinutes = input.graceMinutes.trim() === "" ? null : wholeNumber(input.graceMinutes, "graceMinutes", 0, 240);
  return { username, fullName, locale: input.locale, clinicId: clinic.id, graceMinutes };
}

/**
 * The password an attendee starts with.
 *
 * Unlike a pharmacy account, the owner may choose an attendee's password and
 * need not make them change it. The rule that the owner never knows a working
 * password exists so a sale can be pinned on the cashier who rang it;
 * attendees ring no sales, and what stops one checking in for another is the
 * one approved phone, not the password. Left blank, a temporary one is made
 * and must be changed, as for staff.
 */
function choosePassword(chosen: string, username: string, mustChange: boolean) {
  if (!chosen) return { password: generateTemporaryPassword(), mustChange: true, generated: true };
  const problems = checkPasswordPolicy(chosen, { username });
  if (problems.length > 0) throw new AttendanceFormError(`password_${problems[0]}`, "password");
  return { password: chosen, mustChange, generated: false };
}

/**
 * Every new account is on the staff list from the start: as the staff member
 * `staff` names, or else as a new one.
 */
export async function createAttendee(input: AttendeeInput & { password: string; mustChange: boolean; staff?: string }) {
  const session = await assertPermission("attendance.manage");
  const db = await getDb();
  const values = await parseAttendee(input);
  const [taken] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.username}) = ${values.username}`)
    .limit(1);
  if (taken) throw new AttendanceFormError("username_taken", "username");
  const chosen = choosePassword(input.password, values.username, input.mustChange);
  const staff = input.staff ?? "";
  // Refused before the account exists, or its password would be lost with the error.
  if (staff && !(await linkChoices()).some((c) => c.id === staff)) throw new AttendanceFormError("employee_taken", "staff");

  const created = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        username: values.username,
        fullName: values.fullName,
        passwordHash: await hashPassword(chosen.password),
        locale: values.locale,
        kind: "attendee",
        isOwner: false,
        mustChangePassword: chosen.mustChange,
        createdBy: session.user.id,
      })
      .returning({ id: users.id });
    await tx.insert(attendanceProfiles).values({
      userId: user.id,
      clinicId: values.clinicId,
      graceMinutes: values.graceMinutes,
      createdBy: session.user.id,
    });
    // The clinic's schedule cannot hold a shift past midnight: somebody at such a place waits on the locations list.
    const week = await weekFor(tx as unknown as typeof db, values.clinicId, user.id);
    if (!staff && !Object.values(week).some((slot) => slot && slot.end <= slot.start)) {
      await putOnStaff(tx as unknown as typeof db, user.id, values.fullName, session.user.id);
    }
    return user;
  });

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "attendance.attendee_created",
    entityType: "users",
    entityId: created.id,
    // Never the password, here or anywhere.
    after: { ...values, passwordChosenByOwner: !chosen.generated, mustChangePassword: chosen.mustChange },
  });
  if (staff) await setAttendeeEmployee(created.id, staff);
  return { userId: created.id, temporaryPassword: chosen.generated ? chosen.password : null };
}

async function requireAttendee(id: string) {
  if (!isUuid(id)) throw new AttendanceFormError("not_found");
  const db = await getDb();
  const [user] = await db
    .select({ id: users.id, username: users.username, fullName: users.fullName, status: users.status })
    .from(users)
    .where(and(eq(users.id, id), eq(users.kind, "attendee")))
    .limit(1);
  if (!user) throw new AttendanceFormError("not_found");
  return user;
}

export async function updateAttendee(id: string, input: AttendeeInput, weekInput: WeekInput) {
  const session = await assertPermission("attendance.manage");
  const db = await getDb();
  const target = await requireAttendee(id);
  const values = await parseAttendee(input);
  const week = parseWeek(weekInput);
  if (values.username !== target.username) {
    const [taken] = await db
      .select({ id: users.id })
      .from(users)
      .where(and(sql`lower(${users.username}) = ${values.username}`, ne(users.id, id)))
      .limit(1);
    if (taken) throw new AttendanceFormError("username_taken", "username");
  }

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ username: values.username, fullName: values.fullName, locale: values.locale, updatedAt: new Date() })
      .where(eq(users.id, id));
    await tx
      .insert(attendanceProfiles)
      .values({ userId: id, clinicId: values.clinicId, graceMinutes: values.graceMinutes, createdBy: session.user.id })
      .onConflictDoUpdate({
        target: attendanceProfiles.userId,
        set: { clinicId: values.clinicId, graceMinutes: values.graceMinutes, updatedAt: new Date() },
      });
    await tx.delete(attendanceSchedules).where(eq(attendanceSchedules.userId, id));
    if (week.length > 0) {
      await tx
        .insert(attendanceSchedules)
        .values(week.map((day) => ({ ...day, userId: id, updatedBy: session.user.id })));
    }
  });

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "attendance.attendee_updated",
    entityType: "users",
    entityId: id,
    before: { username: target.username, fullName: target.fullName },
    after: { ...values, week },
  });
}

export async function setAttendeePassword(id: string, chosen: string, mustChange: boolean) {
  const session = await assertPermission("attendance.manage");
  const db = await getDb();
  const target = await requireAttendee(id);
  const result = choosePassword(chosen, target.username, mustChange);
  await db
    .update(users)
    .set({
      passwordHash: await hashPassword(result.password),
      mustChangePassword: result.mustChange,
      failedLoginCount: 0,
      lockedUntil: null,
      updatedAt: new Date(),
    })
    .where(eq(users.id, id));
  await revokeAllSessions(id);
  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "attendance.attendee_password_set",
    entityType: "users",
    entityId: id,
    after: { passwordChosenByOwner: !result.generated, mustChangePassword: result.mustChange },
  });
  return { temporaryPassword: result.generated ? result.password : null };
}

export async function setAttendeeSuspended(id: string, suspended: boolean) {
  const session = await assertPermission("attendance.manage");
  const db = await getDb();
  const target = await requireAttendee(id);
  await db
    .update(users)
    .set({ status: suspended ? "suspended" : "active", updatedAt: new Date() })
    .where(eq(users.id, id));
  if (suspended) await revokeAllSessions(id);
  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: suspended ? "attendance.attendee_suspended" : "attendance.attendee_reactivated",
    entityType: "users",
    entityId: id,
    before: { status: target.status },
    after: { status: suspended ? "suspended" : "active" },
  });
}

/* ----------------------------------------------------------------- decisions */

const decider = alias(users, "decider");

/** Everything waiting for a decision: phones, overtime, flags. */
export async function reviewQueue() {
  await assertPermission("attendance.approve");
  const db = await getDb();
  await sweep(db);

  const owner = alias(users, "phone_owner");
  const devices = await db
    .select({
      device: attendanceDevices,
      fullName: users.fullName,
      username: users.username,
      clinicName: attendanceClinics.name,
      // The coworker's-phone case: this phone is already someone else's.
      takenBy: owner.fullName,
    })
    .from(attendanceDevices)
    .innerJoin(users, eq(users.id, attendanceDevices.userId))
    .leftJoin(attendanceProfiles, eq(attendanceProfiles.userId, users.id))
    .leftJoin(attendanceClinics, eq(attendanceClinics.id, attendanceProfiles.clinicId))
    .leftJoin(
      sql`${attendanceDevices} as other_phone`,
      sql`other_phone.hardware_id = ${attendanceDevices.hardwareId}
        and other_phone.status = 'approved' and other_phone.user_id <> ${attendanceDevices.userId}`,
    )
    .leftJoin(owner, sql`${owner.id} = other_phone.user_id`)
    .where(eq(attendanceDevices.status, "pending"))
    .orderBy(asc(attendanceDevices.requestedAt));

  const overtime = await db
    .select({
      overtime: attendanceOvertime,
      fullName: users.fullName,
      clinicName: attendanceClinics.name,
      // Times are read on the clinic's clock, not the pharmacy's: a Bali
      // clinic's 08:00 shift is not 07:00 because the pharmacy is in Jakarta.
      clinicTimezone: attendanceClinics.timezone,
      checkInAt: attendanceSessions.checkInAt,
      checkOutAt: attendanceSessions.checkOutAt,
      plannedStart: attendanceSessions.plannedStart,
      plannedEnd: attendanceSessions.plannedEnd,
    })
    .from(attendanceOvertime)
    .innerJoin(users, eq(users.id, attendanceOvertime.userId))
    .innerJoin(attendanceSessions, eq(attendanceSessions.id, attendanceOvertime.sessionId))
    .innerJoin(attendanceClinics, eq(attendanceClinics.id, attendanceSessions.clinicId))
    .where(eq(attendanceOvertime.status, "pending"))
    .orderBy(asc(attendanceOvertime.requestedAt));

  const flags = await db
    .select({
      flag: attendanceFlags,
      fullName: users.fullName,
      clinicName: attendanceClinics.name,
      clinicTimezone: attendanceClinics.timezone,
      checkInAt: attendanceSessions.checkInAt,
      checkOutAt: attendanceSessions.checkOutAt,
      workDate: attendanceSessions.workDate,
    })
    .from(attendanceFlags)
    .innerJoin(users, eq(users.id, attendanceFlags.userId))
    .leftJoin(attendanceSessions, eq(attendanceSessions.id, attendanceFlags.sessionId))
    .leftJoin(attendanceProfiles, eq(attendanceProfiles.userId, users.id))
    .leftJoin(attendanceClinics, eq(attendanceClinics.id, attendanceProfiles.clinicId))
    .where(isNull(attendanceFlags.reviewedAt))
    .orderBy(desc(attendanceFlags.startsAt));

  return { devices, overtime, flags };
}

/** How many things are waiting, for the menu badge and the dashboard banner. */
export async function reviewCount(): Promise<number> {
  await assertPermission("attendance.approve");
  const db = await getDb();
  const [row] = await db.execute<{ n: number }>(sql`
    select
      (select count(*) from ${attendanceDevices} where status = 'pending')
      + (select count(*) from ${attendanceOvertime} where status = 'pending')
      + (select count(*) from ${attendanceFlags} where reviewed_at is null) as n
  `).then((r) => r.rows);
  return Number(row?.n ?? 0);
}

/** Recently decided, so a decision can be checked after the fact. */
export async function recentDecisions() {
  await assertPermission("attendance.approve");
  const db = await getDb();
  return db
    .select({
      overtime: attendanceOvertime,
      fullName: users.fullName,
      decidedByName: decider.fullName,
    })
    .from(attendanceOvertime)
    .innerJoin(users, eq(users.id, attendanceOvertime.userId))
    .leftJoin(decider, eq(decider.id, attendanceOvertime.decidedBy))
    .where(ne(attendanceOvertime.status, "pending"))
    .orderBy(desc(attendanceOvertime.decidedAt))
    .limit(20);
}

function refusalCode(error: unknown): never {
  if (error instanceof AttendanceRefusal) throw new AttendanceFormError(error.code);
  throw error;
}

export async function decideDeviceRequest(id: string, decision: "approve" | "reject", note: string) {
  const session = await assertPermission("attendance.approve");
  const db = await getDb();
  const result = await decideDevice(db, session.user.id, id, decision, note).catch(refusalCode);
  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: decision === "approve" ? "attendance.device_approved" : "attendance.device_rejected",
    entityType: "attendance_devices",
    entityId: id,
    after: {
      user: result.device.userId,
      code: result.device.code,
      name: result.device.name,
      model: result.device.model,
      hardwareId: result.device.hardwareId,
      note: note.trim() || null,
      retired: result.retired.map((d) => d.code),
    },
  });
  return result.device;
}

export async function revokeAttendeeDevice(id: string) {
  const session = await assertPermission("attendance.approve");
  const db = await getDb();
  const device = await revokeDevice(db, session.user.id, id).catch(refusalCode);
  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "attendance.device_revoked",
    entityType: "attendance_devices",
    entityId: id,
    after: { user: device.userId, code: device.code, name: device.name },
  });
  return device;
}

export async function decideOvertimeRequest(id: string, decision: "approve" | "reject", note: string) {
  const session = await assertPermission("attendance.approve");
  const db = await getDb();
  const decided = await decideOvertime(db, session.user.id, id, decision, note).catch(refusalCode);
  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: decision === "approve" ? "attendance.overtime_approved" : "attendance.overtime_rejected",
    entityType: "attendance_overtime",
    entityId: id,
    after: { user: decided.userId, kind: decided.kind, workDate: decided.workDate, note: note.trim() || null },
  });
  return decided;
}

export async function reviewAttendanceFlag(id: string, note: string) {
  const session = await assertPermission("attendance.approve");
  const db = await getDb();
  const reviewed = await reviewFlag(db, session.user.id, id, note).catch(refusalCode);
  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "attendance.flag_reviewed",
    entityType: "attendance_flags",
    entityId: id,
    after: { user: reviewed.userId, kind: reviewed.kind, note: reviewed.reviewNote },
  });
  return reviewed;
}

/* ------------------------------------------------------------------ reading */

export async function attendanceBoard(day?: string) {
  await assertPermission("attendance.view");
  const db = await getDb();
  await sweep(db);
  return dayBoard(db, day ?? today());
}

export async function attendancePeriod(from: string, to: string) {
  await assertPermission("attendance.view");
  const db = await getDb();
  await sweep(db);
  return periodReport(db, from, to, today());
}

/** One person over a stretch of days: each day's outcome, for the strip on their page. */
export async function attendeeHistory(userId: string, from: string, to: string) {
  await assertPermission("attendance.view");
  if (!isUuid(userId)) return null;
  const db = await getDb();
  const rows = await periodReport(db, from, to, today());
  return rows.find((r) => r.userId === userId) ?? null;
}

/** One person's day in detail: the stretches, the reports from their phone, the flags. */
export async function attendeeDay(userId: string, day: string) {
  await assertPermission("attendance.view");
  if (!isUuid(userId)) return null;
  const db = await getDb();
  const sessions = await db
    .select()
    .from(attendanceSessions)
    .where(and(eq(attendanceSessions.userId, userId), eq(attendanceSessions.workDate, day)))
    .orderBy(asc(attendanceSessions.checkInAt));
  const ids = sessions.map((s) => s.id);
  if (ids.length === 0) return { sessions, overtime: [], flags: [], pings: [] };
  const [overtime, flags, pings] = await Promise.all([
    db.select().from(attendanceOvertime).where(inArray(attendanceOvertime.sessionId, ids)),
    db.select().from(attendanceFlags).where(inArray(attendanceFlags.sessionId, ids)).orderBy(asc(attendanceFlags.startsAt)),
    db
      .select()
      .from(attendancePings)
      .where(inArray(attendancePings.sessionId, ids))
      .orderBy(asc(attendancePings.takenAt)),
  ]);
  return { sessions, overtime, flags, pings };
}

/** Each clinic's week, as `08:00–16:00` per weekday, for showing what "as the clinic" means. */
export async function clinicWeekLabels(offLabel: string): Promise<Record<string, Record<number, string>>> {
  await assertPermission("attendance.view");
  const db = await getDb();
  const rows = await db.select().from(attendanceSchedules).where(isNull(attendanceSchedules.userId));
  const out: Record<string, Record<number, string>> = {};
  for (const row of rows) {
    if (!row.clinicId) continue;
    out[row.clinicId] ??= {};
    out[row.clinicId][row.weekday] =
      row.isOff || row.startMinute == null || row.endMinute == null
        ? offLabel
        : `${formatClock(row.startMinute)}–${formatClock(row.endMinute)}`;
  }
  return out;
}

/* ----------------------------------------------------- attendance and staff */

/** The staff members an attendance account can still be linked to. */
export async function linkChoices() {
  await assertPermission("attendance.view");
  const db = await getDb();
  return db
    .select({ id: clinicEmployees.userId, name: clinicEmployees.displayName })
    .from(clinicEmployees)
    .where(and(eq(clinicEmployees.active, true), sql`not exists (select 1 from attendance_profiles p where p.employee_id = "clinic"."employees"."user_id")`))
    .orderBy(asc(clinicEmployees.displayName));
}

/** Who an attendance account is on the staff list, and who is linked to a staff member. */
export async function attendanceLinks() {
  await assertPermission("attendance.view");
  const db = await getDb();
  return db
    .select({ userId: attendanceProfiles.userId, employeeId: attendanceProfiles.employeeId, employee: clinicEmployees.displayName })
    .from(attendanceProfiles)
    .leftJoin(clinicEmployees, eq(clinicEmployees.userId, attendanceProfiles.employeeId));
}

/** Attendance accounts still in use that are nobody on the staff list, each with who they probably are. */
export async function unlinkedAttendees() {
  await assertPermission("attendance.view");
  const [people, links, choices] = [await listAttendees(), await attendanceLinks(), await linkChoices()];
  const linked = new Set(links.filter((l) => l.employeeId).map((l) => l.userId));
  // Without a clinic there is no profile to hold the link; their settings give them one first.
  const open = people.filter((p) => p.status === "active" && p.clinicId && !linked.has(p.id));
  const suggested = suggestStaff(open, choices);
  return { people: open.map((p) => ({ id: p.id, fullName: p.fullName, username: p.username, suggested: suggested.get(p.id) ?? "" })), choices };
}

export async function setAttendeeEmployee(attendeeId: string, employeeId: string | null) {
  const session = await assertPermission("attendance.manage");
  const db = await getDb();
  await requireAttendee(attendeeId);
  if (employeeId) {
    if (!isUuid(employeeId)) throw new AttendanceFormError("not_found");
    const [person] = await db.select({ id: clinicEmployees.userId }).from(clinicEmployees).where(eq(clinicEmployees.userId, employeeId));
    if (!person) throw new AttendanceFormError("not_found");
    const [taken] = await db
      .select({ id: attendanceProfiles.userId })
      .from(attendanceProfiles)
      .where(and(eq(attendanceProfiles.employeeId, employeeId), ne(attendanceProfiles.userId, attendeeId)));
    if (taken) throw new AttendanceFormError("employee_taken");
  }
  const [before] = await db.select({ employeeId: attendanceProfiles.employeeId }).from(attendanceProfiles).where(eq(attendanceProfiles.userId, attendeeId));
  if (!before) throw new AttendanceFormError("not_found");
  await db.update(attendanceProfiles).set({ employeeId, updatedAt: new Date() }).where(eq(attendanceProfiles.userId, attendeeId));
  await recordAudit({
    userId: session.user.id, actorLabel: session.user.username, action: "attendance.staff_linked",
    entityType: "users", entityId: attendeeId, before, after: { employeeId },
  });
}

/**
 * Makes an attendance account its own staff member, so its hours are paid. The
 * week it had in attendance becomes the clinic schedule.
 */
async function putOnStaff(tx: Awaited<ReturnType<typeof getDb>>, attendeeId: string, fullName: string, actorId: string) {
  const [profile] = await tx
    .select({ employeeId: attendanceProfiles.employeeId, clinicId: attendanceProfiles.clinicId, branchId: attendanceClinics.branchId })
    .from(attendanceProfiles)
    .innerJoin(attendanceClinics, eq(attendanceClinics.id, attendanceProfiles.clinicId))
    .where(eq(attendanceProfiles.userId, attendeeId));
  if (!profile || profile.employeeId) throw new AttendanceFormError("not_found");
  const branchId = profile.branchId ?? MAIN_BRANCH_ID;
  const [added] = await tx
    .insert(clinicEmployees)
    .values({ userId: attendeeId, displayName: fullName, branchId, onBook: false, onSite: false, onlineBookable: false, createdBy: actorId })
    .onConflictDoNothing()
    .returning({ id: clinicEmployees.userId });
  if (added) {
    const week = await weekFor(tx, profile.clinicId, attendeeId);
    const rows = Object.entries(week).flatMap(([weekday, slot]) =>
      // The clinic's schedule ends on the day it starts.
      slot && slot.end > slot.start ? [{ userId: attendeeId, weekday: Number(weekday), startMinute: slot.start, endMinute: slot.end }] : [],
    );
    if (rows.length > 0) await tx.insert(clinicShifts).values(rows);
  }
  await tx.update(attendanceProfiles).set({ employeeId: attendeeId, updatedAt: new Date() }).where(eq(attendanceProfiles.userId, attendeeId));
}

/** For an account that was taken off the staff list, or left for a person to decide. */
export async function addAttendeeToStaff(attendeeId: string) {
  const session = await assertPermission("attendance.manage");
  assertMay(session, "clinic.manage");
  const db = await getDb();
  const user = await requireAttendee(attendeeId);
  await db.transaction((tx) => putOnStaff(tx as unknown as typeof db, attendeeId, user.fullName, session.user.id));
  await recordAudit({
    userId: session.user.id, actorLabel: session.user.username, action: "attendance.added_to_staff",
    entityType: "users", entityId: attendeeId, after: { fullName: user.fullName },
  });
}
