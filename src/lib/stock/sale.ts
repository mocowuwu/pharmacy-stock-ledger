import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  batches,
  items,
  returns,
  sales,
  saleLines,
  settings,
  stockDebtFills,
  stockDebts,
  taxRates,
} from "@/db/schema";
import { lockDebts } from "./debt";
import { applyMovement } from "./ledger";
import { lockNumberSeries } from "./numbering";
import { allocateFefo, isOverride } from "./fefo";
import { dayOf, today } from "@/lib/format/date";
import { saleTotals } from "./totals";
import { NEGATIVE_RESTRICTED_CLASSES, RESTRICTED_DRUG_CLASSES } from "@/lib/catalogue/enums";
import { shelfOf } from "@/lib/branches/branches";
import { listedAt, seriesAt } from "@/lib/branches/separate";

/**
 * The sale transaction.
 *
 * Kept free of sessions and permissions -- those belong to the data access
 * layer above -- so the part that actually moves stock and money can be tested
 * directly. No `server-only` guard, for the same reason the ledger has none.
 */

export type SaleLineRequest = {
  itemId: string;
  qty: number;
  unitPrice: number;
  preferBatchId?: string | null;
  overrideReason?: string | null;
};

export type CommitSaleRequest = {
  /** Where it is rung up. Only that clinic's shelf is sold from. */
  branchId: string;
  actorId: string;
  actorIsPharmacist?: boolean;
  /**
   * `false` refuses a line that would take a batch ahead of the first to
   * expire. Decided by the caller, who knows the account, and applied here,
   * where the batches are locked and "first to expire" cannot move. Callers
   * that never name a batch leave it out.
   */
  mayOverrideBatch?: boolean;
  lines: SaleLineRequest[];
  paymentMethod: "tunai" | "kartu_debit" | "kartu_kredit" | "qris" | "transfer" | "lainnya";
  discount?: number;
  tendered?: number | null;
  notes?: string | null;
  /**
   * Set only when an offline sale from the Android till is replayed. The sale
   * is booked on the day it happened and numbered in that day's series, and
   * keeps the temporary number printed on the customer's receipt.
   */
  offline?: {
    clientId: string;
    number: string;
    deviceId: string;
    soldAt: Date;
  };
  /**
   * Set when the Android till rings a sale while it can reach the server. The
   * sale is booked now and numbered now -- there is no temporary number -- but
   * it keeps the phone's id for it, so a phone that lost the answer and
   * queues the same sale offline books it once.
   */
  app?: {
    clientId: string;
    deviceId: string;
  };
};

export class SaleError extends Error {
  constructor(
    readonly code: string,
    readonly detail?: Record<string, unknown>,
  ) {
    super(code);
    this.name = "SaleError";
  }
}

export async function activeTax(tx: Database, on: string) {
  const [config] = await tx.select().from(settings).where(eq(settings.id, 1));
  if (!config?.taxEnabled) return null;

  const [rate] = await tx
    .select()
    .from(taxRates)
    .where(
      and(
        lte(taxRates.effectiveFrom, on),
        or(isNull(taxRates.effectiveTo), gte(taxRates.effectiveTo, on)),
      ),
    )
    .orderBy(desc(taxRates.effectiveFrom))
    .limit(1);

  return rate ? { rate, mode: config.taxMode } : null;
}

/**
 * Sequential and never reused.
 *
 * Serialised on the day's series: without that, two simultaneous sales build
 * the same number and the unique index refuses one of them, which reaches the
 * cashier as a failed sale rather than as a queue.
 */
export async function nextSaleNumber(tx: Database, on: string, branchId: string): Promise<string> {
  await lockNumberSeries(tx, "sale", on);
  const prefix = on.replaceAll("-", "").slice(2); // YYMMDD
  const [last] = await tx
    .select({ number: sales.saleNumber })
    .from(sales)
    .where(and(sql`${sales.saleNumber} like ${`${prefix}-%`}`, seriesAt(sales.branchId, branchId)))
    .orderBy(desc(sales.saleNumber))
    .limit(1);

  const seq = last ? Number(last.number.split("-")[1]) + 1 : 1;
  return `${prefix}-${String(seq).padStart(4, "0")}`;
}

/**
 * Rings up a sale inside the caller's transaction.
 *
 * Every line is allocated before anything is written, so a shortfall on the
 * last line cannot leave earlier lines half-committed. Batches are locked for
 * the duration: two tills reaching for the last box produce one sale and one
 * clear refusal, never a negative quantity.
 */
export async function commitSale(tx: Database, request: CommitSaleRequest) {
  if (request.lines.length === 0) throw new SaleError("empty_sale");
  if (request.offline && request.app) throw new SaleError("offline_and_online");

  const saleDate = request.offline ? dayOf(request.offline.soldAt) : today();
  const tax = await activeTax(tx, saleDate);
  const shelfId = await shelfOf(tx, request.branchId);
  let needsPharmacist = false;
  const [config] = await tx
    .select({ allowNegativeStock: settings.allowNegativeStock })
    .from(settings)
    .where(eq(settings.id, 1));
  /** Units earlier lines of this basket already hold, by batch. */
  const taken = new Map<string, number>();

  const planned: Array<{
    line: SaleLineRequest;
    item: { isTaxExempt: boolean; name: string };
    allocations: ReturnType<typeof allocateFefo>["allocations"];
    overrode: boolean;
    /** Units no batch holds, sold as a debt, and what one is taken to cost. */
    owed: number;
    owedCost: number;
  }> = [];

  for (const line of request.lines) {
    if (!Number.isInteger(line.qty) || line.qty <= 0) {
      throw new SaleError("invalid_quantity");
    }
    if (line.unitPrice < 0) throw new SaleError("invalid_price");

    const [item] = await tx
      .select({
        drugClass: items.drugClass,
        isTaxExempt: items.isTaxExempt,
        genericName: items.genericName,
        strength: items.strength,
        status: items.status,
      })
      .from(items)
      .where(and(eq(items.id, line.itemId), listedAt(items, request.branchId)))
      .limit(1);
    if (!item) throw new SaleError("item_not_found");
    if (item.status !== "active") throw new SaleError("item_archived");

    const readShelf = async () => {
      const rows = await tx
        .select({
          id: batches.id,
          lotNumber: batches.lotNumber,
          expiryDate: batches.expiryDate,
          qtyRemaining: batches.qtyRemaining,
          unitCost: batches.unitCost,
          status: batches.status,
        })
        .from(batches)
        .where(
          and(eq(batches.itemId, line.itemId), eq(batches.branchId, shelfId), eq(batches.status, "active")),
        )
        .for("update");
      return rows.map((b) => ({ ...b, qtyRemaining: b.qtyRemaining - (taken.get(b.id) ?? 0) }));
    };
    const allocate = (rows: Awaited<ReturnType<typeof readShelf>>) =>
      allocateFefo(rows, line.qty, { preferBatchId: line.preferBatchId ?? undefined });

    let available = await readShelf();
    let result = allocate(available);

    // Selling ahead of the books is the pharmacy's choice -- but never for the
    // controlled classes, whose register cannot run below zero, and never while
    // expired units of it are on the shelf, which is what would be handed over.
    const mayOwe = () =>
      config?.allowNegativeStock === true &&
      result.blockedByExpiry === 0 &&
      !(NEGATIVE_RESTRICTED_CLASSES as readonly string[]).includes(item.drugClass);

    if (result.shortfall > 0 && mayOwe()) {
      // Looked at again under the lock: a delivery may have just landed.
      await lockDebts(tx, line.itemId, shelfId);
      available = await readShelf();
      result = allocate(available);
    }

    if (result.shortfall > 0 && !mayOwe()) {
      throw new SaleError("insufficient_stock", {
        item: item.genericName,
        short: result.shortfall,
        blockedByExpiry: result.blockedByExpiry,
      });
    }
    for (const a of result.allocations) taken.set(a.batchId, (taken.get(a.batchId) ?? 0) + a.qty);

    let owedCost = 0;
    if (result.shortfall > 0) {
      // No batch to copy a cost from, so the last one paid for this item.
      const [last] = await tx
        .select({ unitCost: batches.unitCost })
        .from(batches)
        .where(and(eq(batches.itemId, line.itemId), isNull(batches.parentBatchId)))
        .orderBy(desc(batches.receivedDate), desc(batches.createdAt))
        .limit(1);
      owedCost = last?.unitCost ?? 0;
    }

    const overrode = isOverride(available, result.allocations);
    if (overrode && request.mayOverrideBatch === false) {
      throw new SaleError("batch_override_not_allowed", { item: item.genericName });
    }
    if (overrode && !line.overrideReason?.trim()) {
      throw new SaleError("override_reason_required", { item: item.genericName });
    }

    if ((RESTRICTED_DRUG_CLASSES as readonly string[]).includes(item.drugClass)) {
      needsPharmacist = true;
    }

    planned.push({
      line,
      item: {
        isTaxExempt: item.isTaxExempt,
        name: `${item.genericName}${item.strength ? ` ${item.strength}` : ""}`,
      },
      allocations: result.allocations,
      overrode,
      owed: result.shortfall,
      owedCost,
    });
  }

  const { subtotal, discount, taxAmount, total } = saleTotals(
    planned.map((p) => ({
      qty: p.line.qty,
      unitPrice: p.line.unitPrice,
      taxExempt: p.item.isTaxExempt,
    })),
    request.discount ?? 0,
    tax ? { mode: tax.mode, rateBps: tax.rate.rateBps } : null,
  );

  // Numbered here rather than at the top: everything above can run
  // concurrently, and only this moment needs to be single-file.
  const saleNumber = await nextSaleNumber(tx, saleDate, request.branchId);

  const [sale] = await tx
    .insert(sales)
    .values({
      saleNumber,
      branchId: request.branchId,
      cashierId: request.actorId,
      pharmacistId:
        needsPharmacist && request.actorIsPharmacist ? request.actorId : null,
      subtotal,
      discount,
      taxAmount,
      total,
      taxRateId: tax?.rate.id ?? null,
      taxMode: tax?.mode ?? null,
      taxRateBps: tax?.rate.rateBps ?? null,
      paymentMethod: request.paymentMethod,
      tendered: request.tendered ?? null,
      changeGiven:
        request.tendered != null ? Math.max(request.tendered - total, 0) : null,
      notes: request.notes ?? null,
      ...(request.offline
        ? {
            soldAt: request.offline.soldAt,
            offlineClientId: request.offline.clientId,
            offlineNumber: request.offline.number,
            deviceId: request.offline.deviceId,
          }
        : request.app
          ? { offlineClientId: request.app.clientId, deviceId: request.app.deviceId }
          : {}),
    })
    .returning();

  for (const plan of planned) {
    for (const allocation of plan.allocations) {
      await tx.insert(saleLines).values({
        saleId: sale.id,
        itemId: plan.line.itemId,
        batchId: allocation.batchId,
        qty: allocation.qty,
        unitPrice: plan.line.unitPrice,
        lineTotal: allocation.qty * plan.line.unitPrice,
        // Copied now: without it, last month's margin changes when this
        // month's delivery costs more.
        unitCostSnapshot: allocation.unitCost,
        taxExempt: plan.item.isTaxExempt,
        fefoOverrideReason: plan.overrode ? plan.line.overrideReason ?? null : null,
      });

      // The ledger refuses expired stock here, so no screen or API path can
      // route around the rule.
      await applyMovement(tx, {
        batchId: allocation.batchId,
        type: "sale",
        qtyDelta: -allocation.qty,
        performedBy: request.actorId,
        refType: "sales",
        refId: sale.id,
        reason: plan.overrode ? plan.line.overrideReason ?? null : null,
      });
    }

    if (plan.owed > 0) {
      const [owedLine] = await tx
        .insert(saleLines)
        .values({
          saleId: sale.id,
          itemId: plan.line.itemId,
          batchId: null,
          qty: plan.owed,
          unitPrice: plan.line.unitPrice,
          lineTotal: plan.owed * plan.line.unitPrice,
          unitCostSnapshot: plan.owedCost,
          taxExempt: plan.item.isTaxExempt,
        })
        .returning({ id: saleLines.id });
      await tx.insert(stockDebts).values({
        saleLineId: owedLine.id,
        itemId: plan.line.itemId,
        branchId: shelfId,
        qty: plan.owed,
      });
    }
  }

  return {
    saleId: sale.id,
    saleNumber,
    subtotal,
    discount,
    taxAmount,
    total,
    change: sale.changeGiven,
  };
}

/**
 * Reverses a sale, returning each unit to the batch it came from.
 *
 * A void is never a deletion: the sale and its lines stay, the reversing
 * movements say why, and a receipt printed once remains findable.
 */
export async function reverseSale(
  tx: Database,
  input: { saleId: string; actorId: string; reason: string },
) {
  if (!input.reason.trim()) throw new SaleError("reason_required");

  const [sale] = await tx
    .select()
    .from(sales)
    .where(eq(sales.id, input.saleId))
    .for("update")
    .limit(1);
  if (!sale) throw new SaleError("sale_not_found");
  if (sale.status === "voided") throw new SaleError("already_voided");

  // A void puts every unit back in the batch it came from. If part of the sale
  // has already been returned, those units are back in stock once already --
  // voiding on top of that would book the same medicine in twice.
  const [returned] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(returns)
    .where(eq(returns.saleId, input.saleId));
  if ((returned?.count ?? 0) > 0) throw new SaleError("sale_has_returns");

  const lines = await tx
    .select()
    .from(saleLines)
    .where(eq(saleLines.saleId, input.saleId));

  // Debts first: once cancelled, the units coming back cannot pay their own
  // sale, only somebody else's.
  const debts = await tx
    .update(stockDebts)
    .set({ cancelledAt: new Date() })
    .where(inArray(stockDebts.saleLineId, lines.map((l) => l.id)))
    .returning({ id: stockDebts.id });
  const fills = debts.length
    ? await tx
        .select({ batchId: stockDebtFills.batchId, qty: stockDebtFills.qty })
        .from(stockDebtFills)
        .where(inArray(stockDebtFills.debtId, debts.map((d) => d.id)))
    : [];

  const out = [
    ...lines.flatMap((l) => (l.batchId ? [{ batchId: l.batchId, qty: l.qty }] : [])),
    ...fills,
  ];
  for (const line of out) {
    await applyMovement(tx, {
      batchId: line.batchId,
      type: "sale_void",
      qtyDelta: line.qty,
      performedBy: input.actorId,
      refType: "sales",
      refId: input.saleId,
      reason: input.reason,
    });
  }

  await tx
    .update(sales)
    .set({
      status: "voided",
      voidedBy: input.actorId,
      voidReason: input.reason,
      voidedAt: new Date(),
    })
    .where(eq(sales.id, input.saleId));

  return { saleId: input.saleId, linesReversed: lines.length, sale };
}
