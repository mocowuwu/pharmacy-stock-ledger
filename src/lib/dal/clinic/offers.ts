import "server-only";

import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import {
  clients,
  clinicEmployees,
  giftCardEntries,
  giftCards,
  items,
  loyaltyEntries,
  loyaltyRewards,
  membershipPeriods,
  membershipPlans,
  membershipPlanServices,
  memberships,
  membershipUses,
  packages,
  packageUses,
  clientPackageItems,
  clientPackages,
  promotions,
  services,
  ticketPromotions,
  tickets,
  users,
} from "@/db/schema";
import { can, type Permission } from "@/lib/auth/permissions";
import { isUuid } from "@/lib/format/ids";
import { today } from "@/lib/format/date";
import { correctSessions, giftCardBalance } from "@/lib/clinic/checkout";
import { ClinicError } from "@/lib/clinic/errors";
import { activeRewards, adjustPoints, markReferralCredited, pointsBalance, saveReward } from "@/lib/clinic/loyalty";
import {
  endMembership,
  membershipState,
  pauseMembership,
  resumeMembership,
  savePlan,
  type PlanInput,
} from "@/lib/clinic/memberships";
import { loadOptions, saveOptions, type OptionSection } from "@/lib/clinic/options";
import { savePromotion, setPromotionActive, type PromotionInput } from "@/lib/clinic/promotions";
import { clinicRead, clinicWrite } from "./write";

/** Everything the clinic sells ahead of time or gives away: promotions, points, memberships, gift cards. */

const clientName = sql<string>`trim(${clients.firstName} || ' ' || ${clients.lastName})`;
const itemName = sql<string>`trim(${items.genericName} || ' ' || coalesce(${items.strength}, ''))`;

/* --------------------------------------------------------------- choosing */

/** Services, products and packages for the pickers on the screens below. */
export async function offerChoices() {
  const { db } = await clinicRead("clinic.manage");
  const [serviceRows, packs, people, categories] = await Promise.all([
    db.select({ id: services.id, code: services.code, name: services.name, price: services.price }).from(services)
      .where(isNull(services.archivedAt)).orderBy(asc(services.name)),
    db.select({ id: packages.id, name: packages.name, price: packages.price }).from(packages)
      .where(isNull(packages.archivedAt)).orderBy(asc(packages.name)),
    db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName }).from(clinicEmployees)
      .where(eq(clinicEmployees.active, true)).orderBy(asc(clinicEmployees.displayName)),
    db.selectDistinct({ category: clients.category }).from(clients).where(and(isNotNull(clients.category), isNull(clients.mergedInto))),
  ]);
  return {
    services: serviceRows, packages: packs, employees: people,
    categories: categories.map((c) => c.category!).filter(Boolean).sort((a, b) => a.localeCompare(b)),
  };
}

/** Pharmacy items by name, with the price they sell at. */
export async function searchProducts(query: string) {
  const { db } = await clinicRead("clinic.manage");
  const text = query.trim();
  if (text.length < 2) return [];
  const like = `%${text.replace(/[\\%_]/gu, "\\$&")}%`;
  return db
    .select({ id: items.id, name: itemName, price: items.defaultPrice })
    .from(items)
    .where(and(eq(items.status, "active"), or(ilike(items.genericName, like), ilike(items.brandName, like), ilike(items.code, like))))
    .orderBy(asc(items.genericName))
    .limit(12);
}

/* ------------------------------------------------------------- promotions */

export async function listPromotions(options: { inactive?: boolean } = {}) {
  const { db } = await clinicRead("clinic.checkout");
  return db
    .select({
      promotion: promotions,
      used: sql<number>`(select count(*) from clinic.ticket_promotions p where p.promotion_id = "clinic"."promotions"."id")::int`,
    })
    .from(promotions)
    .where(eq(promotions.active, !options.inactive))
    .orderBy(desc(promotions.createdAt));
}

export async function readPromotion(id: string) {
  const { db } = await clinicRead("clinic.manage");
  const [promotion] = isUuid(id) ? await db.select().from(promotions).where(eq(promotions.id, id)) : [];
  if (!promotion) throw new ClinicError("promotion_not_found");
  const [products, used] = await Promise.all([
    promotion.itemIds.length
      ? db.select({ id: items.id, name: itemName, price: items.defaultPrice }).from(items).where(inArray(items.id, promotion.itemIds))
      : Promise.resolve([]),
    db.$count(ticketPromotions, eq(ticketPromotions.promotionId, id)),
  ]);
  return { promotion, products, used };
}

export async function writePromotion(input: PromotionInput) {
  return clinicWrite(
    "clinic.manage",
    (tx, session) => savePromotion(tx, input, session.user.id),
    (p) => ({
      action: input.id ? "promotion_edited" : "promotion_added", entityType: "promotions", entityId: p.id,
      after: { name: p.name, percent: p.percent, value: p.value, scope: p.scope },
    }),
  );
}

export async function switchPromotion(id: string, active: boolean) {
  return clinicWrite(
    "clinic.manage",
    (tx) => setPromotionActive(tx, id, active),
    (p) => ({ action: active ? "promotion_activated" : "promotion_deactivated", entityType: "promotions", entityId: p.id, after: { name: p.name } }),
  );
}

/* ---------------------------------------------------------------- options */

/** Which right each group of settings takes. All of them change what is charged. */
const OPTION_PERMISSION: Partial<Record<OptionSection, Permission>> = {};

export async function readClinicOptions() {
  const { db } = await clinicRead("clinic.view");
  return loadOptions(db);
}

export async function writeClinicOption(section: OptionSection, value: unknown) {
  return clinicWrite(
    OPTION_PERMISSION[section] ?? "clinic.manage",
    (tx, session) => saveOptions(tx, section, value, session.user.id),
    (saved) => ({ action: "option_saved", entityType: "settings", after: { section, value: saved } }),
  );
}

/* ---------------------------------------------------------------- loyalty */

export async function readLoyalty() {
  const { db } = await clinicRead("clinic.manage");
  const [options, rewards] = await Promise.all([loadOptions(db), activeRewards(db)]);
  return { rules: options.loyalty, rewards };
}

export async function writeReward(input: Parameters<typeof saveReward>[1]) {
  return clinicWrite(
    "clinic.manage",
    (tx) => saveReward(tx, input),
    (r) => ({ action: input.id ? "reward_edited" : "reward_added", entityType: "loyalty_rewards", entityId: r.id, after: { name: r.name, points: r.points } }),
  );
}

export async function archiveReward(id: string) {
  return clinicWrite(
    "clinic.manage",
    async (tx) => {
      const [row] = await tx.update(loyaltyRewards).set({ archivedAt: new Date() }).where(eq(loyaltyRewards.id, id)).returning();
      if (!row) throw new ClinicError("reward_not_found");
      return row;
    },
    (r) => ({ action: "reward_archived", entityType: "loyalty_rewards", entityId: r.id, after: { name: r.name } }),
  );
}

export async function editPoints(input: { clientId: string; delta: number; comment: string }) {
  return clinicWrite(
    "clinic.balance",
    (tx, session) => adjustPoints(tx, input, session.user.id),
    (balance) => ({ action: "points_adjusted", entityType: "clients", entityId: input.clientId, after: { ...input, balance } }),
  );
}

export async function readPoints(clientId: string) {
  const { db } = await clinicRead("clinic.clients");
  const [options, balance, entries] = await Promise.all([
    loadOptions(db),
    pointsBalance(db, clientId),
    db
      .select({
        id: loyaltyEntries.id, delta: loyaltyEntries.delta, kind: loyaltyEntries.kind, comment: loyaltyEntries.comment,
        createdAt: loyaltyEntries.createdAt, by: users.fullName, ticketId: tickets.id, ticket: tickets.ticketNumber,
        referred: sql<string | null>`(select trim(c.first_name || ' ' || c.last_name) from clinic.clients c where c.id = "clinic"."loyalty_entries"."referred_id")`,
      })
      .from(loyaltyEntries)
      .innerJoin(users, eq(users.id, loyaltyEntries.createdBy))
      .leftJoin(tickets, eq(tickets.id, loyaltyEntries.ticketId))
      .where(eq(loyaltyEntries.clientId, clientId))
      .orderBy(desc(loyaltyEntries.createdAt))
      .limit(200),
  ]);
  return { enabled: options.loyalty.enabled, balance, entries };
}

export async function thankReferral(clientId: string) {
  return clinicWrite(
    "clinic.clients",
    (tx, session) => markReferralCredited(tx, clientId, session.user.id),
    () => ({ action: "referral_credited", entityType: "clients", entityId: clientId }),
  );
}

/* ------------------------------------------------------------ memberships */

export async function listPlans(options: { archived?: boolean } = {}) {
  const { db } = await clinicRead("clinic.checkout");
  const [plans, included] = await Promise.all([
    db
      .select({
        plan: membershipPlans,
        members: sql<number>`(select count(*) from clinic.memberships m where m.plan_id = "clinic"."membership_plans"."id" and m.ended_on is null)::int`,
      })
      .from(membershipPlans)
      .where(options.archived ? isNotNull(membershipPlans.archivedAt) : isNull(membershipPlans.archivedAt))
      .orderBy(asc(membershipPlans.name)),
    db
      .select({ planId: membershipPlanServices.planId, serviceId: services.id, name: services.name, qty: membershipPlanServices.qty, commission: membershipPlanServices.commission })
      .from(membershipPlanServices)
      .innerJoin(services, eq(services.id, membershipPlanServices.serviceId))
      .orderBy(asc(services.name)),
  ]);
  return plans.map(({ plan, members }) => ({ ...plan, members, services: included.filter((s) => s.planId === plan.id) }));
}

export async function readPlan(id: string) {
  const { db } = await clinicRead("clinic.manage");
  const [plan] = isUuid(id) ? await db.select().from(membershipPlans).where(eq(membershipPlans.id, id)) : [];
  if (!plan) throw new ClinicError("plan_not_found");
  const included = await db.select().from(membershipPlanServices).where(eq(membershipPlanServices.planId, id));
  return { ...plan, services: included.map(({ serviceId, qty, commission }) => ({ serviceId, qty, commission })) };
}

export async function writePlan(input: PlanInput) {
  return clinicWrite(
    "clinic.manage",
    (tx, session) => savePlan(tx, input, session.user.id),
    (p) => ({ action: input.id ? "plan_edited" : "plan_added", entityType: "membership_plans", entityId: p.id, after: { name: p.name, price: p.price, everyMonths: p.everyMonths } }),
  );
}

export async function archivePlan(id: string, archived: boolean) {
  return clinicWrite(
    "clinic.manage",
    async (tx) => {
      const [row] = await tx.update(membershipPlans).set({ archivedAt: archived ? new Date() : null }).where(eq(membershipPlans.id, id)).returning();
      if (!row) throw new ClinicError("plan_not_found");
      return row;
    },
    (p) => ({ action: archived ? "plan_archived" : "plan_restored", entityType: "membership_plans", entityId: p.id, after: { name: p.name } }),
  );
}

const paidUntil = sql<string | null>`(select max(p.ends_on)::text from clinic.membership_periods p where p.membership_id = "clinic"."memberships"."id" and p.voided_at is null)`;

/** Everyone who bought a membership, running ones first. */
export async function listMemberships(options: { ended?: boolean } = {}) {
  const { db } = await clinicRead("clinic.checkout");
  const day = today();
  const rows = await db
    .select({ membership: memberships, paidUntil, clientId: clients.id, clientName, phone: clients.phone })
    .from(memberships)
    .innerJoin(clients, eq(clients.id, memberships.clientId))
    .orderBy(desc(memberships.createdAt))
    .limit(1000);
  return rows
    .map(({ membership, ...r }) => ({ ...membership, ...r, state: membershipState({ ...membership, paidUntil: r.paidUntil }, day) }))
    .filter((m) => (m.state === "ended") === Boolean(options.ended));
}

export async function readMembership(id: string) {
  const { session, db } = await clinicRead("clinic.checkout");
  const [row] = isUuid(id)
    ? await db
        .select({ membership: memberships, paidUntil, client: clients, soldBy: users.fullName })
        .from(memberships)
        .innerJoin(clients, eq(clients.id, memberships.clientId))
        .innerJoin(users, eq(users.id, memberships.createdBy))
        .where(eq(memberships.id, id))
    : [];
  if (!row) throw new ClinicError("membership_not_found");
  const [periods, uses] = await Promise.all([
    db
      .select({ period: membershipPeriods, ticket: tickets.ticketNumber, closedAt: tickets.closedAt })
      .from(membershipPeriods)
      .innerJoin(tickets, eq(tickets.id, membershipPeriods.ticketId))
      .where(eq(membershipPeriods.membershipId, id))
      .orderBy(desc(membershipPeriods.startsOn)),
    db
      .select({
        id: membershipUses.id, periodId: membershipUses.periodId, qty: membershipUses.qty, createdAt: membershipUses.createdAt,
        service: services.name, serviceId: services.id, ticketId: tickets.id, ticket: tickets.ticketNumber,
      })
      .from(membershipUses)
      .innerJoin(membershipPeriods, eq(membershipPeriods.id, membershipUses.periodId))
      .innerJoin(services, eq(services.id, membershipUses.serviceId))
      .innerJoin(tickets, eq(tickets.id, membershipUses.ticketId))
      .where(eq(membershipPeriods.membershipId, id))
      .orderBy(desc(membershipUses.createdAt)),
  ]);
  const { client } = row;
  const contact = can(session.grant, "clinic.clients");
  return {
    ...row.membership,
    paidUntil: row.paidUntil,
    state: membershipState({ ...row.membership, paidUntil: row.paidUntil }, today()),
    soldBy: row.soldBy,
    client: {
      id: client.id, name: `${client.firstName} ${client.lastName}`.trim(), number: client.clientNumber,
      phone: contact ? client.phone : null, email: contact ? client.email : null, address: contact ? client.address : null,
    },
    periods: periods.map(({ period, ...p }) => ({ ...period, ...p })),
    uses,
  };
}

export async function holdMembership(input: { membershipId: string; resumesOn?: string | null }) {
  return clinicWrite(
    "clinic.checkout",
    (tx) => pauseMembership(tx, input),
    (m) => ({ action: "membership_paused", entityType: "memberships", entityId: m.id, after: { resumesOn: input.resumesOn } }),
  );
}

export async function restartMembership(membershipId: string) {
  return clinicWrite(
    "clinic.checkout",
    (tx) => resumeMembership(tx, { membershipId }),
    (m) => ({ action: "membership_resumed", entityType: "memberships", entityId: m.id }),
  );
}

export async function finishMembership(input: Parameters<typeof endMembership>[1]) {
  return clinicWrite(
    "clinic.checkout",
    (tx, session) => endMembership(tx, input, session.user.id),
    (m) => ({ action: "membership_ended", entityType: "memberships", entityId: m.id, after: { when: input.when, reason: input.reason } }),
  );
}

export async function commentMembership(membershipId: string, comment: string) {
  return clinicWrite(
    "clinic.checkout",
    async (tx) => {
      const [row] = await tx.update(memberships).set({ comment: comment.trim() || null }).where(eq(memberships.id, membershipId)).returning();
      if (!row) throw new ClinicError("membership_not_found");
      return row;
    },
    (m) => ({ action: "membership_commented", entityType: "memberships", entityId: m.id }),
  );
}

/* ----------------------------------------------- prepaid visits, put right */

export async function fixSessions(input: Parameters<typeof correctSessions>[1]) {
  return clinicWrite(
    "clinic.balance",
    (tx, session) => correctSessions(tx, input, session.user.id),
    (item) => ({ action: "sessions_corrected", entityType: "client_package_items", entityId: input.itemId, after: { ...input, change: item.change } }),
  );
}

/** Every time one line of a package was used, and who said so. */
export async function readSessionHistory(itemId: string) {
  const { db } = await clinicRead("clinic.clients");
  if (!isUuid(itemId)) throw new ClinicError("package_not_found");
  const [item] = await db
    .select({ name: clientPackageItems.serviceName, qty: clientPackageItems.qty, boughtAt: clientPackages.createdAt, packageName: clientPackages.name, ticketId: tickets.id, ticket: tickets.ticketNumber })
    .from(clientPackageItems)
    .innerJoin(clientPackages, eq(clientPackages.id, clientPackageItems.clientPackageId))
    .innerJoin(tickets, eq(tickets.id, clientPackages.ticketId))
    .where(eq(clientPackageItems.id, itemId));
  if (!item) throw new ClinicError("package_not_found");
  const uses = await db
    .select({
      id: packageUses.id, qty: packageUses.qty, comment: packageUses.comment, createdAt: packageUses.createdAt,
      by: users.fullName, ticketId: tickets.id, ticket: tickets.ticketNumber,
    })
    .from(packageUses)
    .innerJoin(users, eq(users.id, packageUses.createdBy))
    .leftJoin(tickets, eq(tickets.id, packageUses.ticketId))
    .where(eq(packageUses.itemId, itemId))
    .orderBy(asc(packageUses.createdAt));
  return { ...item, uses };
}

/* ------------------------------------------------------------- gift cards */

export async function readGiftCard(id: string) {
  const { db } = await clinicRead("clinic.checkout");
  const [card] = isUuid(id) ? await db.select().from(giftCards).where(eq(giftCards.id, id)) : [];
  if (!card) throw new ClinicError("gift_card_not_found");
  const entries = await db
    .select({
      id: giftCardEntries.id, delta: giftCardEntries.delta, comment: giftCardEntries.comment, createdAt: giftCardEntries.createdAt,
      by: users.fullName, ticketId: tickets.id, ticket: tickets.ticketNumber, clientName: sql<string | null>`trim(${clients.firstName} || ' ' || ${clients.lastName})`,
    })
    .from(giftCardEntries)
    .innerJoin(users, eq(users.id, giftCardEntries.createdBy))
    .leftJoin(tickets, eq(tickets.id, giftCardEntries.ticketId))
    .leftJoin(clients, eq(clients.id, tickets.clientId))
    .where(eq(giftCardEntries.giftCardId, id))
    .orderBy(desc(giftCardEntries.createdAt));
  return { ...card, balance: entries.reduce((sum, e) => sum + e.delta, 0), entries };
}

/** Balance, expiry and comment, by hand. A changed balance is an entry with a reason. */
export async function editGiftCard(input: { id: string; balance: number; expiresOn: string | null; comment: string; reason: string }) {
  if (!Number.isInteger(input.balance) || input.balance < 0) throw new ClinicError("invalid_amount");
  if (input.expiresOn && !/^\d{4}-\d{2}-\d{2}$/u.test(input.expiresOn)) throw new ClinicError("invalid_date");
  return clinicWrite(
    "clinic.balance",
    async (tx, session) => {
      const [card] = await tx.select().from(giftCards).where(eq(giftCards.id, input.id)).for("update");
      if (!card) throw new ClinicError("gift_card_not_found");
      const delta = input.balance - (await giftCardBalance(tx, card.id));
      if (delta !== 0) {
        if (!input.reason.trim()) throw new ClinicError("reason_required");
        await tx.insert(giftCardEntries).values({ giftCardId: card.id, delta, comment: input.reason.trim(), createdBy: session.user.id });
      }
      await tx.update(giftCards).set({ expiresOn: input.expiresOn || null, comment: input.comment.trim() || null }).where(eq(giftCards.id, card.id));
      return delta;
    },
    (delta) => ({ action: "gift_card_edited", entityType: "gift_cards", entityId: input.id, after: { delta, expiresOn: input.expiresOn, reason: input.reason } }),
  );
}
