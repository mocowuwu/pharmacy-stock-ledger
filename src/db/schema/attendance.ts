import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  attendanceDeviceStatus,
  attendanceFlagKind,
  overtimeKind,
  overtimeStatus,
} from "./enums";
import { ts } from "./columns";
import { branches } from "./branches";
import { clinicEmployees } from "./clinic";
import { users } from "./users";

/**
 * Staff attendance (the Confi-D app).
 *
 * Nothing here touches stock, sales or the ledger. Attendees sign in on the
 * app only, from a phone the owner approved, and check in and out from inside
 * a clinic's perimeter. The same rules as the rest of the system hold: nothing
 * is deleted (clinics archive, phones are revoked, flags are reviewed with a
 * note), every write names the account behind it, and a decision is final.
 *
 * Time is always the server's. A phone's clock is whatever someone set it to;
 * an event sent late is dated from the phone's monotonic clock, which the date
 * setting cannot move, and flagged.
 */

/** A place staff work at, with the circle they must be inside to check in. */
export const attendanceClinics = pgTable(
  "attendance_clinics",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    address: text("address"),
    latitude: doublePrecision("latitude").notNull(),
    longitude: doublePrecision("longitude").notNull(),
    /** Metres from the pin. Phone GPS indoors is often 20-50 m off. */
    radiusM: integer("radius_m").notNull().default(100),
    /** A fix less precise than this is not accepted for checking in or out. */
    maxAccuracyM: integer("max_accuracy_m").notNull().default(75),
    /** Minutes after the shift starts before a check-in counts as late. */
    graceMinutes: integer("grace_minutes").notNull().default(10),
    /** Early or late by less than this is not overtime and is not asked about. */
    overtimeMinMinutes: integer("overtime_min_minutes").notNull().default(15),
    /** Outside the perimeter (or silent) this long while on shift is flagged. */
    outsideLimitMinutes: integer("outside_limit_minutes").notNull().default(60),
    /** How often the phone reports its position while on shift. */
    pingMinutes: integer("ping_minutes").notNull().default(10),
    /** IANA zone the clinic's shifts are written in. */
    timezone: text("timezone").notNull(),
    /** The location this is the check-in circle of; null for a place that is no location of the clinic's. */
    branchId: uuid("branch_id").references(() => branches.id),
    archivedAt: ts("archived_at"),
    archivedBy: uuid("archived_by").references(() => users.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("attendance_clinics_name_idx").on(sql`lower(${t.name})`),
    uniqueIndex("attendance_clinics_branch_idx").on(t.branchId),
    check(
      "attendance_clinics_position_valid",
      sql`${t.latitude} between -90 and 90 and ${t.longitude} between -180 and 180`,
    ),
    check(
      "attendance_clinics_numbers_sane",
      sql`${t.radiusM} between 20 and 5000
        and ${t.maxAccuracyM} between 10 and 1000
        and ${t.graceMinutes} between 0 and 240
        and ${t.overtimeMinMinutes} between 0 and 240
        and ${t.outsideLimitMinutes} between 5 and 720
        and ${t.pingMinutes} between 2 and 60`,
    ),
    check(
      "attendance_clinics_archive_is_attributed",
      sql`(${t.archivedAt} is null) = (${t.archivedBy} is null)`,
    ),
  ],
);

/** An attendee's place in the attendance system. */
export const attendanceProfiles = pgTable("attendance_profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  clinicId: uuid("clinic_id")
    .notNull()
    .references(() => attendanceClinics.id),
  /**
   * The staff member this attendance account is. Their clinic schedule is then
   * the shift, and what they check in counts in payroll.
   */
  employeeId: uuid("employee_id").references(() => clinicEmployees.userId),
  /** Overrides the clinic's grace period for this person; null follows the clinic. */
  graceMinutes: integer("grace_minutes"),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("attendance_profiles_employee_idx").on(t.employeeId)]);

/**
 * The working week: one row per weekday, for a clinic or for one person.
 *
 * A person's row replaces the clinic's for that weekday; a weekday with no
 * row at all (for the person or the clinic) is a day off. Times are minutes
 * after midnight in the clinic's timezone; an end at or before the start runs
 * past midnight. Editing the week never rewrites a day already worked: each
 * check-in copies the shift it was judged against.
 */
export const attendanceSchedules = pgTable(
  "attendance_schedules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clinicId: uuid("clinic_id").references(() => attendanceClinics.id),
    userId: uuid("user_id").references(() => users.id),
    /** ISO weekday: 1 Monday ... 7 Sunday. */
    weekday: smallint("weekday").notNull(),
    isOff: boolean("is_off").notNull().default(false),
    startMinute: smallint("start_minute"),
    endMinute: smallint("end_minute"),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("attendance_schedules_clinic_day_idx")
      .on(t.clinicId, t.weekday)
      .where(sql`${t.userId} is null`),
    uniqueIndex("attendance_schedules_user_day_idx")
      .on(t.userId, t.weekday)
      .where(sql`${t.userId} is not null`),
    check(
      "attendance_schedules_one_owner",
      sql`(${t.clinicId} is null) <> (${t.userId} is null)`,
    ),
    check("attendance_schedules_weekday", sql`${t.weekday} between 1 and 7`),
    check(
      "attendance_schedules_times",
      sql`${t.isOff} or (
        ${t.startMinute} between 0 and 1439 and ${t.endMinute} between 0 and 1439
      )`,
    ),
  ],
);

/**
 * A phone an attendee signed in on.
 *
 * It does nothing until someone holding `attendance.approve` approves it. One
 * person has one approved phone, and one phone serves one person: that is what
 * stops a colleague checking in for someone on their own phone.
 */
export const attendanceDevices = pgTable(
  "attendance_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Made by the app when it is set up; a reinstall makes a new one. */
    installId: uuid("install_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    name: text("name").notNull(),
    /** Manufacturer and model, as Android reports them. */
    model: text("model"),
    /** Android's ANDROID_ID: the same for this app on this phone across reinstalls. */
    hardwareId: text("hardware_id"),
    /** Short and unique, shown on the phone and the owner's screen (`CD-7KQ2`). */
    code: text("code").notNull(),
    /** SHA-256 of the bearer token. The token itself is only ever on the phone. */
    tokenHash: text("token_hash").notNull(),
    status: attendanceDeviceStatus("status").notNull().default("pending"),
    appVersion: text("app_version"),
    requestedAt: ts("requested_at").notNull().defaultNow(),
    decidedAt: ts("decided_at"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decisionNote: text("decision_note"),
    /** An approved phone taken out of use: lost, replaced, or a new one approved. */
    revokedAt: ts("revoked_at"),
    revokedBy: uuid("revoked_by").references(() => users.id),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("attendance_devices_code_idx").on(t.code),
    uniqueIndex("attendance_devices_token_idx").on(t.tokenHash),
    uniqueIndex("attendance_devices_one_phone_per_person")
      .on(t.userId)
      .where(sql`${t.status} = 'approved'`),
    uniqueIndex("attendance_devices_one_person_per_phone")
      .on(t.hardwareId)
      .where(sql`${t.status} = 'approved' and ${t.hardwareId} is not null`),
    index("attendance_devices_pending_idx").on(t.requestedAt).where(sql`${t.status} = 'pending'`),
    check(
      "attendance_devices_decision_is_attributed",
      sql`(${t.status} = 'pending') = (${t.decidedAt} is null) and (${t.decidedAt} is null) = (${t.decidedBy} is null)`,
    ),
    check(
      "attendance_devices_revocation_is_attributed",
      sql`(${t.status} = 'revoked') = (${t.revokedAt} is not null) and (${t.revokedAt} is null) = (${t.revokedBy} is null)`,
    ),
  ],
);

/**
 * One stretch of work: a check-in and, once it happens, its check-out.
 *
 * The shift it was judged against is copied here at check-in, so editing the
 * week later does not change whether last Tuesday was late. The check-out
 * columns are written once, from empty, and never again.
 */
export const attendanceSessions = pgTable(
  "attendance_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    clinicId: uuid("clinic_id")
      .notNull()
      .references(() => attendanceClinics.id),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => attendanceDevices.id),
    /** The day the work counts toward, in the clinic's timezone. */
    workDate: date("work_date", { mode: "string" }).notNull(),
    /** The shift as it stood at check-in; both null on a day with none. */
    plannedStart: ts("planned_start"),
    plannedEnd: ts("planned_end"),
    graceMinutes: integer("grace_minutes").notNull(),
    /** Minutes past the shift's start, when past the grace period; 0 otherwise. */
    lateMinutes: integer("late_minutes").notNull().default(0),

    /** The app's id for the check-in, so a resend is recognised rather than booked twice. */
    checkInClientId: uuid("check_in_client_id").notNull(),
    checkOutClientId: uuid("check_out_client_id"),
    checkInAt: ts("check_in_at").notNull(),
    checkInLat: doublePrecision("check_in_lat").notNull(),
    checkInLng: doublePrecision("check_in_lng").notNull(),
    checkInAccuracyM: doublePrecision("check_in_accuracy_m").notNull(),
    checkInDistanceM: doublePrecision("check_in_distance_m").notNull(),

    checkOutAt: ts("check_out_at"),
    checkOutLat: doublePrecision("check_out_lat"),
    checkOutLng: doublePrecision("check_out_lng"),
    checkOutAccuracyM: doublePrecision("check_out_accuracy_m"),
    checkOutDistanceM: doublePrecision("check_out_distance_m"),
    checkOutInside: boolean("check_out_inside"),
    /** Closed by the system because they never checked out; see the `no_checkout` flag. */
    checkOutAutomatic: boolean("check_out_automatic").notNull().default(false),
    /** The last time the phone reported in during this session. */
    lastContactAt: ts("last_contact_at").notNull(),
    /** The last time it reported from inside the perimeter. */
    lastInsideAt: ts("last_inside_at").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("attendance_sessions_one_open").on(t.userId).where(sql`${t.checkOutAt} is null`),
    uniqueIndex("attendance_sessions_in_client_idx").on(t.checkInClientId),
    uniqueIndex("attendance_sessions_out_client_idx").on(t.checkOutClientId),
    index("attendance_sessions_day_idx").on(t.workDate, t.clinicId),
    index("attendance_sessions_user_day_idx").on(t.userId, t.workDate),
    check(
      "attendance_sessions_shift_whole",
      sql`(${t.plannedStart} is null) = (${t.plannedEnd} is null)`,
    ),
    check(
      "attendance_sessions_out_after_in",
      sql`${t.checkOutAt} is null or ${t.checkOutAt} >= ${t.checkInAt}`,
    ),
    check(
      "attendance_sessions_checkout_whole",
      sql`(${t.checkOutAt} is null) or ${t.checkOutAutomatic} or (
        ${t.checkOutLat} is not null and ${t.checkOutLng} is not null
        and ${t.checkOutAccuracyM} is not null and ${t.checkOutDistanceM} is not null
        and ${t.checkOutInside} is not null
      )`,
    ),
  ],
);

/** Where the phone was, every few minutes while on shift. Append-only. */
export const attendancePings = pgTable(
  "attendance_pings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => attendanceSessions.id),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => attendanceDevices.id),
    /** When the position was taken, on the server's clock. */
    takenAt: ts("taken_at").notNull(),
    receivedAt: ts("received_at").notNull().defaultNow(),
    latitude: doublePrecision("latitude").notNull(),
    longitude: doublePrecision("longitude").notNull(),
    accuracyM: doublePrecision("accuracy_m").notNull(),
    distanceM: doublePrecision("distance_m").notNull(),
    inside: boolean("inside").notNull(),
    mock: boolean("mock").notNull().default(false),
  },
  (t) => [index("attendance_pings_session_idx").on(t.sessionId, t.takenAt)],
);

/**
 * Overtime asked for, with the reason. Counts only once approved, and a
 * decision is final -- a wrong one is answered by the owner's note, not by
 * changing it.
 */
export const attendanceOvertime = pgTable(
  "attendance_overtime",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => attendanceSessions.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    workDate: date("work_date", { mode: "string" }).notNull(),
    kind: overtimeKind("kind").notNull(),
    reason: text("reason").notNull(),
    startsAt: ts("starts_at").notNull(),
    /** Unscheduled work ends when they check out; null until then. */
    endsAt: ts("ends_at"),
    status: overtimeStatus("status").notNull().default("pending"),
    requestedAt: ts("requested_at").notNull().defaultNow(),
    decidedAt: ts("decided_at"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decisionNote: text("decision_note"),
  },
  (t) => [
    uniqueIndex("attendance_overtime_one_per_kind").on(t.sessionId, t.kind),
    index("attendance_overtime_pending_idx").on(t.requestedAt).where(sql`${t.status} = 'pending'`),
    check("attendance_overtime_reason", sql`length(trim(${t.reason})) > 0`),
    check(
      "attendance_overtime_window",
      sql`${t.endsAt} is null or ${t.endsAt} >= ${t.startsAt}`,
    ),
    check(
      "attendance_overtime_decision_is_attributed",
      sql`(${t.status} = 'pending') = (${t.decidedAt} is null) and (${t.decidedAt} is null) = (${t.decidedBy} is null)`,
    ),
  ],
);

/** Something the owner should look at. Reviewed, with a note if there is one to make; never deleted. */
export const attendanceFlags = pgTable(
  "attendance_flags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id").references(() => attendanceSessions.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    kind: attendanceFlagKind("kind").notNull(),
    /** When it began: when they went out, when the phone went silent. */
    startsAt: ts("starts_at").notNull(),
    /** When it ended: back inside, heard from again, checked out. */
    endsAt: ts("ends_at"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: ts("created_at").notNull().defaultNow(),
    reviewedAt: ts("reviewed_at"),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    reviewNote: text("review_note"),
  },
  (t) => [
    uniqueIndex("attendance_flags_once").on(t.sessionId, t.kind, t.startsAt),
    index("attendance_flags_open_idx").on(t.createdAt).where(sql`${t.reviewedAt} is null`),
    // A note is welcome but not required: often the flag explains itself.
    check("attendance_flags_review_is_attributed", sql`(${t.reviewedAt} is null) = (${t.reviewedBy} is null)`),
  ],
);
