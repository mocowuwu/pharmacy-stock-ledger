import { asc, eq, inArray } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  clients,
  items,
  loyaltyRewards,
  packages,
  promotions,
  services,
  ticketLines,
  ticketPromotions,
  ticketRewards,
  tickets,
} from "@/db/schema";
import { clockIn, localDay, parseClock } from "@/lib/attendance/schedule";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { assertListed } from "@/lib/branches/separate";
import { pharmacyTimezone } from "@/lib/format/date";
import { promotionRefusal } from "./discounts";
import { PROMOTION_SCOPES, type PromotionScope } from "./enums";
import { ClinicError } from "./errors";
import { pointsBalance } from "./loyalty";
import { loadOptions } from "./options";
import { discountLine } from "./pricing";

export type PromotionInput = {
  id?: string | null;
  name: string;
  percent: boolean;
  value: number;
  scope: PromotionScope;
  afterTax: boolean;
  serviceIds: string[];
  itemIds: string[];
  packageIds: string[];
  employeeIds: string[];
  categories: string[];
  startsOn?: string | null;
  endsOn?: string | null;
  fromMinute?: number | null;
  toMinute?: number | null;
  combinable: boolean;
};

const isDay = (value: string | null) => value == null || /^\d{4}-\d{2}-\d{2}$/u.test(value);

/** What a promotion is for has to be on the same clinic's list. */
async function assertChoices(tx: Database, input: Pick<PromotionInput, "serviceIds" | "itemIds" | "packageIds">, branchId: string) {
  await assertListed(tx, services, input.serviceIds, branchId, "service_not_found");
  await assertListed(tx, items, input.itemIds, branchId, "item_not_found");
  await assertListed(tx, packages, input.packageIds, branchId, "package_not_found");
}

export async function savePromotion(tx: Database, input: PromotionInput, actorId: string, branchId: string = MAIN_BRANCH_ID) {
  const name = input.name.trim();
  if (!name) throw new ClinicError("name_required");
  if (!Number.isInteger(input.value) || input.value <= 0 || (input.percent && input.value > 10_000)) {
    throw new ClinicError("invalid_discount");
  }
  if (!PROMOTION_SCOPES.includes(input.scope)) throw new ClinicError("invalid_setting");
  const startsOn = input.startsOn || null;
  const endsOn = input.endsOn || null;
  if (!isDay(startsOn) || !isDay(endsOn) || (startsOn && endsOn && endsOn < startsOn)) throw new ClinicError("invalid_date");
  const from = input.fromMinute ?? null;
  const to = input.toMinute ?? null;
  if ((from == null) !== (to == null) || (from != null && (from < 0 || to! > 1440 || to! <= from))) {
    throw new ClinicError("invalid_time");
  }
  const values = {
    name, percent: input.percent, value: input.value, scope: input.scope,
    // A percentage of the price is the same either side of the tax.
    afterTax: input.afterTax && !input.percent,
    serviceIds: input.scope === "products" ? [] : input.serviceIds,
    itemIds: input.scope === "services" ? [] : input.itemIds,
    packageIds: input.packageIds, employeeIds: input.employeeIds, categories: input.categories,
    startsOn, endsOn, fromMinute: from, toMinute: to, combinable: input.combinable,
  };
  if (!input.id) {
    await assertChoices(tx, values, branchId);
    const [row] = await tx.insert(promotions).values({ ...values, branchId, createdBy: actorId }).returning();
    return row;
  }
  const [used] = await tx.select({ id: ticketPromotions.ticketId }).from(ticketPromotions).where(eq(ticketPromotions.promotionId, input.id)).limit(1);
  if (used) throw new ClinicError("promotion_used");
  const [row] = await tx.update(promotions).set(values).where(eq(promotions.id, input.id)).returning();
  if (!row) throw new ClinicError("promotion_not_found");
  await assertChoices(tx, values, row.branchId);
  return row;
}

export async function setPromotionActive(tx: Database, id: string, active: boolean) {
  const [row] = await tx.update(promotions).set({ active }).where(eq(promotions.id, id)).returning();
  if (!row) throw new ClinicError("promotion_not_found");
  return row;
}

export type TicketDiscountInput = {
  promotionIds: string[];
  rewardIds: string[];
  skipStanding: boolean;
  ticketBps: number;
  ticketAmount: number;
};

/** When a ticket's visit is, or now for a sale at the desk. */
export function ticketMoment(startsAt: Date | null) {
  const zone = pharmacyTimezone();
  const at = startsAt ?? new Date();
  return { day: localDay(at, zone), minute: parseClock(clockIn(at, zone)) ?? 0 };
}

/**
 * Puts promotions, rewards and the whole-ticket discount on an open ticket.
 *
 * One already on it stays whatever has happened to the promotion since: it was
 * promised to the client. Only one being added now has to be allowed now.
 */
export async function setTicketDiscounts(
  tx: Database,
  ticketId: string,
  input: TicketDiscountInput,
  actor: { id: string; mayPrice?: boolean },
) {
  const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, ticketId));
  const bps = input.ticketBps;
  const amount = input.ticketAmount;
  if (bps !== ticket.ticketDiscountBps || amount !== ticket.ticketDiscount) {
    if (!actor.mayPrice) throw new ClinicError("price_not_allowed");
    if (!Number.isInteger(bps) || bps < 0 || bps > 10_000 || !Number.isInteger(amount) || amount < 0 || (bps > 0 && amount > 0)) {
      throw new ClinicError("invalid_discount");
    }
  }
  await tx
    .update(tickets)
    .set({ ticketDiscountBps: bps, ticketDiscount: amount, skipStanding: input.skipStanding })
    .where(eq(tickets.id, ticketId));

  const wanted = [...new Set(input.promotionIds)];
  const before = await tx.select().from(ticketPromotions).where(eq(ticketPromotions.ticketId, ticketId)).orderBy(asc(ticketPromotions.sortOrder));
  const rows = wanted.length ? await tx.select().from(promotions).where(inArray(promotions.id, wanted)) : [];
  if (rows.length !== wanted.length) throw new ClinicError("promotion_not_found");
  if (wanted.length > 1) {
    const alone = rows.find((r) => !r.combinable);
    if (alone) throw new ClinicError("promotion_alone", { name: alone.name });
  }
  const added = rows.filter((r) => !before.some((b) => b.promotionId === r.id));
  if (added.length > 0) {
    await assertListed(tx, promotions, added.map((r) => r.id), ticket.branchId, "promotion_not_found");
    const lines = await tx.select().from(ticketLines).where(eq(ticketLines.ticketId, ticketId));
    const [client] = ticket.clientId
      ? await tx.select({ category: clients.category }).from(clients).where(eq(clients.id, ticket.clientId))
      : [];
    for (const promo of added) {
      const refusal = promotionRefusal(promo, {
        at: ticketMoment(ticket.startsAt),
        clientCategory: client?.category ?? null,
        actorId: actor.id,
        lines: lines.map(discountLine),
      });
      if (refusal) throw new ClinicError(refusal, { name: promo.name });
    }
  }
  await tx.delete(ticketPromotions).where(eq(ticketPromotions.ticketId, ticketId));
  if (wanted.length > 0) {
    await tx.insert(ticketPromotions).values(
      wanted.map((promotionId, i) => ({
        ticketId, promotionId, sortOrder: i,
        addedBy: before.find((b) => b.promotionId === promotionId)?.addedBy ?? actor.id,
      })),
    );
  }

  const had = await tx.delete(ticketRewards).where(eq(ticketRewards.ticketId, ticketId)).returning({ id: ticketRewards.rewardId });
  const rewardIds = [...new Set(input.rewardIds)];
  if (rewardIds.length > 0) {
    if (!ticket.clientId) throw new ClinicError("client_required");
    if (!(await loadOptions(tx, ticket.branchId)).loyalty.enabled) throw new ClinicError("loyalty_off");
    const rewards = await tx.select().from(loyaltyRewards).where(inArray(loyaltyRewards.id, rewardIds));
    if (rewards.length !== rewardIds.length || rewards.some((r) => r.archivedAt)) throw new ClinicError("reward_not_found");
    await assertListed(tx, loyaltyRewards, rewardIds.filter((id) => !had.some((r) => r.id === id)), ticket.branchId, "reward_not_found");
    // Checked again when the ticket closes, with the client's row held.
    if ((await pointsBalance(tx, ticket.clientId)) < rewards.reduce((sum, r) => sum + r.points, 0)) {
      throw new ClinicError("points_short");
    }
    await tx.insert(ticketRewards).values(rewards.map((r) => ({ ticketId, rewardId: r.id, points: r.points })));
  }
}
