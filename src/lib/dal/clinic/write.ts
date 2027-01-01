import "server-only";

import { and, eq, inArray, not, sql } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import { after } from "next/server";
import { getDb, type Database } from "@/db";
import { clinicEmployees } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import type { ActiveSession } from "@/lib/auth/session";
import { can, canAny, type Permission } from "@/lib/auth/permissions";
import { staffListedAt } from "@/lib/branches/separate";
import { clinicRound } from "@/lib/clinic/clock";
import { ClinicError } from "@/lib/clinic/errors";
import { isMine, mine } from "../branches";
import { myClock } from "../clock";
import { assertPermission, assertSession, PermissionError } from "../session";
import { getSettings } from "../settings";

/**
 * One permitted, audited write.
 *
 * Every change in the clinic goes through here: the permission is checked, the
 * pharmacy's timezone is in force before anything asks what day it is, and the
 * audit row lands in the same transaction as the change it describes.
 *
 * The audit entry names what was touched and never quotes health data -- a log
 * that repeats a diagnosis is a second place the diagnosis lives.
 */
export async function clinicWrite<T>(
  /** What it takes, or the check itself where that is more than one permission. */
  permission: Permission | (() => Promise<ActiveSession>),
  run: (tx: Database, session: ActiveSession) => Promise<T>,
  audit: (result: T) => { action: string; entityType: string; entityId?: string | null; after?: unknown },
): Promise<T> {
  const session = await (typeof permission === "function" ? permission() : assertPermission(permission));
  await getSettings();
  const db = await getDb();
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const result = await run(tx, session);
    const entry = audit(result);
    await recordAudit(
      {
        userId: session.user.id,
        actorLabel: session.user.username,
        action: `clinic.${entry.action}`,
        entityType: `clinic.${entry.entityType}`,
        entityId: entry.entityId ?? null,
        after: entry.after,
      },
      tx,
    );
    return result;
  });
}

/** A permitted read, with the pharmacy's timezone in force. */
export async function clinicRead(permission: Permission | (() => Promise<ActiveSession>)) {
  const session = await (typeof permission === "function" ? permission() : assertPermission(permission));
  await getSettings();
  return { session, db: await getDb() };
}

/** Any one of these is enough. */
export const anyOf = (...permissions: [Permission, ...Permission[]]) => async (): Promise<ActiveSession> => {
  const session = await assertSession({ allowAttendee: true });
  if (session.user.kind === "attendee" || !canAny(session.grant, permissions)) throw new PermissionError(permissions[0]);
  return session;
};

/** The clock is for everybody on the staff list, whatever else they may do here. */
export async function onStaff(): Promise<ActiveSession> {
  const session = await assertSession({ allowAttendee: true });
  if (session.user.kind !== "attendee" && (canAny(session.grant, ["clinic.view", "clinic.manage"]) || (await myClock(session)))) return session;
  throw new PermissionError("clinic.view");
}

/** Sends what a change has just written, once the answer has gone back to the screen. */
export const sendSoon = () => after(clinicRound);

type Placed = PgTable & { id: AnyPgColumn; branchId: AnyPgColumn };

/**
 * Refuses a row of a clinic this person does not work at, as if it did not
 * exist. Asked by everything that is handed one id and acts on it.
 */
export async function assertMine(tx: Database, session: ActiveSession, table: Placed, id: string, code = "not_found") {
  if ((await tx.$count(table, and(eq(table.id, id), mine(session, table.branchId)))) === 0) throw new ClinicError(code);
}

/** Nobody puts anybody, or anything, into a clinic they cannot open themselves. What is there already may stay. */
export function assertClinics(session: ActiveSession, ids: ReadonlyArray<string | null | undefined>, already: ReadonlyArray<string | null> = []) {
  if (ids.some((id) => id && !isMine(session, id) && !already.includes(id))) throw new ClinicError("branch_not_yours");
}

/**
 * Refuses somebody on the staff list of other clinics only, once the clinics are
 * kept separate. An account on no staff list yet is nobody's, and may be added.
 */
export async function assertMyStaff(tx: Database, session: ActiveSession, ids: ReadonlyArray<string | null | undefined>) {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0) return;
  const elsewhere = await tx.$count(clinicEmployees, and(inArray(clinicEmployees.userId, wanted), not(staffListedAt(session.branches.map((branch) => branch.id)))));
  if (elsewhere > 0) throw new ClinicError("employee_not_found");
}

/** One of the clinics this person may open, or the one that is open when none is named. */
export function clinicOf(session: ActiveSession, id?: string | null) {
  if (!id) return session.branch;
  const clinic = session.branches.find((branch) => branch.id === id);
  if (!clinic) throw new ClinicError("branch_not_yours");
  return clinic;
}

export function need(session: ActiveSession, permission: Permission) {
  if (!can(session.grant, permission)) throw new PermissionError(permission);
}

/**
 * What is on a ticket, in one string. The outer table's column is written out
 * by hand: interpolated, it loses its table name in a subquery and compares
 * the inner table with itself. Credit has no name of its own.
 */
export const lineNames = sql<string | null>`(select string_agg(l.name, ', ' order by l.sort_order) filter (where l.kind <> 'credit') from clinic.ticket_lines l where l.ticket_id = "clinic"."tickets"."id")`;
