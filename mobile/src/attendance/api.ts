/** Requests to `/api/attendance/*`, typed by the server's own contract. */
import type {
  AttendanceError,
  AttendanceLoginRequest,
  AttendanceLoginResponse,
  AttendancePing,
  AttendanceStatus,
  CheckRequest,
  CheckResponse,
  PasswordRequest,
  PingRequest,
} from "@/lib/attendance/contract";
import { ApiFailure, PING_TIMEOUT_MS, request } from "../lib/api";

const BASE = "/api/attendance";

export function attendanceError(error: unknown): AttendanceError | null {
  if (error instanceof ApiFailure && error.body && typeof error.body.error === "string") {
    return error.body as unknown as AttendanceError;
  }
  return null;
}

export async function pingAttendance(server: string, timeoutMs = PING_TIMEOUT_MS): Promise<AttendancePing | null> {
  try {
    const body = await request<AttendancePing>(server, `${BASE}/ping`, { method: "GET", timeoutMs });
    return body && body.ok && body.app === "confi-d-attendance" ? body : null;
  } catch {
    return null;
  }
}

export function signIn(server: string, body: AttendanceLoginRequest) {
  return request<AttendanceLoginResponse>(server, `${BASE}/login`, { method: "POST", body });
}

export function me(server: string, token: string) {
  return request<AttendanceStatus>(server, `${BASE}/me`, { method: "GET", token, timeoutMs: 10_000 });
}

export function postCheck(server: string, token: string, kind: "in" | "out", body: CheckRequest) {
  return request<CheckResponse>(server, `${BASE}/${kind === "in" ? "check-in" : "check-out"}`, {
    method: "POST",
    body,
    token,
    timeoutMs: 15_000,
  });
}

export function postPing(server: string, token: string, body: PingRequest) {
  return request<{ onShift: boolean; inside: boolean; pingMinutes: number }>(server, `${BASE}/location`, {
    method: "POST",
    body,
    token,
  });
}

export function askEarlyOvertime(server: string, token: string, reason: string) {
  return request<{ ok: true }>(server, `${BASE}/overtime`, { method: "POST", body: { reason }, token });
}

export function changePassword(server: string, token: string, body: PasswordRequest) {
  return request<{ ok: true }>(server, `${BASE}/password`, { method: "POST", body, token });
}
