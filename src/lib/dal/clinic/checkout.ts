import "server-only";

import { and, asc, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import {
  batches,
  clients,
  giftCardEntries,
  giftCards,
  items,
  packages,
  tickets,
} from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import { today } from "@/lib/format/date";
import {
  adjustBalance,
  closeTicket,
  collectDeposit,
  giftCardBalance,
  normaliseCardCode,
  openTransaction,
  saveCheckoutLines,
  voidTicket,
  type ExtraLine,
  type PaymentInput,
  type ServiceEdit,
} from "@/lib/clinic/checkout";
import { ClinicError } from "@/lib/clinic/errors";
import { activeTax } from "@/lib/stock/sale";
import { clinicRead, clinicWrite, lineNames, need } from "./write";

/** Tickets waiting to be paid: today's appointments and anything left open. */
export async function openTickets() {
  const { db } = await clinicRead("clinic.checkout");
  return db
    .select({
      id: tickets.id,
      number: tickets.ticketNumber,
      status: tickets.status,
      startsAt: tickets.startsAt,
      createdAt: tickets.createdAt,
      clientName: sql<string | null>`trim(${clients.firstName} || ' ' || ${clients.lastName})`,
      lines: lineNames,
      amount: sql<string>`coalesce((select sum(l.qty * l.unit_price - l.discount) from clinic.ticket_lines l where l.ticket_id = "clinic"."tickets"."id"), 0)`,
    })
    .from(tickets)
    .leftJoin(clients, eq(clients.id, tickets.clientId))
    .where(
      and(
        sql`${tickets.status} in ('scheduled', 'checked_in')`,
        sql`coalesce(${tickets.startsAt}, ${tickets.createdAt}) < now() + interval '12 hours'`,
      ),
    )
    .orderBy(sql`${tickets.status} = 'checked_in' desc`, desc(sql`coalesce(${tickets.startsAt}, ${tickets.createdAt})`))
    .limit(60);
}

export async function closedTickets(limit = 30) {
  const { db } = await clinicRead("clinic.checkout");
  return db
    .select({
      id: tickets.id, number: tickets.ticketNumber, status: tickets.status, closedAt: tickets.closedAt, total: tickets.total,
      clientName: sql<string | null>`trim(${clients.firstName} || ' ' || ${clients.lastName})`,
    })
    .from(tickets)
    .leftJoin(clients, eq(clients.id, tickets.clientId))
    .where(sql`${tickets.closedAt} is not null`)
    .orderBy(desc(tickets.closedAt))
    .limit(limit);
}

/** How PPN is charged today, for saying so before the server works it out. */
export async function checkoutTaxMode() {
  const { db } = await clinicRead("clinic.checkout");
  return (await activeTax(db, today()))?.mode ?? null;
}

export async function startTransaction(clientId: string | null) {
  return clinicWrite(
    "clinic.checkout",
    (tx, session) => openTransaction(tx, { clientId }, session.user.id),
    (ticket) => ({ action: "ticket_opened", entityType: "tickets", entityId: ticket.id, after: { number: ticket.ticketNumber } }),
  );
}

/** Pharmacy items and packages for the checkout's search box, with what is sellable. */
export async function searchSellable(query: string) {
  const { session, db } = await clinicRead("clinic.checkout");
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
            stock: sql<number>`coalesce((select sum(b.qty_remaining) from ${batches} b where b.item_id = ${items}.id and b.status = 'active' and b.expiry_date >= ${today()}), 0)::int`,
          })
          .from(items)
          .where(
            and(
              eq(items.status, "active"),
              or(ilike(items.genericName, like), ilike(items.brandName, like), ilike(items.code, like)),
            ),
          )
          .orderBy(asc(items.genericName))
          .limit(12)
      : Promise.resolve([]),
    db
      .select({ id: packages.id, name: packages.name, price: packages.price })
      .from(packages)
      .where(and(isNull(packages.archivedAt), ilike(packages.name, like)))
      .orderBy(asc(packages.name))
      .limit(8),
  ]);
  return { products, packages: packs };
}

export async function saveLines(input: {
  ticketId: string; clientId?: string | null; services: ServiceEdit[]; extras: ExtraLine[];
}) {
  return clinicWrite(
    "clinic.checkout",
    (tx, session) => {
      // A pharmacy item sold here is a pharmacy sale, and takes the same right.
      if (input.extras.some((e) => e.kind === "product")) need(session, "sales.create");
      return saveCheckoutLines(tx, input, {
        id: session.user.id, mayPrice: can(session.grant, "clinic.price"),
      });
    },
    (totals) => ({ action: "ticket_lines_saved", entityType: "tickets", entityId: input.ticketId, after: { total: totals.total } }),
  );
}

export async function takeDeposit(input: { ticketId: string; payment: PaymentInput }) {
  return clinicWrite(
    "clinic.checkout",
    (tx, session) => collectDeposit(tx, input, session.user.id),
    () => ({
      action: "deposit_taken", entityType: "tickets", entityId: input.ticketId,
      after: { amount: input.payment.amount, tender: input.payment.tender },
    }),
  );
}

export async function closeAndPay(input: Parameters<typeof closeTicket>[1]) {
  return clinicWrite(
    "clinic.checkout",
    (tx, session) => closeTicket(tx, input, { id: session.user.id, isPharmacist: session.user.isPharmacist }),
    (done) => ({
      action: "ticket_closed", entityType: "tickets", entityId: done.ticketId,
      after: { number: done.ticketNumber, total: done.total, saleId: done.saleId },
    }),
  );
}

export async function voidClosedTicket(input: {
  ticketId: string; reason: string; refund: "original" | "credit"; returnSupplies?: boolean;
}) {
  return clinicWrite(
    "clinic.void",
    async (tx, session) => {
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
    (tx, session) => adjustBalance(tx, input, session.user.id),
    (balance) => ({
      action: "balance_adjusted", entityType: "clients", entityId: input.clientId,
      after: { delta: input.delta, balance, comment: input.comment },
    }),
  );
}

/* -------------------------------------------------------------- gift cards */

const cardBalance = sql<string>`coalesce((select sum(e.delta) from clinic.gift_card_entries e where e.gift_card_id = "clinic"."gift_cards"."id"), 0)`;

export async function listGiftCards(query: string) {
  const { db } = await clinicRead("clinic.checkout");
  const code = query.replace(/[\s-]/gu, "").toUpperCase();
  const rows = await db
    .select({
      id: giftCards.id, code: giftCards.code, expiresOn: giftCards.expiresOn, comment: giftCards.comment,
      disabledAt: giftCards.disabledAt, createdAt: giftCards.createdAt, balance: cardBalance,
      ticketId: giftCards.ticketId,
    })
    .from(giftCards)
    .where(code ? ilike(giftCards.code, `%${code.replace(/[\\%_]/gu, "\\$&")}%`) : undefined)
    .orderBy(desc(giftCards.createdAt))
    .limit(100);
  return rows.map((r) => ({ ...r, balance: Number(r.balance) }));
}

export async function lookUpGiftCard(codeInput: string) {
  const { db } = await clinicRead("clinic.checkout");
  const code = normaliseCardCode(codeInput);
  const [card] = await db.select().from(giftCards).where(sql`upper(${giftCards.code}) = ${code}`);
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
          code: normaliseCardCode(input.code), expiresOn: input.expiresOn || null,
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
    async (tx) => {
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
