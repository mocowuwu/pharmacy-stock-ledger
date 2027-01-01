import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, lt, ne, sql } from "drizzle-orm";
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
  membershipPlans,
  packageItems,
  packageProducts,
  packages,
  packageUses,
  refunds,
  serviceConsumables,
  services,
  stockMovements,
  ticketLines,
  ticketPayments,
  ticketPromotions,
  ticketRewards,
  ticketTips,
  tickets,
} from "@/db/schema";
import { shelfOf } from "@/lib/branches/branches";
import { assertListed, listedAt, listedIds } from "@/lib/branches/separate";
import { today } from "@/lib/format/date";
import { allocateFefo, fefoOrder, isSellable } from "@/lib/stock/fefo";
import { applyMovement } from "@/lib/stock/ledger";
import { activeTax, commitSale, reverseSale } from "@/lib/stock/sale";
import { loadTerms, lockOpenTicket, nextTicketNumber, paidSoFar, writeLog } from "./book";
import { ClinicError } from "./errors";
import { REAL_TENDERS, type Tender } from "./enums";
import { priceOfPackage } from "./catalogue";
import { settlePoints, unwindPoints } from "./loyalty";
import { addMonths, membershipLine, membershipVisits, membershipWorks, runningMembership, sellMembership, unwindMembership, spendMembership } from "./memberships";
import { loadOptions } from "./options";
import { repriceTicket } from "./pricing";
import { setTicketDiscounts, type TicketDiscountInput } from "./promotions";
import { taxesOf } from "./taxes";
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

export type CheckoutActor = {
  id: string;
  isPharmacist?: boolean;
  mayPrice?: boolean;
  /** May sell another batch than the first to expire. */
  mayBatch?: boolean;
};

/**
 * What makes a visit or a product free: something the client already owns
 * (`redeemsItemId`, `membershipId`), or something this ticket is selling them
 * (`usesPackageId`, `usesPrepaid`). At most one.
 */
export type Coverage = {
  redeemsItemId?: string | null;
  membershipId?: string | null;
  usesPackageId?: string | null;
  usesPrepaid?: boolean;
};

/**
 * Lines the checkout screen owns; the services are the book's. `discount` is
 * what staff typed on the line; the automatic ones are worked out after.
 * `employeeId` on anything but a service is who sold it.
 */
export type ExtraLine =
  | ({
      kind: "product"; itemId: string; employeeId?: string | null; qty: number; unitPrice?: number | null; discount?: number;
      /** Another batch than the first to expire, and why. */
      batchId?: string | null; batchReason?: string | null;
    } & Coverage)
  | { kind: "package"; packageId: string; employeeId?: string | null; qty: number; unitPrice?: number | null; discount?: number }
  | { kind: "gift_card"; code: string; amount: number; expiresOn?: string | null }
  | { kind: "credit"; amount: number }
  /** `qty` visits of one service, bought ahead for `amount` in all. */
  | { kind: "prepaid"; serviceId: string; employeeId?: string | null; qty: number; amount?: number | null; discount?: number }
  | { kind: "membership"; planId: string; employeeId?: string | null; membershipId?: string | null }
  | ({
      kind: "service";
      serviceId: string;
      employeeId: string;
      qty: number;
      unitPrice?: number | null;
      discount?: number;
    } & Coverage);

/** What checkout may change on a service already on the ticket. */
export type ServiceEdit = {
  lineId: string;
  qty: number;
  unitPrice?: number | null;
  discount?: number;
  employeeId: string;
  remove?: boolean;
} & Coverage;

export type PaymentInput = {
  tender: Tender;
  /** Which of the clinic's own payment types, when `tender` is `lainnya`. */
  tenderName?: string | null;
  amount: number;
  giftCardCode?: string | null;
  comment?: string | null;
};

export const isReal = (tender: Tender) => (REAL_TENDERS as readonly string[]).includes(tender);
const wholePositive = (n: number) => Number.isInteger(n) && n > 0;

function coverage(input: Coverage) {
  const found = {
    redeemsItemId: input.redeemsItemId ?? null,
    membershipId: input.membershipId ?? null,
    usesPackageId: input.usesPackageId ?? null,
    usesPrepaid: input.usesPrepaid ?? false,
  };
  const count = [found.redeemsItemId, found.membershipId, found.usesPackageId, found.usesPrepaid || null].filter(Boolean).length;
  if (count > 1) throw new ClinicError("covered_twice");
  return { ...found, free: count === 1 };
}
const isCovered = (l: OwnLine) =>
  l.redeemsItemId != null || l.usesPackageId != null || l.usesPrepaid || (l.kind === "service" && l.membershipId != null);

/** A sale with no appointment: a product at the desk, a gift card, a package. */
export async function openTransaction(
  tx: Database,
  input: { branchId: string; clientId: string | null },
  actorId: string,
) {
  await assertListed(tx, clients, [input.clientId], input.branchId, "client_not_found");
  const ticketNumber = await nextTicketNumber(tx, today(), input.branchId);
  const [ticket] = await tx
    .insert(tickets)
    .values({ ticketNumber, branchId: input.branchId, clientId: input.clientId, createdBy: actorId, status: "scheduled" })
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
  input: {
    ticketId: string; clientId?: string | null; services: ServiceEdit[]; extras: ExtraLine[];
    /** Left out, the ticket keeps the promotions and rewards it has. */
    discounts?: TicketDiscountInput;
  },
  actor: CheckoutActor,
) {
  const ticket = await lockOpenTicket(tx, input.ticketId);
  const clientId = input.clientId === undefined ? ticket.clientId : input.clientId;
  if (clientId !== ticket.clientId) {
    // A deposit was paid by, and belongs to, the client it was taken from.
    if ((await paidSoFar(tx, ticket.id)) !== 0) throw new ClinicError("client_has_deposit");
    await assertListed(tx, clients, [clientId], ticket.branchId, "client_not_found");
    await tx.update(tickets).set({ clientId }).where(eq(tickets.id, ticket.id));
    // Points and discounts were the other client's.
    await setTicketDiscounts(tx, ticket.id, {
      promotionIds: [], rewardIds: [], skipStanding: false, ticketBps: ticket.ticketDiscountBps, ticketAmount: ticket.ticketDiscount,
    }, actor);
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
    const { free, ...covered } = coverage(edit);
    let listed = line.unitPrice;
    if (isCovered(line) && !free) {
      // No longer paid for ahead, so it costs what the service costs.
      const [service] = await tx.select().from(services).where(eq(services.id, line.serviceId!));
      listed = (await loadTerms(tx, [service.id]))(service, edit.employeeId).price;
    }
    const unitPrice = free ? 0 : price(edit.unitPrice, listed);
    const typed = free ? 0 : discount(edit.discount, line.manualDiscount, edit.qty * unitPrice);
    await tx
      .update(ticketLines)
      .set({ qty: edit.qty, unitPrice, manualDiscount: typed, discount: typed, employeeId: edit.employeeId, ...covered })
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
    const values = await extraLine(tx, extra, own, ticket.branchId, clientId, price, discount, actor);
    await tx.insert(ticketLines).values({
      ticketId: ticket.id, sortOrder: order, employeeId: "employeeId" in extra ? extra.employeeId || null : null, ...values, manualDiscount: "discount" in values ? values.discount : 0,
    });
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
  if (input.discounts) await setTicketDiscounts(tx, ticket.id, input.discounts, actor);
  const { unusedRewards } = await repriceTicket(tx, ticket.id);
  if (unusedRewards.length > 0) throw new ClinicError("reward_nothing");
  return readTotals(tx, ticket.id);
}

type OwnLine = typeof ticketLines.$inferSelect;

/**
 * The batch somebody chose for a product, or null for the usual one. The till's
 * rules: never an expired one, and skipping the first to expire takes the right
 * to and a reason. The sale itself checks both again when the ticket closes.
 */
async function pickedBatch(
  tx: Database,
  branchId: string,
  itemId: string,
  picked: { batchId?: string | null; batchReason?: string | null },
  before: readonly OwnLine[],
  actor: CheckoutActor,
) {
  const usual = { batchId: null, batchReason: null };
  if (!picked.batchId) return usual;
  const stock = await tx.select().from(batches)
    .where(and(eq(batches.itemId, itemId), eq(batches.status, "active"), eq(batches.branchId, await shelfOf(tx, branchId))));
  const sellable = fefoOrder(stock).filter((b) => isSellable(b));
  if (!sellable.some((b) => b.id === picked.batchId)) throw new ClinicError("batch_gone");
  if (sellable[0].id === picked.batchId) return usual;
  const reason = picked.batchReason?.trim().slice(0, 200);
  if (!reason) throw new ClinicError("batch_reason_required");
  // Already on the ticket: whoever put it there was allowed to.
  const kept = before.some((l) => l.itemId === itemId && l.batchId === picked.batchId && l.batchReason === reason);
  if (!kept && !actor.mayBatch) throw new ClinicError("batch_not_allowed");
  return { batchId: picked.batchId, batchReason: reason };
}

async function extraLine(
  tx: Database,
  extra: ExtraLine,
  before: readonly OwnLine[],
  branchId: string,
  clientId: string | null,
  price: (given: number | null | undefined, listed: number) => number,
  discount: (given: number | undefined, before: number, gross: number) => number,
  actor: CheckoutActor,
) {
  if (extra.kind === "gift_card" || extra.kind === "credit") {
    if (!wholePositive(extra.amount)) throw new ClinicError("invalid_amount");
    if (extra.kind === "credit") {
      return { kind: "credit" as const, name: "credit", unitPrice: extra.amount };
    }
    const code = normaliseCardCode(extra.code);
    const { giftCards: rules } = await loadOptions(tx, branchId);
    const [card] = await tx.select().from(giftCards).where(sql`upper(${giftCards.code}) = ${code}`);
    if (card && !(await resellable(tx, card, rules.allowResell, branchId))) throw new ClinicError("gift_card_code_taken");
    const expiresOn = extra.expiresOn || (rules.autoExpiryMonths > 0 ? addMonths(today(), rules.autoExpiryMonths) : null);
    if (!expiresOn && rules.requireExpiry) throw new ClinicError("gift_card_expiry_required");
    if (expiresOn && expiresOn < today()) throw new ClinicError("invalid_date");
    return {
      kind: "gift_card" as const,
      name: code,
      unitPrice: extra.amount,
      giftCardCode: code,
      giftCardExpiresOn: expiresOn,
    };
  }

  if (extra.kind === "membership") {
    if (!before.some((l) => l.membershipPlanId === extra.planId)) await assertListed(tx, membershipPlans, [extra.planId], branchId, "plan_not_found");
    const sold = await membershipLine(tx, extra, clientId);
    return {
      kind: "membership" as const,
      name: sold.name,
      unitPrice: sold.price,
      membershipPlanId: sold.plan.id,
      membershipId: sold.membershipId,
      taxable: sold.plan.taxable,
    };
  }

  if (!wholePositive(extra.qty)) throw new ClinicError("invalid_quantity");

  if (extra.kind === "product") {
    const [item] = await tx.select().from(items).where(eq(items.id, extra.itemId));
    if (!item || item.status !== "active") throw new ClinicError("item_not_found");
    if (!before.some((l) => l.itemId === item.id)) await assertListed(tx, items, [item.id], branchId, "item_not_found");
    const { free, ...covered } = coverage(extra);
    if (covered.membershipId || covered.usesPrepaid) throw new ClinicError("package_not_theirs");
    const was = before.find((l) => l.itemId === item.id && !isCovered(l));
    const unitPrice = free ? 0 : price(extra.unitPrice, was?.unitPrice ?? item.defaultPrice);
    return {
      kind: "product" as const,
      name: `${item.genericName}${item.strength ? ` ${item.strength}` : ""}`,
      itemId: item.id,
      qty: extra.qty,
      unitPrice,
      discount: free ? 0 : discount(extra.discount, was?.manualDiscount ?? 0, extra.qty * unitPrice),
      taxable: !item.isTaxExempt,
      ...(await pickedBatch(tx, branchId, item.id, extra, before, actor)),
      ...covered,
    };
  }

  if (extra.kind === "prepaid") {
    const [service] = await tx.select().from(services).where(eq(services.id, extra.serviceId));
    if (!service || service.archivedAt) throw new ClinicError("service_not_found");
    const was = before.find((l) => l.prepaidServiceId === service.id && l.prepaidQty === extra.qty);
    if (!was) await assertListed(tx, services, [service.id], branchId, "service_not_found");
    // The owner's price for exactly this many, or one visit's price times the count.
    const offer = service.prepaidOffers.find((o) => o.qty === extra.qty)?.price;
    const unitPrice = price(extra.amount, was?.unitPrice ?? offer ?? extra.qty * service.price);
    return {
      kind: "package" as const,
      name: `${service.name} × ${extra.qty}`,
      prepaidServiceId: service.id,
      prepaidQty: extra.qty,
      unitPrice,
      discount: discount(extra.discount, was?.manualDiscount ?? 0, unitPrice),
      taxable: service.taxable,
    };
  }

  if (extra.kind === "package") {
    const [pack] = await tx.select().from(packages).where(eq(packages.id, extra.packageId));
    if (!pack || pack.archivedAt) throw new ClinicError("package_not_found");
    const was = before.find((l) => l.packageId === pack.id);
    if (!was) await assertListed(tx, packages, [pack.id], branchId, "package_not_found");
    const unitPrice = price(extra.unitPrice, was?.unitPrice ?? (await priceOfPackage(tx, pack)));
    return {
      kind: "package" as const,
      name: pack.name,
      packageId: pack.id,
      qty: extra.qty,
      unitPrice,
      discount: discount(extra.discount, was?.manualDiscount ?? 0, extra.qty * unitPrice),
      taxable: pack.taxable,
    };
  }

  const [service] = await tx.select().from(services).where(eq(services.id, extra.serviceId));
  if (!service || service.archivedAt) throw new ClinicError("service_not_found");
  if (!before.some((l) => l.serviceId === service.id)) await assertListed(tx, services, [service.id], branchId, "service_not_found");
  const { free, ...covered } = coverage(extra);
  const was = before.find((l) => l.serviceId === service.id && !isCovered(l));
  const own = (await loadTerms(tx, [service.id]))(service, extra.employeeId);
  const unitPrice = free ? 0 : price(extra.unitPrice, was?.unitPrice ?? own.price);
  return {
    kind: "service" as const,
    name: service.name,
    serviceId: service.id,
    employeeId: extra.employeeId,
    qty: extra.qty,
    unitPrice,
    discount: free ? 0 : discount(extra.discount, was?.manualDiscount ?? 0, extra.qty * unitPrice),
    taxable: service.taxable,
    extraTaxes: await taxesOf(tx, service.id, branchId),
    ...covered,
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
export async function lockClient(tx: Database, clientId: string) {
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

/** Whether a used-up card may be sold again under the number it has. Another clinic's may not. */
async function resellable(tx: Database, card: typeof giftCards.$inferSelect, allowed: boolean, branchId: string) {
  return allowed && !card.disabledAt && (await giftCardBalance(tx, card.id)) === 0 && (await listedIds(tx, giftCards, [card.id], branchId)).size > 0;
}

/** Finds a card that may be spent at this clinic, locked for the rest of the transaction. */
async function lockSpendableCard(tx: Database, codeInput: string, amount: number, branchId: string) {
  const code = normaliseCardCode(codeInput);
  const [card] = await tx
    .select()
    .from(giftCards)
    .where(and(sql`upper(${giftCards.code}) = ${code}`, listedAt(giftCards, branchId)))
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
export async function lockSessions(tx: Database, itemIds: readonly string[]) {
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
    branchId: string;
    clientId: string | null;
    kind: "payment" | "deposit";
    payment: PaymentInput;
  },
  actorId: string,
) {
  const { payment } = input;
  if (!wholePositive(payment.amount)) throw new ClinicError("invalid_amount");
  let giftCardId: string | null = null;
  const tenderName = payment.tender === "lainnya" ? payment.tenderName?.trim().slice(0, 40) || null : null;

  if (payment.tender === "gift_card") {
    const card = await lockSpendableCard(tx, payment.giftCardCode ?? "", payment.amount, input.branchId);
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
    tenderName,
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
    { ticketId: ticket.id, branchId: ticket.branchId, clientId: ticket.clientId, kind: "deposit", payment: input.payment },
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
  /** `payerId` when someone else paid for it; a deposit is still the client's own. */
  ticket: { id: string; clientId: string | null; payerId?: string | null },
  mode: "original" | "credit",
  comment: string | null,
  actorId: string,
) {
  const paid = await tx.select().from(ticketPayments).where(eq(ticketPayments.ticketId, ticket.id));
  const net = new Map<string, { tender: Tender; tenderName: string | null; giftCardId: string | null; clientId: string | null; amount: number }>();
  for (const p of paid) {
    const clientId = p.kind === "payment" ? (ticket.payerId ?? ticket.clientId) : ticket.clientId;
    const key = `${p.tender}|${p.tenderName ?? ""}|${p.giftCardId ?? ""}|${isReal(p.tender) ? "" : clientId}`;
    const entry = net.get(key) ?? { tender: p.tender, tenderName: p.tenderName, giftCardId: p.giftCardId, clientId, amount: 0 };
    entry.amount += p.amount;
    net.set(key, entry);
  }

  // A deposit larger than the bill became credit at closing, which shows here
  // as credit given out. The client has that part already, so it comes off what
  // goes back.
  let alreadyCredited = [...net.values()].reduce((sum, n) => sum + Math.max(0, -n.amount), 0);

  let refunded = 0;
  for (const { tender, tenderName, giftCardId, clientId, amount: paidBy } of net.values()) {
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
      if (!clientId) throw new ClinicError("client_required");
      await tx.insert(balanceEntries).values({
        clientId,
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
      tenderName: toCredit ? null : tenderName,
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
  ticket: { id: string; branchId: string },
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

  const shelfId = await shelfOf(tx, ticket.branchId);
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
      .where(and(eq(batches.branchId, shelfId), eq(batches.itemId, itemId), eq(batches.status, "active")))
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

async function sellGiftCard(tx: Database, { id: ticketId, branchId }: { id: string; branchId: string }, line: OwnLine, actorId: string) {
  const code = line.giftCardCode!;
  let [card] = await tx
    .insert(giftCards)
    .values({ branchId, code, expiresOn: line.giftCardExpiresOn, ticketId, createdBy: actorId })
    .onConflictDoNothing()
    .returning();
  if (!card) {
    [card] = await tx.select().from(giftCards).where(sql`upper(${giftCards.code}) = ${code}`).for("update");
    const { giftCards: rules } = await loadOptions(tx, branchId);
    if (!card || !(await resellable(tx, card, rules.allowResell, branchId))) throw new ClinicError("gift_card_code_taken");
    await tx.update(giftCards).set({ expiresOn: line.giftCardExpiresOn }).where(eq(giftCards.id, card.id));
  }
  await tx.insert(giftCardEntries).values({ giftCardId: card.id, delta: line.unitPrice, ticketId, createdBy: actorId });
}

/** Gives the client what a package or prepaid line sold them. */
async function sellPackage(tx: Database, ticketId: string, clientId: string, line: OwnLine) {
  const contents: Array<{ serviceId: string | null; itemId: string | null; serviceName: string; qty: number }> = [];
  if (line.packageId) {
    contents.push(
      ...(await tx
        .select({
          serviceId: packageItems.serviceId, itemId: sql<null>`null`, serviceName: services.name, qty: packageItems.qty,
        })
        .from(packageItems)
        .innerJoin(services, eq(services.id, packageItems.serviceId))
        .where(eq(packageItems.packageId, line.packageId))),
      ...(await tx
        .select({
          serviceId: sql<null>`null`, itemId: packageProducts.itemId, qty: packageProducts.qty,
          serviceName: sql<string>`trim(${items.genericName} || ' ' || coalesce(${items.strength}, ''))`,
        })
        .from(packageProducts)
        .innerJoin(items, eq(items.id, packageProducts.itemId))
        .where(eq(packageProducts.packageId, line.packageId))),
    );
  } else {
    const [service] = await tx.select({ name: services.name }).from(services).where(eq(services.id, line.prepaidServiceId!));
    contents.push({ serviceId: line.prepaidServiceId, itemId: null, serviceName: service.name, qty: line.prepaidQty! });
  }
  if (contents.length === 0) throw new ClinicError("package_not_found");

  const price = Math.floor((line.qty * line.unitPrice - line.discount) / line.qty);
  const given = [];
  for (let i = 0; i < line.qty; i += 1) {
    const [bought] = await tx
      .insert(clientPackages)
      .values({ clientId, packageId: line.packageId, ticketId, name: line.name, price })
      .returning({ id: clientPackages.id });
    const rows = await tx
      .insert(clientPackageItems)
      .values(contents.map((c) => ({ ...c, clientPackageId: bought.id })))
      .returning();
    given.push(...rows.map((r) => ({ ...r, packageId: line.packageId, left: r.qty })));
  }
  return given;
}

/** One ticket on its way through closing. */
type Bill = {
  ticket: typeof tickets.$inferSelect;
  lines: OwnLine[];
  tips: TipInput[];
  payments: PaymentInput[];
  totals: TicketTotals;
  paid: number;
  due: number;
  short: string[];
  saleId: string | null;
};
export type TipInput = { employeeId: string; amount: number; kind: "direct" | "withheld" };

/**
 * Closes a ticket: takes the money, hands over what was sold, and uses up the
 * supplies.
 *
 * The payments must come to exactly what is owed, tips held by the clinic
 * included; change is the counter's business, not a payment.
 */
export async function closeTicket(
  tx: Database,
  input: {
    ticketId: string;
    payments: PaymentInput[];
    tips?: TipInput[];
    /** The shelf is short on paper but the treatment was done: close, and log it. */
    allowShortConsumables?: boolean;
  },
  actor: CheckoutActor,
) {
  const [done] = await closeTickets(tx, { ...input, ticketIds: [input.ticketId], payerClientId: null }, actor);
  return done;
}

/**
 * Closes several tickets with one payment: a family that came together.
 *
 * Each stays a ticket of its own, with its own client, products and receipt.
 * The money is shared out over them in order, so each is paid in full by
 * itself, and credit or "pay later" goes on the payer's balance.
 *
 * Everything is done a stage at a time over all of them rather than a ticket at
 * a time, because the stages are the lock order: tickets, clients, cards and
 * packages, stock, and the pharmacy's sale numbers last of all.
 */
export async function closeTickets(
  tx: Database,
  input: {
    ticketIds: string[];
    /** Who pays, when it is one of the clients for all of them. */
    payerClientId: string | null;
    payments: PaymentInput[];
    tips?: TipInput[];
    allowShortConsumables?: boolean;
  },
  actor: CheckoutActor,
) {
  const ids = [...new Set(input.ticketIds)];
  if (ids.length === 0) throw new ClinicError("ticket_not_found");
  const group = ids.length > 1;
  const held = new Map<string, Awaited<ReturnType<typeof lockOpenTicket>>>();
  for (const id of [...ids].sort()) held.set(id, await lockOpenTicket(tx, id));
  // One drawer takes the money, so they all have to be this clinic's.
  if (new Set([...held.values()].map((t) => t.branchId)).size > 1) throw new ClinicError("group_two_clinics");
  const payer = group ? input.payerClientId : null;
  if (payer && ![...held.values()].some((t) => t.clientId === payer)) throw new ClinicError("payer_not_in_group");
  // The clients before any card, everywhere, so two checkouts queue in one order.
  const clientIds = [...new Set([...held.values()].map((t) => t.clientId).filter((id): id is string => id != null))].sort();
  for (const id of clientIds) await lockClient(tx, id);

  const tips = (input.tips ?? []).filter((t) => t.amount !== 0);
  if (tips.some((t) => !wholePositive(t.amount))) throw new ClinicError("invalid_amount");
  const day = today();
  const tax = await activeTax(tx, day);

  const bills: Bill[] = [];
  for (const id of ids) {
    const ticket = held.get(id)!;
    const lines = await tx
      .select().from(ticketLines).where(eq(ticketLines.ticketId, id)).orderBy(asc(ticketLines.sortOrder));
    if (lines.length === 0) throw new ClinicError("ticket_empty");
    const needsClient = lines.some(
      (l) => l.kind === "package" || l.kind === "credit" || l.kind === "membership" || isCovered(l),
    );
    if (needsClient && !ticket.clientId) throw new ClinicError("client_required");
    bills.push({
      ticket, lines, tips: [], payments: [], short: [], saleId: null, due: 0,
      totals: ticketTotals(lines, tax ? { mode: tax.mode, rateBps: tax.rate.rateBps } : null),
      paid: await paidSoFar(tx, id),
    });
  }
  // A tip belongs with the visit its employee worked on, if there is one.
  for (const tip of tips) {
    (bills.find((b) => b.lines.some((l) => l.employeeId === tip.employeeId)) ?? bills[0]).tips.push(tip);
  }
  for (const bill of bills) {
    bill.due = bill.totals.total - bill.paid + bill.tips.filter((t) => t.kind === "withheld").reduce((sum, t) => sum + t.amount, 0);
  }
  const owed = bills.reduce((sum, b) => sum + Math.max(b.due, 0), 0);
  if (input.payments.some((p) => !wholePositive(p.amount))) throw new ClinicError("invalid_amount");
  if (input.payments.reduce((sum, p) => sum + p.amount, 0) !== owed) throw new ClinicError("payment_mismatch", { due: owed });
  const purse = input.payments.map((p) => ({ ...p }));
  for (const bill of bills) {
    let left = Math.max(bill.due, 0);
    for (const payment of purse) {
      const part = Math.min(left, payment.amount);
      if (part === 0) continue;
      bill.payments.push({ ...payment, amount: part });
      payment.amount -= part;
      left -= part;
    }
  }

  for (const bill of bills) {
    const { ticket, lines } = bill;
    for (const payment of bill.payments) {
      await takePayment(tx, { ticketId: ticket.id, branchId: ticket.branchId, clientId: payer ?? ticket.clientId, kind: "payment", payment }, actor.id);
    }
    // A deposit larger than the bill becomes the client's credit, not a gift.
    if (bill.due < 0) {
      if (!ticket.clientId) throw new ClinicError("client_required");
      await tx.insert(balanceEntries).values({
        clientId: ticket.clientId, delta: -bill.due, kind: "refund", ticketId: ticket.id, createdBy: actor.id,
      });
      await tx.insert(ticketPayments).values({
        ticketId: ticket.id, kind: "refund", tender: "client_credit", amount: bill.due, createdBy: actor.id,
      });
    }
    await handOver(tx, ticket, lines, actor);
    if (bill.tips.length > 0) {
      const people = await tx
        .select({ id: clinicEmployees.userId })
        .from(clinicEmployees)
        .where(inArray(clinicEmployees.userId, bill.tips.map((t) => t.employeeId)));
      if (new Set(bill.tips.map((t) => t.employeeId)).size !== people.length) throw new ClinicError("employee_not_found");
      await tx.insert(ticketTips).values(bill.tips.map((t) => ({ ...t, ticketId: ticket.id })));
    }
  }

  for (const bill of bills) {
    bill.short = await takeConsumables(tx, bill.ticket, bill.lines, input.allowShortConsumables ?? false, actor.id);
  }

  // Products are a pharmacy sale: same number series, same first-expired rule,
  // same reports. Last, because its number is the last lock to take -- so with
  // several sales to come, their stock is held before the first is numbered.
  const retail = (bill: Bill) => bill.lines.filter((l) => l.kind === "product");
  const itemIds = [...new Set(bills.flatMap((b) => retail(b).map((l) => l.itemId!)))];
  if (group && itemIds.length > 0) {
    await tx.select({ id: batches.id }).from(batches)
      .where(and(inArray(batches.itemId, itemIds), eq(batches.status, "active"), eq(batches.branchId, await shelfOf(tx, bills[0].ticket.branchId))))
      .orderBy(asc(batches.itemId), asc(batches.id)).for("update");
  }
  const { tickets: rules } = await loadOptions(tx, bills[0].ticket.branchId);
  const groupId = group ? randomUUID() : null;
  for (const bill of bills) {
    const { ticket, totals } = bill;
    const goods = retail(bill);
    if (goods.length > 0) {
      const sale = await commitSale(tx, {
        branchId: ticket.branchId,
        actorId: actor.id,
        actorIsPharmacist: actor.isPharmacist,
        lines: goods.map((l) => ({ itemId: l.itemId!, qty: l.qty, unitPrice: l.unitPrice, preferBatchId: l.batchId, overrideReason: l.batchReason })),
        discount: goods.reduce((sum, l) => sum + l.discount, 0),
        paymentMethod: saleMethod(bill.payments),
        notes: ticket.ticketNumber,
      });
      // Both sides use `saleTotals`; if they ever part ways, nobody is charged.
      if (sale.total !== totals.products) throw new ClinicError("payment_mismatch", { due: bill.due });
      bill.saleId = sale.saleId;
    }
    const now = new Date();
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
        extraTax: totals.extraTax,
        extraTaxes: totals.extraTaxes,
        total: totals.total,
        saleId: bill.saleId,
        groupId,
        payerClientId: payer,
        // Late paperwork can count on the day the visit was. Never ahead of now.
        closedAt: rules.closeOnVisitDay && ticket.endsAt && ticket.endsAt < now ? ticket.endsAt : now,
        closedBy: actor.id,
        updatedAt: now,
      })
      .where(eq(tickets.id, ticket.id));
    await writeLog(tx, ticket.id, actor.id, "closed", { total: totals.total });
    if (group) await writeLog(tx, ticket.id, actor.id, "paid_together", { tickets: bills.map((b) => b.ticket.ticketNumber).join(", ") });
    if (bill.short.length > 0) {
      await writeLog(tx, ticket.id, actor.id, "consumables_short", { items: bill.short.join(", ") });
    }
  }
  return bills.map((b) => ({
    ticketId: b.ticket.id, ticketNumber: b.ticket.ticketNumber, total: b.totals.total, saleId: b.saleId,
  }));
}

/** Redeems what the ticket uses up and gives the client what it sold them. */
async function handOver(
  tx: Database,
  ticket: { id: string; branchId: string; clientId: string | null },
  lines: readonly OwnLine[],
  actor: CheckoutActor,
) {
  const redeemed = lines.filter((l) => l.redeemsItemId);
  await lockSessions(tx, redeemed.map((l) => l.redeemsItemId!));
  for (const line of redeemed) {
    const [owned] = await tx
      .select({ id: clientPackageItems.id, serviceId: clientPackageItems.serviceId, itemId: clientPackageItems.itemId })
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
    if (!owned || owned.serviceId !== line.serviceId || owned.itemId !== line.itemId) {
      throw new ClinicError("package_not_theirs");
    }
    if ((await sessionsLeft(tx, owned.id)) < line.qty) {
      throw new ClinicError("package_used_up", { service: line.name });
    }
    await tx
      .insert(packageUses)
      .values({ itemId: owned.id, ticketId: ticket.id, qty: line.qty, createdBy: actor.id });
  }

  for (const line of lines.filter((l) => l.kind === "service" && l.membershipId)) {
    await spendMembership(tx, {
      membershipId: line.membershipId!, clientId: ticket.clientId!, ticketId: ticket.id,
      serviceId: line.serviceId!, name: line.name, qty: line.qty,
    }, actor.id);
  }

  /** What this ticket sells ahead, for the lines on it that already use some. */
  const bought: Array<typeof clientPackageItems.$inferSelect & { packageId: string | null; left: number }> = [];
  for (const line of lines) {
    if (line.kind === "credit") {
      await tx.insert(balanceEntries).values({
        clientId: ticket.clientId!, delta: line.qty * line.unitPrice, kind: "credit_sold", ticketId: ticket.id, createdBy: actor.id,
      });
    }
    if (line.kind === "gift_card") await sellGiftCard(tx, ticket, line, actor.id);
    if (line.kind === "membership") {
      await sellMembership(tx, {
        clientId: ticket.clientId!, ticketId: ticket.id, planId: line.membershipPlanId!,
        membershipId: line.membershipId, name: line.name, price: line.unitPrice,
      }, actor.id);
    }
    if (line.kind === "package") bought.push(...(await sellPackage(tx, ticket.id, ticket.clientId!, line)));
  }
  for (const line of lines.filter((l) => l.usesPackageId || l.usesPrepaid)) {
    const from = bought.find(
      (b) =>
        b.packageId === line.usesPackageId && b.serviceId === line.serviceId && b.itemId === line.itemId && b.left >= line.qty,
    );
    if (!from) throw new ClinicError("package_used_up", { service: line.name });
    from.left -= line.qty;
    await tx.insert(packageUses).values({ itemId: from.id, ticketId: ticket.id, qty: line.qty, createdBy: actor.id });
    await tx.update(ticketLines).set({ redeemsItemId: from.id }).where(eq(ticketLines.id, line.id));
  }

  if (ticket.clientId) {
    // Points are for what was sold, not for money that only changed pockets,
    // and a membership is priced as it is because of what it already gives.
    const net = (kinds: readonly string[]) =>
      lines.filter((l) => kinds.includes(l.kind)).reduce((sum, l) => sum + l.qty * l.unitPrice - l.discount, 0);
    await settlePoints(tx, {
      ticketId: ticket.id, branchId: ticket.branchId, clientId: ticket.clientId, services: net(["service", "package"]), products: net(["product"]),
    }, actor.id);
  }
}

/**
 * Puts one promotion on every ticket of a group, or takes it off again.
 *
 * A ticket it does not fit -- the wrong service, somebody else's category --
 * is left as it was and counted, so the desk hears that not everybody got it.
 * Nobody getting it is a refusal, with the reason.
 */
export async function promoteTickets(tx: Database, input: { ticketIds: string[]; promotionId: string; on: boolean }, actor: { id: string }) {
  const ids = [...new Set(input.ticketIds)].sort();
  if (ids.length === 0 || ids.length > 20) throw new ClinicError("ticket_not_found");
  const held = [];
  for (const id of ids) held.push(await lockOpenTicket(tx, id));
  let done = 0;
  let refused: ClinicError | null = null;
  for (const ticket of held) {
    const [promos, rewards] = [
      await tx.select({ id: ticketPromotions.promotionId }).from(ticketPromotions).where(eq(ticketPromotions.ticketId, ticket.id)).orderBy(asc(ticketPromotions.sortOrder)),
      await tx.select({ id: ticketRewards.rewardId }).from(ticketRewards).where(eq(ticketRewards.ticketId, ticket.id)),
    ];
    if (promos.some((p) => p.id === input.promotionId) !== input.on) {
      const others = promos.map((p) => p.id).filter((id) => id !== input.promotionId);
      try {
        await setTicketDiscounts(tx, ticket.id, {
          promotionIds: input.on ? [...others, input.promotionId] : others, rewardIds: rewards.map((r) => r.id),
          skipStanding: ticket.skipStanding, ticketBps: ticket.ticketDiscountBps, ticketAmount: ticket.ticketDiscount,
        }, actor);
      } catch (error) {
        if (!(error instanceof ClinicError)) throw error;
        refused = error;
        continue;
      }
      await repriceTicket(tx, ticket.id);
    }
    done += 1;
  }
  if (done === 0 && refused) throw refused;
  return { done, left: ids.length - done };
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
  // Part of it went back already; undoing the whole would give that part twice.
  if ((await tx.$count(refunds, eq(refunds.ticketId, ticket.id))) > 0) throw new ClinicError("ticket_has_refunds");
  if (ticket.clientId) await lockClient(tx, ticket.clientId);
  const payer = ticket.payerClientId ?? ticket.clientId;
  if (payer && payer !== ticket.clientId) await lockClient(tx, payer);
  const [settled] = await tx.select({ id: ticketTips.id }).from(ticketTips)
    .where(and(eq(ticketTips.ticketId, ticket.id), sql`${ticketTips.settledAt} is not null and ${ticketTips.kind} = 'withheld'`)).limit(1);
  if (settled) throw new ClinicError("tip_settled");

  const loaded = await tx
    .select({ card: giftCards, entry: giftCardEntries })
    .from(giftCardEntries)
    .innerJoin(giftCards, eq(giftCards.id, giftCardEntries.giftCardId))
    .where(
      and(
        eq(giftCardEntries.ticketId, ticket.id),
        gt(giftCardEntries.delta, 0),
        sql`exists (select 1 from ${ticketLines} l where l.ticket_id = ${ticket.id} and l.gift_card_code = ${giftCards}.code)`,
      ),
    )
    .orderBy(asc(giftCards.id));
  for (const { card, entry } of loaded) {
    await tx.select({ id: giftCards.id }).from(giftCards).where(eq(giftCards.id, card.id)).for("update");
    // Anything after the sale that took money off it; a card sold again has
    // older uses, which are no business of this ticket's.
    const [spent] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(giftCardEntries)
      .where(
        and(
          eq(giftCardEntries.giftCardId, card.id),
          lt(giftCardEntries.delta, 0),
          sql`${giftCardEntries.createdAt} >= (select e.created_at from clinic.gift_card_entries e where e.id = ${entry.id})`,
        ),
      );
    if (spent.n > 0) throw new ClinicError("gift_card_used", { code: card.code });
    await tx.insert(giftCardEntries).values({
      giftCardId: card.id, delta: -entry.delta, ticketId: ticket.id, comment: reason, createdBy: actorId,
    });
    if (card.ticketId === ticket.id) {
      await tx.update(giftCards).set({ disabledAt: new Date() }).where(eq(giftCards.id, card.id));
    }
  }

  // Sessions it used go back to the client. First, so that a visit covered by
  // a package bought on this same ticket does not count as a use of it.
  const uses = await tx.select().from(packageUses).where(eq(packageUses.ticketId, ticket.id));
  if (uses.length > 0) {
    await tx.insert(packageUses).values(
      uses.map((u) => ({ itemId: u.itemId, ticketId: ticket.id, qty: -u.qty, createdBy: actorId })),
    );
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
  await unwindMembership(tx, ticket.id, actorId);
  await unwindPoints(tx, ticket.id, actorId);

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

  const refunded = await refundPayments(tx, { id: ticket.id, clientId: ticket.clientId, payerId: ticket.payerClientId }, input.refund, reason, actorId);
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
      productId: clientPackageItems.itemId,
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

/** The visits a client's membership still gives them in the period under way. */
export async function membershipBenefits(tx: Database, clientId: string) {
  const running = await runningMembership(tx, clientId);
  if (!running) return null;
  const works = membershipWorks(running.state);
  const visits = works ? await membershipVisits(tx, running.id) : null;
  return {
    id: running.id,
    planId: running.planId,
    name: running.name,
    price: running.price,
    state: running.state,
    paidUntil: running.paidUntil,
    visits: visits?.services ?? [],
  };
}

/** Puts right how many visits are left on a package, saying why. */
export async function correctSessions(
  tx: Database,
  input: { itemId: string; left: number; comment: string },
  actorId: string,
) {
  if (!Number.isInteger(input.left) || input.left < 0) throw new ClinicError("invalid_quantity");
  if (!input.comment.trim()) throw new ClinicError("reason_required");
  await lockSessions(tx, [input.itemId]);
  const [item] = await tx
    .select({ qty: clientPackageItems.qty, name: clientPackageItems.serviceName, clientId: clientPackages.clientId })
    .from(clientPackageItems)
    .innerJoin(clientPackages, eq(clientPackages.id, clientPackageItems.clientPackageId))
    .where(and(eq(clientPackageItems.id, input.itemId), isNull(clientPackages.voidedAt)));
  if (!item) throw new ClinicError("package_not_found");
  const change = (await sessionsLeft(tx, input.itemId)) - input.left;
  if (change === 0) throw new ClinicError("nothing_changed");
  await tx.insert(packageUses).values({ itemId: input.itemId, qty: change, comment: input.comment.trim(), createdBy: actorId });
  return { ...item, change };
}
