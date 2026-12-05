/**
 * The API between the pharmacy server and the Confi-D app's attendance mode.
 *
 * Every route lives under `/api/attendance/` -- the one path Tailscale Funnel
 * publishes to the internet, so attendees at other clinics need no Tailscale
 * on their phones. Nothing else on the server is reachable that way.
 *
 * Both sides compile against this file. It must stay free of `server-only`,
 * drizzle and Node built-ins: the app bundles it.
 */
import type { Fix } from "./geo";

export const ATTENDANCE_API = "/api/attendance";

export type AttendanceDeviceStatus = "pending" | "approved" | "rejected" | "revoked";

export type AttendanceErrorCode =
  | "bad_request"
  | "invalid_credentials"
  | "locked"
  | "suspended"
  | "rate_limited"
  | "unauthorized"
  | "not_attendee"
  | "no_clinic"
  | "device_pending"
  | "device_refused"
  | "password_change_required"
  | "weak_password"
  | "wrong_password"
  | "imprecise"
  | "outside"
  | "mock_location"
  | "already_checked_in"
  | "not_checked_in"
  | "reason_required"
  | "too_old"
  | "not_early"
  | "already_requested";

export type AttendanceError = {
  error: AttendanceErrorCode;
  /** Minutes to wait, for `locked` and `rate_limited`. */
  minutes?: number;
  /** For `outside` and `imprecise`: what the server measured. */
  distanceM?: number;
  accuracyM?: number;
  radiusM?: number;
};

export type AttendancePing = {
  ok: true;
  app: "confi-d-attendance";
  businessName: string;
};

export type AttendanceLoginRequest = {
  /** Made by the app once, at setup. A reinstall makes a new one. */
  installId: string;
  deviceName: string;
  /** "Samsung SM-A125F", from Android. */
  model: string;
  /** Android's ANDROID_ID. */
  hardwareId: string;
  username: string;
  password: string;
  appVersion: string;
};

export type AttendanceDeviceInfo = {
  id: string;
  installId: string;
  name: string;
  model: string | null;
  hardwareId: string | null;
  code: string;
  status: AttendanceDeviceStatus;
};

export type AttendanceLoginResponse = {
  /** Only ever shown here: the phone keeps it, the server keeps its hash. */
  deviceToken: string;
  device: AttendanceDeviceInfo;
  user: { id: string; username: string; fullName: string; locale: "id" | "en" };
};

/**
 * When a reading was taken, on clocks the phone's date setting cannot move.
 *
 * `capturedElapsed` and `sentElapsed` are Android's elapsedRealtime at the
 * reading and at sending; on the same boot their difference is exactly how
 * long ago it was. After a restart they mean nothing to each other, and the
 * phone's wall clock (`capturedWall`) is all there is -- the event is then
 * flagged for the owner.
 */
export type Moment = {
  capturedElapsed: number;
  capturedBoot: number;
  capturedWall: number;
  sentElapsed: number;
  sentBoot: number;
};

export type CheckRequest = Moment & {
  /** The app's id for this check-in or check-out; a resend is recognised by it. */
  clientId: string;
  fix: Fix;
  /** The attendee confirmed on screen. Required: location alone is not attendance. */
  confirmed: true;
  /** Asks for overtime: early (check-in), late (check-out), or a day with no shift. */
  overtimeReason?: string | null;
};

export type PingRequest = Moment & { fix: Fix };

export type ShiftInfo = {
  workDate: string;
  /** ISO instants. */
  start: string;
  end: string;
};

export type OvertimeInfo = {
  kind: "early" | "late" | "unscheduled";
  status: "pending" | "approved" | "rejected";
  reason: string;
  minutes: number;
};

export type SessionInfo = {
  id: string;
  workDate: string;
  checkInAt: string;
  checkOutAt: string | null;
  plannedStart: string | null;
  plannedEnd: string | null;
  lateMinutes: number;
  regularMinutes: number;
  workedMinutes: number;
  overtime: OvertimeInfo[];
  checkOutInside: boolean | null;
};

export type ClinicInfo = {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  maxAccuracyM: number;
  graceMinutes: number;
  overtimeMinMinutes: number;
  pingMinutes: number;
  timezone: string;
};

/** `GET /api/attendance/me`: everything the app's screens show. */
export type AttendanceStatus =
  | { status: "pending" | "rejected" | "revoked"; device: AttendanceDeviceInfo; note: string | null }
  | {
      status: "approved";
      device: AttendanceDeviceInfo;
      user: { id: string; username: string; fullName: string; locale: "id" | "en"; mustChangePassword: boolean };
      clinic: ClinicInfo;
      /** The shift a check-in now would belong to; null on a day off or after it. */
      shift: ShiftInfo | null;
      open: SessionInfo | null;
      /** The last seven days worked, newest first. */
      recent: SessionInfo[];
      serverTime: string;
    };

export type CheckResponse = {
  session: SessionInfo;
  /** Set when the server flagged this one for the owner. */
  flagged: string[];
};

export type PasswordRequest = { current: string; next: string };
