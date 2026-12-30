import "server-only";

import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import { clinicImages, giftCards } from "@/db/schema";
import { giftCardBalance, normaliseCardCode } from "@/lib/clinic/checkout";
import { ClinicError } from "@/lib/clinic/errors";
import { DESIGNS, placeGiftOrder } from "@/lib/clinic/gift-orders";
import { today } from "@/lib/format/date";
import { limited, noteFrom, openClinic, publicClinic, shaped } from "./public";
import { sendSoon } from "./write";

/** The page that takes orders for gift cards, for anybody. */
export async function giftPage() {
  const { db, on, options, name, phone, logo } = await publicClinic();
  const { onlineGifts, site } = options;
  if (!on || !onlineGifts.enabled) return { name, phone, logo, color: onlineGifts.color, shop: null };
  const own = await db.select({ id: clinicImages.id }).from(clinicImages).where(and(eq(clinicImages.kind, "gift_card"), isNull(clinicImages.removedAt))).orderBy(asc(clinicImages.sortOrder));
  return { name, phone, logo, color: onlineGifts.color, shop: { ...onlineGifts, payWords: site.payWords, designs: [...own.map((i) => i.id), ...DESIGNS] } };
}
export type GiftShop = NonNullable<Awaited<ReturnType<typeof giftPage>>["shop"]>;

const text = (max: number) => z.string().max(max).nullish();
const orderInput = z.object({
  amount: z.number().int(), design: z.string().max(40), senderName: z.string().max(120), senderPhone: z.string().max(40), senderEmail: text(200),
  recipientName: text(120), recipientEmail: text(200), recipientPhone: text(40), message: text(500), agreed: z.boolean(),
});
export async function orderGift(input: z.input<typeof orderInput>) {
  const { agreed, ...typed } = shaped(orderInput, input);
  const { db, options } = await openClinic();
  if (options.onlineGifts.policy && !agreed) throw new ClinicError("policy_not_accepted");
  await limited("gift", 5, 60);
  const order = await db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const row = await placeGiftOrder(tx, typed);
    await noteFrom(tx, "gift card page", "gift_ordered", "gift_card_orders", row.id, { number: row.orderNumber, amount: row.amount });
    return row;
  });
  sendSoon();
  return { number: order.orderNumber, amount: order.amount };
}

/** What is left on a card, for whoever holds its number. Few tries: a number that can be guessed is money that can be taken. */
export async function giftBalance(input: unknown) {
  const typed = shaped(z.string().max(40), input);
  await limited("balance", 6, 15);
  const { db } = await openClinic();
  const code = normaliseCardCode(typed);
  const [card] = await db.select().from(giftCards).where(sql`upper(${giftCards.code}) = ${code}`);
  if (!card || card.disabledAt) throw new ClinicError("gift_card_not_found");
  return { balance: await giftCardBalance(db, card.id), expiresOn: card.expiresOn, expired: card.expiresOn != null && card.expiresOn < today() };
}
