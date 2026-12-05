import { getDb } from "@/db";
import type { AttendanceDeviceInfo, AttendanceStatus } from "@/lib/attendance/contract";
import { preflight, refuse, reply } from "@/lib/attendance/http";
import { bearer } from "@/lib/offline/http";
import { addDay, localDay, shiftFor } from "@/lib/attendance/schedule";
import {
  clinicInfo,
  deviceForToken,
  openSessionOf,
  placementOf,
  recentSessions,
  sessionInfos,
  sweep,
  type DeviceRow,
} from "@/lib/attendance/service";

function deviceInfo(device: DeviceRow): AttendanceDeviceInfo {
  return {
    id: device.id,
    installId: device.installId,
    name: device.name,
    model: device.model,
    hardwareId: device.hardwareId,
    code: device.code,
    status: device.status,
  };
}

/**
 * Everything the app shows: whether the phone is approved yet, and once it
 * is, the clinic, today's shift, the stretch in progress and the last week.
 */
export async function GET(request: Request) {
  const db = await getDb();
  const context = await deviceForToken(db, bearer(request));
  if (!context) return refuse(request, "unauthorized");
  const { device, user } = context;

  if (device.status !== "approved") {
    const body: AttendanceStatus = { status: device.status, device: deviceInfo(device), note: device.decisionNote };
    return reply(request, body);
  }
  const placement = await placementOf(db, user.id);
  if (!placement) return refuse(request, "no_clinic");

  const now = new Date();
  await sweep(db, now);
  const { workDate, shift } = shiftFor(placement.week, now, placement.clinic.timezone);
  const open = await openSessionOf(db, user.id);
  const recent = await recentSessions(db, user.id, addDay(localDay(now, placement.clinic.timezone), -6));
  const infos = await sessionInfos(db, recent, now);

  const body: AttendanceStatus = {
    status: "approved",
    device: deviceInfo(device),
    user: {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      locale: user.locale,
      mustChangePassword: user.mustChangePassword,
    },
    clinic: clinicInfo(placement.clinic, placement.graceMinutes),
    shift: shift ? { workDate, start: shift.start.toISOString(), end: shift.end.toISOString() } : null,
    open: open ? (infos.find((s) => s.id === open.id) ?? null) : null,
    recent: infos,
    serverTime: now.toISOString(),
  };
  return reply(request, body);
}

export const OPTIONS = preflight;
