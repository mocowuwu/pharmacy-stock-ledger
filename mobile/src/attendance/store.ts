/**
 * `attendance.json`: everything the Confi-D attendance mode keeps on the
 * phone. Its own file, apart from the till's, so a phone used for attendance
 * holds no pharmacy data at all.
 */
import type { AttendanceDeviceInfo, AttendanceStatus } from "@/lib/attendance/contract";
import { native } from "../native";
import type { QueuedCheck } from "./logic";

export const ATTENDANCE_FILE = "attendance.json";

export type AttendanceFile = {
  /** randomId(), made once at setup; a reinstall makes a new one. */
  installId: string;
  /** The attendance address, no trailing slash: `https://pharmacy-pc.tailnet-abc.ts.net:8443`. */
  serverUrl: string;
  businessName: string | null;
  deviceName: string;
  deviceToken: string | null;
  device: AttendanceDeviceInfo | null;
  /** The last answer from /me, so the screen has something to show offline. */
  last: AttendanceStatus | null;
  /** When this person read and accepted the location notice, ISO; keyed by user id. */
  consent: Record<string, string>;
  /** Check-ins and check-outs not yet sent, oldest first. */
  queue: QueuedCheck[];
};

let cache: AttendanceFile | null | undefined;

export function readAttendance(): AttendanceFile | null {
  if (cache !== undefined) return cache;
  const text = native().readFile(ATTENDANCE_FILE);
  try {
    cache = text ? (JSON.parse(text) as AttendanceFile) : null;
  } catch {
    cache = null;
  }
  if (cache) {
    cache.queue = cache.queue ?? [];
    cache.consent = cache.consent ?? {};
  }
  return cache;
}

export function writeAttendance(file: AttendanceFile): void {
  if (!native().writeFile(ATTENDANCE_FILE, JSON.stringify(file))) {
    cache = undefined;
    throw new Error("Could not write attendance.json");
  }
  cache = file;
}

export function updateAttendance(change: (file: AttendanceFile) => AttendanceFile): AttendanceFile | null {
  const current = readAttendance();
  if (!current) return null;
  const next = change(current);
  writeAttendance(next);
  return next;
}

/**
 * Leaves attendance mode. Refused while check-ins are still waiting to be
 * sent: they are the person's record of having been at work.
 */
export function forgetAttendance(): boolean {
  const current = readAttendance();
  if (current && current.queue.length > 0) return false;
  native().stopDuty();
  native().deleteFile(ATTENDANCE_FILE);
  cache = null;
  return true;
}
