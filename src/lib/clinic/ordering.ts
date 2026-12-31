import { and, asc, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { alerts, batches, branches, itemOrdering, items, purchaseOrderLines, purchaseOrders, suppliers } from "@/db/schema";
import { liveAlertFilter } from "@/lib/alerts/job";
import { shelfOf } from "@/lib/branches/branches";
import { happenedAt, listedAt, seriesAt } from "@/lib/branches/separate";
import { today } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { owedByItem } from "@/lib/stock/debt";
import { applyMovement, receiveStock } from "@/lib/stock/ledger";
import { lockNumberSeries } from "@/lib/stock/numbering";
import { ClinicError } from "./errors";

/**
 * Ordering products from suppliers.
 *
 * An order is paper: it moves no stock. What arrives is booked in through the
 * pharmacy's own `receiveStock`, with the lot and expiry it came with, in the
 * same transaction that ticks it off the order -- so an order can never say
 * something arrived that the shelf does not have.
 *
 * What is low is what the pharmacy's alerts call low. There is no second rule.
 *
 * An order is one clinic's, and what arrives goes on that clinic's shelf. Who an
 * item was last bought from, and for how much, is the whole business's to know,
 * until the clinics are kept separate.
 */

const nameOf = sql<string>`trim(${items.genericName} || ' ' || coalesce(${items.strength}, ''))`;

/** Low or empty now, not on hold, and not already on its way. */
export async function toOrder(tx: Database, shelfId: string) {
  const live = await tx
    .selectDistinct({ itemId: alerts.itemId })
    .from(alerts)
    .where(and(eq(alerts.branchId, shelfId), inArray(alerts.type, ["low_stock", "out_of_stock"]), liveAlertFilter()));
  const ids = live.map((r) => r.itemId).filter((id): id is string => id != null);
  if (ids.length === 0) return [];
  const day = today();
  const rows = await tx
    .select({
      id: items.id, name: nameOf, brand: items.brandName, code: items.code, unit: items.unit,
      reorderPoint: items.reorderPoint, reorderQty: items.reorderQty, auto: itemOrdering.auto, holdUntil: itemOrdering.holdUntil,
    })
    .from(items)
    .leftJoin(itemOrdering, eq(itemOrdering.itemId, items.id))
    .where(and(inArray(items.id, ids), eq(items.status, "active")))
    .orderBy(asc(items.genericName));
  const extra = await stockAndLast(tx, rows.map((r) => r.id), shelfId);
  return rows.map((r) => {
    const { onHand, onOrder, supplierId, supplierName, unitCost } = extra(r.id);
    return {
      ...r, auto: r.auto ?? true, onHand, onOrder, supplierId, supplierName, unitCost,
      held: r.holdUntil != null && r.holdUntil > day,
      // Its own reorder quantity, or enough to climb back to twice its minimum.
      qty: r.reorderQty ?? Math.max(1, r.reorderPoint * 2 - onHand),
    };
  });
}

/** What is on the shelf, on its way, and who it last came from at what price. */
export async function stockAndLast(tx: Database, ids: readonly string[], shelfId: string) {
  if (ids.length === 0) return () => ({ onHand: 0, onOrder: 0, supplierId: null, supplierName: null, unitCost: 0 });
  const owed = await owedByItem(tx, shelfId, ids);
  const [shelf, coming, last] = await Promise.all([
    tx
      .select({ itemId: batches.itemId, qty: sql<number>`coalesce(sum(${batches.qtyRemaining}), 0)::int` })
      .from(batches)
      .where(and(eq(batches.branchId, shelfId), inArray(batches.itemId, [...ids]), eq(batches.status, "active")))
      .groupBy(batches.itemId),
    tx
      .select({ itemId: purchaseOrderLines.itemId, qty: sql<number>`sum(greatest(${purchaseOrderLines.qtyOrdered} - ${purchaseOrderLines.qtyReceived}, 0))::int` })
      .from(purchaseOrderLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.orderId))
      .innerJoin(branches, eq(branches.id, purchaseOrders.branchId))
      .where(and(sql`coalesce(${branches.stockBranchId}, ${branches.id}) = ${shelfId}`, inArray(purchaseOrderLines.itemId, [...ids]), isNull(purchaseOrders.closedAt), isNull(purchaseOrders.cancelledAt)))
      .groupBy(purchaseOrderLines.itemId),
    tx
      .selectDistinctOn([batches.itemId], { itemId: batches.itemId, supplierId: suppliers.id, supplierName: suppliers.name, system: suppliers.isSystem, unitCost: batches.unitCost })
      .from(batches)
      .innerJoin(suppliers, eq(suppliers.id, batches.supplierId))
      .where(and(inArray(batches.itemId, [...ids]), isNull(batches.parentBatchId), happenedAt(batches.branchId, shelfId)))
      .orderBy(batches.itemId, asc(suppliers.isSystem), desc(batches.receivedDate), desc(batches.createdAt)),
  ]);
  return (id: string) => {
    const from = last.find((r) => r.itemId === id);
    return {
      onHand: (shelf.find((r) => r.itemId === id)?.qty ?? 0) - (owed.get(id) ?? 0), onOrder: coming.find((r) => r.itemId === id)?.qty ?? 0,
      supplierId: from && !from.system ? from.supplierId : null, supplierName: from && !from.system ? from.supplierName : null, unitCost: from?.unitCost ?? 0,
    };
  };
}

export async function saveItemOrdering(tx: Database, input: { itemId: string; auto: boolean; holdUntil: string | null }, actorId: string) {
  if (input.holdUntil && !/^\d{4}-\d{2}-\d{2}$/u.test(input.holdUntil)) throw new ClinicError("invalid_date");
  const values = { auto: input.auto, holdUntil: input.holdUntil, updatedBy: actorId, updatedAt: new Date() };
  await tx.insert(itemOrdering).values({ itemId: input.itemId, ...values }).onConflictDoUpdate({ target: itemOrdering.itemId, set: values });
}

export type OrderInput = {
  id?: string | null;
  supplierId: string;
  dueOn?: string | null;
  shipping?: number;
  comment?: string | null;
  lines: Array<{ itemId: string; qty: number; unitCost: number }>;
};

const whole = (n: number, min = 0) => {
  if (!Number.isInteger(n) || n < min) throw new ClinicError(min > 0 ? "invalid_quantity" : "invalid_amount");
  return n;
};

async function lockOrder(tx: Database, id: string) {
  const [order] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).for("update");
  if (!order) throw new ClinicError("not_found");
  if (order.closedAt || order.cancelledAt) throw new ClinicError("order_closed");
  return order;
}

/** Writes an order, or changes one nothing has arrived on yet. */
export async function saveOrder(tx: Database, input: OrderInput, actorId: string, branchId: string) {
  if (input.lines.length === 0) throw new ClinicError("order_empty");
  if (new Set(input.lines.map((l) => l.itemId)).size !== input.lines.length) throw new ClinicError("order_twice");
  if (input.dueOn && !/^\d{4}-\d{2}-\d{2}$/u.test(input.dueOn)) throw new ClinicError("invalid_date");
  const before = input.id ? await lockOrder(tx, input.id) : null;
  const at = before?.branchId ?? branchId;
  const [supplier] = await tx.select().from(suppliers).where(and(eq(suppliers.id, input.supplierId), eq(suppliers.isSystem, false), listedAt(suppliers, at)));
  if (!supplier) throw new ClinicError("supplier_required");
  const found = await tx.select({ id: items.id, name: nameOf, unit: items.unit }).from(items).where(and(inArray(items.id, input.lines.map((l) => l.itemId)), listedAt(items, at)));
  const lines = input.lines.map((l) => {
    const item = found.find((f) => f.id === l.itemId);
    if (!item) throw new ClinicError("item_not_found");
    return { itemId: l.itemId, name: item.name, unit: item.unit, unitCost: whole(l.unitCost), qtyOrdered: whole(l.qty, 1) };
  });
  const values = {
    supplierId: supplier.id, supplierName: supplier.name, dueOn: input.dueOn || null,
    shipping: whole(input.shipping ?? 0), comment: input.comment?.trim().slice(0, 500) || null,
  };
  let id = input.id ?? null;
  if (id) {
    const arrived = await tx.$count(purchaseOrderLines, and(eq(purchaseOrderLines.orderId, id), gt(purchaseOrderLines.qtyReceived, 0)));
    if (arrived > 0) throw new ClinicError("order_received");
    await tx.update(purchaseOrders).set(values).where(eq(purchaseOrders.id, id));
    await tx.delete(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, id));
  } else {
    const on = today();
    await lockNumberSeries(tx, "clinic_order", on);
    const prefix = `PO${on.replaceAll("-", "").slice(2)}`;
    const [last] = await tx.select({ n: purchaseOrders.orderNumber }).from(purchaseOrders)
      .where(and(sql`${purchaseOrders.orderNumber} like ${`${prefix}-%`}`, seriesAt(purchaseOrders.branchId, branchId))).orderBy(desc(purchaseOrders.orderNumber)).limit(1);
    const orderNumber = `${prefix}-${String(last ? Number(last.n.split("-")[1]) + 1 : 1).padStart(3, "0")}`;
    const [row] = await tx.insert(purchaseOrders).values({ ...values, branchId, orderNumber, createdBy: actorId }).returning({ id: purchaseOrders.id });
    id = row.id;
  }
  await tx.insert(purchaseOrderLines).values(lines.map((l) => ({ ...l, orderId: id! })));
  return readOrder(tx, id);
}

export async function readOrder(tx: Database, id: string) {
  const [order] = await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id));
  if (!order) throw new ClinicError("not_found");
  const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, id)).orderBy(asc(purchaseOrderLines.name));
  const [supplier] = await tx.select().from(suppliers).where(eq(suppliers.id, order.supplierId));
  return { ...order, lines, supplier: supplier ? { email: supplier.email, phone: supplier.phone, address: supplier.address } : null };
}
export type PurchaseOrder = Awaited<ReturnType<typeof readOrder>>;

/** `open` still has something to come, `complete` does not. */
export async function listOrders(tx: Database, show: "open" | "complete" | "all", branchId: string) {
  const rows = await tx
    .select({
      id: purchaseOrders.id, number: purchaseOrders.orderNumber, supplier: purchaseOrders.supplierName, dueOn: purchaseOrders.dueOn, paid: purchaseOrders.paid,
      createdAt: purchaseOrders.createdAt, closedAt: purchaseOrders.closedAt, cancelledAt: purchaseOrders.cancelledAt,
      ordered: sql<number>`sum(${purchaseOrderLines.qtyOrdered})::int`, received: sql<number>`sum(${purchaseOrderLines.qtyReceived})::int`,
      total: sql<number>`(${purchaseOrders.shipping} + sum(${purchaseOrderLines.qtyOrdered}::bigint * ${purchaseOrderLines.unitCost}))::bigint`.mapWith(Number),
    })
    .from(purchaseOrders)
    .innerJoin(purchaseOrderLines, eq(purchaseOrderLines.orderId, purchaseOrders.id))
    .where(and(
      eq(purchaseOrders.branchId, branchId),
      show === "open" ? and(isNull(purchaseOrders.closedAt), isNull(purchaseOrders.cancelledAt))
        : show === "complete" ? or(sql`${purchaseOrders.closedAt} is not null`, sql`${purchaseOrders.cancelledAt} is not null`) : undefined,
    ))
    .groupBy(purchaseOrders.id)
    .orderBy(desc(purchaseOrders.createdAt))
    .limit(200);
  return rows;
}

export type Arrival = { lineId: string; qty: number; lotNumber: string | null; expiryDate: string; unitCost: number };

/**
 * The rest of a lot whose first boxes came earlier. One lot from one supplier
 * is one batch, so it joins that batch -- as long as the box says the same.
 */
async function topUp(
  tx: Database, input: Arrival & { itemId: string; name: string; supplierId: string; shelfId: string }, actorId: string,
): Promise<boolean> {
  if (!input.lotNumber) return false;
  const [batch] = await tx
    .select()
    .from(batches)
    .where(and(eq(batches.branchId, input.shelfId), eq(batches.itemId, input.itemId), eq(batches.lotNumber, input.lotNumber), eq(batches.supplierId, input.supplierId), isNull(batches.parentBatchId)))
    .for("update");
  if (!batch) return false;
  if (batch.expiryDate !== input.expiryDate || batch.unitCost !== input.unitCost || !["active", "depleted"].includes(batch.status))
    throw new ClinicError("order_lot_differs", { name: input.name, lot: input.lotNumber, expiry: batch.expiryDate, cost: formatMoney(batch.unitCost) });
  await tx.update(batches).set({ qtyReceived: sql`${batches.qtyReceived} + ${input.qty}`, updatedAt: new Date() }).where(eq(batches.id, batch.id));
  await applyMovement(tx, { batchId: batch.id, type: "receive", qtyDelta: input.qty, performedBy: actorId });
  return true;
}

/** Books in what arrived, with its lot and expiry. The order closes when nothing is left to come. */
export async function receiveOrder(
  tx: Database, input: { orderId: string; arrivals: Arrival[]; shipping?: number; close?: boolean }, actorId: string,
) {
  const order = await lockOrder(tx, input.orderId);
  const lines = await tx.select().from(purchaseOrderLines).where(eq(purchaseOrderLines.orderId, order.id));
  if (input.arrivals.length === 0 && !input.close) throw new ClinicError("order_nothing");
  const shelfId = await shelfOf(tx, order.branchId);
  // Items in one order everywhere, so two deliveries cannot wait on each other.
  for (const a of [...input.arrivals].sort((x, y) => x.lineId.localeCompare(y.lineId))) {
    const line = lines.find((l) => l.id === a.lineId);
    if (!line) throw new ClinicError("not_found");
    whole(a.qty, 1);
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(a.expiryDate)) throw new ClinicError("order_expiry", { name: line.name });
    if (a.expiryDate <= today()) throw new ClinicError("order_expired", { name: line.name });
    const lotNumber = a.lotNumber?.trim() || null;
    if (!(await topUp(tx, { ...a, lotNumber, itemId: line.itemId, name: line.name, supplierId: order.supplierId, shelfId }, actorId)))
      await receiveStock(tx, {
        branchId: order.branchId, itemId: line.itemId, lotNumber, expiryDate: a.expiryDate, supplierId: order.supplierId,
        receivedDate: today(), qty: a.qty, unitCost: whole(a.unitCost), performedBy: actorId, notes: order.orderNumber,
      });
    await tx
      .update(purchaseOrderLines)
      .set({ qtyReceived: sql`${purchaseOrderLines.qtyReceived} + ${a.qty}`, unitCost: a.unitCost })
      .where(eq(purchaseOrderLines.id, line.id));
  }
  const [left] = await tx
    .select({ n: sql<number>`coalesce(sum(greatest(${purchaseOrderLines.qtyOrdered} - ${purchaseOrderLines.qtyReceived}, 0)), 0)::int` })
    .from(purchaseOrderLines)
    .where(eq(purchaseOrderLines.orderId, order.id));
  await tx
    .update(purchaseOrders)
    .set({ shipping: whole(input.shipping ?? order.shipping), closedAt: left.n === 0 || input.close ? new Date() : null })
    .where(eq(purchaseOrders.id, order.id));
  return { orderNumber: order.orderNumber, closed: left.n === 0 || Boolean(input.close) };
}

export async function cancelOrder(tx: Database, input: { orderId: string; reason: string }) {
  const order = await lockOrder(tx, input.orderId);
  if (!input.reason.trim()) throw new ClinicError("reason_required");
  const arrived = await tx.$count(purchaseOrderLines, and(eq(purchaseOrderLines.orderId, order.id), gt(purchaseOrderLines.qtyReceived, 0)));
  if (arrived > 0) throw new ClinicError("order_received");
  await tx.update(purchaseOrders).set({ cancelledAt: new Date(), cancelReason: input.reason.trim() }).where(eq(purchaseOrders.id, order.id));
  return order;
}

export async function markOrderPaid(tx: Database, orderId: string, paid: boolean) {
  const [row] = await tx.update(purchaseOrders).set({ paid }).where(eq(purchaseOrders.id, orderId)).returning();
  if (!row) throw new ClinicError("not_found");
  return row;
}
