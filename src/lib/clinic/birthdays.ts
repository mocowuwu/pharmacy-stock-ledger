import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Database } from "@/db/client";
import { clients, clinicEmployees } from "@/db/schema";
import { addDay } from "@/lib/attendance/schedule";
import { listedAt, staffListedAt } from "@/lib/branches/separate";

/** Whose birthday is coming up, for the dashboard: patients and staff. */

export const BIRTHDAY_DAYS = 14;

export type Birthday = {
  kind: "client" | "staff";
  id: string;
  name: string;
  /** The day it is kept this time round. */
  day: string;
  /** 0 is today. */
  inDays: number;
  /** The age reached, or null when the year on file cannot be right. */
  turns: number | null;
};

/** The days from `today`, each with the month-days kept on it. */
function window(today: string, days: number): Map<string, { day: string; inDays: number }> {
  const kept = new Map<string, { day: string; inDays: number }>();
  for (let inDays = 0; inDays < days; inDays++) {
    const day = addDay(today, inDays);
    kept.set(day.slice(5), { day, inDays });
    // 29 February is kept on the 28th in a year without one, as the birthday messages do.
    if (day.slice(5) === "02-28" && addDay(day, 1).slice(5) !== "02-29") kept.set("02-29", { day, inDays });
  }
  return kept;
}

export async function upcomingBirthdays(ex: Database, today: string, branchId: string, days = BIRTHDAY_DAYS): Promise<Birthday[]> {
  const kept = window(today, days);
  const inWindow = (column: AnyPgColumn): SQL => sql`to_char(${column}, 'MM-DD') in (${sql.join([...kept.keys()].map((d) => sql`${d}`), sql`, `)})`;
  const [patients, staff] = await Promise.all([
    ex.select({ id: clients.id, name: sql<string>`trim(${clients.firstName} || ' ' || ${clients.lastName})`, birthday: clients.birthday })
      .from(clients)
      .where(and(isNull(clients.archivedAt), isNull(clients.mergedInto), listedAt(clients, branchId), inWindow(clients.birthday))),
    ex.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, birthday: clinicEmployees.birthday })
      .from(clinicEmployees)
      .where(and(eq(clinicEmployees.active, true), isNull(clinicEmployees.leftOn), staffListedAt(branchId), inWindow(clinicEmployees.birthday))),
  ]);
  const read = (kind: Birthday["kind"]) => (row: { id: string; name: string; birthday: string | null }): Birthday => {
    const when = kept.get(row.birthday!.slice(5))!;
    const age = Number(when.day.slice(0, 4)) - Number(row.birthday!.slice(0, 4));
    return { kind, id: row.id, name: row.name, ...when, turns: age > 0 && age < 120 ? age : null };
  };
  return [...staff.map(read("staff")), ...patients.map(read("client"))]
    .sort((a, b) => a.inDays - b.inDays || a.name.localeCompare(b.name));
}
