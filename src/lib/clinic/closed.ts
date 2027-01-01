import { and, asc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clinicEmployees, ticketLines, ticketPayments, tickets, ticketTips } from "@/db/schema";
import { instantAt } from "@/lib/attendance/schedule";
import { pharmacyTimezone } from "@/lib/format/date";
import { writeLog } from "./book";
import { isReal, type TipInput } from "./checkout";
import { CONFIRMATIONS, type Confirmation, type Tender } from "./enums";
import { ClinicError } from "./errors";

/**
 * What may still be put right on a closed ticket.
 *
 * Who did the work or made the sale, when it was, how it was confirmed, who the tip was for,
 * and which way the money came in. Never what was sold or for how much: that
 * is a void and a new ticket. Nothing is overwritten where money is concerned
 * -- a swapped payment is two correcting rows, dated as the original, and a
 * replaced tip stays on the record as removed.
 */
export type ClosedEdit = {
  ticketId: string;
  day?: string | null;
  startMinute?: number | null;
  appointmentType?: string | null;
  confirmation?: Confirmation;
  employees?: Array<{ lineId: string; employeeId: string }>;
  /** The whole split, replacing the old one. */
  tips?: TipInput[];
  swap?: {
    from: { tender: Tender; tenderName: string | null };
    to: { tender: Tender; tenderName: string | null };
    amount: number;
  } | null;
};

/** The ticket's tips as they stand. */
export const standingTips = (ticketId: string) => and(eq(ticketTips.ticketId, ticketId), isNull(ticketTips.removedAt));

export async function editClosedTicket(tx: Database, input: ClosedEdit, actorId: string) {
  const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, input.ticketId)).for("update");
  if (!ticket) throw new ClinicError("ticket_not_found");
  if (ticket.status !== "closed") throw new ClinicError("ticket_not_closed");
  const changed: string[] = [];

  if (input.day && input.startMinute != null && ticket.startsAt) {
    const start = instantAt(input.day, input.startMinute, pharmacyTimezone());
    const shift = start.getTime() - ticket.startsAt.getTime();
    if (start > new Date()) throw new ClinicError("invalid_time");
    if (shift !== 0) {
      const move = sql.raw(`interval '${Math.trunc(shift / 1000)} seconds'`);
      await tx
        .update(ticketLines)
        .set({
          startsAt: sql`${ticketLines.startsAt} + ${move}`, endsAt: sql`${ticketLines.endsAt} + ${move}`,
          freeFrom: sql`${ticketLines.freeFrom} + ${move}`, freeTo: sql`${ticketLines.freeTo} + ${move}`,
        })
        .where(eq(ticketLines.ticketId, ticket.id));
      await tx
        .update(tickets)
        .set({ startsAt: sql`${tickets.startsAt} + ${move}`, endsAt: sql`${tickets.endsAt} + ${move}` })
        .where(eq(tickets.id, ticket.id));
      changed.push("time");
    }
  }
  if (input.appointmentType !== undefined && (input.appointmentType || null) !== ticket.appointmentType) {
    await tx.update(tickets).set({ appointmentType: input.appointmentType || null }).where(eq(tickets.id, ticket.id));
    changed.push("type");
  }
  if (input.confirmation && input.confirmation !== ticket.confirmation) {
    if (!CONFIRMATIONS.includes(input.confirmation)) throw new ClinicError("invalid_setting");
    await tx.update(tickets).set({ confirmation: input.confirmation }).where(eq(tickets.id, ticket.id));
    changed.push("confirmation");
  }

  if (input.employees?.length) {
    await assertPeople(tx, input.employees.map((e) => e.employeeId));
    for (const { lineId, employeeId } of input.employees) {
      const [line] = await tx
        .update(ticketLines)
        .set({ employeeId })
        .where(
          and(eq(ticketLines.id, lineId), eq(ticketLines.ticketId, ticket.id), notInArray(ticketLines.kind, ["gift_card", "credit"]), sql`${ticketLines.employeeId} is distinct from ${employeeId}`),
        )
        .returning({ id: ticketLines.id });
      if (line) changed.push("employee");
    }
  }

  if (input.tips) {
    const before = await tx.select().from(ticketTips).where(standingTips(ticket.id)).orderBy(asc(ticketTips.createdAt));
    const shape = (list: ReadonlyArray<TipInput>) => list.map((t) => `${t.employeeId}|${t.amount}|${t.kind}`).sort().join();
    if (shape(before) !== shape(input.tips)) {
      if (before.some((t) => t.settledAt)) throw new ClinicError("tip_settled");
      if (input.tips.some((t) => !Number.isInteger(t.amount) || t.amount <= 0)) throw new ClinicError("invalid_amount");
      const held = (list: ReadonlyArray<TipInput>) => list.filter((t) => t.kind === "withheld").reduce((sum, t) => sum + t.amount, 0);
      // The client paid this much into the clinic; the split may change, the sum not.
      if (held(before) !== held(input.tips)) throw new ClinicError("tip_total", { total: held(before) });
      await assertPeople(tx, input.tips.map((t) => t.employeeId));
      await tx.update(ticketTips).set({ removedAt: new Date(), removedBy: actorId }).where(standingTips(ticket.id));
      if (input.tips.length > 0) {
        await tx.insert(ticketTips).values(input.tips.map((t) => ({
          ...t, ticketId: ticket.id, createdAt: before[0]?.createdAt ?? ticket.closedAt ?? new Date(),
        })));
      }
      changed.push("tips");
    }
  }

  if (input.swap) {
    const { from, to, amount } = input.swap;
    // Between ways of paying from outside only. A gift card or credit is a
    // balance of its own, and moving it here would leave that balance wrong.
    if (!isReal(from.tender) || !isReal(to.tender)) throw new ClinicError("swap_tender");
    const name = (t: typeof from) => (t.tender === "lainnya" ? t.tenderName?.trim() || null : null);
    if (from.tender === to.tender && name(from) === name(to)) throw new ClinicError("nothing_changed");
    const rows = (await tx.select().from(ticketPayments).where(eq(ticketPayments.ticketId, ticket.id)).orderBy(asc(ticketPayments.createdAt)))
      .filter((p) => p.tender === from.tender && p.tenderName === name(from));
    const there = rows.reduce((sum, p) => sum + p.amount, 0);
    if (!Number.isInteger(amount) || amount <= 0 || amount > there) throw new ClinicError("invalid_amount");
    const createdAt = rows.filter((p) => p.amount > 0).at(-1)!.createdAt;
    await tx.insert(ticketPayments).values([
      { ticketId: ticket.id, kind: "correction", tender: from.tender, tenderName: name(from), amount: -amount, createdBy: actorId, createdAt },
      { ticketId: ticket.id, kind: "correction", tender: to.tender, tenderName: name(to), amount, createdBy: actorId, createdAt },
    ]);
    changed.push("payment");
  }

  if (changed.length === 0) throw new ClinicError("nothing_changed");
  await tx.update(tickets).set({ updatedAt: new Date() }).where(eq(tickets.id, ticket.id));
  for (const what of new Set(changed)) await writeLog(tx, ticket.id, actorId, `closed_${what}`);
  return { ticketId: ticket.id, ticketNumber: ticket.ticketNumber, changed: [...new Set(changed)] };
}

async function assertPeople(tx: Database, ids: readonly string[]) {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return;
  const found = await tx.select({ id: clinicEmployees.userId }).from(clinicEmployees).where(inArray(clinicEmployees.userId, wanted));
  if (found.length !== wanted.length) throw new ClinicError("employee_not_found");
}
