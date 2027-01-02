import "server-only";

import { and, asc, desc, eq, ilike, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import {
  batches,
  clients,
  clinicTaxes,
  discountLevels,
  giftCardEntries,
  giftCards,
  items,
  membershipPlans,
  packageItems,
  packageProducts,
  packages,
  promotions,
  serviceTaxes,
  settings,
  stockDebts,
  ticketLines,
  tickets,
} from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import { NEGATIVE_RESTRICTED_CLASSES } from "@/lib/catalogue/enums";
import type { Database } from "@/db/client";
import type { ActiveSession } from "@/lib/auth/session";
import { today } from "@/lib/format/date";
import {
  adjustBalance,
  closeTickets,
  collectDeposit,
  giftCardBalance,
  normaliseCardCode,
  openTransaction,
  promoteTickets,
  saveCheckoutLines,
  voidTicket,
  type ExtraLine,
  type PaymentInput,
  type ServiceEdit,
} from "@/lib/clinic/checkout";
import { priceOfPackage } from "@/lib/clinic/catalogue";
import { dayRange } from "@/lib/clinic/book";
import { editClosedTicket, type ClosedEdit } from "@/lib/clinic/closed";
import { saveDiscountLevel, switchDiscountLevel } from "@/lib/clinic/discount-levels";
import { ClinicError } from "@/lib/clinic/errors";
import { activeRewards } from "@/lib/clinic/loyalty";
import { loadOptions } from "@/lib/clinic/options";
import { ticketMoment, type TicketDiscountInput } from "@/lib/clinic/promotions";
import { refundable, refundLine, refundsOf, type RefundInput } from "@/lib/clinic/refunds";
import { saveTax } from "@/lib/clinic/taxes";
import { fefoOrder, isSellable } from "@/lib/stock/fefo";
import { matchesItem } from "@/lib/stock/item-search";
import { activeTax } from "@/lib/stock/sale";
import { listedAt } from "@/lib/branches/separate";
import { assertKnown } from "../branches";
import { assertMine, clinicOf, clinicRead, clinicWrite, lineNames, need } from "./write";

/** Every one of these tickets is at a clinic this person may open, or there is nothing to be done with them. */
async function assertTickets(tx: Database, session: ActiveSession, ...ids: string[]) {
  for (const id of ids) await assertMine(tx, session, tickets, id, "ticket_not_found");
}

/**
 * The open clinic's tickets waiting to be paid on one day; today also brings along whatever an
 * earlier day left open, or nobody would ever see it again. A search looks at
 * every day. `also` is one that is wanted whatever its day is.
 */
export async function openTickets({ day, query = "", also = null }: { day: string; query?: string; also?: string | null }) {
  const { db, session } = await clinicRead("clinic.checkout");
  const at = sql`coalesce(${tickets.startsAt}, ${tickets.createdAt})`;
  const { from, to } = dayRange(day);
  const text = query.trim();
  const like = `%${text.replace(/[\\%_]/gu, "\\$&")}%`;
  return db
    .select({
      id: tickets.id,
      number: tickets.ticketNumber,
      status: tickets.status,
      startsAt: tickets.startsAt,
      endsAt: sql<Date | null>`(select max(l.ends_at) from clinic.ticket_lines l where l.ticket_id = "clinic"."tickets"."id")`.mapWith((v: string | Date) => new Date(v)),
      createdAt: tickets.createdAt,
      clientName: sql<string | null>`trim(${clients.firstName} || ' ' || ${clients.lastName})`,
      clientId: tickets.clientId,
      lines: lineNames,
      employees: sql<string | null>`(select string_agg(distinct e.display_name, ', ') from clinic.ticket_lines l join clinic.employees e on e.user_id = l.employee_id where l.ticket_id = "clinic"."tickets"."id")`,
      amount: sql<string>`coalesce((select sum(l.qty * l.unit_price - l.discount) from clinic.ticket_lines l where l.ticket_id = "clinic"."tickets"."id"), 0)`,
    })
    .from(tickets)
    .leftJoin(clients, eq(clients.id, tickets.clientId))
    .where(
      and(
        sql`${tickets.status} in ('scheduled', 'checked_in')`,
        eq(tickets.branchId, session.branch.id),
        or(
          also ? eq(tickets.id, also) : undefined,
          text
            ? or(ilike(tickets.ticketNumber, like), ilike(sql`${clients.firstName} || ' ' || ${clients.lastName}`, like), ilike(clients.phone, like))
            : and(sql`${at} < ${to.toISOString()}`, day === today() ? undefined : sql`${at} >= ${from.toISOString()}`),
        ),
      ),
    )
    .orderBy(at, asc(tickets.ticketNumber))
    .limit(200);
}

/** The open clinic's closed tickets, newest first, found by number, client name or phone. One client's are shown from every clinic this person may open. */
export async function closedTickets(input: { query?: string; clientId?: string; status?: "closed" | "voided"; limit?: number } = {}) {
  const { db, session } = await clinicRead("clinic.checkout");
  const text = input.query?.trim() ?? "";
  const like = `%${text.replace(/[\\%_]/gu, "\\$&")}%`;
  return db
    .select({
      id: tickets.id, number: tickets.ticketNumber, status: tickets.status, closedAt: tickets.closedAt, total: tickets.total, lines: lineNames,
      clientName: sql<string | null>`trim(${clients.firstName} || ' ' || ${clients.lastName})`,
    })
    .from(tickets)
    .leftJoin(clients, eq(clients.id, tickets.clientId))
    .where(
      and(
        sql`${tickets.closedAt} is not null`,
        input.clientId ? inArray(tickets.branchId, session.branches.map((b) => b.id)) : eq(tickets.branchId, session.branch.id),
        input.clientId ? eq(tickets.clientId, input.clientId) : undefined,
        input.status ? eq(tickets.status, input.status) : undefined,
        text
          ? or(ilike(tickets.ticketNumber, like), ilike(sql`${clients.firstName} || ' ' || ${clients.lastName}`, like), ilike(clients.phone, like))
          : undefined,
      ),
    )
    .orderBy(desc(tickets.closedAt))
    .limit(input.limit ?? 30);
}

/**
 * What the checkout screen needs to price a ticket at one clinic as it is typed: today's
 * PPN, the clinic's own taxes, and everything that can take something off.
 * The server works all of it out again when the ticket is saved.
 */
export async function checkoutOffers(onTicket: { promotionIds: string[]; at: Date | null; branchId: string }) {
  const { session, db } = await clinicRead("clinic.checkout");
  const { id: here } = clinicOf(session, onTicket.branchId);
  const [tax, options, promos, rewards, plans, taxRows] = await Promise.all([
    activeTax(db, today()),
    loadOptions(db, here),
    db
      .select()
      .from(promotions)
      .where(or(and(eq(promotions.active, true), listedAt(promotions, here)), onTicket.promotionIds.length ? inArray(promotions.id, onTicket.promotionIds) : undefined))
      .orderBy(asc(promotions.name)),
    activeRewards(db, here),
    db
      .select({ id: membershipPlans.id, name: membershipPlans.name, price: membershipPlans.price, everyMonths: membershipPlans.everyMonths, taxable: membershipPlans.taxable })
      .from(membershipPlans)
      .where(and(isNull(membershipPlans.archivedAt), listedAt(membershipPlans, here)))
      .orderBy(asc(membershipPlans.name)),
    db
      .select({ serviceId: serviceTaxes.serviceId, id: clinicTaxes.id, name: clinicTaxes.name, rateBps: clinicTaxes.rateBps })
      .from(serviceTaxes)
      .innerJoin(clinicTaxes, eq(clinicTaxes.id, serviceTaxes.taxId))
      .where(and(isNull(clinicTaxes.archivedAt), listedAt(clinicTaxes, here))),
  ]);
  return {
    tax: tax ? { mode: tax.mode, rateBps: tax.rate.rateBps } : null,
    at: ticketMoment(onTicket.at),
    actorId: session.user.id,
    promotions: promos,
    rewards: options.loyalty.enabled ? rewards : [],
    plans,
    serviceTaxes: taxRows,
    giftCards: options.giftCards,
    payments: options.payments,
    tips: options.tickets,
    today: today(),
  };
}
export type CheckoutOffers = Awaited<ReturnType<typeof checkoutOffers>>;

export async function startTransaction(clientId: string | null) {
  return clinicWrite(
    "clinic.checkout",
    (tx, session) => openTransaction(tx, { branchId: session.branch.id, clientId }, session.user.id),
    (ticket) => ({ action: "ticket_opened", entityType: "tickets", entityId: ticket.id, after: { number: ticket.ticketNumber } }),
  );
}

/** Pharmacy items and packages for the checkout's search box, with what is sellable at the ticket's clinic. */
export async function searchSellable(query: string, clinicId?: string) {
  const { session, db } = await clinicRead("clinic.checkout");
  const { id: here, shelfId } = clinicOf(session, clinicId);
  const text = query.trim();
  if (text.length < 2) return { products: [], packages: [] };
  const like = `%${text.replace(/[\\%_]/gu, "\\$&")}%`;
  const [products, packs] = await Promise.all([
    can(session.grant, "sales.create")
      ? db
          .select({
            id: items.id,
            name: sql<string>`trim(${items.genericName} || ' ' || coalesce(${items.strength}, ''))`,
            brand: items.brandName,
            code: items.code,
            price: items.defaultPrice,
            taxable: sql<boolean>`not ${items.isTaxExempt}`,
            stock: sql<number>`coalesce((select sum(b.qty_remaining) from ${batches} b where b.item_id = ${items}.id and b.branch_id = ${shelfId} and b.status = 'active' and b.expiry_date >= ${today()}), 0)::int - coalesce((select sum(d.qty - d.settled_qty) from ${stockDebts} d where d.item_id = ${items}.id and d.branch_id = ${shelfId} and d.cancelled_at is null), 0)::int`,
            /** May be put on a ticket with nothing to take it from. */
            oversell: sql<boolean>`coalesce((select s.allow_negative_stock from ${settings} s where s.id = 1), false)
              and ${notInArray(items.drugClass, [...NEGATIVE_RESTRICTED_CLASSES])}
              and not exists (select 1 from ${batches} b where b.item_id = ${items}.id and b.branch_id = ${shelfId} and b.status = 'active' and b.qty_remaining > 0 and b.expiry_date < ${today()})`,
          })
          .from(items)
          .where(
            and(eq(items.status, "active"), listedAt(items, here), matchesItem(text)),
          )
          .orderBy(asc(items.genericName))
          .limit(12)
      : Promise.resolve([]),
    db
      .select()
      .from(packages)
      .where(and(isNull(packages.archivedAt), listedAt(packages, here), or(ilike(packages.name, like), ilike(packages.category, like))))
      .orderBy(asc(packages.name))
      .limit(8),
  ]);
  const ids = packs.map((p) => p.id);
  const [inside, goods] = ids.length
    ? await Promise.all([
        db.select({ packageId: packageItems.packageId, serviceId: packageItems.serviceId, qty: packageItems.qty })
          .from(packageItems).where(inArray(packageItems.packageId, ids)),
        db.select({ packageId: packageProducts.packageId, itemId: packageProducts.itemId, qty: packageProducts.qty })
          .from(packageProducts).where(inArray(packageProducts.packageId, ids)),
      ])
    : [[], []];
  return {
    products,
    packages: await Promise.all(
      packs.map(async (p) => ({
        id: p.id, name: p.name, taxable: p.taxable, autoRedeem: p.autoRedeem,
        // Follows the prices inside it, unless it has one of its own.
        price: await priceOfPackage(db, p),
        services: inside.filter((i) => i.packageId === p.id).map(({ serviceId, qty }) => ({ serviceId, qty })),
        products: goods.filter((i) => i.packageId === p.id).map(({ itemId, qty }) => ({ itemId, qty })),
      })),
    ),
  };
}

/** What is on the shelf of one product and may be sold, first to expire first: which box is about to leave. */
export async function batchesToSell(itemId: string, clinicId?: string) {
  const { session, db } = await clinicRead("clinic.checkout");
  need(session, "sales.create");
  const { shelfId } = clinicOf(session, clinicId);
  const rows = await db.select().from(batches).where(and(eq(batches.itemId, itemId), eq(batches.branchId, shelfId), eq(batches.status, "active")));
  return fefoOrder(rows).filter((b) => isSellable(b)).map((b) => ({ id: b.id, lot: b.lotNumber, expiresOn: b.expiryDate, qty: b.qtyRemaining }));
}

export async function saveLines(input: {
  ticketId: string; clientId?: string | null; services: ServiceEdit[]; extras: ExtraLine[]; discounts?: TicketDiscountInput;
}) {
  return clinicWrite(
    "clinic.checkout",
    async (tx, session) => {
      await assertTickets(tx, session, input.ticketId);
      // A pharmacy item sold here is a pharmacy sale, and takes the same right.
      if (input.extras.some((e) => e.kind === "product")) need(session, "sales.create");
      return saveCheckoutLines(tx, input, {
        id: session.user.id, mayPrice: can(session.grant, "clinic.price"), mayBatch: can(session.grant, "sales.batch_override"),
      });
    },
    (totals) => ({ action: "ticket_lines_saved", entityType: "tickets", entityId: input.ticketId, after: { total: totals.total } }),
  );
}

/** One promotion on or off, over every ticket of a group at once. */
export async function promoteGroup(input: { ticketIds: string[]; promotionId: string; on: boolean }) {
  return clinicWrite(
    "clinic.checkout",
    async (tx, session) => {
      await assertTickets(tx, session, ...input.ticketIds);
      return promoteTickets(tx, input, { id: session.user.id });
    },
    () => ({ action: "ticket_lines_saved", entityType: "tickets", entityId: input.ticketIds[0], after: { tickets: input.ticketIds, promotionId: input.promotionId, on: input.on } }),
  );
}

export async function takeDeposit(input: { ticketId: string; payment: PaymentInput }) {
  return clinicWrite(
    "clinic.checkout",
    async (tx, session) => {
      await assertTickets(tx, session, input.ticketId);
      return collectDeposit(tx, input, session.user.id);
    },
    () => ({
      action: "deposit_taken", entityType: "tickets", entityId: input.ticketId,
      after: { amount: input.payment.amount, tender: input.payment.tender },
    }),
  );
}

/** Closes one ticket, or several that somebody pays for together. */
export async function closeAndPay(input: Parameters<typeof closeTickets>[1]) {
  return clinicWrite(
    "clinic.checkout",
    async (tx, session) => {
      await assertTickets(tx, session, ...input.ticketIds);
      return closeTickets(tx, input, { id: session.user.id, isPharmacist: session.user.isPharmacist });
    },
    (done) => ({
      action: done.length > 1 ? "tickets_closed_together" : "ticket_closed", entityType: "tickets", entityId: done[0].ticketId,
      after: { tickets: done.map((d) => ({ number: d.ticketNumber, total: d.total, saleId: d.saleId })) },
    }),
  );
}

/** What on a closed ticket can still be given back, and what has been. */
export async function readRefunds(ticketId: string) {
  const { session, db } = await clinicRead("clinic.checkout");
  await assertTickets(db, session, ticketId);
  const [lines, done] = await Promise.all([
    can(session.grant, "clinic.refund") ? refundable(db, ticketId) : Promise.resolve([]),
    refundsOf(db, ticketId),
  ]);
  return { lines: can(session.grant, "sales.return") ? lines : lines.filter((l) => l.kind !== "product"), done };
}

export async function giveRefund(input: RefundInput) {
  return clinicWrite(
    "clinic.refund",
    async (tx, session) => {
      await assertTickets(tx, session, input.ticketId);
      const [line] = await tx.select({ kind: ticketLines.kind }).from(ticketLines).where(eq(ticketLines.id, input.lineId));
      if (line?.kind === "product") need(session, "sales.return");
      return refundLine(tx, input, { id: session.user.id, isPharmacist: session.user.isPharmacist });
    },
    (r) => ({
      action: "refund_given", entityType: "tickets", entityId: input.ticketId,
      after: { number: r.refundNumber, ticket: r.ticketNumber, amount: r.amount, tender: r.tender, reason: r.reason },
    }),
  );
}

export async function correctClosedTicket(input: ClosedEdit) {
  return clinicWrite(
    "clinic.edit_closed",
    async (tx, session) => {
      await assertTickets(tx, session, input.ticketId);
      return editClosedTicket(tx, input, session.user.id);
    },
    (done) => ({ action: "closed_ticket_corrected", entityType: "tickets", entityId: done.ticketId, after: { number: done.ticketNumber, changed: done.changed } }),
  );
}

/* ------------------------------------------------------------------- taxes */

export async function listTaxes() {
  const { db, session } = await clinicRead("clinic.manage");
  return db
    .select({
      id: clinicTaxes.id, name: clinicTaxes.name, rateBps: clinicTaxes.rateBps, archivedAt: clinicTaxes.archivedAt,
      services: sql<number>`(select count(*) from clinic.service_taxes s where s.tax_id = "clinic"."taxes"."id")::int`,
    })
    .from(clinicTaxes)
    .where(listedAt(clinicTaxes, session.branch.id))
    .orderBy(sql`${clinicTaxes.archivedAt} is not null`, asc(clinicTaxes.name));
}

export async function writeTax(input: Parameters<typeof saveTax>[1]) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      await assertKnown(tx, session, clinicTaxes, [input.id], "tax_not_found");
      return saveTax(tx, input, session.branch.id);
    },
    (tax) => ({ action: input.id ? "tax_edited" : "tax_added", entityType: "taxes", entityId: tax.id, after: { name: tax.name, rateBps: tax.rateBps } }),
  );
}

/** A tax switched off stops being charged; tickets that carried it keep it. */
export async function switchTax(id: string, off: boolean) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      await assertKnown(tx, session, clinicTaxes, [id], "tax_not_found");
      const [tax] = await tx.update(clinicTaxes).set({ archivedAt: off ? new Date() : null }).where(eq(clinicTaxes.id, id)).returning();
      if (!tax) throw new ClinicError("tax_not_found");
      return tax;
    },
    (tax) => ({ action: off ? "tax_off" : "tax_on", entityType: "taxes", entityId: tax.id, after: { name: tax.name } }),
  );
}

/* --------------------------------------------------------- discount levels */

export async function listDiscountLevels() {
  const { db } = await clinicRead("clinic.manage");
  return db
    .select({
      id: discountLevels.id, name: discountLevels.name, serviceDiscountBps: discountLevels.serviceDiscountBps,
      productDiscountBps: discountLevels.productDiscountBps, archivedAt: discountLevels.archivedAt,
      clients: sql<number>`(select count(*) from clinic.clients c where c.discount_level_id = "clinic"."discount_levels"."id" and c.merged_into is null)::int`,
    })
    .from(discountLevels)
    .orderBy(sql`${discountLevels.archivedAt} is not null`, asc(discountLevels.name));
}

export async function writeDiscountLevel(input: Parameters<typeof saveDiscountLevel>[1]) {
  return clinicWrite(
    "clinic.manage",
    async (tx) => saveDiscountLevel(tx, input),
    (level) => ({
      action: input.id ? "discount_level_edited" : "discount_level_added", entityType: "discount_levels", entityId: level.id,
      after: { name: level.name, serviceDiscountBps: level.serviceDiscountBps, productDiscountBps: level.productDiscountBps },
    }),
  );
}

export async function switchDiscount(id: string, off: boolean) {
  return clinicWrite(
    "clinic.manage",
    async (tx) => switchDiscountLevel(tx, id, off),
    (level) => ({ action: off ? "discount_level_off" : "discount_level_on", entityType: "discount_levels", entityId: level.id, after: { name: level.name } }),
  );
}

export async function voidClosedTicket(input: {
  ticketId: string; reason: string; refund: "original" | "credit"; returnSupplies?: boolean;
}) {
  return clinicWrite(
    "clinic.void",
    async (tx, session) => {
      await assertTickets(tx, session, input.ticketId);
      const [ticket] = await tx.select({ saleId: tickets.saleId }).from(tickets).where(eq(tickets.id, input.ticketId));
      if (ticket?.saleId) need(session, "sales.void");
      return voidTicket(tx, input, session.user.id);
    },
    (done) => ({
      action: "ticket_voided", entityType: "tickets", entityId: input.ticketId,
      after: { number: done.ticketNumber, reason: input.reason, refunded: done.refunded, to: input.refund },
    }),
  );
}

export async function editBalance(input: { clientId: string; delta: number; comment: string }) {
  return clinicWrite(
    "clinic.balance",
    async (tx, session) => {
      await assertKnown(tx, session, clients, [input.clientId], "client_not_found");
      return adjustBalance(tx, input, session.user.id);
    },
    (balance) => ({
      action: "balance_adjusted", entityType: "clients", entityId: input.clientId,
      after: { delta: input.delta, balance, comment: input.comment },
    }),
  );
}

/* -------------------------------------------------------------- gift cards */

const cardBalance = sql<string>`coalesce((select sum(e.delta) from clinic.gift_card_entries e where e.gift_card_id = "clinic"."gift_cards"."id"), 0)`;

export const GIFT_CARD_STATES = ["outstanding", "used", "expired", "off"] as const;
export type GiftCardState = (typeof GIFT_CARD_STATES)[number];

/** What a card is good for today. One switched off stays off whatever is on it. */
export function giftCardState(card: { disabledAt: Date | null; expiresOn: string | null; balance: number }, day = today()): GiftCardState {
  if (card.disabledAt) return "off";
  if (card.balance <= 0) return "used";
  return card.expiresOn != null && card.expiresOn < day ? "expired" : "outstanding";
}

export async function listGiftCards(query: string, state?: GiftCardState) {
  const { db, session } = await clinicRead("clinic.checkout");
  const code = query.replace(/[\s-]/gu, "").toUpperCase();
  const rows = await db
    .select({
      id: giftCards.id, code: giftCards.code, expiresOn: giftCards.expiresOn, comment: giftCards.comment,
      disabledAt: giftCards.disabledAt, createdAt: giftCards.createdAt, balance: cardBalance,
      ticketId: giftCards.ticketId,
      online: sql<boolean>`exists (select 1 from clinic.gift_card_orders o where o.gift_card_id = "clinic"."gift_cards"."id")`,
      lastUsed: sql<Date | null>`(select max(e.created_at) from clinic.gift_card_entries e where e.gift_card_id = "clinic"."gift_cards"."id" and e.delta < 0)`.mapWith(giftCards.createdAt),
      lastClient: sql<string | null>`(select trim(c.first_name || ' ' || c.last_name) from clinic.gift_card_entries e join clinic.tickets t on t.id = e.ticket_id join clinic.clients c on c.id = t.client_id where e.gift_card_id = "clinic"."gift_cards"."id" order by e.created_at desc limit 1)`,
    })
    .from(giftCards)
    .where(and(listedAt(giftCards, session.branch.id), code ? ilike(giftCards.code, `%${code.replace(/[\\%_]/gu, "\\$&")}%`) : undefined))
    .orderBy(desc(giftCards.createdAt))
    .limit(2000);
  const day = today();
  return rows
    .map((r) => ({ ...r, balance: Number(r.balance) }))
    .map((r) => ({ ...r, state: giftCardState(r, day) }))
    .filter((r) => !state || r.state === state)
    .slice(0, 200);
}

export async function lookUpGiftCard(codeInput: string, clinicId?: string) {
  const { db, session } = await clinicRead("clinic.checkout");
  const code = normaliseCardCode(codeInput);
  const [card] = await db.select().from(giftCards).where(and(sql`upper(${giftCards.code}) = ${code}`, listedAt(giftCards, clinicOf(session, clinicId).id)));
  if (!card || card.disabledAt) throw new ClinicError("gift_card_not_found");
  if (card.expiresOn && card.expiresOn < today()) throw new ClinicError("gift_card_expired");
  return { code: card.code, balance: await giftCardBalance(db, card.id) };
}

/** Registers a card that was sold before this system, with what is left on it. */
export async function registerGiftCard(input: { code: string; amount: number; expiresOn?: string | null; comment: string }) {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new ClinicError("invalid_amount");
  if (!input.comment.trim()) throw new ClinicError("reason_required");
  return clinicWrite(
    "clinic.balance",
    async (tx, session) => {
      const [card] = await tx
        .insert(giftCards)
        .values({
          branchId: session.branch.id, code: normaliseCardCode(input.code), expiresOn: input.expiresOn || null,
          comment: input.comment.trim(), createdBy: session.user.id,
        })
        .onConflictDoNothing()
        .returning();
      if (!card) throw new ClinicError("gift_card_code_taken");
      await tx.insert(giftCardEntries).values({
        giftCardId: card.id, delta: input.amount, comment: input.comment.trim(), createdBy: session.user.id,
      });
      return card;
    },
    (card) => ({ action: "gift_card_registered", entityType: "gift_cards", entityId: card.id, after: { amount: input.amount, comment: input.comment } }),
  );
}

/** Switches a lost card off, or back on. Its balance stays on the record. */
export async function setGiftCardDisabled(id: string, disabled: boolean) {
  return clinicWrite(
    "clinic.balance",
    async (tx, session) => {
      await assertKnown(tx, session, giftCards, [id], "gift_card_not_found");
      const [card] = await tx
        .update(giftCards)
        .set({ disabledAt: disabled ? new Date() : null })
        .where(eq(giftCards.id, id))
        .returning({ id: giftCards.id });
      if (!card) throw new ClinicError("gift_card_not_found");
      return card;
    },
    () => ({ action: disabled ? "gift_card_disabled" : "gift_card_enabled", entityType: "gift_cards", entityId: id }),
  );
}
