import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  attendanceClinics,
  attendanceDevices,
  attendanceFlags,
  attendanceOvertime,
  attendancePings,
  attendanceProfiles,
  attendanceSchedules,
  attendanceSessions,
  users,
} from "@/db/schema";
import { hashToken } from "@/lib/auth/password";
import type {
  AttendanceErrorCode,
  CheckRequest,
  ClinicInfo,
  Moment,
  PingRequest,
  SessionInfo,
} from "./contract";
import { judge, type Fix } from "./geo";
import { clinicSchedule } from "./link";
import { addDay, localDay, resolveWeek, shiftFor, type DayWeek, type Week } from "./schedule";
import { summariseSession, type OvertimeFacts } from "./summary";

/**
 * The attendance rules, against a real database.
 *
 * Like `src/lib/stock/*`, this takes an executor and the people involved and
 * knows nothing about sessions or cookies, so every rule can be tested. The
 * API routes and the DAL add authentication, permissions and the audit log.
 */

export class AttendanceRefusal extends Error {
  constructor(
    readonly code: AttendanceErrorCode | AttendanceAdminCode,
    readonly detail: Record<string, number> = {},
  ) {
    super(code);
    this.name = "AttendanceRefusal";
  }
}

/** Refusals on the owner's side. Each has a message at `attendance.errors.<code>`. */
export type AttendanceAdminCode =
  | "not_found"
  | "not_pending"
  | "phone_taken"
  | "already_reviewed";

export type ClinicRow = typeof attendanceClinics.$inferSelect;
export type DeviceRow = typeof attendanceDevices.$inferSelect;
export type SessionRow = typeof attendanceSessions.$inferSelect;

/** A check-in or check-out more than this old is not taken. */
export const MAX_DELAY_MS = 24 * 60 * 60 * 1000;
/** Sent within this long of the reading counts as live; later is "sent late". */
export const LIVE_DELAY_MS = 2 * 60 * 1000;
/** An open session this long past its shift (or its check-in) is closed for them. */
export const ABANDON_AFTER_MS = 12 * 60 * 60 * 1000;

/* ----------------------------------------------------------------- devices */

export function newSecret(): string {
  return randomBytes(32).toString("base64url");
}

const CODE_ALPHABET = "ACDEFGHJKMNPQRTUVWXY34679";

function newCode(): string {
  const bytes = randomBytes(4);
  let code = "";
  for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return `CD-${code}`;
}

/**
 * A phone asks to be used by an attendee who has just given the right password.
 *
 * The same phone and the same person asking again (the app was signed out, or
 * lost its token) keep their place: a pending request stays pending, an
 * approved phone stays approved, with a fresh token either way. A refused or
 * revoked phone starts a new request. Anything else -- a new phone, a
 * reinstalled app, someone else's phone -- is a new request the owner sees.
 */
export async function requestDevice(
  db: Database,
  input: {
    userId: string;
    installId: string;
    name: string;
    model: string;
    hardwareId: string;
    appVersion: string;
  },
): Promise<{ device: DeviceRow; token: string; created: boolean }> {
  const token = newSecret();
  const [existing] = await db
    .select()
    .from(attendanceDevices)
    .where(
      and(
        eq(attendanceDevices.installId, input.installId),
        eq(attendanceDevices.userId, input.userId),
        inArray(attendanceDevices.status, ["pending", "approved"]),
      ),
    )
    .limit(1);

  if (existing) {
    const [device] = await db
      .update(attendanceDevices)
      .set({
        tokenHash: hashToken(token),
        name: input.name,
        appVersion: input.appVersion,
        lastSeenAt: new Date(),
      })
      .where(eq(attendanceDevices.id, existing.id))
      .returning();
    return { device, token, created: false };
  }

  for (let attempt = 0; attempt < 20; attempt++) {
    const code = newCode();
    const [taken] = await db
      .select({ id: attendanceDevices.id })
      .from(attendanceDevices)
      .where(eq(attendanceDevices.code, code))
      .limit(1);
    if (taken) continue;
    const [device] = await db
      .insert(attendanceDevices)
      .values({
        installId: input.installId,
        userId: input.userId,
        name: input.name,
        model: input.model || null,
        hardwareId: input.hardwareId || null,
        code,
        tokenHash: hashToken(token),
        appVersion: input.appVersion,
      })
      .returning();
    return { device, token, created: true };
  }
  throw new Error("Could not allocate a device code.");
}

export type DeviceContext = {
  device: DeviceRow;
  user: {
    id: string;
    username: string;
    fullName: string;
    locale: "id" | "en";
    mustChangePassword: boolean;
    passwordHash: string;
  };
};

/**
 * The phone and person behind a bearer token, or why there are none. A
 * suspended account, or one that is no longer an attendee, is refused here
 * whatever the phone's status.
 */
export async function deviceForToken(
  db: Database,
  token: string | null,
): Promise<DeviceContext | null> {
  if (!token) return null;
  const [row] = await db
    .select({
      device: attendanceDevices,
      user: {
        id: users.id,
        username: users.username,
        fullName: users.fullName,
        locale: users.locale,
        mustChangePassword: users.mustChangePassword,
        passwordHash: users.passwordHash,
        status: users.status,
        kind: users.kind,
      },
    })
    .from(attendanceDevices)
    .innerJoin(users, eq(users.id, attendanceDevices.userId))
    .where(eq(attendanceDevices.tokenHash, hashToken(token)))
    .limit(1);
  if (!row || row.user.status !== "active" || row.user.kind !== "attendee") return null;
  if (Date.now() - row.device.lastSeenAt.getTime() > 5 * 60 * 1000) {
    await db
      .update(attendanceDevices)
      .set({ lastSeenAt: new Date() })
      .where(eq(attendanceDevices.id, row.device.id));
  }
  return { device: row.device, user: row.user };
}

/**
 * Approves or refuses a waiting phone.
 *
 * Approving a phone retires any other phone the same person had approved: one
 * person, one phone. It is refused when the phone is already approved for
 * somebody else -- that is the coworker's-phone case this exists to stop, and
 * the owner must revoke the other person's first if it really changed hands.
 */
export async function decideDevice(
  db: Database,
  actorId: string,
  deviceId: string,
  decision: "approve" | "reject",
  note: string,
): Promise<{ device: DeviceRow; retired: DeviceRow[] }> {
  return db.transaction(async (tx) => {
    const [device] = await tx
      .select()
      .from(attendanceDevices)
      .where(eq(attendanceDevices.id, deviceId))
      .for("update")
      .limit(1);
    if (!device) throw new AttendanceRefusal("not_found");
    if (device.status !== "pending") throw new AttendanceRefusal("not_pending");
    const now = new Date();

    let retired: DeviceRow[] = [];
    if (decision === "approve") {
      if (device.hardwareId) {
        const [other] = await tx
          .select({ id: attendanceDevices.id })
          .from(attendanceDevices)
          .where(
            and(
              eq(attendanceDevices.hardwareId, device.hardwareId),
              eq(attendanceDevices.status, "approved"),
              ne(attendanceDevices.userId, device.userId),
            ),
          )
          .limit(1);
        if (other) throw new AttendanceRefusal("phone_taken");
      }
      retired = await tx
        .update(attendanceDevices)
        .set({ status: "revoked", revokedAt: now, revokedBy: actorId })
        .where(
          and(eq(attendanceDevices.userId, device.userId), eq(attendanceDevices.status, "approved")),
        )
        .returning();
    }

    const [decided] = await tx
      .update(attendanceDevices)
      .set({
        status: decision === "approve" ? "approved" : "rejected",
        decidedAt: now,
        decidedBy: actorId,
        decisionNote: note.trim() || null,
      })
      .where(eq(attendanceDevices.id, deviceId))
      .returning();
    return { device: decided, retired };
  });
}

/** Takes an approved phone out of use: lost, broken, changed hands. */
export async function revokeDevice(db: Database, actorId: string, deviceId: string): Promise<DeviceRow> {
  const [revoked] = await db
    .update(attendanceDevices)
    .set({ status: "revoked", revokedAt: new Date(), revokedBy: actorId })
    .where(and(eq(attendanceDevices.id, deviceId), eq(attendanceDevices.status, "approved")))
    .returning();
  if (!revoked) throw new AttendanceRefusal("not_found");
  return revoked;
}

/* ----------------------------------------------------------------- shifts */

export async function weekFor(db: Database, clinicId: string, userId: string): Promise<Week> {
  const rows = await db
    .select()
    .from(attendanceSchedules)
    .where(
      or(
        and(eq(attendanceSchedules.clinicId, clinicId), isNull(attendanceSchedules.userId)),
        eq(attendanceSchedules.userId, userId),
      ),
    );
  return resolveWeek(
    rows.filter((r) => r.userId === null),
    rows.filter((r) => r.userId !== null),
  );
}

export type Placement = {
  clinic: ClinicRow;
  graceMinutes: number;
  week: Week | DayWeek;
};

/**
 * The place an attendee checks in at, their grace period and their hours.
 *
 * Somebody linked to a staff member works the clinic's schedule for that
 * person, at the place of whichever location the running (or next) shift is
 * at; anybody else keeps their own week at their own place.
 */
export async function placementOf(db: Database, userId: string, now: Date = new Date()): Promise<Placement | null> {
  const [row] = await db
    .select({ profile: attendanceProfiles, clinic: attendanceClinics })
    .from(attendanceProfiles)
    .innerJoin(attendanceClinics, eq(attendanceClinics.id, attendanceProfiles.clinicId))
    .where(eq(attendanceProfiles.userId, userId))
    .limit(1);
  if (!row || row.clinic.archivedAt) return null;
  const graceOf = (clinic: ClinicRow) => row.profile.graceMinutes ?? clinic.graceMinutes;
  const { employeeId } = row.profile;
  if (!employeeId) {
    return { clinic: row.clinic, graceMinutes: graceOf(row.clinic), week: await weekFor(db, row.clinic.id, userId) };
  }
  // A reading may be a day old when it arrives, and a night shift began the day before that.
  const on = localDay(now, row.clinic.timezone);
  const schedule = await clinicSchedule(db, [-2, -1, 0, 1].map((n) => addDay(on, n)));
  const week = schedule.week(employeeId);
  const { workDate } = shiftFor(week, now, row.clinic.timezone);
  const branchId = schedule.day(employeeId, workDate)?.branchId;
  const clinic = (branchId && schedule.placeOf.get(branchId)) || row.clinic;
  return { clinic, graceMinutes: graceOf(clinic), week };
}

export function clinicInfo(clinic: ClinicRow, graceMinutes: number): ClinicInfo {
  return {
    id: clinic.id,
    name: clinic.name,
    latitude: clinic.latitude,
    longitude: clinic.longitude,
    radiusM: clinic.radiusM,
    maxAccuracyM: clinic.maxAccuracyM,
    graceMinutes,
    overtimeMinMinutes: clinic.overtimeMinMinutes,
    pingMinutes: clinic.pingMinutes,
    timezone: clinic.timezone,
  };
}

/* ------------------------------------------------------------------ time */

export type Dated = { at: Date; late: boolean; unverified: boolean };

/**
 * When a reading was taken, on the server's clock.
 *
 * Normally it was just now. A phone that could not reach the server sends it
 * later: on the same boot, its monotonic clock says exactly how much later.
 * After a restart only the phone's own clock is left, which anyone can change,
 * so the event is marked unverified -- never taken from the future, and never
 * more than a day old.
 */
export function dateMoment(received: Date, moment: Moment): Dated {
  const sameBoot =
    moment.capturedBoot === moment.sentBoot &&
    moment.sentElapsed >= moment.capturedElapsed &&
    Number.isFinite(moment.sentElapsed - moment.capturedElapsed);
  if (sameBoot) {
    const delay = moment.sentElapsed - moment.capturedElapsed;
    if (delay > MAX_DELAY_MS) throw new AttendanceRefusal("too_old");
    return { at: new Date(received.getTime() - delay), late: delay > LIVE_DELAY_MS, unverified: false };
  }
  const claimed = Math.min(moment.capturedWall, received.getTime());
  if (!Number.isFinite(claimed) || received.getTime() - claimed > MAX_DELAY_MS) {
    throw new AttendanceRefusal("too_old");
  }
  return { at: new Date(claimed), late: true, unverified: true };
}

/* ------------------------------------------------------------- flags */

async function raise(
  db: Database,
  flag: {
    sessionId: string | null;
    userId: string;
    kind: (typeof attendanceFlags.$inferInsert)["kind"];
    startsAt: Date;
    endsAt?: Date | null;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  await db
    .insert(attendanceFlags)
    .values({
      sessionId: flag.sessionId,
      userId: flag.userId,
      kind: flag.kind,
      startsAt: flag.startsAt,
      endsAt: flag.endsAt ?? null,
      details: flag.details ?? {},
    })
    .onConflictDoNothing();
}

/** Ends the open "outside" and "silent" stretches of a session. */
async function endOpenStretches(
  db: Database,
  sessionId: string,
  at: Date,
  kinds: Array<"outside_too_long" | "no_signal">,
): Promise<void> {
  await db
    .update(attendanceFlags)
    .set({ endsAt: at })
    .where(
      and(
        eq(attendanceFlags.sessionId, sessionId),
        inArray(attendanceFlags.kind, kinds),
        isNull(attendanceFlags.endsAt),
      ),
    );
}

/**
 * Closes a session nobody checked out of, at the last time the phone placed
 * them inside -- the best evidence of when they left -- and flags it.
 */
export async function closeAbandoned(db: Database, session: SessionRow, now: Date): Promise<void> {
  const closedAt = session.lastInsideAt < session.checkInAt ? session.checkInAt : session.lastInsideAt;
  const [closed] = await db
    .update(attendanceSessions)
    .set({ checkOutAt: closedAt, checkOutAutomatic: true })
    .where(and(eq(attendanceSessions.id, session.id), isNull(attendanceSessions.checkOutAt)))
    .returning({ id: attendanceSessions.id });
  if (!closed) return;
  await db
    .update(attendanceOvertime)
    .set({ endsAt: closedAt })
    .where(and(eq(attendanceOvertime.sessionId, session.id), isNull(attendanceOvertime.endsAt)));
  await endOpenStretches(db, session.id, closedAt, ["outside_too_long", "no_signal"]);
  await raise(db, {
    sessionId: session.id,
    userId: session.userId,
    kind: "no_checkout",
    startsAt: closedAt,
    endsAt: now,
    details: { lastContactAt: session.lastContactAt.toISOString() },
  });
}

/**
 * What only the passing of time reveals: a phone that went silent, and a
 * session nobody closed. Run whenever someone looks -- the owner's dashboard,
 * any request from an attendee's phone -- so there is no extra job to install.
 * Safe to run any number of times.
 */
export async function sweep(db: Database, now: Date = new Date()): Promise<void> {
  const open = await db
    .select({ session: attendanceSessions, clinic: attendanceClinics })
    .from(attendanceSessions)
    .innerJoin(attendanceClinics, eq(attendanceClinics.id, attendanceSessions.clinicId))
    .where(isNull(attendanceSessions.checkOutAt));

  for (const { session, clinic } of open) {
    const due = (session.plannedEnd ?? session.checkInAt).getTime() + ABANDON_AFTER_MS;
    if (now.getTime() > due) {
      await closeAbandoned(db, session, now);
      continue;
    }
    const silentMs = now.getTime() - session.lastContactAt.getTime();
    if (silentMs >= clinic.outsideLimitMinutes * 60_000) {
      const [already] = await db
        .select({ id: attendanceFlags.id })
        .from(attendanceFlags)
        .where(
          and(
            eq(attendanceFlags.sessionId, session.id),
            eq(attendanceFlags.kind, "no_signal"),
            isNull(attendanceFlags.endsAt),
          ),
        )
        .limit(1);
      if (!already) {
        await raise(db, {
          sessionId: session.id,
          userId: session.userId,
          kind: "no_signal",
          startsAt: session.lastContactAt,
        });
      }
    }
  }
}

/* ------------------------------------------------------- reading sessions */

export async function sessionInfos(
  db: Database,
  rows: readonly SessionRow[],
  now: Date = new Date(),
): Promise<SessionInfo[]> {
  if (rows.length === 0) return [];
  const claims = await db
    .select()
    .from(attendanceOvertime)
    .where(
      inArray(
        attendanceOvertime.sessionId,
        rows.map((r) => r.id),
      ),
    );
  return rows.map((row) => {
    const mine = claims.filter((c) => c.sessionId === row.id);
    const summary = summariseSession(row, mine, now);
    return {
      id: row.id,
      workDate: row.workDate,
      checkInAt: row.checkInAt.toISOString(),
      checkOutAt: row.checkOutAt?.toISOString() ?? null,
      plannedStart: row.plannedStart?.toISOString() ?? null,
      plannedEnd: row.plannedEnd?.toISOString() ?? null,
      lateMinutes: row.lateMinutes,
      regularMinutes: summary.regularMinutes,
      workedMinutes: summary.workedMinutes,
      overtime: mine.map((c) => ({
        kind: c.kind,
        status: c.status,
        reason: c.reason,
        minutes: Math.max(
          0,
          Math.floor(((c.endsAt ?? row.checkOutAt ?? now).getTime() - c.startsAt.getTime()) / 60_000),
        ),
      })),
      checkOutInside: row.checkOutInside,
    };
  });
}

export async function openSessionOf(db: Database, userId: string): Promise<SessionRow | null> {
  const [row] = await db
    .select()
    .from(attendanceSessions)
    .where(and(eq(attendanceSessions.userId, userId), isNull(attendanceSessions.checkOutAt)))
    .limit(1);
  return row ?? null;
}

export async function recentSessions(db: Database, userId: string, since: string): Promise<SessionRow[]> {
  return db
    .select()
    .from(attendanceSessions)
    .where(and(eq(attendanceSessions.userId, userId), gte(attendanceSessions.workDate, since)))
    .orderBy(desc(attendanceSessions.checkInAt));
}

/* ----------------------------------------------------------- checking in */

function cleanReason(reason: string | null | undefined): string | null {
  const text = reason?.trim() ?? "";
  return text ? text.slice(0, 500) : null;
}

export type CheckOutcome = { session: SessionRow; flagged: string[] };

/**
 * Checking in. Refused outside the perimeter, with a reading less precise than
 * the clinic asks for, or from a location-faking app -- the attempt itself is
 * flagged for the owner in that last case. A day with no shift is overtime
 * from the first minute, so it needs a reason.
 */
export async function checkIn(
  db: Database,
  input: {
    device: DeviceRow;
    userId: string;
    placement: Placement;
    request: CheckRequest;
    received: Date;
  },
): Promise<CheckOutcome> {
  const { device, userId, placement, request } = input;
  const { clinic } = placement;

  // A resend of a check-in already booked: answer as before.
  const [again] = await db
    .select()
    .from(attendanceSessions)
    .where(eq(attendanceSessions.checkInClientId, request.clientId))
    .limit(1);
  if (again) return { session: again, flagged: [] };

  const dated = dateMoment(input.received, request);
  const position = judge(clinic, request.fix);

  if (request.fix.mock) {
    await raise(db, {
      sessionId: null,
      userId,
      kind: "mock_location",
      startsAt: dated.at,
      details: { action: "check_in", deviceId: device.id, ...fixDetails(request.fix, position.distanceM) },
    });
    throw new AttendanceRefusal("mock_location");
  }
  if (!position.precise) {
    throw new AttendanceRefusal("imprecise", {
      accuracyM: Math.round(request.fix.accuracy),
      radiusM: clinic.maxAccuracyM,
    });
  }
  if (!position.inside) {
    throw new AttendanceRefusal("outside", {
      distanceM: Math.round(position.distanceM),
      radiusM: clinic.radiusM,
    });
  }

  return db.transaction(async (tx) => {
    const open = await openSessionOf(tx as unknown as Database, userId);
    if (open) {
      const due = (open.plannedEnd ?? open.checkInAt).getTime() + ABANDON_AFTER_MS;
      const { workDate } = shiftFor(placement.week, dated.at, clinic.timezone);
      // Yesterday's never closed: close it and carry on. Today's still open: refuse.
      if (open.workDate < workDate || dated.at.getTime() > due) {
        await closeAbandoned(tx as unknown as Database, open, input.received);
      } else {
        throw new AttendanceRefusal("already_checked_in");
      }
    }

    const { workDate, shift } = shiftFor(placement.week, dated.at, clinic.timezone);
    const reason = cleanReason(request.overtimeReason);
    if (!shift && !reason) throw new AttendanceRefusal("reason_required");

    // Lateness is the day's first check-in's alone: coming back from a break
    // is not arriving late.
    const [earlier] = await tx
      .select({ id: attendanceSessions.id })
      .from(attendanceSessions)
      .where(and(eq(attendanceSessions.userId, userId), eq(attendanceSessions.workDate, workDate)))
      .limit(1);
    const lateMinutes =
      shift && !earlier && dated.at.getTime() > shift.start.getTime() + placement.graceMinutes * 60_000
        ? Math.floor((dated.at.getTime() - shift.start.getTime()) / 60_000)
        : 0;

    const [session] = await tx
      .insert(attendanceSessions)
      .values({
        userId,
        clinicId: clinic.id,
        deviceId: device.id,
        workDate,
        plannedStart: shift?.start ?? null,
        plannedEnd: shift?.end ?? null,
        graceMinutes: placement.graceMinutes,
        lateMinutes,
        checkInClientId: request.clientId,
        checkInAt: dated.at,
        checkInLat: request.fix.latitude,
        checkInLng: request.fix.longitude,
        checkInAccuracyM: request.fix.accuracy,
        checkInDistanceM: position.distanceM,
        lastContactAt: dated.at,
        lastInsideAt: dated.at,
      })
      .returning();

    if (!shift) {
      await tx.insert(attendanceOvertime).values({
        sessionId: session.id,
        userId,
        workDate,
        kind: "unscheduled",
        reason: reason!,
        startsAt: dated.at,
      });
    } else if (
      reason &&
      shift.start.getTime() - dated.at.getTime() >= clinic.overtimeMinMinutes * 60_000
    ) {
      await tx.insert(attendanceOvertime).values({
        sessionId: session.id,
        userId,
        workDate,
        kind: "early",
        reason,
        startsAt: dated.at,
        endsAt: shift.start,
      });
    }

    const flagged: string[] = [];
    if (dated.late) {
      flagged.push("sent_late");
      await raise(tx as unknown as Database, {
        sessionId: session.id,
        userId,
        kind: "sent_late",
        startsAt: dated.at,
        details: { action: "check_in", receivedAt: input.received.toISOString(), unverified: dated.unverified },
      });
    }
    return { session, flagged };
  });
}

function fixDetails(fix: Fix, distanceM: number) {
  return {
    latitude: fix.latitude,
    longitude: fix.longitude,
    accuracyM: Math.round(fix.accuracy),
    distanceM: Math.round(distanceM),
  };
}

/**
 * An attendee who came early and did not ask at the door can still ask while
 * they are on that shift.
 */
export async function requestEarlyOvertime(
  db: Database,
  input: { userId: string; placement: Placement; reason: string },
): Promise<void> {
  const reason = cleanReason(input.reason);
  if (!reason) throw new AttendanceRefusal("reason_required");
  const open = await openSessionOf(db, input.userId);
  if (!open) throw new AttendanceRefusal("not_checked_in");
  if (
    !open.plannedStart ||
    open.plannedStart.getTime() - open.checkInAt.getTime() <
      input.placement.clinic.overtimeMinMinutes * 60_000
  ) {
    throw new AttendanceRefusal("not_early");
  }
  const inserted = await db
    .insert(attendanceOvertime)
    .values({
      sessionId: open.id,
      userId: input.userId,
      workDate: open.workDate,
      kind: "early",
      reason,
      startsAt: open.checkInAt,
      endsAt: open.plannedStart,
    })
    .onConflictDoNothing()
    .returning({ id: attendanceOvertime.id });
  if (inserted.length === 0) throw new AttendanceRefusal("already_requested");
}

/**
 * Checking out. Allowed from anywhere -- people leave for real reasons -- but
 * from outside the perimeter it is flagged with when they were last inside
 * and when they checked out, so the owner can see the whole of it.
 */
export async function checkOut(
  db: Database,
  input: {
    device: DeviceRow;
    userId: string;
    placement: Placement;
    request: CheckRequest;
    received: Date;
  },
): Promise<CheckOutcome> {
  const { userId, placement, request } = input;
  const { clinic } = placement;

  const [again] = await db
    .select()
    .from(attendanceSessions)
    .where(eq(attendanceSessions.checkOutClientId, request.clientId))
    .limit(1);
  if (again) return { session: again, flagged: [] };

  const dated = dateMoment(input.received, request);
  const position = judge(clinic, request.fix);

  return db.transaction(async (tx) => {
    const t = tx as unknown as Database;
    const open = await openSessionOf(t, userId);
    if (!open) throw new AttendanceRefusal("not_checked_in");
    const at = dated.at < open.checkInAt ? open.checkInAt : dated.at;

    const [session] = await tx
      .update(attendanceSessions)
      .set({
        checkOutClientId: request.clientId,
        checkOutAt: at,
        checkOutLat: request.fix.latitude,
        checkOutLng: request.fix.longitude,
        checkOutAccuracyM: request.fix.accuracy,
        checkOutDistanceM: position.distanceM,
        checkOutInside: position.inside,
        lastContactAt: at,
        ...(position.inside ? { lastInsideAt: at } : {}),
      })
      .where(and(eq(attendanceSessions.id, open.id), isNull(attendanceSessions.checkOutAt)))
      .returning();

    // Unscheduled work runs until now.
    await tx
      .update(attendanceOvertime)
      .set({ endsAt: at })
      .where(and(eq(attendanceOvertime.sessionId, open.id), isNull(attendanceOvertime.endsAt)));

    const reason = cleanReason(request.overtimeReason);
    if (
      reason &&
      open.plannedEnd &&
      at.getTime() - open.plannedEnd.getTime() >= clinic.overtimeMinMinutes * 60_000
    ) {
      await tx
        .insert(attendanceOvertime)
        .values({
          sessionId: open.id,
          userId,
          workDate: open.workDate,
          kind: "late",
          reason,
          startsAt: open.checkInAt > open.plannedEnd ? open.checkInAt : open.plannedEnd,
          endsAt: at,
        })
        .onConflictDoNothing();
    }

    await endOpenStretches(t, open.id, at, ["outside_too_long", "no_signal"]);

    const flagged: string[] = [];
    if (!position.inside) {
      flagged.push("checkout_outside");
      await raise(t, {
        sessionId: open.id,
        userId,
        kind: "checkout_outside",
        startsAt: open.lastInsideAt,
        endsAt: at,
        details: { ...fixDetails(request.fix, position.distanceM), precise: position.precise },
      });
    }
    if (request.fix.mock) {
      flagged.push("mock_location");
      await raise(t, {
        sessionId: open.id,
        userId,
        kind: "mock_location",
        startsAt: at,
        details: { action: "check_out", ...fixDetails(request.fix, position.distanceM) },
      });
    }
    if (dated.late) {
      flagged.push("sent_late");
      await raise(t, {
        sessionId: open.id,
        userId,
        kind: "sent_late",
        startsAt: at,
        details: { action: "check_out", receivedAt: input.received.toISOString(), unverified: dated.unverified },
      });
    }
    return { session, flagged };
  });
}

/**
 * The phone reporting in while on shift.
 *
 * Outside the perimeter for longer than the clinic allows raises one flag,
 * dated from when they were last inside, and closes when they are back. A gap
 * in the reports as long is a flag of its own: a phone switched off is not
 * proof of anything, but it is worth a look.
 */
export async function recordPing(
  db: Database,
  input: { device: DeviceRow; userId: string; placement: Placement; request: PingRequest; received: Date },
): Promise<{ recorded: boolean; inside: boolean }> {
  const { placement, request } = input;
  const { clinic } = placement;
  const dated = dateMoment(input.received, request);
  const open = await openSessionOf(db, input.userId);
  if (!open || dated.at < open.checkInAt) return { recorded: false, inside: false };

  const position = judge(clinic, request.fix);
  // An imprecise reading is not evidence of being outside either.
  const counts = position.precise;
  await db.insert(attendancePings).values({
    sessionId: open.id,
    deviceId: input.device.id,
    takenAt: dated.at,
    receivedAt: input.received,
    latitude: request.fix.latitude,
    longitude: request.fix.longitude,
    accuracyM: request.fix.accuracy,
    distanceM: position.distanceM,
    inside: position.inside,
    mock: request.fix.mock,
  });

  const limitMs = clinic.outsideLimitMinutes * 60_000;
  // Reports can arrive out of order after a spell offline; only a newer one moves the session on.
  if (dated.at > open.lastContactAt) {
    if (dated.at.getTime() - open.lastContactAt.getTime() >= limitMs) {
      await raise(db, {
        sessionId: open.id,
        userId: input.userId,
        kind: "no_signal",
        startsAt: open.lastContactAt,
        endsAt: dated.at,
      });
    }
    await endOpenStretches(db, open.id, dated.at, ["no_signal"]);
    await db
      .update(attendanceSessions)
      .set({
        lastContactAt: dated.at,
        ...(position.inside && dated.at > open.lastInsideAt ? { lastInsideAt: dated.at } : {}),
      })
      .where(eq(attendanceSessions.id, open.id));
  }

  if (position.inside) {
    await endOpenStretches(db, open.id, dated.at, ["outside_too_long"]);
  } else if (counts && dated.at.getTime() - open.lastInsideAt.getTime() >= limitMs) {
    const [already] = await db
      .select({ id: attendanceFlags.id })
      .from(attendanceFlags)
      .where(
        and(
          eq(attendanceFlags.sessionId, open.id),
          eq(attendanceFlags.kind, "outside_too_long"),
          isNull(attendanceFlags.endsAt),
        ),
      )
      .limit(1);
    if (!already) {
      await raise(db, {
        sessionId: open.id,
        userId: input.userId,
        kind: "outside_too_long",
        startsAt: open.lastInsideAt,
        details: fixDetails(request.fix, position.distanceM),
      });
    }
  }

  if (request.fix.mock) {
    const [already] = await db
      .select({ id: attendanceFlags.id })
      .from(attendanceFlags)
      .where(and(eq(attendanceFlags.sessionId, open.id), eq(attendanceFlags.kind, "mock_location")))
      .limit(1);
    if (!already) {
      await raise(db, {
        sessionId: open.id,
        userId: input.userId,
        kind: "mock_location",
        startsAt: dated.at,
        details: { action: "ping", ...fixDetails(request.fix, position.distanceM) },
      });
    }
  }
  return { recorded: true, inside: position.inside };
}

/* ---------------------------------------------------------- the owner's side */

/** Approves or rejects overtime. Final either way, and never one's own. */
export async function decideOvertime(
  db: Database,
  actorId: string,
  overtimeId: string,
  decision: "approve" | "reject",
  note: string,
) {
  const [decided] = await db
    .update(attendanceOvertime)
    .set({
      status: decision === "approve" ? "approved" : "rejected",
      decidedAt: new Date(),
      decidedBy: actorId,
      decisionNote: note.trim() || null,
    })
    .where(
      and(
        eq(attendanceOvertime.id, overtimeId),
        eq(attendanceOvertime.status, "pending"),
        ne(attendanceOvertime.userId, actorId),
      ),
    )
    .returning();
  if (!decided) throw new AttendanceRefusal("not_pending");
  return decided;
}

/** Marks a flag as looked at, with what was found if there is anything to say. */
export async function reviewFlag(db: Database, actorId: string, flagId: string, note: string) {
  const [reviewed] = await db
    .update(attendanceFlags)
    .set({ reviewedAt: new Date(), reviewedBy: actorId, reviewNote: note.trim().slice(0, 500) || null })
    .where(and(eq(attendanceFlags.id, flagId), isNull(attendanceFlags.reviewedAt)))
    .returning();
  if (!reviewed) throw new AttendanceRefusal("already_reviewed");
  return reviewed;
}

/** For the queries below: sessions on a range of work dates, oldest first. */
export async function sessionsBetween(db: Database, from: string, to: string) {
  return db
    .select()
    .from(attendanceSessions)
    .where(and(gte(attendanceSessions.workDate, from), sql`${attendanceSessions.workDate} <= ${to}`))
    .orderBy(asc(attendanceSessions.checkInAt));
}

export type { OvertimeFacts };

