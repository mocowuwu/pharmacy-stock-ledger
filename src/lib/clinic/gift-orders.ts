import { randomInt } from "node:crypto";
import { and, desc, eq, like, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clinicImages, giftCardOrders, giftCards } from "@/db/schema";
import { addDay } from "@/lib/attendance/schedule";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { listedAt, seriesAt } from "@/lib/branches/separate";
import { formatExpiry, today } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { lockNumberSeries } from "@/lib/stock/numbering";
import { closeTicket, openTransaction, saveCheckoutLines, type CheckoutActor } from "./checkout";
import type { Tender } from "./enums";
import { ClinicError } from "./errors";
import { looksLikeEmail, mailSetupOf } from "./mail";
import { enqueue, translator, wordsFor } from "./messages";
import { loadOptions } from "./options";
import { normalisePhone } from "./phone";
import { picturesOf } from "./pictures";
import { fill } from "./words";

/**
 * Gift cards ordered on the public page.
 *
 * The app takes no payment, so nothing of value is made there: an order is a
 * promise with a number on it. The card exists once somebody has seen the
 * money arrive and says so, and it is sold through the ordinary checkout, so
 * the drawer, the reports and the card's own ledger all see it.
 */

export const DESIGNS = ["plain", "flowers", "confetti", "night"] as const;

export type GiftOrderInput = {
  amount: number; design: string; senderName: string; senderPhone: string; senderEmail?: string | null;
  recipientName?: string | null; recipientEmail?: string | null; recipientPhone?: string | null; message?: string | null;
};

/** Without the letters and digits people read wrongly to each other. */
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export async function freshCardCode(tx: Database): Promise<string> {
  for (let tries = 0; tries < 20; tries += 1) {
    const code = Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
    if ((await tx.$count(giftCards, eq(giftCards.code, code))) === 0) return code;
  }
  throw new ClinicError("gift_card_code_taken");
}

export async function placeGiftOrder(tx: Database, input: GiftOrderInput, branchId: string = MAIN_BRANCH_ID) {
  const { onlineGifts, site } = await loadOptions(tx, branchId);
  if (!onlineGifts.enabled) throw new ClinicError("online_off");
  const typed = !onlineGifts.amounts.includes(input.amount);
  if (!Number.isInteger(input.amount) || input.amount <= 0 || (typed && !onlineGifts.custom)) throw new ClinicError("invalid_amount");
  if (typed && (input.amount < onlineGifts.min || input.amount > onlineGifts.max)) {
    throw new ClinicError("gift_amount_range", { min: formatMoney(onlineGifts.min), max: formatMoney(onlineGifts.max) });
  }
  const senderPhone = normalisePhone(input.senderPhone);
  if (!input.senderName.trim()) throw new ClinicError("name_required");
  if (!senderPhone) throw new ClinicError("invalid_phone");
  const email = (value: string | null | undefined) => {
    if (!value?.trim()) return null;
    if (!looksLikeEmail(value)) throw new ClinicError("invalid_email");
    return value.trim().toLowerCase();
  };
  const own = /^[0-9a-f-]{36}$/u.test(input.design)
    ? await tx.$count(clinicImages, and(eq(clinicImages.id, input.design), eq(clinicImages.kind, "gift_card"), picturesOf(branchId)))
    : 0;
  const values = {
    amount: input.amount, design: own || (DESIGNS as readonly string[]).includes(input.design) ? input.design : "plain",
    senderName: input.senderName.trim().slice(0, 120), senderPhone, senderEmail: email(input.senderEmail),
    recipientName: input.recipientName?.trim().slice(0, 120) || null, recipientEmail: email(input.recipientEmail),
    recipientPhone: input.recipientPhone ? normalisePhone(input.recipientPhone) : null, message: input.message?.trim().slice(0, 500) || null,
  };
  const day = today();
  const prefix = `GO-${day.slice(2).replaceAll("-", "")}-`;
  await lockNumberSeries(tx, "gift-orders", day);
  const [last] = await tx.select({ number: giftCardOrders.orderNumber }).from(giftCardOrders).where(and(like(giftCardOrders.orderNumber, `${prefix}%`), seriesAt(giftCardOrders.branchId, branchId))).orderBy(desc(giftCardOrders.orderNumber)).limit(1);
  const orderNumber = `${prefix}${String(Number(last?.number.slice(prefix.length) ?? 0) + 1).padStart(3, "0")}`;
  const [order] = await tx.insert(giftCardOrders).values({ ...values, orderNumber, branchId }).returning();

  const setup = await mailSetupOf(tx, branchId);
  if (setup.configured) {
    const words = wordsFor(translator(setup.locale), "gift_ordered", { subject: null, body: null });
    const blanks = { client: order.senderName, clinic: setup.clinic, phone: order.senderPhone, amount: formatMoney(order.amount), number: orderNumber, link: site.staffAddress ? `${site.staffAddress}/clinic/gift-cards/orders` : "" };
    for (const recipient of site.notifyTo) await enqueue(tx, { kind: "gift_ordered", channel: "email", recipient, branchId, subject: fill(words.subject, blanks), body: fill(words.body, blanks) });
  }
  return order;
}

/** An order is decided by the clinic it was placed with, while the clinics are kept separate. */
async function waitingOrder(tx: Database, id: string, branchId: string) {
  const [order] = await tx.select().from(giftCardOrders).where(and(eq(giftCardOrders.id, id), listedAt(giftCardOrders, branchId))).for("update");
  if (!order) throw new ClinicError("not_found");
  if (order.status !== "waiting") throw new ClinicError("order_decided");
  return order;
}

/** The money is here: sells the card and sends it on its way. */
export async function payGiftOrder(tx: Database, input: { branchId: string; orderId: string; tender: Tender; tenderName?: string | null }, actor: CheckoutActor) {
  const order = await waitingOrder(tx, input.orderId, input.branchId);
  const { onlineGifts, giftCards: rules } = await loadOptions(tx, input.branchId);
  const days = onlineGifts.expiryDays || (rules.requireExpiry ? 365 : 0);
  const expiresOn = days ? addDay(today(), days) : null;
  const code = await freshCardCode(tx);
  const ticket = await openTransaction(tx, { branchId: input.branchId, clientId: null }, actor.id);
  await saveCheckoutLines(tx, { ticketId: ticket.id, services: [], extras: [{ kind: "gift_card", code, amount: order.amount, expiresOn }] }, actor);
  await closeTicket(tx, { ticketId: ticket.id, payments: [{ tender: input.tender, tenderName: input.tenderName, amount: order.amount }] }, actor);
  const [card] = await tx.select({ id: giftCards.id }).from(giftCards).where(eq(giftCards.code, code));
  await tx
    .update(giftCardOrders)
    .set({ status: "paid", giftCardId: card.id, ticketId: ticket.id, decidedAt: new Date(), decidedBy: actor.id })
    .where(eq(giftCardOrders.id, order.id));

  const setup = await mailSetupOf(tx, input.branchId);
  const t = translator(setup.locale);
  const picture = /^[0-9a-f-]{36}$/u.test(order.design) ? `![${setup.brand.replace(/[[\]\n]/gu, "")}](image:${order.design})\n\n` : "";
  const blanks = {
    client: order.senderName, clinic: setup.clinic, phone: setup.phone ?? "", amount: formatMoney(order.amount), number: order.orderNumber,
    code: code.replace(/(.{4})(?=.)/gu, "$1-"), until: expiresOn ? formatExpiry(expiresOn, setup.locale) : t("clinic.giftCard.noExpiry"),
    recipient: order.recipientName ?? order.senderName, message: order.message ?? "", link: setup.page("/book/gift-cards/balance"),
  };
  const send = async (kind: string, to: { email: string | null; phone: string | null }, lead = "") => {
    const words = wordsFor(t, kind, { subject: null, body: null });
    const row = { kind, subject: fill(words.subject, blanks), body: lead + fill(words.body, blanks), ticketId: ticket.id, createdBy: actor.id };
    if (to.email && setup.configured) await enqueue(tx, { ...row, channel: "email", recipient: to.email });
    else if (to.phone) await enqueue(tx, { ...row, body: fill(words.body, blanks), channel: "whatsapp", recipient: to.phone });
  };
  const forSomeoneElse = order.recipientEmail != null || order.recipientPhone != null;
  // The code goes to whoever it is for. The buyer of a present is told it went.
  await send("gift_card", forSomeoneElse ? { email: order.recipientEmail, phone: order.recipientPhone } : { email: order.senderEmail, phone: order.senderPhone }, picture);
  if (forSomeoneElse) await send("gift_paid", { email: order.senderEmail, phone: order.senderPhone });
  return { ...order, code, ticketId: ticket.id };
}

export async function cancelGiftOrder(tx: Database, id: string, branchId: string, actorId: string) {
  const order = await waitingOrder(tx, id, branchId);
  await tx.update(giftCardOrders).set({ status: "cancelled", decidedAt: new Date(), decidedBy: actorId }).where(eq(giftCardOrders.id, id));
  return order;
}

export const listGiftOrders = (tx: Database, branchId: string) =>
  tx
    .select({
      id: giftCardOrders.id, number: giftCardOrders.orderNumber, amount: giftCardOrders.amount, senderName: giftCardOrders.senderName, senderPhone: giftCardOrders.senderPhone,
      senderEmail: giftCardOrders.senderEmail, recipientName: giftCardOrders.recipientName, recipientEmail: giftCardOrders.recipientEmail, recipientPhone: giftCardOrders.recipientPhone,
      message: giftCardOrders.message, status: giftCardOrders.status, createdAt: giftCardOrders.createdAt, ticketId: giftCardOrders.ticketId, code: giftCards.code,
    })
    .from(giftCardOrders)
    .leftJoin(giftCards, eq(giftCards.id, giftCardOrders.giftCardId))
    .where(listedAt(giftCardOrders, branchId))
    .orderBy(sql`${giftCardOrders.status} <> 'waiting'`, desc(giftCardOrders.createdAt))
    .limit(200);
