import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clients, loyaltyEntries, loyaltyRewards, services, items, ticketRewards } from "@/db/schema";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { assertListed, listedAt } from "@/lib/branches/separate";
import { pointsFor } from "./discounts";
import type { RewardKind } from "./enums";
import { ClinicError } from "./errors";
import { loadOptions } from "./options";

/** Loyalty points: earned on what is spent, given for referrals, spent on rewards. */

export async function pointsBalance(tx: Database, clientId: string): Promise<number> {
  const [row] = await tx
    .select({ sum: sql<string>`coalesce(sum(${loyaltyEntries.delta}), 0)` })
    .from(loyaltyEntries)
    .where(eq(loyaltyEntries.clientId, clientId));
  return Number(row?.sum ?? 0);
}

/** A correction by hand. Always says why. */
export async function adjustPoints(
  tx: Database,
  input: { clientId: string; delta: number; comment: string },
  actorId: string,
) {
  if (!Number.isInteger(input.delta) || input.delta === 0) throw new ClinicError("invalid_amount");
  if (!input.comment.trim()) throw new ClinicError("reason_required");
  const [client] = await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, input.clientId)).for("update");
  if (!client) throw new ClinicError("client_not_found");
  await tx.insert(loyaltyEntries).values({
    clientId: client.id, delta: input.delta, kind: "manual", comment: input.comment.trim(), createdBy: actorId,
  });
  return pointsBalance(tx, client.id);
}

export async function saveReward(
  tx: Database,
  input: {
    id?: string | null; kind: RewardKind; points: number;
    amount?: number | null; serviceId?: string | null; itemId?: string | null;
  },
  branchId: string = MAIN_BRANCH_ID,
) {
  const positive = (n: number | null | undefined): n is number => Number.isInteger(n) && n! > 0;
  if (!positive(input.points)) throw new ClinicError("invalid_quantity");
  let name = "";
  if (input.kind === "discount") {
    if (!positive(input.amount)) throw new ClinicError("invalid_amount");
    name = `Rp ${input.amount.toLocaleString("id-ID")}`;
  } else if (input.kind === "service") {
    const [service] = await tx.select({ name: services.name }).from(services).where(eq(services.id, input.serviceId ?? ""));
    if (!service) throw new ClinicError("service_not_found");
    name = service.name;
  } else {
    const [item] = await tx
      .select({ name: items.genericName, strength: items.strength })
      .from(items)
      .where(eq(items.id, input.itemId ?? ""));
    if (!item) throw new ClinicError("item_not_found");
    name = `${item.name}${item.strength ? ` ${item.strength}` : ""}`;
  }
  const values = {
    kind: input.kind,
    name,
    points: input.points,
    amount: input.kind === "discount" ? input.amount! : null,
    serviceId: input.kind === "service" ? input.serviceId! : null,
    itemId: input.kind === "product" ? input.itemId! : null,
  };
  const [row] = input.id
    ? await tx.update(loyaltyRewards).set(values).where(eq(loyaltyRewards.id, input.id)).returning()
    : await tx.insert(loyaltyRewards).values({ ...values, branchId }).returning();
  if (!row) throw new ClinicError("reward_not_found");
  await assertListed(tx, services, [values.serviceId], row.branchId, "service_not_found");
  await assertListed(tx, items, [values.itemId], row.branchId, "item_not_found");
  return row;
}

export async function activeRewards(tx: Database, branchId: string) {
  return tx.select().from(loyaltyRewards).where(and(isNull(loyaltyRewards.archivedAt), listedAt(loyaltyRewards, branchId))).orderBy(asc(loyaltyRewards.points), asc(loyaltyRewards.name));
}

/**
 * Points for whoever sent a new client, once per client for good.
 *
 * The unique index on the referred client is what makes that true: changing
 * who referred them afterwards moves no points.
 */
export async function creditReferral(tx: Database, referred: { id: string; referredBy: string | null; branchId: string }, actorId: string) {
  if (!referred.referredBy) return false;
  const { loyalty } = await loadOptions(tx, referred.branchId);
  if (!loyalty.enabled || loyalty.referralPoints === 0) return false;
  const [entry] = await tx
    .insert(loyaltyEntries)
    .values({
      clientId: referred.referredBy, delta: loyalty.referralPoints, kind: "referral", referredId: referred.id, createdBy: actorId,
    })
    .onConflictDoNothing()
    .returning({ id: loyaltyEntries.id });
  if (!entry) return false;
  await tx
    .update(clients)
    .set({ referralCreditedAt: new Date(), referralCreditedBy: actorId })
    .where(eq(clients.id, referred.id));
  return true;
}

/** Ticks a referral off as thanked for, when the thanks was not points. */
export async function markReferralCredited(tx: Database, clientId: string, actorId: string) {
  const [row] = await tx
    .update(clients)
    .set({ referralCreditedAt: new Date(), referralCreditedBy: actorId })
    .where(and(eq(clients.id, clientId), isNull(clients.referralCreditedAt), sql`${clients.referredBy} is not null`))
    .returning({ id: clients.id });
  if (!row) throw new ClinicError("referral_done");
  return row;
}

/** Spends the rewards on a ticket and adds what it earned. The client is locked. */
export async function settlePoints(
  tx: Database,
  input: { ticketId: string; branchId: string; clientId: string; services: number; products: number },
  actorId: string,
) {
  const spent = await tx
    .select({ points: ticketRewards.points, name: loyaltyRewards.name })
    .from(ticketRewards)
    .innerJoin(loyaltyRewards, eq(loyaltyRewards.id, ticketRewards.rewardId))
    .where(eq(ticketRewards.ticketId, input.ticketId));
  const needed = spent.reduce((sum, s) => sum + s.points, 0);
  if (needed > 0 && (await pointsBalance(tx, input.clientId)) < needed) throw new ClinicError("points_short");
  for (const reward of spent) {
    await tx.insert(loyaltyEntries).values({
      clientId: input.clientId, delta: -reward.points, kind: "redeemed", ticketId: input.ticketId, comment: reward.name, createdBy: actorId,
    });
  }
  const { loyalty } = await loadOptions(tx, input.branchId);
  const earned = pointsFor(loyalty, input);
  if (earned > 0) {
    await tx.insert(loyaltyEntries).values({
      clientId: input.clientId, delta: earned, kind: "earned", ticketId: input.ticketId, createdBy: actorId,
    });
  }
  return { earned, spent: needed };
}

/** Undoes a voided ticket's points. The balance may go below zero, and says so. */
export async function unwindPoints(tx: Database, ticketId: string, actorId: string) {
  const rows = await tx
    .select({ clientId: loyaltyEntries.clientId, sum: sql<number>`sum(${loyaltyEntries.delta})::int` })
    .from(loyaltyEntries)
    .where(eq(loyaltyEntries.ticketId, ticketId))
    .groupBy(loyaltyEntries.clientId);
  for (const row of rows) {
    if (row.sum === 0) continue;
    await tx.insert(loyaltyEntries).values({
      clientId: row.clientId, delta: -row.sum, kind: "void", ticketId, createdBy: actorId,
    });
  }
}
