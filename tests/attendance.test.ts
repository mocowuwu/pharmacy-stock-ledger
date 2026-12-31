import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, violatedConstraint, type TestDb } from "./helpers/db";
import {
  attendanceClinics,
  attendanceDevices,
  attendanceFlags,
  attendanceOvertime,
  attendanceProfiles,
  attendanceSchedules,
  attendanceSessions,
  clinicEmployees,
  clinicShifts,
  users,
} from "@/db/schema";
import { payrollWarnings, workedDays } from "@/lib/clinic/payroll";
import type { Database } from "@/db/client";
import { hashPassword } from "@/lib/auth/password";
import { distanceM, judge } from "@/lib/attendance/geo";
import { localDay, resolveWeek, shiftFor, shiftOn } from "@/lib/attendance/schedule";
import { summariseSession } from "@/lib/attendance/summary";
import { clinicsWithHeadcount, dayBoard, periodReport } from "@/lib/attendance/board";
import type { CheckRequest, Moment } from "@/lib/attendance/contract";
import {
  AttendanceRefusal,
  checkIn,
  checkOut,
  dateMoment,
  decideDevice,
  decideOvertime,
  deviceForToken,
  placementOf,
  recordPing,
  requestDevice,
  requestEarlyOvertime,
  reviewFlag,
  sweep,
  type DeviceRow,
} from "@/lib/attendance/service";

let db: TestDb;
let close: () => Promise<void>;
const exec = () => db as unknown as Database;

const ZONE = "Asia/Makassar"; // UTC+8, no daylight saving
const CLINIC = { latitude: -8.670458, longitude: 115.212629 };
/** A point about `metres` north of the clinic. */
const north = (metres: number) => ({ latitude: CLINIC.latitude + metres / 111_320, longitude: CLINIC.longitude });
/** Local Makassar wall-clock time on a date, as an instant. */
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+08:00`);

let owner: string;
let clinicId: string;
let seq = 0;

async function makeUser(kind: "staff" | "attendee", isOwner = false) {
  seq += 1;
  const [user] = await db
    .insert(users)
    .values({
      username: `user${seq}`,
      fullName: `User ${seq}`,
      passwordHash: await hashPassword("a-long-enough-password"),
      kind,
      isOwner,
      mustChangePassword: false,
    })
    .returning({ id: users.id });
  return user.id;
}

/** An attendee at the clinic with an approved phone, ready to check in. */
async function enrolled() {
  const userId = await makeUser("attendee");
  await db.insert(attendanceProfiles).values({ userId, clinicId, createdBy: owner });
  const { device } = await requestDevice(exec(), {
    userId,
    installId: crypto.randomUUID(),
    name: "Phone",
    model: "Test",
    hardwareId: `hw-${userId}`,
    appVersion: "test",
  });
  await decideDevice(exec(), owner, device.id, "approve", "");
  const [approved] = await db.select().from(attendanceDevices).where(eq(attendanceDevices.id, device.id));
  const placement = (await placementOf(exec(), userId))!;
  return { userId, device: approved, placement };
}

function live(): Moment {
  return { capturedElapsed: 1_000, capturedBoot: 7, capturedWall: 0, sentElapsed: 1_000, sentBoot: 7 };
}

function request(position: { latitude: number; longitude: number }, extra: Partial<CheckRequest> = {}): CheckRequest {
  return {
    ...live(),
    clientId: crypto.randomUUID(),
    fix: { ...position, accuracy: 15, mock: false },
    confirmed: true,
    ...extra,
  };
}

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  owner = await makeUser("staff", true);
  const [clinic] = await db
    .insert(attendanceClinics)
    .values({ name: "Klinik A", ...CLINIC, timezone: ZONE, createdBy: owner })
    .returning({ id: attendanceClinics.id });
  clinicId = clinic.id;
  // Monday to Saturday 08:00-16:00; Sunday off.
  await db.insert(attendanceSchedules).values(
    [1, 2, 3, 4, 5, 6].map((weekday) => ({
      clinicId,
      weekday,
      startMinute: 8 * 60,
      endMinute: 16 * 60,
      updatedBy: owner,
    })),
  );
});
afterAll(async () => {
  await close();
});

describe("geometry", () => {
  it("measures metres on the ground", () => {
    expect(distanceM(CLINIC, north(100))).toBeGreaterThan(99);
    expect(distanceM(CLINIC, north(100))).toBeLessThan(101);
  });

  it("never counts an imprecise reading as inside", () => {
    const perimeter = { ...CLINIC, radiusM: 100, maxAccuracyM: 75 };
    expect(judge(perimeter, { ...north(10), accuracy: 20, mock: false }).inside).toBe(true);
    expect(judge(perimeter, { ...north(10), accuracy: 200, mock: false }).inside).toBe(false);
    expect(judge(perimeter, { ...north(150), accuracy: 20, mock: false }).inside).toBe(false);
  });
});

describe("shifts", () => {
  const week = resolveWeek(
    [
      { weekday: 5, isOff: false, startMinute: 8 * 60, endMinute: 16 * 60 },
      // Saturday night shift: 22:00 to 06:00 Sunday.
      { weekday: 6, isOff: false, startMinute: 22 * 60, endMinute: 6 * 60 },
    ],
    [{ weekday: 5, isOff: true, startMinute: null, endMinute: null }],
  );

  it("lets a person's own day replace the clinic's", () => {
    // 2026-12-04 is a Friday: the person is off though the clinic works.
    expect(shiftOn(week, "2026-12-04", ZONE)).toBeNull();
  });

  it("counts an overnight shift toward the day it started", () => {
    const sundayMorning = at("2026-12-06", "03:00");
    const { workDate, shift } = shiftFor(week, sundayMorning, ZONE);
    expect(workDate).toBe("2026-12-05");
    expect(shift?.end.toISOString()).toBe(at("2026-12-06", "06:00").toISOString());
  });

  it("puts an early arrival on the shift ahead of it", () => {
    const { workDate, shift } = shiftFor(week, at("2026-12-05", "20:30"), ZONE);
    expect(workDate).toBe("2026-12-05");
    expect(shift?.start.toISOString()).toBe(at("2026-12-05", "22:00").toISOString());
  });

  it("reads the day in the clinic's timezone, not UTC", () => {
    // 07:30 in Makassar is 23:30 the previous day in UTC.
    expect(localDay(at("2026-12-05", "07:30"), ZONE)).toBe("2026-12-05");
  });
});

describe("what a stretch adds up to", () => {
  const plannedStart = at("2026-12-07", "08:00");
  const plannedEnd = at("2026-12-07", "16:00");

  it("counts only the shift as regular time and unclaimed extra as nothing", () => {
    const s = summariseSession(
      { checkInAt: at("2026-12-07", "07:00"), checkOutAt: at("2026-12-07", "17:00"), plannedStart, plannedEnd, lateMinutes: 0 },
      [],
      new Date(),
    );
    expect(s.regularMinutes).toBe(480);
    expect(s.overtime.unclaimed).toBe(120);
    expect(s.workedMinutes).toBe(480);
  });

  it("adds approved overtime and shows pending without counting it", () => {
    const s = summariseSession(
      { checkInAt: at("2026-12-07", "07:00"), checkOutAt: at("2026-12-07", "17:30"), plannedStart, plannedEnd, lateMinutes: 0 },
      [
        { kind: "early", status: "approved", startsAt: at("2026-12-07", "07:00"), endsAt: plannedStart },
        { kind: "late", status: "pending", startsAt: plannedEnd, endsAt: at("2026-12-07", "17:30") },
      ],
      new Date(),
    );
    expect(s.overtime.approved).toBe(60);
    expect(s.overtime.pending).toBe(90);
    expect(s.workedMinutes).toBe(540);
  });

  it("records leaving early", () => {
    const s = summariseSession(
      { checkInAt: plannedStart, checkOutAt: at("2026-12-07", "15:00"), plannedStart, plannedEnd, lateMinutes: 0 },
      [],
      new Date(),
    );
    expect(s.earlyLeaveMinutes).toBe(60);
    expect(s.regularMinutes).toBe(420);
  });
});

describe("time from the phone", () => {
  it("dates a live reading at receipt", () => {
    const received = new Date("2026-12-07T00:00:00Z");
    const dated = dateMoment(received, live());
    expect(dated).toEqual({ at: received, late: false, unverified: false });
  });

  it("dates a late one on the monotonic clock, which the date setting cannot move", () => {
    const received = new Date("2026-12-07T02:00:00Z");
    const dated = dateMoment(received, {
      capturedElapsed: 1_000,
      sentElapsed: 1_000 + 30 * 60_000,
      capturedBoot: 3,
      sentBoot: 3,
      // The phone's clock claims a different time entirely; it is ignored.
      capturedWall: 0,
    });
    expect(dated.at.toISOString()).toBe("2026-12-07T01:30:00.000Z");
    expect(dated.late).toBe(true);
    expect(dated.unverified).toBe(false);
  });

  it("refuses anything over a day old, and never dates one in the future", () => {
    const received = new Date("2026-12-07T02:00:00Z");
    expect(() =>
      dateMoment(received, { capturedElapsed: 0, sentElapsed: 25 * 3600_000, capturedBoot: 1, sentBoot: 1, capturedWall: 0 }),
    ).toThrow(AttendanceRefusal);
    const after = dateMoment(received, {
      capturedElapsed: 0,
      sentElapsed: 5,
      capturedBoot: 1,
      sentBoot: 2,
      capturedWall: received.getTime() + 3600_000,
    });
    expect(after.at.getTime()).toBe(received.getTime());
    expect(after.unverified).toBe(true);
  });
});

describe("phones", () => {
  it("does nothing until the owner approves it", async () => {
    const userId = await makeUser("attendee");
    await db.insert(attendanceProfiles).values({ userId, clinicId, createdBy: owner });
    const { token } = await requestDevice(exec(), {
      userId,
      installId: crypto.randomUUID(),
      name: "Phone",
      model: "M",
      hardwareId: "hw-pending",
      appVersion: "t",
    });
    const context = await deviceForToken(exec(), token);
    expect(context?.device.status).toBe("pending");
  });

  it("refuses a phone already approved for someone else", async () => {
    const first = await enrolled();
    const coworker = await makeUser("attendee");
    await db.insert(attendanceProfiles).values({ userId: coworker, clinicId, createdBy: owner });
    const { device } = await requestDevice(exec(), {
      userId: coworker,
      installId: first.device.installId,
      name: "Borrowed",
      model: "Test",
      hardwareId: first.device.hardwareId!,
      appVersion: "t",
    });
    await expect(decideDevice(exec(), owner, device.id, "approve", "")).rejects.toMatchObject({ code: "phone_taken" });
  });

  it("retires the old phone when a new one is approved", async () => {
    const person = await enrolled();
    const { device } = await requestDevice(exec(), {
      userId: person.userId,
      installId: crypto.randomUUID(),
      name: "New phone",
      model: "Test",
      hardwareId: `new-${person.userId}`,
      appVersion: "t",
    });
    const result = await decideDevice(exec(), owner, device.id, "approve", "");
    expect(result.retired.map((d) => d.id)).toEqual([person.device.id]);
  });

  it("allows one approved phone per person in the database itself", async () => {
    const person = await enrolled();
    const { device } = await requestDevice(exec(), {
      userId: person.userId,
      installId: crypto.randomUUID(),
      name: "Second",
      model: "Test",
      hardwareId: null as unknown as string,
      appVersion: "t",
    });
    const constraint = await violatedConstraint(
      db
        .update(attendanceDevices)
        .set({ status: "approved", decidedAt: new Date(), decidedBy: owner })
        .where(eq(attendanceDevices.id, device.id)),
    );
    expect(constraint).toBe("attendance_devices_one_phone_per_person");
  });

  it("does not let a staff account in through a phone token", async () => {
    const staff = await makeUser("staff");
    const { token } = await requestDevice(exec(), {
      userId: staff,
      installId: crypto.randomUUID(),
      name: "Phone",
      model: "M",
      hardwareId: "hw-staff",
      appVersion: "t",
    });
    expect(await deviceForToken(exec(), token)).toBeNull();
  });
});

describe("checking in", () => {
  let person: Awaited<ReturnType<typeof enrolled>>;
  beforeEach(async () => {
    person = await enrolled();
  });
  const go = (req: CheckRequest, received: Date, device: DeviceRow = person.device) =>
    checkIn(exec(), { device, userId: person.userId, placement: person.placement, request: req, received });

  it("refuses outside the perimeter, and says how far", async () => {
    await expect(go(request(north(300)), at("2026-12-07", "07:55"))).rejects.toMatchObject({
      code: "outside",
      detail: { radiusM: 100 },
    });
  });

  it("refuses a reading less precise than the clinic asks", async () => {
    const req = request(north(10));
    req.fix.accuracy = 300;
    await expect(go(req, at("2026-12-07", "07:55"))).rejects.toMatchObject({ code: "imprecise" });
  });

  it("refuses a faked location and flags the attempt", async () => {
    const req = request(north(10));
    req.fix.mock = true;
    await expect(go(req, at("2026-12-07", "07:55"))).rejects.toMatchObject({ code: "mock_location" });
    const flags = await db.select().from(attendanceFlags).where(eq(attendanceFlags.userId, person.userId));
    expect(flags.map((f) => f.kind)).toEqual(["mock_location"]);
  });

  it("is on time within the grace period and late after it", async () => {
    const onTime = await go(request(north(10)), at("2026-12-07", "08:09"));
    expect(onTime.session.lateMinutes).toBe(0);

    const other = await enrolled();
    const late = await checkIn(exec(), {
      device: other.device,
      userId: other.userId,
      placement: other.placement,
      request: request(north(10)),
      received: at("2026-12-07", "08:25"),
    });
    expect(late.session.lateMinutes).toBe(25);
    expect(late.session.workDate).toBe("2026-12-07");
  });

  it("is not late coming back from a break", async () => {
    await go(request(north(10)), at("2026-12-07", "08:00"));
    await checkOut(exec(), {
      device: person.device,
      userId: person.userId,
      placement: person.placement,
      request: request(north(10)),
      received: at("2026-12-07", "12:00"),
    });
    const back = await go(request(north(10)), at("2026-12-07", "13:00"));
    expect(back.session.lateMinutes).toBe(0);
  });

  it("books a resend once", async () => {
    const req = request(north(10));
    const first = await go(req, at("2026-12-07", "08:00"));
    const again = await go(req, at("2026-12-07", "08:01"));
    expect(again.session.id).toBe(first.session.id);
  });

  it("refuses a second check-in while one is open", async () => {
    await go(request(north(10)), at("2026-12-07", "08:00"));
    await expect(go(request(north(10)), at("2026-12-07", "09:00"))).rejects.toMatchObject({
      code: "already_checked_in",
    });
  });

  it("records early overtime with its reason, to be approved", async () => {
    const { session } = await go(request(north(10), { overtimeReason: "Stock delivery" }), at("2026-12-07", "07:00"));
    const [claim] = await db.select().from(attendanceOvertime).where(eq(attendanceOvertime.sessionId, session.id));
    expect(claim).toMatchObject({ kind: "early", status: "pending", reason: "Stock delivery" });
    expect(claim.endsAt?.toISOString()).toBe(at("2026-12-07", "08:00").toISOString());
  });

  it("lets an early arrival ask after checking in, once", async () => {
    await go(request(north(10)), at("2026-12-07", "07:00"));
    await requestEarlyOvertime(exec(), { userId: person.userId, placement: person.placement, reason: "Inventory" });
    await expect(
      requestEarlyOvertime(exec(), { userId: person.userId, placement: person.placement, reason: "Again" }),
    ).rejects.toMatchObject({ code: "already_requested" });
  });

  it("needs a reason on a day with no shift", async () => {
    // 2026-12-06 is a Sunday: no shift.
    await expect(go(request(north(10)), at("2026-12-06", "09:00"))).rejects.toMatchObject({ code: "reason_required" });
    const { session } = await go(request(north(10), { overtimeReason: "Emergency" }), at("2026-12-06", "09:00"));
    expect(session.plannedStart).toBeNull();
  });

  it("closes yesterday's forgotten stretch and flags it", async () => {
    await go(request(north(10)), at("2026-12-07", "08:00"));
    const next = await go(request(north(10)), at("2026-12-08", "08:00"));
    expect(next.session.workDate).toBe("2026-12-08");
    const [old] = await db
      .select()
      .from(attendanceSessions)
      .where(and(eq(attendanceSessions.userId, person.userId), eq(attendanceSessions.workDate, "2026-12-07")));
    expect(old.checkOutAutomatic).toBe(true);
    const flags = await db.select().from(attendanceFlags).where(eq(attendanceFlags.userId, person.userId));
    expect(flags.map((f) => f.kind)).toContain("no_checkout");
  });
});

describe("on shift and checking out", () => {
  let person: Awaited<ReturnType<typeof enrolled>>;
  const ping = (position: { latitude: number; longitude: number }, received: Date) =>
    recordPing(exec(), {
      device: person.device,
      userId: person.userId,
      placement: person.placement,
      request: { ...live(), fix: { ...position, accuracy: 15, mock: false } },
      received,
    });
  const out = (position: { latitude: number; longitude: number }, received: Date, reason?: string) =>
    checkOut(exec(), {
      device: person.device,
      userId: person.userId,
      placement: person.placement,
      request: request(position, { overtimeReason: reason }),
      received,
    });
  const flagsOf = () => db.select().from(attendanceFlags).where(eq(attendanceFlags.userId, person.userId));

  beforeEach(async () => {
    person = await enrolled();
    await checkIn(exec(), {
      device: person.device,
      userId: person.userId,
      placement: person.placement,
      request: request(north(10)),
      received: at("2026-12-07", "08:00"),
    });
  });

  it("flags more than an hour outside, from when they went out, and closes it when they are back", async () => {
    await ping(north(10), at("2026-12-07", "10:00"));
    await ping(north(800), at("2026-12-07", "10:10"));
    await ping(north(800), at("2026-12-07", "10:50"));
    expect((await flagsOf()).filter((f) => f.kind === "outside_too_long")).toHaveLength(0);
    await ping(north(800), at("2026-12-07", "11:05"));
    let [flag] = (await flagsOf()).filter((f) => f.kind === "outside_too_long");
    expect(flag.startsAt.toISOString()).toBe(at("2026-12-07", "10:00").toISOString());
    expect(flag.endsAt).toBeNull();
    await ping(north(800), at("2026-12-07", "11:15"));
    expect((await flagsOf()).filter((f) => f.kind === "outside_too_long")).toHaveLength(1);
    await ping(north(10), at("2026-12-07", "11:30"));
    [flag] = (await flagsOf()).filter((f) => f.kind === "outside_too_long");
    expect(flag.endsAt?.toISOString()).toBe(at("2026-12-07", "11:30").toISOString());
  });

  it("flags an hour of silence", async () => {
    await ping(north(10), at("2026-12-07", "08:30"));
    await ping(north(10), at("2026-12-07", "09:00"));
    expect((await flagsOf()).filter((f) => f.kind === "no_signal")).toHaveLength(0);
    await sweep(exec(), at("2026-12-07", "10:05"));
    const [flag] = (await flagsOf()).filter((f) => f.kind === "no_signal");
    expect(flag.startsAt.toISOString()).toBe(at("2026-12-07", "09:00").toISOString());
    await ping(north(10), at("2026-12-07", "10:20"));
    const [closed] = (await flagsOf()).filter((f) => f.kind === "no_signal");
    expect(closed.endsAt?.toISOString()).toBe(at("2026-12-07", "10:20").toISOString());
  });

  it("allows checking out from outside, flagged with when they left and when they checked out", async () => {
    await ping(north(10), at("2026-12-07", "15:00"));
    const result = await out(north(2_000), at("2026-12-07", "15:40"));
    expect(result.flagged).toEqual(["checkout_outside"]);
    const [flag] = (await flagsOf()).filter((f) => f.kind === "checkout_outside");
    expect(flag.startsAt.toISOString()).toBe(at("2026-12-07", "15:00").toISOString());
    expect(flag.endsAt?.toISOString()).toBe(at("2026-12-07", "15:40").toISOString());
  });

  it("clocks late overtime with its reason, and counts it only once approved", async () => {
    const { session } = await out(north(10), at("2026-12-07", "18:00"), "Patient queue");
    const [claim] = await db.select().from(attendanceOvertime).where(eq(attendanceOvertime.sessionId, session.id));
    expect(claim).toMatchObject({ kind: "late", status: "pending" });

    await expect(decideOvertime(exec(), person.userId, claim.id, "approve", "")).rejects.toMatchObject({
      code: "not_pending",
    });
    await decideOvertime(exec(), owner, claim.id, "approve", "");
    const [row] = await db.select().from(attendanceOvertime).where(eq(attendanceOvertime.id, claim.id));
    const summary = summariseSession(session, [row], new Date());
    expect(summary.regularMinutes).toBe(480);
    expect(summary.overtime.approved).toBe(120);
    expect(summary.workedMinutes).toBe(600);
    await expect(decideOvertime(exec(), owner, claim.id, "reject", "changed my mind")).rejects.toMatchObject({
      code: "not_pending",
    });
  });

  it("refuses overtime without asking for a note", async () => {
    const { session } = await out(north(10), at("2026-12-07", "18:00"), "Stock count");
    const [claim] = await db.select().from(attendanceOvertime).where(eq(attendanceOvertime.sessionId, session.id));
    const decided = await decideOvertime(exec(), owner, claim.id, "reject", "  ");
    expect(decided).toMatchObject({ status: "rejected", decisionNote: null, decidedBy: owner });
  });

  it("marks a flag reviewed without a note, and still names who reviewed it", async () => {
    await ping(north(10), at("2026-12-07", "15:00"));
    await out(north(2_000), at("2026-12-07", "15:40"));
    const [flag] = (await flagsOf()).filter((f) => f.kind === "checkout_outside");
    const reviewed = await reviewFlag(exec(), owner, flag.id, "");
    expect(reviewed).toMatchObject({ reviewNote: null, reviewedBy: owner });
    expect(reviewed.reviewedAt).not.toBeNull();
    await expect(reviewFlag(exec(), owner, flag.id, "again")).rejects.toMatchObject({ code: "already_reviewed" });

    const constraint = await violatedConstraint(
      db.update(attendanceFlags).set({ reviewedBy: null }).where(eq(attendanceFlags.id, flag.id)),
    );
    expect(constraint).toBe("attendance_flags_review_is_attributed");
  });
});

describe("the owner's board", () => {
  it("shows who is in, who is late and who has not come", async () => {
    const board = await dayBoard(exec(), "2026-12-07", at("2026-12-07", "09:00"));
    const clinic = board.find((c) => c.clinic.id === clinicId)!;
    expect(clinic.totals.people).toBeGreaterThan(0);
    const statuses = new Set(clinic.people.map((p) => p.status));
    expect(statuses.has("in") || statuses.has("out")).toBe(true);
  });

  it("counts a missed scheduled day as absent only once it has passed", async () => {
    const person = await enrolled();
    const rows = await periodReport(exec(), "2026-12-01", "2026-12-03", "2026-12-03", at("2026-12-03", "12:00"));
    const mine = rows.find((r) => r.userId === person.userId)!;
    // Tue 1st and Wed 2nd have passed; Thu 3rd is today.
    expect(mine.daysScheduled).toBe(3);
    expect(mine.daysAbsent).toBe(2);
  });
});

describe("the database refuses", () => {
  it("overtime without a reason", async () => {
    const person = await enrolled();
    const { session } = await checkIn(exec(), {
      device: person.device,
      userId: person.userId,
      placement: person.placement,
      request: request(north(10)),
      received: at("2026-12-09", "08:00"),
    });
    const constraint = await violatedConstraint(
      db.insert(attendanceOvertime).values({
        sessionId: session.id,
        userId: person.userId,
        workDate: session.workDate,
        kind: "late",
        reason: "   ",
        startsAt: new Date(),
      }),
    );
    expect(constraint).toBe("attendance_overtime_reason");
  });

  it("an owner who is an attendee", async () => {
    const constraint = await violatedConstraint(
      db.insert(users).values({
        username: "owner-attendee",
        fullName: "X",
        passwordHash: "x",
        isOwner: true,
        kind: "attendee",
      }),
    );
    expect(constraint).toBe("users_owner_is_staff");
  });

  it("a flag marked reviewed without saying who reviewed it", async () => {
    const userId = await makeUser("attendee");
    const constraint = await violatedConstraint(
      db.insert(attendanceFlags).values({ userId, kind: "sent_late", startsAt: new Date(), reviewedAt: new Date() }),
    );
    expect(constraint).toBe("attendance_flags_review_is_attributed");
  });
});

describe("the clinic list", () => {
  // Drizzle once rendered the subquery's clinic id as a bare "id", which
  // Postgres read as users.id: every clinic showed 0 people.
  it("counts each clinic's active attendees and carries its week", async () => {
    const before = (await clinicsWithHeadcount(exec())).find((c) => c.id === clinicId)!.people;
    await enrolled();
    const suspended = await enrolled();
    await db.update(users).set({ status: "suspended" }).where(eq(users.id, suspended.userId));
    const clinic = (await clinicsWithHeadcount(exec())).find((c) => c.id === clinicId)!;
    expect(clinic.people).toBe(before + 1);
    expect(clinic.week.map((d) => d.weekday).sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("attendance for somebody on the staff list", () => {
  const stretch = async (person: Awaited<ReturnType<typeof enrolled>>, day: string) => {
    const who = { device: person.device, userId: person.userId, placement: (await placementOf(exec(), person.userId))! };
    await checkIn(exec(), { ...who, request: request(north(10)), received: at(day, "09:00") });
    return who;
  };

  it("takes its shift from the clinic schedule and its hours into pay", async () => {
    const person = await enrolled();
    await db.insert(clinicEmployees).values({ userId: person.userId, displayName: "Sari", createdBy: owner });
    await db.insert(clinicShifts).values({ userId: person.userId, weekday: 1, startMinute: 9 * 60, endMinute: 12 * 60 });
    await db.update(attendanceProfiles).set({ employeeId: person.userId }).where(eq(attendanceProfiles.userId, person.userId));

    // 2027-01-04 is a Monday: 09:00-12:00 for this person, though the clinic here opens 08:00-16:00.
    const who = await stretch(person, "2027-01-04");
    expect((await payrollWarnings(exec(), "2027-01-04", "2027-01-04")).openStretches).toBeGreaterThan(0);
    expect((await payrollWarnings(exec(), "2027-01-04", "2027-01-04")).unlinked).toBe(0);
    await checkOut(exec(), { ...who, request: request(north(10)), received: at("2027-01-04", "12:00") });

    const paid = await workedDays(exec(), "2027-01-04", "2027-01-04", person.userId);
    expect(paid.get(person.userId)).toEqual([{ day: "2027-01-04", minutes: 180, source: "attendance" }]);
  });

  it("is named before a run when nobody on the staff list is paid for it", async () => {
    const person = await enrolled();
    await stretch(person, "2026-12-14");
    expect((await payrollWarnings(exec(), "2026-12-14", "2026-12-14")).unlinked).toBe(1);
  });
});
