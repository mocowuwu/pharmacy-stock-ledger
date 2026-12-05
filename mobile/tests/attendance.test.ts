import { describe, expect, it } from "vitest";
import type { ClinicInfo, SessionInfo } from "@/lib/attendance/contract";
import { canAskEarly, checkRequest, earlyMinutes, hoursText, lateMinutes, queued, settledBy, where } from "../src/attendance/logic";

const clinic: ClinicInfo = {
  id: "c1",
  name: "Klinik A",
  latitude: -8.65,
  longitude: 115.2167,
  radiusM: 100,
  maxAccuracyM: 75,
  graceMinutes: 10,
  overtimeMinMinutes: 15,
  pingMinutes: 10,
  timezone: "Asia/Makassar",
};

const session = (over: Partial<SessionInfo> = {}): SessionInfo => ({
  id: "s1",
  workDate: "2026-12-05",
  checkInAt: "2026-12-05T00:00:00.000Z",
  checkOutAt: null,
  plannedStart: "2026-12-05T00:30:00.000Z",
  plannedEnd: "2026-12-05T08:30:00.000Z",
  lateMinutes: 0,
  regularMinutes: 0,
  workedMinutes: 0,
  overtime: [],
  checkOutInside: null,
  ...over,
});

describe("Confi-D attendance rules on the phone", () => {
  it("judges the clinic's circle the way the server does", () => {
    expect(where(clinic, { latitude: -8.65, longitude: 115.2167, accuracy: 10, mock: false }).inside).toBe(true);
    expect(where(clinic, { latitude: -8.652, longitude: 115.2167, accuracy: 10, mock: false }).inside).toBe(false);
    // Imprecise is never inside, however close.
    expect(where(clinic, { latitude: -8.65, longitude: 115.2167, accuracy: 200, mock: false }).inside).toBe(false);
  });

  it("offers early overtime only past the clinic's minimum", () => {
    const shift = { workDate: "2026-12-05", start: "2026-12-05T00:30:00.000Z", end: "2026-12-05T08:30:00.000Z" };
    expect(earlyMinutes(shift, clinic, new Date("2026-12-05T00:20:00.000Z"))).toBe(0);
    expect(earlyMinutes(shift, clinic, new Date("2026-12-05T00:00:00.000Z"))).toBe(30);
    expect(earlyMinutes(null, clinic, new Date())).toBe(0);
  });

  it("offers late overtime only past the clinic's minimum", () => {
    expect(lateMinutes(session(), clinic, new Date("2026-12-05T08:40:00.000Z"))).toBe(0);
    expect(lateMinutes(session(), clinic, new Date("2026-12-05T09:30:00.000Z"))).toBe(60);
  });

  it("lets an early starter ask once", () => {
    expect(canAskEarly(session(), clinic)).toBe(true);
    expect(canAskEarly(session({ overtime: [{ kind: "early", status: "pending", reason: "x", minutes: 30 }] }), clinic)).toBe(false);
    expect(canAskEarly(session({ checkInAt: "2026-12-05T00:25:00.000Z" }), clinic)).toBe(false);
  });

  it("sends the reading's clocks with the clocks at sending", () => {
    const item = queued("in", "id-1", { latitude: 1, longitude: 2, accuracy: 5, mock: false, elapsed: 1000, boot: 3, wall: 99 }, "  ");
    expect(item.overtimeReason).toBeNull();
    const body = checkRequest(item, 61_000, 3);
    expect(body).toMatchObject({ capturedElapsed: 1000, capturedBoot: 3, capturedWall: 99, sentElapsed: 61_000, sentBoot: 3, confirmed: true });
  });

  it("keeps a queued check-in only while the answer is not final", () => {
    expect(settledBy("outside")).toBe(true);
    expect(settledBy("unauthorized")).toBe(false);
    expect(hoursText(425, "h")).toBe("7h 05m");
  });
});
