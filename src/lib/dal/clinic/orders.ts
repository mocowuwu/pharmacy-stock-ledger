import "server-only";

import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { categories, itemOrdering, items, purchaseOrders, suppliers } from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import { branchCard } from "@/lib/branches/branches";
import { listedAt } from "@/lib/branches/separate";
import { runAlertJob } from "@/lib/alerts/job";
import { ClinicError } from "@/lib/clinic/errors";
import { composeMail, deliver, looksLikeEmail, mailSetup } from "@/lib/clinic/mail";
import {
  cancelOrder, listOrders, markOrderPaid, readOrder, receiveOrder, saveItemOrdering, saveOrder, stockAndLast, toOrder, type OrderInput,
} from "@/lib/clinic/ordering";
import { formatDate } from "@/lib/format/date";
import { matchesItem } from "@/lib/stock/item-search";
import { assertKnown, known } from "../branches";
import { assertMine, clinicRead, clinicWrite, need } from "./write";

/**
 * Ordering products for the shelf of the clinic that is open. Booking in
 * what arrived is receiving stock, so that also needs `batches.receive`.
 */

export async function itemsToOrder() {
  const { db, session } = await clinicRead("clinic.manage");
  // Low stock is what the pharmacy's own alerts say right now.
  await runAlertJob(db);
  return toOrder(db, session.branch.shelfId);
}

/** How many are waiting to be ordered, for the reminder. Never recalculates. */
export async function countToOrder() {
  const { db, session } = await clinicRead("clinic.manage");
  return (await toOrder(db, session.branch.shelfId)).filter((r) => r.auto && !r.held && r.onOrder === 0).length;
}

export async function orderList(show: "open" | "complete" | "all") {
  const { db, session } = await clinicRead("clinic.manage");
  return listOrders(db, show, session.branch.id);
}

export async function orderDetail(id: string) {
  const { session, db } = await clinicRead("clinic.manage");
  await assertMine(db, session, purchaseOrders, id);
  return { ...(await readOrder(db, id)), mayReceive: can(session.grant, "batches.receive"), canMail: (await mailSetup(db)).configured };
}

export async function orderChoices(ids: string[] = []) {
  const { db, session } = await clinicRead("clinic.manage");
  const [people, chosen] = await Promise.all([
    db.select({ id: suppliers.id, name: suppliers.name }).from(suppliers)
      .where(and(eq(suppliers.isActive, true), eq(suppliers.isSystem, false), listedAt(suppliers, session.branch.id))).orderBy(asc(suppliers.name)),
    ids.length ? db.select(columns).from(items).where(and(inArray(items.id, ids), known(session, items))) : Promise.resolve([]),
  ]);
  const extra = await stockAndLast(db, ids, session.branch.shelfId);
  return { suppliers: people, items: chosen.map((i) => ({ ...i, ...extra(i.id) })) };
}
const columns = { id: items.id, name: sql<string>`trim(${items.genericName} || ' ' || coalesce(${items.strength}, ''))`, brand: items.brandName, unit: items.unit, price: items.defaultPrice,
  // What the till finds it by: the code on its box, or the pharmacy's own.
  barcode: sql<string>`coalesce((select b.barcode from item_barcodes b where b.item_id = "items"."id" order by b.pack_size nulls first, b.created_at limit 1), ${items.code})`,
};

export async function searchOrderItems(query: string) {
  const { db, session } = await clinicRead("clinic.manage");
  const text = query.trim();
  if (text.length < 2) return [];
  const like = `%${text.replace(/[\\%_]/gu, "\\$&")}%`;
  const rows = await db.select(columns).from(items)
    .where(and(eq(items.status, "active"), listedAt(items, session.branch.id), or(ilike(items.genericName, like), ilike(items.brandName, like), ilike(items.code, like))))
    .orderBy(asc(items.genericName)).limit(12);
  const extra = await stockAndLast(db, rows.map((r) => r.id), session.branch.shelfId);
  return rows.map((r) => ({ ...r, ...extra(r.id) }));
}

/** Products to pick from while receiving or counting them out: also the ones nothing is left of. */
export async function findProducts(query: string) {
  const { db, session } = await clinicRead("items.view");
  const text = query.trim().slice(0, 120);
  if (text.length < 2) return [];
  const rows = await db.select({ ...columns, code: items.code, packSize: items.packSize }).from(items)
    .where(and(eq(items.status, "active"), listedAt(items, session.branch.id), matchesItem(text))).orderBy(asc(sql`lower(${items.genericName})`), asc(items.strength)).limit(12);
  const extra = await stockAndLast(db, rows.map((r) => r.id), session.branch.shelfId);
  return rows.map((r) => ({ id: r.id, name: r.name, brand: r.brand, code: r.code, unit: r.unit, packSize: r.packSize, onHand: extra(r.id).onHand }));
}

export const PRODUCT_SORTS = ["name", "code", "category", "stockLow", "stockHigh", "priceLow", "priceHigh"] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

/** The pharmacy's products as the clinic lists them: what it is, how many are left, what it sells for. */
export async function listProducts(input: { query?: string; categoryId?: string | null; archived?: boolean; page?: number; sort?: ProductSort }) {
  const { db, session } = await clinicRead("items.view");
  const size = 50;
  const text = (input.query ?? "").trim().slice(0, 60);
  const where = and(
    listedAt(items, session.branch.id), eq(items.status, input.archived ? "archived" : "active"), input.categoryId ? eq(items.categoryId, input.categoryId) : undefined,
    text ? matchesItem(text) : undefined,
  );
  // The same count `stockAndLast` shows: sellable units on the open clinic's shelf.
  const onShelf = sql`(select coalesce(sum(b.qty_remaining), 0) from batches b where b.item_id = "items"."id" and b.branch_id = ${session.branch.shelfId} and b.status = 'active')`;
  const byName = [asc(sql`lower(${items.genericName})`), asc(items.strength), asc(items.code)];
  const first = {
    name: [], code: [asc(items.code)], category: [sql`lower(${categories.name}) asc nulls last`],
    stockLow: [asc(onShelf)], stockHigh: [desc(onShelf)], priceLow: [asc(items.defaultPrice)], priceHigh: [desc(items.defaultPrice)],
  }[input.sort ?? "name"];
  const [rows, total] = await Promise.all([
    db.select({ ...columns, code: items.code, category: categories.name }).from(items).leftJoin(categories, eq(categories.id, items.categoryId))
      .where(where).orderBy(...first, ...byName).limit(size).offset(((input.page ?? 1) - 1) * size),
    db.$count(items, where),
  ]);
  const extra = await stockAndLast(db, rows.map((r) => r.id), session.branch.shelfId);
  return { rows: rows.map((r) => ({ ...r, onHand: extra(r.id).onHand })), pages: Math.max(1, Math.ceil(total / size)) };
}

/** How one product is ordered, and what is on its way. Its cost is left out here: that is `reports.financial`. */
export async function productOrdering(itemId: string) {
  const { db, session } = await clinicRead("items.view");
  const [[kept], extra] = await Promise.all([
    db.select({ auto: itemOrdering.auto, holdUntil: itemOrdering.holdUntil }).from(itemOrdering).where(eq(itemOrdering.itemId, itemId)),
    stockAndLast(db, [itemId], session.branch.shelfId),
  ]);
  const { onHand, onOrder, supplierId, supplierName } = extra(itemId);
  return { auto: kept?.auto ?? true, holdUntil: kept?.holdUntil ?? null, onHand, onOrder, supplierId, supplierName };
}

export async function writeOrder(input: OrderInput) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => { if (input.id) await assertMine(tx, session, purchaseOrders, input.id); return saveOrder(tx, input, session.user.id, session.branch.id); },
    (o) => ({ action: input.id ? "order_edited" : "order_added", entityType: "purchase_orders", entityId: o.id, after: { number: o.orderNumber, supplier: o.supplierName, lines: o.lines.length } }),
  );
}

export async function bookInOrder(input: Parameters<typeof receiveOrder>[1]) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => { need(session, "batches.receive"); await assertMine(tx, session, purchaseOrders, input.orderId); return receiveOrder(tx, input, session.user.id); },
    (r) => ({ action: "order_received", entityType: "purchase_orders", entityId: input.orderId, after: { number: r.orderNumber, lines: input.arrivals.length, closed: r.closed } }),
  );
}

export async function dropOrder(input: { orderId: string; reason: string }) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => { await assertMine(tx, session, purchaseOrders, input.orderId); return cancelOrder(tx, input); },
    (o) => ({ action: "order_cancelled", entityType: "purchase_orders", entityId: o.id, after: { number: o.orderNumber, reason: input.reason } }),
  );
}

export async function setOrderPaid(orderId: string, paid: boolean) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => { await assertMine(tx, session, purchaseOrders, orderId); return markOrderPaid(tx, orderId, paid); },
    (o) => ({ action: paid ? "order_paid" : "order_unpaid", entityType: "purchase_orders", entityId: o.id, after: { number: o.orderNumber } }),
  );
}

export async function setItemOrdering(input: { itemId: string; auto: boolean; holdUntil: string | null }) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => { await assertKnown(tx, session, items, [input.itemId], "item_not_found"); return saveItemOrdering(tx, input, session.user.id); },
    () => ({ action: "item_ordering", entityType: "items", entityId: input.itemId, after: { auto: input.auto, holdUntil: input.holdUntil } }),
  );
}

/** Sends the order to the supplier's own address: what and how many, never what it is expected to cost. */
export async function emailOrder(orderId: string) {
  const { db, session } = await clinicRead("clinic.manage");
  await assertMine(db, session, purchaseOrders, orderId);
  const order = await readOrder(db, orderId);
  const [setup, card] = [await mailSetup(db), await branchCard(db, order.branchId)];
  if (order.cancelledAt) throw new ClinicError("order_closed");
  if (!looksLikeEmail(order.supplier?.email)) throw new ClinicError("no_email");
  if (!setup.configured) throw new ClinicError("mail_off");
  const locale = setup.locale as "id" | "en";
  const t = await getTranslations({ locale });
  const text = [
    t("clinic.order.mail.hello", { supplier: order.supplierName }),
    order.lines.map((l) => `• ${l.name}: ${l.qtyOrdered} ${l.unit}`).join("\n"),
    order.dueOn ? t("clinic.order.mail.due", { date: formatDate(order.dueOn, locale) }) : null, order.comment, [setup.brand, card.branch, card.address].filter(Boolean).join("\n"),
  ].filter(Boolean).join("\n\n");
  const sent = await deliver(setup, await composeMail(db, setup, { to: order.supplier.email.trim(), subject: t("clinic.order.mail.subject", { number: order.orderNumber, clinic: setup.brand }), text }));
  if (sent !== "sent") throw new ClinicError(sent === "demo" ? "mail_demo" : "mail_off");
  await clinicWrite("clinic.manage", async () => order, (o) => ({ action: "order_emailed", entityType: "purchase_orders", entityId: o.id, after: { number: o.orderNumber } }));
}
