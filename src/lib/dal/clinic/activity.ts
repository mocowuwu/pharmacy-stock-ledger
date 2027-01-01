import "server-only";

import { and, asc, eq, exists, like, sql } from "drizzle-orm";
import { auditLog, users } from "@/db/schema";
import { ACTIVITY_GROUP_KEYS, readActivity } from "@/lib/clinic/activity";
import { isUuid } from "@/lib/format/ids";
import { dayRange } from "@/lib/clinic/book";
import { clinicRead } from "./write";

/** The clinic's activity log, for whoever may read the audit log. */
export async function clinicActivity(query: { from: string; to: string; days: number; user?: string; group?: string; before?: string }) {
  const { db, session } = await clinicRead("audit.view");
  const range = dayRange(query.from, query.days);
  const [stamp, id] = (query.before ?? "").split("_");
  const at = new Date(Number(stamp));
  const userId = query.user && isUuid(query.user) ? query.user : null;
  const group = ACTIVITY_GROUP_KEYS.find((g) => g === query.group) ?? null;
  const [log, people] = await Promise.all([
    readActivity(db, { ...range, branchId: session.branch.id, userId, group, before: id && isUuid(id) && !Number.isNaN(at.getTime()) ? { at, id } : null }),
    db.select({ id: users.id, name: users.fullName }).from(users)
      .where(exists(db.select({ one: sql`1` }).from(auditLog).where(and(eq(auditLog.userId, users.id), like(auditLog.action, "clinic.%"))))).orderBy(asc(users.fullName)),
  ]);
  return { ...log, people, userId, group };
}
