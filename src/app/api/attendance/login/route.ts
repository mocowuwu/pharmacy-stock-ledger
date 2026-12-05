import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { attendanceProfiles } from "@/db/schema";
import { AuthEvents, recordAudit } from "@/lib/audit";
import { authenticate, clientIp } from "@/lib/auth/sign-in";
import type { AttendanceLoginResponse } from "@/lib/attendance/contract";
import { preflight, readBody, refuse, reply } from "@/lib/attendance/http";
import { requestDevice } from "@/lib/attendance/service";

const Body = z.object({
  installId: z.uuid(),
  deviceName: z.string().trim().min(1).max(60),
  model: z.string().trim().max(120),
  hardwareId: z.string().trim().max(120),
  username: z.string().trim().min(1).max(100),
  password: z.string().min(1).max(500),
  appVersion: z.string().max(40),
});

/**
 * An attendee signs in on the app.
 *
 * The same `authenticate` as the website -- the same rate limits and locks,
 * which matter more here, on the one address the internet can reach. A right
 * password does not let the phone do anything yet: it becomes a request the
 * owner approves, and the phone shows its name and code while it waits so the
 * owner can tell it is the phone in front of them.
 */
export async function POST(request: Request) {
  const input = await readBody(request, Body);
  if (!input) return refuse(request, "bad_request");

  const result = await authenticate({ username: input.username, password: input.password, ip: await clientIp() });
  if (!result.ok) {
    if (result.error === "locked") return refuse(request, "locked", { minutes: result.minutes });
    if (result.error === "suspended") return refuse(request, "suspended");
    return refuse(request, "invalid_credentials");
  }
  const { user } = result;
  if (user.kind !== "attendee") return refuse(request, "not_attendee");

  const db = await getDb();
  const [profile] = await db
    .select({ clinicId: attendanceProfiles.clinicId })
    .from(attendanceProfiles)
    .where(eq(attendanceProfiles.userId, user.id))
    .limit(1);
  if (!profile) return refuse(request, "no_clinic");

  const { device, token, created } = await requestDevice(db, {
    userId: user.id,
    installId: input.installId,
    name: input.deviceName,
    model: input.model,
    hardwareId: input.hardwareId,
    appVersion: input.appVersion,
  });

  if (created) {
    await recordAudit({
      userId: user.id,
      actorLabel: user.username,
      action: "attendance.device_requested",
      entityType: "attendance_devices",
      entityId: device.id,
      after: { name: device.name, model: device.model, hardwareId: device.hardwareId, code: device.code },
    });
  }
  await recordAudit({
    action: AuthEvents.signInSucceeded,
    userId: user.id,
    actorLabel: user.username,
    after: { via: "attendance_app", deviceId: device.id, status: device.status },
  });

  const body: AttendanceLoginResponse = {
    deviceToken: token,
    device: {
      id: device.id,
      installId: device.installId,
      name: device.name,
      model: device.model,
      hardwareId: device.hardwareId,
      code: device.code,
      status: device.status,
    },
    user: { id: user.id, username: user.username, fullName: user.fullName, locale: user.locale },
  };
  return reply(request, body);
}

export const OPTIONS = preflight;
