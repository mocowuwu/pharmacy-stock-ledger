import "server-only";

import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { calendarEvents, calendarStaff, calendarSync, clinicEmployees } from "@/db/schema";
import { calendarRound } from "@/lib/clinic/clock";
import { ClinicError } from "@/lib/clinic/errors";
import { readRobotFile } from "@/lib/clinic/google";
import { clinicRead, clinicWrite } from "./write";

/** What the settings page shows. Whether there is a key, never the key. */
export async function calendarSettings() {
  const { db } = await clinicRead("settings.manage");
  const [config] = await db.select().from(calendarSync).where(eq(calendarSync.id, 1));
  const staff = await db
    .select({ userId: clinicEmployees.userId, name: clinicEmployees.displayName, calendarId: calendarStaff.calendarId })
    .from(clinicEmployees)
    .leftJoin(calendarStaff, eq(calendarStaff.userId, clinicEmployees.userId))
    .where(eq(clinicEmployees.active, true))
    .orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName));
  return {
    enabled: config?.enabled ?? false,
    robotEmail: config?.robotEmail ?? null,
    masterCalendarId: config?.masterCalendarId ?? "",
    showServices: config?.showServices ?? false,
    lastRunAt: config?.lastRunAt ?? null,
    problems: config?.problems ?? [],
    staff: staff.map((row) => ({ ...row, calendarId: row.calendarId ?? "" })),
  };
}
export type CalendarSettings = Awaited<ReturnType<typeof calendarSettings>>;

const calendarId = z.string().trim().max(200).regex(/^([^\s@]+@[^\s@]+)?$/);
const shape = z.object({
  enabled: z.boolean(),
  /** The contents of Google's JSON file; blank keeps the one stored. */
  keyFile: z.string().max(20_000),
  masterCalendarId: calendarId,
  showServices: z.boolean(),
  staff: z.array(z.object({ userId: z.uuid(), calendarId })).max(500),
});
export type CalendarInput = z.infer<typeof shape>;

export async function saveCalendar(input: CalendarInput) {
  return clinicWrite(
    "settings.manage",
    async (tx, session) => {
      const parsed = shape.safeParse(input);
      if (!parsed.success) throw new ClinicError("calendar_id");
      const { keyFile, masterCalendarId, staff, ...rest } = parsed.data;
      const robot = keyFile.trim() ? readRobotFile(keyFile) : null;
      if (keyFile.trim() && !robot) throw new ClinicError("calendar_key");
      const used = [masterCalendarId, ...staff.map((s) => s.calendarId)].filter(Boolean).map((id) => id.toLowerCase());
      if (new Set(used).size !== used.length) throw new ClinicError("calendar_twice");
      const [before] = await tx.select({ email: calendarSync.robotEmail }).from(calendarSync).where(eq(calendarSync.id, 1));
      if (rest.enabled && (!(robot || before?.email) || !used.length)) throw new ClinicError("calendar_incomplete");

      const values = {
        ...rest, masterCalendarId: masterCalendarId || null, ...(robot && { robotEmail: robot.email, robotKey: robot.key }),
        problems: [], updatedBy: session.user.id, updatedAt: new Date(),
      };
      await tx.insert(calendarSync).values({ id: 1, ...values }).onConflictDoUpdate({ target: calendarSync.id, set: values });
      await tx.delete(calendarStaff);
      const own = staff.filter((s) => s.calendarId);
      if (own.length) await tx.insert(calendarStaff).values(own);
      // Everything is written again, which also puts back what somebody deleted in Google.
      await tx.update(calendarEvents).set({ hash: "" });
      return { enabled: rest.enabled, showServices: rest.showServices, master: Boolean(masterCalendarId), staff: own.length, newKey: Boolean(robot) };
    },
    (after) => ({ action: "calendar.save", entityType: "calendar", after }),
  );
}

export async function syncCalendarNow() {
  await clinicRead("settings.manage");
  return calendarRound();
}
