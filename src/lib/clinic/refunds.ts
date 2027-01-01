import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { seriesAt } from "@/lib/branches/separate";
import {
  balanceEntries,
  clientPackageItems,
  clientPackages,
  clinicEmployees,
  giftCardEntries,
  giftCards,
  loyaltyEntries,
  membershipPeriods,
  memberships,
  packageUses,
  refunds,
  saleLines,
  ticketLines,
  ticketPayments,
  tickets,
  users,
} from "@/db/schema";
import { today } from "@/lib/format/date";
import { lockNumberSeries } from "@/lib/stock/numbering";
import { commitReturn, returnedQtyBySaleLine } from "@/lib/stock/return";
import { writeLog } from "./book";
import { clientBalance, giftCardBalance, isReal, lockClient, lockSessions, sessionsLeft } from "./checkout";
import { spread } from "./discounts";
import type { LineKind, Tender } from "./enums";
import { ClinicError } from "./errors";
import { lineShares } from "./totals";

/**
 * Giving part of a closed ticket back.
 *
 * The ticket is not touched: a refund is a record of its own, dated the day the
 * money went back, so last month's takings stay what they were. What it was
 * for comes back too -- a product through the pharmacy's own return, so it is
 * quarantined like any other; the visits left on a package; the money on a gift
 * card -- because a refund that leaves those with the client pays them twice.
 */

type TicketRow = typeof tickets.$inferSelect;
type LineRow = typeof ticketLines.$inferSelect;

export type RefundableLine = {
  lineId: string;
  kind: LineKind;
  name: string;
  employeeId: string | null;
  /** Units not refunded yet, and the most they can bring back. */
  qty: number;
  amount: number;
  /** What the unused part is worth, for something partly used already. */
  suggested: number;
};

async function shares(tx: Database, ticket: TicketRow) {
  const lines = await tx.select().from(ticketLines).where(eq(ticketLines.ticketId, ticket.id)).orderBy(asc(ticketLines.sortOrder));
  const share = lineShares(lines, {
    servicesTax: ticket.servicesTax ?? 0,
    productsTax: (ticket.taxAmount ?? 0) - (ticket.servicesTax ?? 0),
    taxMode: ticket.taxMode,
    extraTaxes: ticket.extraTaxes,
  });
  const before = await tx.select().from(refunds).where(eq(refunds.ticketId, ticket.id));
  return { lines, share, before };
}

/** What is still held for a line that sold something to be used later. */
async function unused(tx: Database, ticket: TicketRow, line: LineRow) {
  if (line.kind === "gift_card") {
    const [card] = await tx.select().from(giftCards).where(sql`upper(${giftCards.code}) = ${line.giftCardCode}`);
    return { value: card ? Math.min(await giftCardBalance(tx, card.id), line.unitPrice) : 0, of: line.unitPrice, limit: true };
  }
  if (line.kind === "credit") {
    const balance = ticket.clientId ? await clientBalance(tx, ticket.clientId) : 0;
    return { value: Math.max(0, Math.min(balance, line.qty * line.unitPrice)), of: line.qty * line.unitPrice, limit: true };
  }
  if (line.kind === "package") {
    const sold = await packageItemsOf(tx, ticket.id, line);
    let left = 0;
    for (const item of sold) left += await sessionsLeft(tx, item.id);
    return { value: left, of: sold.reduce((sum, i) => sum + i.qty, 0), limit: false };
  }
  return null;
}

async function packageItemsOf(tx: Database, ticketId: string, line: LineRow) {
  return tx
    .select({ id: clientPackageItems.id, qty: clientPackageItems.qty, serviceName: clientPackageItems.serviceName })
    .from(clientPackageItems)
    .innerJoin(clientPackages, eq(clientPackages.id, clientPackageItems.clientPackageId))
    .where(
      and(
        eq(clientPackages.ticketId, ticketId),
        isNull(clientPackages.voidedAt),
        eq(clientPackages.name, line.name),
        line.packageId ? eq(clientPackages.packageId, line.packageId) : isNull(clientPackages.packageId),
      ),
    )
    .orderBy(asc(clientPackageItems.id));
}

export async function refundable(tx: Database, ticketId: string): Promise<RefundableLine[]> {
  const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, ticketId));
  if (!ticket || ticket.status !== "closed") return [];
  const { lines, share, before } = await shares(tx, ticket);
  const out: RefundableLine[] = [];
  for (const line of lines) {
    const done = before.filter((r) => r.lineId === line.id);
    const back = line.qty - done.reduce((sum, r) => sum + r.qty, 0);
    // Only goods are counted back. For anything else the money is the limit, so
    // one visit can be refunded part in cash and part as credit.
    const qty = line.kind === "product" ? back : Math.max(1, back);
    let amount = share.get(line.id)!.gross - done.reduce((sum, r) => sum + r.amount, 0);
    const held = await unused(tx, ticket, line);
    if (held?.limit) amount = Math.min(amount, held.value);
    if (qty <= 0 || amount <= 0) continue;
    out.push({
      lineId: line.id, kind: line.kind, name: line.name, employeeId: line.employeeId, qty, amount,
      suggested: held && !held.limit && held.of > 0 ? Math.floor((amount * held.value) / held.of) : amount,
    });
  }
  return out;
}

export type RefundInput = {
  ticketId: string;
  lineId: string;
  qty: number;
  amount: number;
  tender: Tender;
  tenderName?: string | null;
  reason: string;
};

export async function nextRefundNumber(tx: Database, on: string, branchId: string) {
  await lockNumberSeries(tx, "clinic_refund", on);
  const prefix = `KR${on.replaceAll("-", "").slice(2)}`;
  const [last] = await tx
    .select({ number: refunds.refundNumber })
    .from(refunds)
    .where(and(sql`${refunds.refundNumber} like ${`${prefix}-%`}`, seriesAt(refunds.branchId, branchId)))
    .orderBy(desc(refunds.refundNumber))
    .limit(1);
  return `${prefix}-${String((last ? Number(last.number.split("-")[1]) : 0) + 1).padStart(4, "0")}`;
}

export async function refundLine(tx: Database, input: RefundInput, actor: { id: string; isPharmacist?: boolean }) {
  const reason = input.reason.trim();
  if (!reason) throw new ClinicError("reason_required");
  const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, input.ticketId)).for("update");
  if (!ticket) throw new ClinicError("ticket_not_found");
  if (ticket.status !== "closed") throw new ClinicError("ticket_not_closed");
  if (ticket.clientId) await lockClient(tx, ticket.clientId);

  const { lines, share, before } = await shares(tx, ticket);
  const line = lines.find((l) => l.id === input.lineId);
  if (!line) throw new ClinicError("ticket_changed");
  const left = (await refundable(tx, ticket.id)).find((l) => l.lineId === line.id);
  if (!left) throw new ClinicError("refund_nothing");
  if (!Number.isInteger(input.qty) || input.qty <= 0 || input.qty > left.qty) throw new ClinicError("invalid_quantity");
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new ClinicError("invalid_amount");
  // Part of the units brings back at most their part of the money.
  const most = input.qty === left.qty ? left.amount : Math.min(left.amount, Math.ceil((share.get(line.id)!.gross * input.qty) / line.qty));
  if (input.amount > most) throw new ClinicError("refund_too_much", { most });

  const paid = await tx.select().from(ticketPayments).where(eq(ticketPayments.ticketId, ticket.id));
  const toCard = input.tender === "gift_card" ? paid.find((p) => p.giftCardId) : null;
  if (input.tender === "pay_later" || (input.tender === "gift_card" && !toCard)) throw new ClinicError("refund_tender");
  if (isReal(input.tender)) {
    // Only money that came from outside may go back there. A gift card or
    // credit was never cash, and handing cash back for it would make it some.
    const outside = paid.filter((p) => isReal(p.tender)).reduce((sum, p) => sum + p.amount, 0);
    if (outside < input.amount) throw new ClinicError("refund_not_cash", { most: Math.max(0, outside) });
  }
  if (input.tender === "client_credit" && !ticket.clientId) throw new ClinicError("client_required");

  let returnId: string | null = null;
  if (line.kind === "gift_card") {
    const [card] = await tx.select().from(giftCards).where(sql`upper(${giftCards.code}) = ${line.giftCardCode}`).for("update");
    if ((await giftCardBalance(tx, card.id)) < input.amount) throw new ClinicError("gift_card_short", { balance: await giftCardBalance(tx, card.id) });
    await tx.insert(giftCardEntries).values({ giftCardId: card.id, delta: -input.amount, ticketId: ticket.id, comment: reason, createdBy: actor.id });
  }
  if (line.kind === "credit") {
    if ((await clientBalance(tx, ticket.clientId!)) < input.amount) throw new ClinicError("credit_short");
    await tx.insert(balanceEntries).values({
      clientId: ticket.clientId!, delta: -input.amount, kind: "refund", ticketId: ticket.id, comment: reason, createdBy: actor.id,
    });
  }
  if (line.kind === "package") {
    // Whatever it still held goes with the money.
    const items = await packageItemsOf(tx, ticket.id, line);
    await lockSessions(tx, items.map((i) => i.id));
    for (const item of items) {
      const remaining = await sessionsLeft(tx, item.id);
      if (remaining > 0) {
        await tx.insert(packageUses).values({ itemId: item.id, qty: remaining, comment: reason, createdBy: actor.id });
      }
    }
  }
  if (line.kind === "membership") {
    const [period] = await tx
      .select({ membershipId: membershipPeriods.membershipId })
      .from(membershipPeriods)
      .where(and(eq(membershipPeriods.ticketId, ticket.id), isNull(membershipPeriods.voidedAt)));
    if (period) {
      await tx
        .update(memberships)
        .set({ endedOn: today(), endedBy: actor.id, endReason: reason })
        .where(and(eq(memberships.id, period.membershipId), isNull(memberships.endedOn)));
    }
  }
  if (line.kind === "product") {
    if (!ticket.saleId) throw new ClinicError("ticket_changed");
    returnId = (await returnGoods(tx, ticket.saleId, line, input, actor)).returnId;
  }

  const whole = share.get(line.id)!;
  const done = before.filter((r) => r.lineId === line.id);
  // The last of a line takes what is left of each part, so they add up to it.
  const rest = {
    net: whole.net - done.reduce((s, r) => s + r.net, 0),
    tax: whole.tax - done.reduce((s, r) => s + r.tax, 0),
    extraTax: whole.extraTax - done.reduce((s, r) => s + r.extraTax, 0),
  };
  const [net, tax, extraTax] = spread(input.amount, [rest.net, rest.tax, rest.extraTax]);

  if (input.tender === "client_credit") {
    await tx.insert(balanceEntries).values({
      clientId: ticket.clientId!, delta: input.amount, kind: "refund", ticketId: ticket.id, comment: reason, createdBy: actor.id,
    });
  }
  if (toCard) {
    await tx.select({ id: giftCards.id }).from(giftCards).where(eq(giftCards.id, toCard.giftCardId!)).for("update");
    await tx.insert(giftCardEntries).values({
      giftCardId: toCard.giftCardId!, delta: input.amount, ticketId: ticket.id, comment: reason, createdBy: actor.id,
    });
  }
  await takePointsBack(tx, ticket, net, reason, actor.id);

  const tenderName = input.tender === "lainnya" ? input.tenderName?.trim().slice(0, 40) || null : null;
  await tx.insert(ticketPayments).values({
    ticketId: ticket.id, kind: "refund", tender: input.tender, tenderName, amount: -input.amount,
    giftCardId: toCard?.giftCardId ?? null, comment: reason, createdBy: actor.id,
  });
  const [record] = await tx
    .insert(refunds)
    .values({
      refundNumber: await nextRefundNumber(tx, today(), ticket.branchId), branchId: ticket.branchId,
      ticketId: ticket.id, lineId: line.id, employeeId: line.employeeId, qty: input.qty, amount: input.amount,
      net, tax, extraTax, tender: input.tender, tenderName, reason, returnId, createdBy: actor.id,
    })
    .returning();
  await writeLog(tx, ticket.id, actor.id, "refunded", { amount: input.amount, to: input.tender, reason });
  return { ...record, ticketNumber: ticket.ticketNumber, clientId: ticket.clientId };
}

/** A product comes back through the pharmacy's return, on the sale it left on. */
async function returnGoods(tx: Database, saleId: string, line: LineRow, input: RefundInput, actor: { id: string; isPharmacist?: boolean }) {
  const sold = await tx
    .select({ id: saleLines.id, qty: saleLines.qty })
    .from(saleLines)
    .where(and(eq(saleLines.saleId, saleId), eq(saleLines.itemId, line.itemId!), eq(saleLines.unitPrice, line.unitPrice)))
    .orderBy(asc(saleLines.id));
  const back = await returnedQtyBySaleLine(tx, saleId);
  const take: Array<{ saleLineId: string; qty: number }> = [];
  let need = input.qty;
  for (const s of sold) {
    const qty = Math.min(need, s.qty - (back.get(s.id) ?? 0));
    if (qty > 0) take.push({ saleLineId: s.id, qty });
    need -= Math.max(qty, 0);
  }
  if (need > 0) throw new ClinicError("invalid_quantity");
  const parts = spread(input.amount, take.map((t) => t.qty * Math.max(line.unitPrice, 1) * 2));
  const methods = ["tunai", "kartu_debit", "kartu_kredit", "qris", "transfer"] as const;
  return commitReturn(tx, {
    saleId, actorId: actor.id, actorIsPharmacist: actor.isPharmacist, lines: take,
    refundMethod: methods.find((m) => m === input.tender) ?? "lainnya",
    reason: input.reason.trim(),
    refunds: new Map(take.map((t, i) => [t.saleLineId, parts[i]])),
  });
}

/** Points earned on what was refunded go back with it. */
async function takePointsBack(tx: Database, ticket: TicketRow, net: number, reason: string, actorId: string) {
  if (!ticket.clientId) return;
  const [row] = await tx
    .select({
      earned: sql<number>`coalesce(sum(${loyaltyEntries.delta}) filter (where ${loyaltyEntries.kind} = 'earned'), 0)::int`,
    })
    .from(loyaltyEntries)
    .where(eq(loyaltyEntries.ticketId, ticket.id));
  const sales = (ticket.servicesTotal ?? 0) + (ticket.productsTotal ?? 0) - (ticket.taxAmount ?? 0);
  const back = sales > 0 ? Math.floor((row.earned * net) / sales) : 0;
  if (back <= 0) return;
  await tx.insert(loyaltyEntries).values({
    clientId: ticket.clientId, delta: -back, kind: "void", ticketId: ticket.id, comment: reason, createdBy: actorId,
  });
}

/** Refunds on a ticket, newest first. */
export async function refundsOf(tx: Database, ticketId: string) {
  return tx
    .select({
      id: refunds.id, number: refunds.refundNumber, qty: refunds.qty, amount: refunds.amount, tender: refunds.tender,
      tenderName: refunds.tenderName, reason: refunds.reason, createdAt: refunds.createdAt, name: ticketLines.name,
      kind: ticketLines.kind, employee: clinicEmployees.displayName, by: users.fullName,
    })
    .from(refunds)
    .innerJoin(ticketLines, eq(ticketLines.id, refunds.lineId))
    .innerJoin(users, eq(users.id, refunds.createdBy))
    .leftJoin(clinicEmployees, eq(clinicEmployees.userId, refunds.employeeId))
    .where(eq(refunds.ticketId, ticketId))
    .orderBy(desc(refunds.createdAt));
}
