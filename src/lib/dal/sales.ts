import "server-only";

import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { batches, items, returns, returnLines, sales, saleLines, tickets, users } from "@/db/schema";
import type { ActiveSession } from "@/lib/auth/session";
import { mine } from "./branches";
import { assertPermission } from "./session";
import { can } from "@/lib/auth/permissions";
import { addDays, today } from "@/lib/format/date";
import { panelTakingsByDay } from "@/lib/panel/amounts";
import { tillTakingsOn } from "@/lib/dashboard/queries";
import { getSettings } from "./settings";
import { recordAudit } from "@/lib/audit";
import {
  commitSale,
  reverseSale,
  SaleError,
  type CommitSaleRequest,
  type SaleLineRequest,
} from "@/lib/stock/sale";
import {
  commitReturn,
  returnedQtyBySaleLine,
  type CommitReturnRequest,
} from "@/lib/stock/return";
import type { AvailableBatch } from "@/lib/stock/fefo";

export { SaleError };
export type { SaleLineRequest };

export type CreateReturnRequest = Omit<
  CommitReturnRequest,
  "actorId" | "actorIsPharmacist"
>;

export type CreateSaleRequest = Omit<
  CommitSaleRequest,
  "actorId" | "actorIsPharmacist" | "branchId" | "mayOverrideBatch"
>;

/** Sellable stock for one item, in the order it should leave the shelf. */
export async function sellableStock(itemId: string): Promise<AvailableBatch[]> {
  const { branch } = await assertPermission("items.view");
  const db = await getDb();
  return db
    .select({
      id: batches.id,
      lotNumber: batches.lotNumber,
      expiryDate: batches.expiryDate,
      qtyRemaining: batches.qtyRemaining,
      unitCost: batches.unitCost,
      status: batches.status,
    })
    .from(batches)
    .where(and(eq(batches.branchId, branch.shelfId), eq(batches.itemId, itemId), eq(batches.status, "active")))
    .orderBy(batches.expiryDate);
}

/**
 * Refuses lines whose price is not the item's own, for an account that may not
 * change prices.
 *
 * Reported as a price that changed, as the Android till's sales are, because
 * from here an old screen and an edited request look the same -- and the
 * cashier with the old screen is the one who needs to be told what to do.
 *
 * Looked up line by line, the way `commitSale` finds the item: matching ids in
 * JavaScript would miss one spelled in capitals, which Postgres accepts.
 */
async function refuseOtherPrices(
  tx: Awaited<ReturnType<typeof getDb>>,
  lines: readonly SaleLineRequest[],
) {
  const changed: Array<{ itemId: string; name: string; price: number }> = [];
  for (const line of lines) {
    const [item] = await tx
      .select({ itemId: items.id, name: items.genericName, price: items.defaultPrice })
      .from(items)
      .where(eq(items.id, line.itemId))
      .limit(1);
    // An item that is not there is `commitSale`'s to refuse, by its own name.
    if (item && item.price !== line.unitPrice) changed.push(item);
  }
  if (changed.length > 0) throw new SaleError("price_changed", { items: changed });
}

export async function createSale(request: CreateSaleRequest) {
  const session = await assertPermission("sales.create");
  const db = await getDb();

  if (request.discount && request.discount > 0) {
    await assertPermission("sales.discount");
  }

  const result = await db.transaction(async (tx) => {
    if (!can(session.grant, "sales.price_override")) {
      await refuseOtherPrices(tx as unknown as typeof db, request.lines);
    }
    return commitSale(tx as unknown as typeof db, {
      ...request,
      branchId: session.branch.id,
      actorId: session.user.id,
      actorIsPharmacist: session.user.isPharmacist,
      mayOverrideBatch: can(session.grant, "sales.batch_override"),
    });
  });

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "sale.created",
    entityType: "sales",
    entityId: result.saleId,
    after: { saleNumber: result.saleNumber, total: result.total },
  });

  return result;
}

/**
 * The products half of a clinic ticket is not undone on its own. Voiding it
 * would leave the ticket closed and paid for medicine that went back on the
 * shelf, and a return would hand money back that the ticket, the drawer and
 * the clinic's reports never hear of. The ticket's own void and refund do both.
 */
/** A sale of a clinic this person does not work at is one they cannot find. */
async function refuseElsewhere(session: ActiveSession, db: Awaited<ReturnType<typeof getDb>>, saleId: string) {
  const [sale] = await db
    .select({ id: sales.id })
    .from(sales)
    .where(and(eq(sales.id, saleId), mine(session, sales.branchId)))
    .limit(1);
  if (!sale) throw new SaleError("sale_not_found");
}

async function refuseOnTicket(db: Awaited<ReturnType<typeof getDb>>, saleId: string) {
  const [ticket] = await db
    .select({ id: tickets.id })
    .from(tickets)
    .where(eq(tickets.saleId, saleId))
    .limit(1);
  if (ticket) throw new SaleError("sale_on_clinic_ticket");
}

export async function voidSale(saleId: string, reason: string) {
  const session = await assertPermission("sales.void");
  const db = await getDb();

  const result = await db.transaction(async (tx) => {
    await refuseElsewhere(session, tx as unknown as typeof db, saleId);
    await refuseOnTicket(tx as unknown as typeof db, saleId);
    return reverseSale(tx as unknown as typeof db, {
      saleId,
      reason,
      actorId: session.user.id,
    });
  });

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "sale.voided",
    entityType: "sales",
    entityId: saleId,
    before: result.sale,
    after: { reason, linesReversed: result.linesReversed },
  });

  return result;
}

/* --------------------------------------------------------------- reading */

export async function listSales(opts: { limit?: number; from?: string; to?: string; query?: string } = {}) {
  const session = await assertPermission("sales.create");
  const db = await getDb();
  const { timezone } = await getSettings();
  // A day is a day in the pharmacy's timezone, as it is in the reports.
  const day = sql`(${sales.soldAt} at time zone ${timezone})::date`;
  const text = opts.query?.trim() ? `%${opts.query.trim().replace(/[\\%_]/gu, "\\$&")}%` : null;

  // Without sales.view_all a cashier sees their own sales and nobody else's.
  const canSeeAll =
    session.grant.isOwner || session.grant.permissions.has("sales.view_all");

  return db
    .select({
      id: sales.id,
      saleNumber: sales.saleNumber,
      soldAt: sales.soldAt,
      total: sales.total,
      paymentMethod: sales.paymentMethod,
      status: sales.status,
      cashier: users.fullName,
      offlineNumber: sales.offlineNumber,
    })
    .from(sales)
    .innerJoin(users, eq(users.id, sales.cashierId))
    .where(
      and(
        eq(sales.branchId, session.branch.id),
        canSeeAll ? undefined : eq(sales.cashierId, session.user.id),
        opts.from ? sql`${day} >= ${opts.from}::date` : undefined,
        opts.to ? sql`${day} <= ${opts.to}::date` : undefined,
        // Both numbers: the paper receipt of an offline sale carries the temporary one.
        text ? or(ilike(sales.saleNumber, text), ilike(sales.offlineNumber, text)) : undefined,
      ),
    )
    .orderBy(desc(sales.soldAt))
    .limit(opts.limit ?? 100);
}

/**
 * Takings so far today, for the dashboard. Voided sales do not count.
 *
 * Refunds come off, exactly as they do in the sales report: two different
 * answers to "what did we take today" would be worse than either.
 *
 * `yesterdaySoFar` is what the till had taken by this time yesterday, so the
 * comparison is like for like. It leaves the Panel out on both sides -- a
 * Panel order has a date and no clock, so "by this time" means nothing for it.
 */
export async function todaysTakings() {
  const { branch } = await assertPermission("sales.create");
  const db = await getDb();
  const { timezone } = await getSettings();
  const day = today();

  const till = await tillTakingsOn(db, { day, timezone, branches: [branch.id] });
  const before = await tillTakingsOn(db, {
    day: addDays(day, -1),
    timezone,
    branches: [branch.id],
    until: new Date(Date.now() - 86_400_000),
  });

  // What the Panel took in today, approved only. It is takings but not a basket,
  // so it raises the total and leaves the transaction count alone.
  const panelPaid = (await panelTakingsByDay(db, day, day, [branch.id])).get(day)?.paid ?? 0;

  return {
    total: till.net + panelPaid,
    gross: till.gross,
    refunds: till.refunds,
    count: till.count,
    panel: panelPaid,
    till: till.net,
    /** Rounded: an average basket in fractional rupiah is noise. */
    average: till.count > 0 ? Math.round(till.gross / till.count) : 0,
    yesterdaySoFar: before.net,
  };
}

/**
 * Takings per day over a window, with empty days included as zero.
 *
 * The gaps matter: a line that skips quiet days would slope through them and
 * imply trade that did not happen.
 */
export async function dailyTakings(days = 30) {
  const { branch } = await assertPermission("sales.create");
  const db = await getDb();
  // A day is a day in the pharmacy's timezone, as it is in the reports.
  const { timezone } = await getSettings();

  const rows = await db
    .select({
      day: sql<string>`(${sales.soldAt} at time zone ${timezone})::date::text`,
      total: sql<number>`coalesce(sum(${sales.total}), 0)::bigint`,
      count: sql<number>`count(*)::int`,
    })
    .from(sales)
    .where(
      and(
        eq(sales.branchId, branch.id),
        eq(sales.status, "completed"),
        sql`${sales.soldAt} >= current_date - make_interval(days => ${days - 1})`,
      ),
    )
    // By output position: the timezone is a bind parameter, and Postgres will
    // not match `$1` in the GROUP BY against `$6` in the SELECT.
    .groupBy(sql`1`);

  const byDay = new Map(rows.map((r) => [r.day, { total: Number(r.total), count: r.count }]));
  const panel = await panelTakingsByDay(db, addDays(today(), -(days - 1)), today(), [branch.id]);
  const series: Array<{ day: string; total: number; count: number }> = [];

  for (let i = days - 1; i >= 0; i--) {
    const day = addDays(today(), -i);
    const hit = byDay.get(day);
    // The Panel adds to the day's takings, never to its basket count.
    series.push({ day, total: (hit?.total ?? 0) + (panel.get(day)?.paid ?? 0), count: hit?.count ?? 0 });
  }
  return series;
}

export async function getSale(saleId: string) {
  const session = await assertPermission("sales.create");
  const db = await getDb();

  const [sale] = await db
    .select({
      id: sales.id,
      saleNumber: sales.saleNumber,
      soldAt: sales.soldAt,
      subtotal: sales.subtotal,
      discount: sales.discount,
      taxAmount: sales.taxAmount,
      taxRateBps: sales.taxRateBps,
      taxMode: sales.taxMode,
      total: sales.total,
      paymentMethod: sales.paymentMethod,
      tendered: sales.tendered,
      changeGiven: sales.changeGiven,
      status: sales.status,
      voidReason: sales.voidReason,
      notes: sales.notes,
      branchId: sales.branchId,
      cashierId: sales.cashierId,
      cashier: users.fullName,
      offlineNumber: sales.offlineNumber,
      /** Set when this is the products half of a clinic ticket, which is where it is refunded or voided. */
      ticketId: tickets.id,
      ticketNumber: tickets.ticketNumber,
    })
    .from(sales)
    .innerJoin(users, eq(users.id, sales.cashierId))
    .leftJoin(tickets, eq(tickets.saleId, sales.id))
    .where(and(eq(sales.id, saleId), mine(session, sales.branchId)))
    .limit(1);

  if (!sale) return null;

  const canSeeAll =
    session.grant.isOwner || session.grant.permissions.has("sales.view_all");
  if (!canSeeAll && sale.cashierId !== session.user.id) return null;

  const lines = await db
    .select({
      id: saleLines.id,
      qty: saleLines.qty,
      unitPrice: saleLines.unitPrice,
      lineTotal: saleLines.lineTotal,
      overrideReason: saleLines.fefoOverrideReason,
      itemName: items.genericName,
      strength: items.strength,
      unit: items.unit,
      lotNumber: batches.lotNumber,
      // Empty, which formats as nothing, when no batch held the units.
      expiryDate: sql<string>`coalesce(${batches.expiryDate}::text, '')`,
      unbooked: sql<boolean>`${saleLines.batchId} is null`,
    })
    .from(saleLines)
    .innerJoin(items, eq(items.id, saleLines.itemId))
    // A line sold ahead of the books has no lot to name.
    .leftJoin(batches, eq(batches.id, saleLines.batchId))
    .where(eq(saleLines.saleId, saleId));

  return { ...sale, lines };
}

/* --------------------------------------------------------------- returns */

/**
 * The lines of a sale that can still come back, with how much of each already
 * has. The till needs this before it can offer a return at all.
 */
export async function returnableLines(saleId: string) {
  await assertPermission("sales.return");
  const db = await getDb();

  const sale = await getSale(saleId);
  if (!sale) return null;

  const already = await returnedQtyBySaleLine(db, saleId);

  return {
    sale,
    lines: sale.lines.map((line) => ({
      ...line,
      alreadyReturned: already.get(line.id) ?? 0,
      returnable: line.qty - (already.get(line.id) ?? 0),
    })),
  };
}

export async function createReturn(request: CreateReturnRequest) {
  const session = await assertPermission("sales.return");
  const db = await getDb();

  const result = await db.transaction(async (tx) => {
    await refuseElsewhere(session, tx as unknown as typeof db, request.saleId);
    await refuseOnTicket(tx as unknown as typeof db, request.saleId);
    return commitReturn(tx as unknown as typeof db, {
      ...request,
      actorId: session.user.id,
      actorIsPharmacist: session.user.isPharmacist,
    });
  });

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "sale.returned",
    entityType: "returns",
    entityId: result.returnId,
    after: {
      returnNumber: result.returnNumber,
      saleId: request.saleId,
      refundTotal: result.refundTotal,
      restockedLines: result.restocked,
    },
  });

  return result;
}

/**
 * How many units of a sale could still come back. Zero means the return screen
 * has nothing to offer, so the sale detail should stop advertising it.
 */
export async function returnableUnits(saleId: string): Promise<number> {
  const session = await assertPermission("sales.return");
  const db = await getDb();
  await refuseElsewhere(session, db, saleId);

  const [row] = await db
    .select({ sold: sql<number>`coalesce(sum(${saleLines.qty}), 0)::int` })
    .from(saleLines)
    .where(eq(saleLines.saleId, saleId));

  const already = await returnedQtyBySaleLine(db, saleId);
  const returned = [...already.values()].reduce((sum, qty) => sum + qty, 0);

  return Math.max((row?.sold ?? 0) - returned, 0);
}

/** Returns booked against one sale, for the sale detail screen. */
export async function returnsForSale(saleId: string) {
  const session = await assertPermission("sales.create");
  const db = await getDb();

  return db
    .select({
      id: returns.id,
      returnNumber: returns.returnNumber,
      returnedAt: returns.returnedAt,
      refundTotal: returns.refundTotal,
      refundMethod: returns.refundMethod,
      reason: returns.reason,
      processedBy: users.fullName,
    })
    .from(returns)
    .innerJoin(sales, eq(sales.id, returns.saleId))
    .innerJoin(users, eq(users.id, returns.processedBy))
    .where(and(eq(returns.saleId, saleId), mine(session, sales.branchId)))
    .orderBy(desc(returns.returnedAt));
}

/** Every return, most recent first. */
export async function listReturns(limit = 100) {
  const { branch } = await assertPermission("sales.return");
  const db = await getDb();

  return db
    .select({
      id: returns.id,
      returnNumber: returns.returnNumber,
      returnedAt: returns.returnedAt,
      refundTotal: returns.refundTotal,
      refundMethod: returns.refundMethod,
      reason: returns.reason,
      saleId: returns.saleId,
      saleNumber: sales.saleNumber,
      processedBy: users.fullName,
      lines: sql<number>`(select count(*)::int from ${returnLines} where ${returnLines.returnId} = ${returns.id})`,
    })
    .from(returns)
    .innerJoin(sales, eq(sales.id, returns.saleId))
    .innerJoin(users, eq(users.id, returns.processedBy))
    .where(eq(sales.branchId, branch.id))
    .orderBy(desc(returns.returnedAt))
    .limit(limit);
}
