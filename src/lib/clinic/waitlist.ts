import { and, asc, eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clients, services, ticketLines, tickets, waitlist } from "@/db/schema";
import { clockIn, localDay, parseClock } from "@/lib/attendance/schedule";
import { assertListed } from "@/lib/branches/separate";
import { pharmacyTimezone } from "@/lib/format/date";
import { writeLog } from "./book";
import { ClinicError } from "./errors";

/** Any time on the day when `from` and `to` are null. */
export type WaitTime = { day: string; from: number | null; to: number | null };

export type WaitlistInput = {
  id?: string | null;
  /** Which clinic's list. An entry already there stays on its own. */
  branchId: string;
  clientId: string;
  serviceId?: string | null;
  /** Null is whoever is free first. */
  employeeId?: string | null;
  times: WaitTime[];
  /** They are sitting here now, so how long they have waited matters. */
  here?: boolean;
  comment?: string | null;
};

/** Puts somebody on the waiting list, or changes an entry still waiting. */
export async function saveWaitlist(tx: Database, input: WaitlistInput, actorId: string | null) {
  if (!input.clientId) throw new ClinicError("client_required");
  if (input.times.length > 10) throw new ClinicError("invalid_time");
  for (const time of input.times) {
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(time.day)) throw new ClinicError("invalid_date");
    if ((time.from == null) !== (time.to == null)) throw new ClinicError("invalid_time");
    if (time.from != null && !(Number.isInteger(time.from) && Number.isInteger(time.to) && time.from >= 0 && time.to! <= 1440 && time.to! > time.from)) {
      throw new ClinicError("invalid_time");
    }
  }
  const [first, ...rest] = [...input.times].sort((a, b) => a.day.localeCompare(b.day) || (a.from ?? 0) - (b.from ?? 0));
  const values = {
    clientId: input.clientId, serviceId: input.serviceId || null, employeeId: input.employeeId || null,
    preferredDay: first?.day ?? null, fromMinute: first?.from ?? null, toMinute: first?.to ?? null, alternatives: rest,
    comment: input.comment?.trim().slice(0, 500) || null,
  };
  if (!input.id) {
    await assertListed(tx, clients, [input.clientId], input.branchId, "client_not_found");
    await assertListed(tx, services, [input.serviceId], input.branchId, "service_not_found");
    const [row] = await tx.insert(waitlist).values({ ...values, branchId: input.branchId, arrivedAt: input.here ? new Date() : null, createdBy: actorId }).returning();
    return row;
  }
  const [before] = await tx.select().from(waitlist).where(and(eq(waitlist.id, input.id), eq(waitlist.status, "waiting"))).for("update");
  if (!before) throw new ClinicError("not_found");
  if (input.clientId !== before.clientId) await assertListed(tx, clients, [input.clientId], before.branchId, "client_not_found");
  if (input.serviceId !== before.serviceId) await assertListed(tx, services, [input.serviceId], before.branchId, "service_not_found");
  const [row] = await tx
    .update(waitlist)
    .set({ ...values, arrivedAt: input.here ? (before.arrivedAt ?? new Date()) : null })
    .where(eq(waitlist.id, input.id))
    .returning();
  return row;
}

/**
 * A request the clinic cannot take at that time but would like to keep. The
 * slot it held is let go, and the client waits with the day they asked for.
 */
export async function waitlistRequest(tx: Database, ticketId: string, actorId: string) {
  const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, ticketId)).for("update");
  if (!ticket) throw new ClinicError("ticket_not_found");
  if (ticket.status !== "requested") throw new ClinicError("request_decided");
  const [line] = await tx.select().from(ticketLines).where(and(eq(ticketLines.ticketId, ticketId), eq(ticketLines.kind, "service"))).orderBy(asc(ticketLines.sortOrder)).limit(1);
  const zone = pharmacyTimezone();
  const from = ticket.startsAt ? (parseClock(clockIn(ticket.startsAt, zone)) ?? 0) : null;
  const row = await saveWaitlist(
    tx,
    {
      branchId: ticket.branchId, clientId: ticket.clientId!, serviceId: line?.serviceId, employeeId: line?.employeeId, comment: ticket.notes,
      times: ticket.startsAt ? [{ day: localDay(ticket.startsAt, zone), from, to: Math.min(1440, from! + (ticket.endsAt ? Math.round((ticket.endsAt.getTime() - ticket.startsAt.getTime()) / 60_000) : 60)) }] : [],
    },
    actorId,
  );
  await tx.update(tickets).set({ status: "rejected", endedAt: new Date(), endedBy: actorId, updatedAt: new Date() }).where(eq(tickets.id, ticketId));
  await writeLog(tx, ticketId, actorId, "request_waitlisted");
  return { ticket, waitlistId: row.id };
}
