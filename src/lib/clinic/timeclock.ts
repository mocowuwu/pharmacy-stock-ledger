import { and, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clinicEmployees, timeEntries } from "@/db/schema";
import { ClinicError } from "./errors";

/**
 * The time clock.
 *
 * A stretch somebody worked is never rewritten. A manager's correction voids
 * the old row and writes a new one that names it, so what was clocked and who
 * changed it both stay readable.
 */

const note = (text: string | null | undefined) => text?.trim().slice(0, 300) || null;
const LONGEST_HOURS = 24;

async function lockPerson(tx: Database, userId: string) {
  const [person] = await tx.select().from(clinicEmployees).where(eq(clinicEmployees.userId, userId)).for("update");
  if (!person) throw new ClinicError("employee_not_found");
  return person;
}

export async function openEntry(tx: Database, userId: string) {
  const [row] = await tx
    .select().from(timeEntries)
    .where(and(eq(timeEntries.userId, userId), isNull(timeEntries.outAt), isNull(timeEntries.voidedAt)));
  return row ?? null;
}

export async function clockIn(tx: Database, userId: string) {
  const person = await lockPerson(tx, userId);
  if (!person.active) throw new ClinicError("employee_not_found");
  if (await openEntry(tx, userId)) throw new ClinicError("clock_already_in");
  const [row] = await tx.insert(timeEntries).values({ userId, inAt: new Date(), createdBy: userId }).returning();
  return row;
}

export async function clockOut(tx: Database, userId: string, comment?: string | null) {
  await lockPerson(tx, userId);
  const open = await openEntry(tx, userId);
  if (!open) throw new ClinicError("clock_not_in");
  // In and out within the same millisecond still has to be a stretch.
  const outAt = new Date(Math.max(Date.now(), open.inAt.getTime() + 1000));
  const [row] = await tx
    .update(timeEntries).set({ outAt, comment: note(comment) }).where(eq(timeEntries.id, open.id)).returning();
  return row;
}

export type EntryInput = { id?: string | null; userId: string; inAt: Date; outAt: Date | null; comment?: string | null };

export async function saveTimeEntry(tx: Database, input: EntryInput, actorId: string) {
  await lockPerson(tx, input.userId);
  const now = new Date();
  // Times are typed to the minute, so "now" may be a few seconds ahead.
  const latest = new Date(now.getTime() + 60_000);
  if (Number.isNaN(input.inAt.getTime()) || input.inAt > latest) throw new ClinicError("invalid_time");
  if (input.outAt) {
    const hours = (input.outAt.getTime() - input.inAt.getTime()) / 3_600_000;
    if (!(hours > 0 && hours <= LONGEST_HOURS) || input.outAt > latest) throw new ClinicError("invalid_time");
  }
  if (input.id) {
    const old = await liveEntry(tx, input.id);
    if (old.userId !== input.userId) throw new ClinicError("not_found");
    await tx.update(timeEntries).set({ voidedAt: now, voidedBy: actorId }).where(eq(timeEntries.id, old.id));
  }
  const [clash] = await tx
    .select({ id: timeEntries.id }).from(timeEntries)
    .where(
      and(
        eq(timeEntries.userId, input.userId),
        isNull(timeEntries.voidedAt),
        input.outAt ? lt(timeEntries.inAt, input.outAt) : undefined,
        or(isNull(timeEntries.outAt), gt(timeEntries.outAt, input.inAt)),
        input.id ? ne(timeEntries.id, input.id) : undefined,
      ),
    )
    .limit(1);
  if (clash) throw new ClinicError("clock_overlap");
  const [row] = await tx
    .insert(timeEntries)
    .values({ userId: input.userId, inAt: input.inAt, outAt: input.outAt, comment: note(input.comment), replacesId: input.id ?? null, createdBy: actorId })
    .returning();
  return row;
}

export async function voidTimeEntry(tx: Database, id: string, actorId: string) {
  const old = await liveEntry(tx, id);
  await tx.update(timeEntries).set({ voidedAt: new Date(), voidedBy: actorId }).where(eq(timeEntries.id, old.id));
  return old;
}

async function liveEntry(tx: Database, id: string) {
  const [old] = await tx.select().from(timeEntries).where(eq(timeEntries.id, id)).for("update");
  if (!old || old.voidedAt) throw new ClinicError("not_found");
  return old;
}

/** Whole minutes of a finished stretch, as SQL. */
export const entryMinutes = sql<number>`round(extract(epoch from (${timeEntries.outAt} - ${timeEntries.inAt})) / 60)::int`;
