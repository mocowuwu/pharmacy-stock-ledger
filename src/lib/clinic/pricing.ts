import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  clients,
  discountLevels,
  items,
  loyaltyRewards,
  promotions,
  services,
  ticketDiscounts,
  ticketLines,
  ticketPromotions,
  ticketRewards,
  tickets,
} from "@/db/schema";
import { today } from "@/lib/format/date";
import { activeTax } from "@/lib/stock/sale";
import { applyDiscounts, type DiscountContext, type DiscountLine } from "./discounts";
import { membershipWorks, runningMembership } from "./memberships";

/**
 * What discounts a ticket is entitled to, and writing them onto its lines.
 *
 * Runs whenever a ticket's lines change, whoever changed them, so a booking
 * made at the desk, moved on the book or opened at checkout shows the same
 * price. A closed ticket is never repriced.
 */

type TicketRow = typeof tickets.$inferSelect;
type LineRow = typeof ticketLines.$inferSelect;

export const discountLine = (l: LineRow): DiscountLine => ({
  key: l.id,
  kind: l.kind,
  qty: l.qty,
  unitPrice: l.unitPrice,
  manualDiscount: l.manualDiscount,
  taxable: l.taxable,
  serviceId: l.serviceId,
  itemId: l.itemId,
  packageId: l.packageId,
});

/** The discounts a client brings with them, whatever they buy. */
export async function standingDiscounts(
  tx: Database,
  clientId: string | null,
): Promise<Pick<DiscountContext, "client" | "membership">> {
  if (!clientId) return { client: null, membership: null };
  const [client] = await tx
    .select({ service: clients.serviceDiscountBps, product: clients.productDiscountBps, note: clients.discountNote, categories: clients.categoryDiscounts, levelId: clients.discountLevelId })
    .from(clients)
    .where(eq(clients.id, clientId));
  const [level] = client?.levelId
    ? await tx.select().from(discountLevels).where(and(eq(discountLevels.id, client.levelId), isNull(discountLevels.archivedAt)))
    : [];
  // Their own rate or their level's, whichever is better for them. A rate set
  // for one category on the patient still stands over both.
  const service = Math.max(client?.service ?? 0, level?.serviceDiscountBps ?? 0);
  const product = Math.max(client?.product ?? 0, level?.productDiscountBps ?? 0);
  const fromLevel = level && level.serviceDiscountBps >= (client?.service ?? 0) && level.productDiscountBps >= (client?.product ?? 0);
  const membership = await runningMembership(tx, clientId);
  const rates = (kind: "service" | "product") =>
    new Map(client?.categories.filter((c) => c.kind === kind).map((c) => [c.categoryId, c.bps]));
  const [serviceRates, productRates] = [rates("service"), rates("product")];
  const serviceRows = serviceRates.size
    ? await tx.select({ id: services.id, categoryId: services.categoryId }).from(services).where(inArray(services.categoryId, [...serviceRates.keys()]))
    : [];
  const itemRows = productRates.size
    ? await tx.select({ id: items.id, categoryId: items.categoryId }).from(items).where(inArray(items.categoryId, [...productRates.keys()]))
    : [];
  const spelled = (list: Array<{ id: string; categoryId: string | null }>, of: Map<string, number>) =>
    Object.fromEntries(list.map((row) => [row.id, of.get(row.categoryId!)!]));
  return {
    client: client && (service || product || client.categories.length)
      ? {
          name: fromLevel ? level.name : client.note, serviceBps: service, productBps: product,
          byService: spelled(serviceRows, serviceRates), byItem: spelled(itemRows, productRates),
        }
      : null,
    membership: membership && membershipWorks(membership.state) && (membership.serviceDiscountBps || membership.productDiscountBps)
      ? { name: membership.name, serviceBps: membership.serviceDiscountBps, productBps: membership.productDiscountBps }
      : null,
  };
}

export async function pricingContext(tx: Database, ticket: TicketRow) {
  const [standing, promos, rewards, tax] = [
    await standingDiscounts(tx, ticket.clientId),
    await tx
      .select({ promo: promotions })
      .from(ticketPromotions)
      .innerJoin(promotions, eq(promotions.id, ticketPromotions.promotionId))
      .where(eq(ticketPromotions.ticketId, ticket.id))
      .orderBy(asc(ticketPromotions.sortOrder)),
    await tx
      .select({ reward: loyaltyRewards, points: ticketRewards.points })
      .from(ticketRewards)
      .innerJoin(loyaltyRewards, eq(loyaltyRewards.id, ticketRewards.rewardId))
      .where(eq(ticketRewards.ticketId, ticket.id))
      .orderBy(asc(ticketRewards.points)),
    await activeTax(tx, today()),
  ];
  return {
    ...standing,
    skipStanding: ticket.skipStanding,
    promotions: promos.map((p) => p.promo),
    rewards: rewards.map((r) => ({ ...r.reward, points: r.points })),
    ticketBps: ticket.ticketDiscountBps,
    ticketAmount: ticket.ticketDiscount,
    tax: tax ? { mode: tax.mode, rateBps: tax.rate.rateBps } : null,
  } satisfies DiscountContext;
}

export async function repriceTicket(tx: Database, ticketId: string) {
  const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, ticketId));
  const lines = await tx
    .select()
    .from(ticketLines)
    .where(eq(ticketLines.ticketId, ticketId))
    .orderBy(asc(ticketLines.sortOrder), asc(ticketLines.id));
  const result = applyDiscounts(lines.map(discountLine), await pricingContext(tx, ticket));

  await tx.delete(ticketDiscounts).where(eq(ticketDiscounts.ticketId, ticketId));
  for (const line of lines) {
    const discount = result.byLine.get(line.id)!;
    if (discount !== line.discount) {
      await tx.update(ticketLines).set({ discount }).where(eq(ticketLines.id, line.id));
    }
  }
  if (result.parts.length > 0) {
    await tx.insert(ticketDiscounts).values(
      result.parts.map(({ key, ...part }) => ({ ticketId, lineId: key, ...part })),
    );
  }
  return result;
}
