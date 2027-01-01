import "server-only";

import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import { clinicImages, giftCards } from "@/db/schema";
import { clinicCards } from "@/lib/branches/branches";
import { listedAt } from "@/lib/branches/separate";
import { giftCardBalance, normaliseCardCode } from "@/lib/clinic/checkout";
import { ClinicError } from "@/lib/clinic/errors";
import { DESIGNS, placeGiftOrder } from "@/lib/clinic/gift-orders";
import { loadOptions } from "@/lib/clinic/options";
import { picturesOf } from "@/lib/clinic/pictures";
import { today } from "@/lib/format/date";
import { limited, noteFrom, openClinic, publicClinic, shaped } from "./public";
import { sendSoon } from "./write";

/**
 * The clinics that sell cards on a page of their own, asked only while they are
 * kept separate: a card is then good only where it was sold. While they are one
 * it is good at all of them, and there is nothing to choose.
 */
async function sellers(db: Database) {
  const cards = (await clinicCards(db)).map(({ id, name, address, phone }) => ({ id, name, address, phone }));
  const options = await Promise.all(cards.map((c) => loadOptions(db, c.id)));
  return cards.filter((_, i) => options[i].onlineGifts.enabled);
}

/** The page that takes orders for gift cards, for anybody. */
export async function giftPage(wanted?: string) {
  const first = await publicClinic(wanted);
  const clinics = first.on && first.own && first.own !== wanted ? await sellers(first.db) : [];
  const { db, on, options, name, business, phone, logo, own, home } = clinics.length === 1 ? await publicClinic(clinics[0].id) : first;
  const { onlineGifts, site } = options;
  const look = { name, phone, logo, color: onlineGifts.color, own, clinics: [], at: null };
  if (clinics.length > 1) return { ...look, name: business, clinics, shop: null };
  if (!on || !onlineGifts.enabled) return { ...look, shop: null };
  const pictures = await db.select({ id: clinicImages.id }).from(clinicImages).where(and(eq(clinicImages.kind, "gift_card"), picturesOf(home))).orderBy(asc(clinicImages.sortOrder));
  return { ...look, shop: { ...onlineGifts, payWords: site.payWords, designs: [...pictures.map((i) => i.id), ...DESIGNS] }, at: own ? { id: own, name: name ?? "" } : null };
}
export type GiftShop = NonNullable<Awaited<ReturnType<typeof giftPage>>["shop"]>;

const text = (max: number) => z.string().max(max).nullish();
const orderInput = z.object({
  clinic: z.uuid().nullish(),
  amount: z.number().int(), design: z.string().max(40), senderName: z.string().max(120), senderPhone: z.string().max(40), senderEmail: text(200),
  recipientName: text(120), recipientEmail: text(200), recipientPhone: text(40), message: text(500), agreed: z.boolean(),
});
export async function orderGift(input: z.input<typeof orderInput>) {
  const { agreed, clinic, ...typed } = shaped(orderInput, input);
  const first = await openClinic(clinic);
  const clinics = first.own && first.own !== clinic ? await sellers(first.db) : [];
  if (clinics.length > 1) throw new ClinicError("clinic_required");
  const { db, options, home } = clinics.length ? await openClinic(clinics[0].id) : first;
  if (options.onlineGifts.policy && !agreed) throw new ClinicError("policy_not_accepted");
  await limited("gift", 5, 60);
  const order = await db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const row = await placeGiftOrder(tx, typed, home);
    await noteFrom(tx, "gift card page", "gift_ordered", "gift_card_orders", row.id, { number: row.orderNumber, amount: row.amount });
    return row;
  });
  sendSoon();
  return { number: order.orderNumber, amount: order.amount };
}

/** What is left on a card, for whoever holds its number. Few tries: a number that can be guessed is money that can be taken. */
export async function giftBalance(input: unknown, clinic?: unknown) {
  const typed = shaped(z.string().max(40), input);
  await limited("balance", 6, 15);
  const at = shaped(z.uuid().nullish(), clinic);
  const { db, own } = await openClinic(at);
  const code = normaliseCardCode(typed);
  // Asked on one clinic's page, only about the cards that are good there.
  const [card] = await db.select().from(giftCards).where(and(sql`upper(${giftCards.code}) = ${code}`, own && own === at ? listedAt(giftCards, own) : undefined));
  if (!card || card.disabledAt) throw new ClinicError("gift_card_not_found");
  return { balance: await giftCardBalance(db, card.id), expiresOn: card.expiresOn, expired: card.expiresOn != null && card.expiresOn < today() };
}
