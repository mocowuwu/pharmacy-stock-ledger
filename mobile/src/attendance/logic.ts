/**
 * The attendance mode's rules that do not need a phone: pure, and tested in
 * `tests/attendance.test.ts`. The server judges every one of them again --
 * these only decide what the screen offers and says.
 */
import type { CheckRequest, ClinicInfo, Moment, SessionInfo, ShiftInfo } from "@/lib/attendance/contract";
import { judge, type Fix, type Judgement } from "@/lib/attendance/geo";

/** A position as the phone read it, with the clocks at that moment. */
export type Reading = Fix & {
  elapsed: number;
  boot: number;
  wall: number;
};

/** A check-in or check-out that could not be sent yet. */
export type QueuedCheck = {
  kind: "in" | "out";
  clientId: string;
  fix: Fix;
  capturedElapsed: number;
  capturedBoot: number;
  capturedWall: number;
  overtimeReason: string | null;
};

/** The request as it goes out now: the reading's clocks, and the clocks at sending. */
export function momentFor(captured: Pick<QueuedCheck, "capturedElapsed" | "capturedBoot" | "capturedWall">, sentElapsed: number, sentBoot: number): Moment {
  return {
    capturedElapsed: captured.capturedElapsed,
    capturedBoot: captured.capturedBoot,
    capturedWall: captured.capturedWall,
    sentElapsed,
    sentBoot,
  };
}

export function checkRequest(item: QueuedCheck, sentElapsed: number, sentBoot: number): CheckRequest {
  return {
    ...momentFor(item, sentElapsed, sentBoot),
    clientId: item.clientId,
    fix: item.fix,
    confirmed: true,
    overtimeReason: item.overtimeReason,
  };
}

export function queued(kind: "in" | "out", clientId: string, reading: Reading, overtimeReason: string | null): QueuedCheck {
  return {
    kind,
    clientId,
    fix: { latitude: reading.latitude, longitude: reading.longitude, accuracy: reading.accuracy, mock: reading.mock },
    capturedElapsed: reading.elapsed,
    capturedBoot: reading.boot,
    capturedWall: reading.wall,
    overtimeReason: overtimeReason && overtimeReason.trim() ? overtimeReason.trim() : null,
  };
}

export function where(clinic: ClinicInfo, fix: Fix): Judgement {
  return judge(
    { latitude: clinic.latitude, longitude: clinic.longitude, radiusM: clinic.radiusM, maxAccuracyM: clinic.maxAccuracyM },
    fix,
  );
}

const MINUTE = 60_000;

/** Whole minutes before the shift starts, when that is enough to count as overtime; else 0. */
export function earlyMinutes(shift: ShiftInfo | null, clinic: ClinicInfo, now: Date): number {
  if (!shift) return 0;
  const minutes = Math.floor((Date.parse(shift.start) - now.getTime()) / MINUTE);
  return minutes >= clinic.overtimeMinMinutes ? minutes : 0;
}

/** Whole minutes past the planned end, when that is enough to count as overtime; else 0. */
export function lateMinutes(open: SessionInfo, clinic: ClinicInfo, now: Date): number {
  if (!open.plannedEnd) return 0;
  const minutes = Math.floor((now.getTime() - Date.parse(open.plannedEnd)) / MINUTE);
  return minutes >= clinic.overtimeMinMinutes ? minutes : 0;
}

/** Started early enough for overtime and has not asked for it yet. */
export function canAskEarly(open: SessionInfo, clinic: ClinicInfo): boolean {
  if (!open.plannedStart) return false;
  if (open.overtime.some((o) => o.kind === "early")) return false;
  return Date.parse(open.plannedStart) - Date.parse(open.checkInAt) >= clinic.overtimeMinMinutes * MINUTE;
}

/** A queued check-in/out is dropped from the phone once the server has given a final answer on it. */
export function settledBy(error: string): boolean {
  return error !== "unauthorized" && error !== "rate_limited";
}

/** "7j 05m" / "7h 05m". */
export function hoursText(minutes: number, hourMark: string): string {
  const m = Math.max(0, Math.round(minutes));
  return `${Math.floor(m / 60)}${hourMark} ${String(m % 60).padStart(2, "0")}m`;
}
