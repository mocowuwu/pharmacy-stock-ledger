import { and, asc, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  balanceEntries,
  batches,
  clientPackageItems,
  clientPackages,
  clients,
  clinicEmployees,
  giftCardEntries,
  giftCards,
  items,
  packageItems,
  packages,
  packageUses,
  serviceConsumables,
  services,
  stockMovements,
  ticketLines,
  ticketPayments,
  ticketTips,
  tickets,
} from "@/db/schema";
import { today } from "@/lib/format/date";
import { allocateFefo } from "@/lib/stock/fefo";
import { applyMovement } from "@/lib/stock/ledger";
import { activeTax, commitSale, reverseSale } from "@/lib/stock/sale";
import { lockOpenTicket, nextTicketNumber, paidSoFar, writeLog } from "./book";
import { ClinicError } from "./errors";
import { REAL_TENDERS, type Tender } from "./enums";
import { ticketTotals, type TicketTotals } from "./totals";

/**
 * Checkout: what turns an appointment into a closed, paid ticket, and back.
 *
 * One transaction per close and per void, so there is never a payment without
 * its ticket, a package without its bill, or stock that left for a bill that
 * was not. After closing, nothing on the ticket is edited: void and recreate.
 */

/** Movements for supplies point back at the ticket with this. */
export const TICKET_REF = "clinic_tickets";

export type CheckoutActor = { id: string; isPharmacist?: boolean; mayPrice?: boolean };

/** Lines the checkout screen owns; the services are the book's. */
export type ExtraLine =
  | { kind: "product"; itemId: string; qty: number; unitPrice?: number | null; discount?: number }
  | { kind: "package"; packageId: string; qty: number; unitPrice?: number | null; discount?: number }
  | { kind: "gift_card"; code: string; amount: number; expiresOn?: string | null }
  | { kind: "credit"; amount: number }
  | {
      kind: "service";
      serviceId: string;
      employeeId: string;
      qty: number;
      unitPrice?: number | null;
      discount?: number;
      redeemsItemId?: string | null;
    };

/** What checkout may change on a service already on the ticket. */
export type ServiceEdit = {
  lineId: string;
  qty: number;
  unitPrice?: number | null;
  discount?: number;
  employeeId: string;
  redeemsItemId?: string | null;
  remove?: boolean;
};

export type PaymentInput = {
  tender: Tender;
  amount: number;
  giftCardCode?: string | null;
  comment?: string | null;
};

const isReal = (tender: Tender) => (REAL_TENDERS as readonly string[]).includes(tender);
const wholePositive = (n: number) => Number.isInteger(n) && n > 0;

/** A sale with no appointment: a product at the desk, a gift card, a package. */
export async function openTransaction(
  tx: Database,
  input: { clientId: string | null },
  actorId: string,
) {
  const ticketNumber = await nextTicketNumber(tx, today());
  const [ticket] = await tx
    .insert(tickets)
    .values({ ticketNumber, clientId: input.clientId, createdBy: actorId, status: "scheduled" })
    .returning();
  await writeLog(tx, ticket.id, actorId, "opened");
  return ticket;
}

/* ------------------------------------------------------------------- lines */

/**
 * Saves the first step of checkout: prices, discounts, and what was added.
 *
 * A price or a discount needs `mayPrice`; without it the catalogue decides.
 * The extra lines are replaced as a set, which is what makes removing one on
 * screen and saving mean what it looks like.
 */
export async function saveCheckoutLines(
  tx: Database,
  input: { ticketId: string; clientId?: string | null; services: ServiceEdit[]; extras: ExtraLine[] },
  actor: CheckoutActor,
) {
  const ticket = await lockOpenTicket(tx, input.ticketId);
  const clientId = input.clientId === undefined ? ticket.clientId : input.clientId;
  if (clientId !== ticket.clientId) {
    // A deposit was paid by, and belongs to, the client it was taken from.
    if ((await paidSoFar(tx, ticket.id)) !== 0) throw new ClinicError("client_has_deposit");
    await tx.update(tickets).set({ clientId }).where(eq(tickets.id, ticket.id));
  }

  const price = (given: number | null | undefined, listed: number) => {
    if (given == null || given === listed) return listed;
    if (!actor.mayPrice) throw new ClinicError("price_not_allowed");
    if (!Number.isInteger(given) || given < 0) throw new ClinicError("invalid_price");
    return given;
  };
  const discount = (given: number | undefined, before: number, gross: number) => {
    const value = given ?? before;
    if (value === before) return Math.min(value, gross);
    if (!actor.mayPrice) throw new ClinicError("price_not_allowed");
    if (!Number.isInteger(value) || value < 0 || value > gross) throw new ClinicError("invalid_discount");
    return value;
  };

  const existing = await tx.select().from(ticketLines).where(eq(ticketLines.ticketId, ticket.id));
  for (const edit of input.services) {
    const line = existing.find((l) => l.id === edit.lineId && l.kind === "service");
    if (!line) throw new ClinicError("ticket_changed");
    if (edit.remove) {
      await tx.delete(ticketLines).where(eq(ticketLines.id, line.id));
      continue;
    }
    if (!wholePositive(edit.qty)) throw new ClinicError("invalid_quantity");
    const redeems = edit.redeemsItemId ?? null;
    let listed = line.unitPrice;
    if (line.redeemsItemId && !redeems) {
      // No longer paid by the package, so it costs what the service costs.
      const [service] = await tx.select().from(services).where(eq(services.id, line.serviceId!));
      listed = service.price;
    }
    const unitPrice = redeems ? 0 : price(edit.unitPrice, listed);
    await tx
      .update(ticketLines)
      .set({
        qty: edit.qty,
        unitPrice,
        discount: redeems ? 0 : discount(edit.discount, line.discount, edit.qty * unitPrice),
        employeeId: edit.employeeId,
        redeemsItemId: redeems,
      })
      .where(eq(ticketLines.id, line.id));
  }

  // Everything checkout itself added: the other kinds, and services with no
  // time on the book.
  const own = existing.filter(
    (l) => l.kind !== "service" || (!l.startsAt && !input.services.some((s) => s.lineId === l.id)),
  );
  if (own.length > 0) {
    await tx.delete(ticketLines).where(inArray(ticketLines.id, own.map((l) => l.id)));
  }

  let order = 100;
  for (const extra of input.extras) {
    const values = await extraLine(tx, extra, own, price, discount);
    await tx.insert(ticketLines).values({ ticketId: ticket.id, sortOrder: order, ...values });
    order += 1;
  }

  // Taking the last scheduled service off leaves nothing on the book.
  const [span] = await tx
    .select({
      start: sql<Date | null>`min(${ticketLines.startsAt})`.mapWith(ticketLines.startsAt),
      end: sql<Date | null>`max(${ticketLines.endsAt})`.mapWith(ticketLines.endsAt),
    })
    .from(ticketLines)
    .where(eq(ticketLines.ticketId, ticket.id));
  await tx
    .update(tickets)
    .set({ startsAt: span?.start ?? null, endsAt: span?.end ?? null, updatedAt: new Date() })
    .where(eq(tickets.id, ticket.id));
  await writeLog(tx, ticket.id, actor.id, "lines_saved", {
    lines: input.services.filter((s) => !s.remove).length + input.extras.length,
  });
  return readTotals(tx, ticket.id);
}

type OwnLine = typeof ticketLines.$inferSelect;

async function extraLine(
  tx: Database,
  extra: ExtraLine,
  before: readonly OwnLine[],
  price: (given: number | null | undefined, listed: number) => number,
  discount: (given: number | undefined, before: number, gross: number) => number,
) {
  if (extra.kind === "gift_card" || extra.kind === "credit") {
    if (!wholePositive(extra.amount)) throw new ClinicError("invalid_amount");
    if (extra.kind === "credit") {
      return { kind: "credit" as const, name: "credit", unitPrice: extra.amount };
    }
    const code = normaliseCardCode(extra.code);
    const [taken] = await tx
      .select({ id: giftCards.id })
      .from(giftCards)
      .where(sql`upper(${giftCards.code}) = ${code}`);
    if (taken) throw new ClinicError("gift_card_code_taken");
    return {
      kind: "gift_card" as const,
      name: code,
      unitPrice: extra.amount,
      giftCardCode: code,
      giftCardExpiresOn: extra.expiresOn || null,
    };
  }

  if (!wholePositive(extra.qty)) throw new ClinicError("invalid_quantity");

  if (extra.kind === "product") {
    const [item] = await tx.select().from(items).where(eq(items.id, extra.itemId));
    if (!item || item.status !== "active") throw new ClinicError("item_not_found");
    const was = before.find((l) => l.itemId === item.id);
    const unitPrice = price(extra.unitPrice, was?.unitPrice ?? item.defaultPrice);
    return {
      kind: "product" as const,
      name: `${item.genericName}${item.strength ? ` ${item.strength}` : ""}`,
      itemId: item.id,
      qty: extra.qty,
      unitPrice,
      discount: discount(extra.discount, was?.discount ?? 0, extra.qty * unitPrice),
      taxable: !item.isTaxExempt,
    };
  }

  if (extra.kind === "package") {
    const [pack] = await tx.select().from(packages).where(eq(packages.id, extra.packageId));
    if (!pack || pack.archivedAt) throw new ClinicError("package_not_found");
    const was = before.find((l) => l.packageId === pack.id);
    const unitPrice = price(extra.unitPrice, was?.unitPrice ?? pack.price);
    return {
      kind: "package" as const,
      name: pack.name,
      packageId: pack.id,
      qty: extra.qty,
      unitPrice,
      discount: discount(extra.discount, was?.discount ?? 0, extra.qty * unitPrice),
      taxable: pack.taxable,
    };
  }

  const [service] = await tx.select().from(services).where(eq(services.id, extra.serviceId));
  if (!service || service.archivedAt) throw new ClinicError("service_not_found");
  const was = before.find((l) => l.serviceId === service.id && !l.redeemsItemId);
  const unitPrice = extra.redeemsItemId ? 0 : price(extra.unitPrice, was?.unitPrice ?? service.price);
  return {
    kind: "service" as const,
    name: service.name,
    serviceId: service.id,
    employeeId: extra.employeeId,
    qty: extra.qty,
    unitPrice,
    discount: extra.redeemsItemId ? 0 : discount(extra.discount, was?.discount ?? 0, extra.qty * unitPrice),
    taxable: service.taxable,
    redeemsItemId: extra.redeemsItemId ?? null,
  };
}

/** The ticket's totals at today's tax, computed from what is stored. */
export async function readTotals(
  tx: Database,
  ticketId: string,
): Promise<TicketTotals & { paid: number; due: number }> {
  const [lines, tax, paid] = [
    await tx.select().from(ticketLines).where(eq(ticketLines.ticketId, ticketId)),
    await activeTax(tx, today()),
    await paidSoFar(tx, ticketId),
  ];
  const totals = ticketTotals(lines, tax ? { mode: tax.mode, rateBps: tax.rate.rateBps } : null);
  return { ...totals, paid, due: totals.total - paid };
}

/* ---------------------------------------------------------------- balances */

/** Locks a client's row, so two checkouts cannot both spend the same credit. */
async function lockClient(tx: Database, clientId: string) {
  const [client] = await tx.select().from(clients).where(eq(clients.id, clientId)).for("update").limit(1);
  if (!client) throw new ClinicError("client_not_found");
  return client;
}

/** Positive is credit, negative is owed. */
export async function clientBalance(tx: Database, clientId: string): Promise<number> {
  const [row] = await tx
    .select({ sum: sql<string>`coalesce(sum(${balanceEntries.delta}), 0)` })
    .from(balanceEntries)
    .where(eq(balanceEntries.clientId, clientId));
  return Number(row?.sum ?? 0);
}

/** A correction with no sale behind it. Always says why. */
export async function adjustBalance(
  tx: Database,
  input: { clientId: string; delta: number; comment: string },
  actorId: string,
) {
  if (!Number.isInteger(input.delta) || input.delta === 0) throw new ClinicError("invalid_amount");
  if (!input.comment.trim()) throw new ClinicError("reason_required");
  await lockClient(tx, input.clientId);
  await tx.insert(balanceEntries).values({
    clientId: input.clientId,
    delta: input.delta,
    kind: "manual",
    comment: input.comment.trim(),
    createdBy: actorId,
  });
  return clientBalance(tx, input.clientId);
}

export function normaliseCardCode(input: string): string {
  const code = input.replace(/[\s-]/gu, "").toUpperCase();
  if (!/^[A-Z0-9]{4,20}$/u.test(code)) throw new ClinicError("invalid_card_code");
  return code;
}

export async function giftCardBalance(tx: Database, cardId: string): Promise<number> {
  const [row] = await tx
    .select({ sum: sql<string>`coalesce(sum(${giftCardEntries.delta}), 0)` })
    .from(giftCardEntries)
    .where(eq(giftCardEntries.giftCardId, cardId));
  return Number(row?.sum ?? 0);
}

/** Finds a card that may be spent, locked for the rest of the transaction. */
async function lockSpendableCard(tx: Database, codeInput: string, amount: number) {
  const code = normaliseCardCode(codeInput);
  const [card] = await tx
    .select()
    .from(giftCards)
    .where(sql`upper(${giftCards.code}) = ${code}`)
    .for("update")
    .limit(1);
  if (!card || card.disabledAt) throw new ClinicError("gift_card_not_found");
  if (card.expiresOn && card.expiresOn < today()) throw new ClinicError("gift_card_expired");
  const balance = await giftCardBalance(tx, card.id);
  if (balance < amount) throw new ClinicError("gift_card_short", { balance });
  return card;
}

/**
 * Locks package lines before their uses are counted, in id order so two
 * checkouts cannot wait on each other. A statement of its own: Postgres takes
 * no schema name in `FOR UPDATE OF`, and drizzle writes one.
 */
async function lockSessions(tx: Database, itemIds: readonly string[]) {
  if (itemIds.length === 0) return;
  await tx
    .select({ id: clientPackageItems.id })
    .from(clientPackageItems)
    .where(inArray(clientPackageItems.id, [...itemIds]))
    .orderBy(asc(clientPackageItems.id))
    .for("update");
}

/** Sessions left on one line of a client's package. */
export async function sessionsLeft(tx: Database, itemId: string): Promise<number> {
  const [row] = await tx
    .select({
      left: sql<number>`(${clientPackageItems.qty} - coalesce((
        select sum(u.qty) from clinic.package_uses u where u.item_id = "clinic"."client_package_items"."id"
      ), 0))::int`,
    })
    .from(clientPackageItems)
    .where(eq(clientPackageItems.id, itemId));
  return row?.left ?? 0;
}

/* ---------------------------------------------------------------- payments */

/** Takes one payment, moving whatever it draws on. */
async function takePayment(
  tx: Database,
  input: {
    ticketId: string;
    clientId: string | null;
    kind: "payment" | "deposit";
    payment: PaymentInput;
  },
  actorId: string,
) {
  const { payment } = input;
  if (!wholePositive(payment.amount)) throw new ClinicError("invalid_amount");
  let giftCardId: string | null = null;

  if (payment.tender === "gift_card") {
    const card = await lockSpendableCard(tx, payment.giftCardCode ?? "", payment.amount);
    giftCardId = card.id;
    await tx.insert(giftCardEntries).values({
      giftCardId: card.id,
      delta: -payment.amount,
      ticketId: input.ticketId,
      createdBy: actorId,
    });
  }
  if (payment.tender === "client_credit" || payment.tender === "pay_later") {
    if (!input.clientId) throw new ClinicError("client_required");
    await lockClient(tx, input.clientId);
    if (payment.tender === "client_credit" && (await clientBalance(tx, input.clientId)) < payment.amount) {
      throw new ClinicError("credit_short");
    }
    await tx.insert(balanceEntries).values({
      clientId: input.clientId,
      delta: -payment.amount,
      kind: payment.tender === "pay_later" ? "pay_later" : "redeemed",
      ticketId: input.ticketId,
      createdBy: actorId,
    });
  }
  await tx.insert(ticketPayments).values({
    ticketId: input.ticketId,
    kind: input.kind,
    tender: payment.tender,
    amount: payment.amount,
    giftCardId,
    comment: payment.comment?.trim() || null,
    createdBy: actorId,
  });
}

/** Money taken when booking. It counts toward the bill when the ticket closes. */
export async function collectDeposit(
  tx: Database,
  input: { ticketId: string; payment: PaymentInput },
  actorId: string,
) {
  const ticket = await lockOpenTicket(tx, input.ticketId);
  if (input.payment.tender === "pay_later") throw new ClinicError("deposit_needs_payment");
  await takePayment(
    tx,
    { ticketId: ticket.id, clientId: ticket.clientId, kind: "deposit", payment: input.payment },
    actorId,
  );
  await writeLog(tx, ticket.id, actorId, "deposit", {
    amount: input.payment.amount,
    tender: input.payment.tender,
  });
}

export type RefundMode = "original" | "credit" | "keep";

/**
 * Gives back everything paid on a ticket.
 *
 * Money from outside goes back the way it came, or onto the client's credit.
 * A gift card is always refilled and used credit always restored: neither was
 * ever cash, and handing back cash for one would turn it into some.
 */
async function refundPayments(
  tx: Database,
  ticket: { id: string; clientId: string | null },
  mode: "original" | "credit",
  comment: string | null,
  actorId: string,
) {
  const paid = await tx.select().from(ticketPayments).where(eq(ticketPayments.ticketId, ticket.id));
  const net = new Map<string, { tender: Tender; giftCardId: string | null; amount: number }>();
  for (const p of paid) {
    const key = `${p.tender}|${p.giftCardId ?? ""}`;
    const entry = net.get(key) ?? { tender: p.tender, giftCardId: p.giftCardId, amount: 0 };
    entry.amount += p.amount;
    net.set(key, entry);
  }

  // A deposit larger than the bill became credit at closing, which shows here
  // as credit given out. The client has that part already, so it comes off what
  // goes back.
  let alreadyCredited = [...net.values()].reduce((sum, n) => sum + Math.max(0, -n.amount), 0);

  let refunded = 0;
  for (const { tender, giftCardId, amount: paidBy } of net.values()) {
    if (paidBy <= 0) continue;
    const held = Math.min(alreadyCredited, paidBy);
    alreadyCredited -= held;
    const amount = paidBy - held;
    if (amount === 0) continue;
    refunded += amount;
    const toCredit = isReal(tender) && mode === "credit";
    if (giftCardId) {
      await tx.insert(giftCardEntries).values({ giftCardId, delta: amount, ticketId: ticket.id, createdBy: actorId });
    }
    if (toCredit || tender === "client_credit" || tender === "pay_later") {
      if (!ticket.clientId) throw new ClinicError("client_required");
      await tx.insert(balanceEntries).values({
        clientId: ticket.clientId,
        delta: amount,
        kind: toCredit ? "refund" : "void",
        ticketId: ticket.id,
        comment,
        createdBy: actorId,
      });
    }
    await tx.insert(ticketPayments).values({
      ticketId: ticket.id,
      kind: "refund",
      // To credit, the outside money stays in the drawer: the refund is
      // recorded against the credit it became, not the cash it was.
      tender: toCredit ? "client_credit" : tender,
      amount: -amount,
      giftCardId,
      comment,
      createdBy: actorId,
    });
  }
  return refunded;
}

/* ----------------------------------------------------------------- closing */

/** The till's payment method nearest to how the ticket was mostly paid. */
function saleMethod(payments: readonly PaymentInput[]) {
  const main = [...payments].filter((p) => isReal(p.tender)).sort((a, b) => b.amount - a.amount)[0];
  const till = ["tunai", "kartu_debit", "kartu_kredit", "qris", "transfer"] as const;
  return till.find((m) => m === main?.tender) ?? ("lainnya" as const);
}

/** Uses up what the services on a ticket consume, first expired first out. */
async function takeConsumables(
  tx: Database,
  ticket: { id: string },
  lines: readonly OwnLine[],
  allowShort: boolean,
  actorId: string,
): Promise<string[]> {
  const sessions = new Map<string, number>();
  for (const line of lines) {
    if (line.serviceId) sessions.set(line.serviceId, (sessions.get(line.serviceId) ?? 0) + line.qty);
  }
  if (sessions.size === 0) return [];
  const recipe = await tx
    .select({
      serviceId: serviceConsumables.serviceId,
      itemId: serviceConsumables.itemId,
      qty: serviceConsumables.qty,
      name: items.genericName,
    })
    .from(serviceConsumables)
    .innerJoin(items, eq(items.id, serviceConsumables.itemId))
    .where(inArray(serviceConsumables.serviceId, [...sessions.keys()]))
    .orderBy(asc(serviceConsumables.itemId));

  const needed = new Map<string, { name: string; qty: number }>();
  for (const r of recipe) {
    const entry = needed.get(r.itemId) ?? { name: r.name, qty: 0 };
    entry.qty += r.qty * (sessions.get(r.serviceId) ?? 0);
    needed.set(r.itemId, entry);
  }

  const short: string[] = [];
  for (const [itemId, need] of needed) {
    const available = await tx
      .select({
        id: batches.id,
        lotNumber: batches.lotNumber,
        expiryDate: batches.expiryDate,
        qtyRemaining: batches.qtyRemaining,
        unitCost: batches.unitCost,
        status: batches.status,
      })
      .from(batches)
      .where(and(eq(batches.itemId, itemId), eq(batches.status, "active")))
      .for("update");
    const { allocations, shortfall } = allocateFefo(available, need.qty);
    if (shortfall > 0) short.push(`${need.name} (${shortfall})`);
    for (const a of allocations) {
      await applyMovement(tx, {
        batchId: a.batchId,
        type: "treatment",
        qtyDelta: -a.qty,
        performedBy: actorId,
        refType: TICKET_REF,
        refId: ticket.id,
      });
    }
  }
  if (short.length > 0 && !allowShort) {
    throw new ClinicError("consumables_short", { items: short.join(", ") });
  }
  return short;
}

/**
 * Closes a ticket: takes the money, hands over what was sold, and uses up the
 * supplies.
 *
 * The payments must come to exactly what is owed, tips held by the clinic
 * included; change is the counter's business, not a payment. Locks are taken in
 * one order -- ticket, client and cards, packages, supplies, then the pharmacy
 * sale, whose number is the last lock of all.
 */
export async function closeTicket(
  tx: Database,
  input: {
    ticketId: string;
    payments: PaymentInput[];
    tips?: Array<{ employeeId: string; amount: number; kind: "direct" | "withheld" }>;
    /** The shelf is short on paper but the treatment was done: close, and log it. */
    allowShortConsumables?: boolean;
  },
  actor: CheckoutActor,
) {
  const ticket = await lockOpenTicket(tx, input.ticketId);
  const lines = await tx
    .select()
    .from(ticketLines)
    .where(eq(ticketLines.ticketId, ticket.id))
    .orderBy(asc(ticketLines.sortOrder));
  if (lines.length === 0) throw new ClinicError("ticket_empty");

  const needsClient = lines.some((l) => l.kind === "package" || l.kind === "credit" || l.redeemsItemId);
  if (needsClient && !ticket.clientId) throw new ClinicError("client_required");

  const tips = (input.tips ?? []).filter((t) => t.amount !== 0);
  if (tips.some((t) => !wholePositive(t.amount))) throw new ClinicError("invalid_amount");
  const heldTips = tips.filter((t) => t.kind === "withheld").reduce((sum, t) => sum + t.amount, 0);

  const day = today();
  const tax = await activeTax(tx, day);
  const totals = ticketTotals(lines, tax ? { mode: tax.mode, rateBps: tax.rate.rateBps } : null);
  const paid = await paidSoFar(tx, ticket.id);
  const due = totals.total + heldTips - paid;
  const offered = input.payments.reduce((sum, p) => sum + p.amount, 0);
  if (offered !== Math.max(due, 0)) throw new ClinicError("payment_mismatch", { due: Math.max(due, 0) });

  for (const payment of input.payments) {
    await takePayment(tx, { ticketId: ticket.id, clientId: ticket.clientId, kind: "payment", payment }, actor.id);
  }
  // A deposit larger than the bill becomes the client's credit, not a gift.
  if (due < 0) {
    if (!ticket.clientId) throw new ClinicError("client_required");
    await lockClient(tx, ticket.clientId);
    await tx.insert(balanceEntries).values({
      clientId: ticket.clientId, delta: -due, kind: "refund", ticketId: ticket.id, createdBy: actor.id,
    });
    await tx.insert(ticketPayments).values({
      ticketId: ticket.id, kind: "refund", tender: "client_credit", amount: due, createdBy: actor.id,
    });
  }

  const redeemed = lines.filter((l) => l.redeemsItemId);
  await lockSessions(tx, redeemed.map((l) => l.redeemsItemId!));
  for (const line of redeemed) {
    const [owned] = await tx
      .select({ id: clientPackageItems.id, serviceId: clientPackageItems.serviceId })
      .from(clientPackageItems)
      .innerJoin(clientPackages, eq(clientPackages.id, clientPackageItems.clientPackageId))
      .where(
        and(
          eq(clientPackageItems.id, line.redeemsItemId!),
          eq(clientPackages.clientId, ticket.clientId!),
          isNull(clientPackages.voidedAt),
        ),
      )
      .limit(1);
    if (!owned || owned.serviceId !== line.serviceId) throw new ClinicError("package_not_theirs");
    if ((await sessionsLeft(tx, owned.id)) < line.qty) {
      throw new ClinicError("package_used_up", { service: line.name });
    }
    await tx
      .insert(packageUses)
      .values({ itemId: owned.id, ticketId: ticket.id, qty: line.qty, createdBy: actor.id });
  }

  for (const line of lines) {
    if (line.kind === "credit") {
      await tx.insert(balanceEntries).values({
        clientId: ticket.clientId!, delta: line.qty * line.unitPrice, kind: "credit_sold", ticketId: ticket.id, createdBy: actor.id,
      });
    }
    if (line.kind === "gift_card") {
      const [card] = await tx
        .insert(giftCards)
        .values({
          code: line.giftCardCode!, expiresOn: line.giftCardExpiresOn, ticketId: ticket.id, createdBy: actor.id,
        })
        .onConflictDoNothing()
        .returning({ id: giftCards.id });
      if (!card) throw new ClinicError("gift_card_code_taken");
      await tx
        .insert(giftCardEntries)
        .values({ giftCardId: card.id, delta: line.unitPrice, ticketId: ticket.id, createdBy: actor.id });
    }
    if (line.kind === "package") {
      const contents = await tx
        .select({ serviceId: packageItems.serviceId, qty: packageItems.qty, name: services.name })
        .from(packageItems)
        .innerJoin(services, eq(services.id, packageItems.serviceId))
        .where(eq(packageItems.packageId, line.packageId!));
      if (contents.length === 0) throw new ClinicError("package_not_found");
      const each = Math.floor((line.qty * line.unitPrice - line.discount) / line.qty);
      for (let i = 0; i < line.qty; i += 1) {
        const [bought] = await tx
          .insert(clientPackages)
          .values({
            clientId: ticket.clientId!, packageId: line.packageId!, ticketId: ticket.id, name: line.name, price: each,
          })
          .returning({ id: clientPackages.id });
        await tx.insert(clientPackageItems).values(
          contents.map((c) => ({
            clientPackageId: bought.id, serviceId: c.serviceId, serviceName: c.name, qty: c.qty,
          })),
        );
      }
    }
  }

  if (tips.length > 0) {
    const people = await tx
      .select({ id: clinicEmployees.userId })
      .from(clinicEmployees)
      .where(inArray(clinicEmployees.userId, tips.map((t) => t.employeeId)));
    if (new Set(tips.map((t) => t.employeeId)).size !== people.length) {
      throw new ClinicError("employee_not_found");
    }
    await tx.insert(ticketTips).values(tips.map((t) => ({ ...t, ticketId: ticket.id })));
  }

  const short = await takeConsumables(tx, ticket, lines, input.allowShortConsumables ?? false, actor.id);

  // Products are a pharmacy sale: same number series, same first-expired rule,
  // same reports. Last, because its number is the last lock to take.
  const retail = lines.filter((l) => l.kind === "product");
  let saleId: string | null = null;
  if (retail.length > 0) {
    const sale = await commitSale(tx, {
      actorId: actor.id,
      actorIsPharmacist: actor.isPharmacist,
      lines: retail.map((l) => ({ itemId: l.itemId!, qty: l.qty, unitPrice: l.unitPrice })),
      discount: retail.reduce((sum, l) => sum + l.discount, 0),
      paymentMethod: saleMethod(input.payments),
      notes: ticket.ticketNumber,
    });
    // Both sides use `saleTotals`; if they ever part ways, nobody is charged.
    if (sale.total !== totals.products) throw new ClinicError("payment_mismatch", { due });
    saleId = sale.saleId;
  }

  await tx
    .update(tickets)
    .set({
      status: "closed",
      servicesTotal: totals.services,
      productsTotal: totals.products,
      discount: totals.discount,
      taxAmount: totals.tax,
      servicesTax: totals.servicesTax,
      taxMode: tax?.mode ?? null,
      taxRateBps: tax?.rate.rateBps ?? null,
      total: totals.total,
      saleId,
      closedAt: new Date(),
      closedBy: actor.id,
      updatedAt: new Date(),
    })
    .where(eq(tickets.id, ticket.id));
  await writeLog(tx, ticket.id, actor.id, "closed", { total: totals.total });
  if (short.length > 0) {
    await writeLog(tx, ticket.id, actor.id, "consumables_short", { items: short.join(", ") });
  }
  return { ticketId: ticket.id, ticketNumber: ticket.ticketNumber, total: totals.total, saleId };
}

/* ------------------------------------------------------- ending and voiding */

/** Cancels an open appointment, or marks the client as not having come. */
export async function endAppointment(
  tx: Database,
  input: { ticketId: string; as: "cancelled" | "no_show"; reason?: string | null; refund: RefundMode },
  actorId: string,
) {
  const ticket = await lockOpenTicket(tx, input.ticketId);
  const reason = input.reason?.trim() || null;
  if ((await paidSoFar(tx, ticket.id)) > 0 && input.refund !== "keep") {
    const amount = await refundPayments(tx, ticket, input.refund, reason, actorId);
    await writeLog(tx, ticket.id, actorId, "refunded", { amount, to: input.refund });
  }
  await tx
    .update(tickets)
    .set({ status: input.as, endedAt: new Date(), endedBy: actorId, endReason: reason, updatedAt: new Date() })
    .where(eq(tickets.id, ticket.id));
  await writeLog(tx, ticket.id, actorId, input.as, { reason });
  return ticket;
}

/**
 * Voids a closed ticket: the money goes back and so does everything it did.
 *
 * Refused when what it sold has been used since -- a session of the package, a
 * rupiah of the gift card -- because undoing the sale would leave that use
 * paid for by nobody. Supplies go back on the shelf only when told the
 * treatment never happened; an opened vial does not become stock again.
 */
export async function voidTicket(
  tx: Database,
  input: { ticketId: string; reason: string; refund: "original" | "credit"; returnSupplies?: boolean },
  actorId: string,
) {
  const reason = input.reason.trim();
  if (!reason) throw new ClinicError("reason_required");
  const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, input.ticketId)).for("update").limit(1);
  if (!ticket) throw new ClinicError("ticket_not_found");
  if (ticket.status !== "closed") throw new ClinicError("ticket_not_closed");
  if (ticket.clientId) await lockClient(tx, ticket.clientId);

  const sold = await tx.select().from(giftCards).where(eq(giftCards.ticketId, ticket.id)).for("update");
  for (const card of sold) {
    const [spent] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(giftCardEntries)
      .where(and(eq(giftCardEntries.giftCardId, card.id), lt(giftCardEntries.delta, 0)));
    if (spent.n > 0) throw new ClinicError("gift_card_used", { code: card.code });
    const balance = await giftCardBalance(tx, card.id);
    if (balance !== 0) {
      await tx.insert(giftCardEntries).values({
        giftCardId: card.id, delta: -balance, ticketId: ticket.id, comment: reason, createdBy: actorId,
      });
    }
    await tx.update(giftCards).set({ disabledAt: new Date() }).where(eq(giftCards.id, card.id));
  }

  const bought = await tx
    .select({ id: clientPackageItems.id })
    .from(clientPackageItems)
    .innerJoin(clientPackages, eq(clientPackages.id, clientPackageItems.clientPackageId))
    .where(eq(clientPackages.ticketId, ticket.id));
  if (bought.length > 0) {
    await lockSessions(tx, bought.map((b) => b.id));
    const [used] = await tx
      .select({ n: sql<number>`coalesce(sum(${packageUses.qty}), 0)::int` })
      .from(packageUses)
      .where(inArray(packageUses.itemId, bought.map((b) => b.id)));
    if (used.n > 0) throw new ClinicError("package_used");
    await tx.update(clientPackages).set({ voidedAt: new Date() }).where(eq(clientPackages.ticketId, ticket.id));
  }

  // Sessions it used go back to the client.
  const uses = await tx.select().from(packageUses).where(eq(packageUses.ticketId, ticket.id));
  if (uses.length > 0) {
    await tx.insert(packageUses).values(
      uses.map((u) => ({ itemId: u.itemId, ticketId: ticket.id, qty: -u.qty, createdBy: actorId })),
    );
  }

  const [credited] = await tx
    .select({ sum: sql<string>`coalesce(sum(${balanceEntries.delta}), 0)` })
    .from(balanceEntries)
    .where(and(eq(balanceEntries.ticketId, ticket.id), eq(balanceEntries.kind, "credit_sold")));
  if (Number(credited.sum) > 0) {
    await tx.insert(balanceEntries).values({
      clientId: ticket.clientId!, delta: -Number(credited.sum), kind: "void", ticketId: ticket.id, comment: reason, createdBy: actorId,
    });
  }
  if (input.returnSupplies) {
    const moved = await tx
      .select({ batchId: stockMovements.batchId, qty: sql<number>`(-sum(${stockMovements.qtyDelta}))::int` })
      .from(stockMovements)
      .where(and(eq(stockMovements.refType, TICKET_REF), eq(stockMovements.refId, ticket.id)))
      .groupBy(stockMovements.batchId)
      .orderBy(asc(stockMovements.batchId));
    for (const m of moved.filter((m) => m.qty > 0)) {
      await applyMovement(tx, {
        batchId: m.batchId,
        type: "treatment_void",
        qtyDelta: m.qty,
        performedBy: actorId,
        refType: TICKET_REF,
        refId: ticket.id,
        reason,
      });
    }
  }
  if (ticket.saleId) await reverseSale(tx, { saleId: ticket.saleId, actorId, reason });

  const refunded = await refundPayments(tx, ticket, input.refund, reason, actorId);
  await tx
    .update(tickets)
    .set({ status: "voided", endedAt: new Date(), endedBy: actorId, endReason: reason, updatedAt: new Date() })
    .where(eq(tickets.id, ticket.id));
  await writeLog(tx, ticket.id, actorId, "voided", { reason, amount: refunded, to: input.refund });
  return { ticketNumber: ticket.ticketNumber, refunded };
}

/** Everything a client can still redeem: their unused package sessions. */
export async function redeemable(tx: Database, clientId: string) {
  const rows = await tx
    .select({
      itemId: clientPackageItems.id,
      packageId: clientPackages.id,
      packageName: clientPackages.name,
      boughtAt: clientPackages.createdAt,
      serviceId: clientPackageItems.serviceId,
      serviceName: clientPackageItems.serviceName,
      qty: clientPackageItems.qty,
      used: sql<number>`coalesce((
        select sum(u.qty) from clinic.package_uses u where u.item_id = "clinic"."client_package_items"."id"
      ), 0)::int`,
    })
    .from(clientPackageItems)
    .innerJoin(clientPackages, eq(clientPackages.id, clientPackageItems.clientPackageId))
    .where(and(eq(clientPackages.clientId, clientId), isNull(clientPackages.voidedAt), ne(clientPackageItems.qty, 0)))
    .orderBy(asc(clientPackages.createdAt));
  return rows.map((r) => ({ ...r, left: r.qty - r.used }));
}
