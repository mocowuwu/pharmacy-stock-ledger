import "server-only";

import { sql } from "drizzle-orm";
import { after } from "next/server";
import { getDb, type Database } from "@/db";
import { recordAudit } from "@/lib/audit";
import type { ActiveSession } from "@/lib/auth/session";
import { can, type Permission } from "@/lib/auth/permissions";
import { clinicRound } from "@/lib/clinic/clock";
import { assertPermission, PermissionError } from "../session";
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
  permission: Permission,
  run: (tx: Database, session: ActiveSession) => Promise<T>,
  audit: (result: T) => { action: string; entityType: string; entityId?: string | null; after?: unknown },
): Promise<T> {
  const session = await assertPermission(permission);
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
export async function clinicRead(permission: Permission) {
  const session = await assertPermission(permission);
  await getSettings();
  return { session, db: await getDb() };
}

/** Sends what a change has just written, once the answer has gone back to the screen. */
export const sendSoon = () => after(clinicRound);

export function need(session: ActiveSession, permission: Permission) {
  if (!can(session.grant, permission)) throw new PermissionError(permission);
}

/**
 * What is on a ticket, in one string. The outer table's column is written out
 * by hand: interpolated, it loses its table name in a subquery and compares
 * the inner table with itself. Credit has no name of its own.
 */
export const lineNames = sql<string | null>`(select string_agg(l.name, ', ' order by l.sort_order) filter (where l.kind <> 'credit') from clinic.ticket_lines l where l.ticket_id = "clinic"."tickets"."id")`;
