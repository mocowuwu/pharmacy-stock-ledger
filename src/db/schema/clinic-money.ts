import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { DiscountKind, PromotionScope, RewardKind } from "@/lib/clinic/enums";
import { clinic, tender } from "./clinic-base";
import { clients, clinicEmployees, services, ticketLines, tickets } from "./clinic";
import { money, qty, ts } from "./columns";
import { users } from "./users";
import { branches, branchId } from "./branches";

/**
 * Discounts, promotions, points, memberships, refunds, the cash drawer and
 * pay. The rules of `clinic.ts` hold here too: item ids carry no foreign key,
 * balances are sums of entries, and nothing is deleted.
 */

/* --------------------------------------------------------------- discounts */

/**
 * A discount rule staff can put on a ticket. Once any ticket has used it, its
 * terms are fixed: change them by switching it off and making another.
 */
export const promotions = clinic.table(
  "promotions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    name: text("name").notNull(),
    percent: boolean("percent").notNull(),
    /** Basis points for a percentage, rupiah for an amount. */
    value: money("value").notNull(),
    scope: text("scope").$type<PromotionScope>().notNull().default("all"),
    /** An amount that comes off the price with PPN in it, not the price before. */
    afterTax: boolean("after_tax").notNull().default(false),
    /** Empty lists mean no limit. Items carry no foreign key. */
    serviceIds: jsonb("service_ids").$type<string[]>().notNull().default([]),
    itemIds: jsonb("item_ids").$type<string[]>().notNull().default([]),
    packageIds: jsonb("package_ids").$type<string[]>().notNull().default([]),
    employeeIds: jsonb("employee_ids").$type<string[]>().notNull().default([]),
    categories: jsonb("categories").$type<string[]>().notNull().default([]),
    startsOn: date("starts_on", { mode: "string" }),
    endsOn: date("ends_on", { mode: "string" }),
    fromMinute: smallint("from_minute"),
    toMinute: smallint("to_minute"),
    combinable: boolean("combinable").notNull().default(true),
    active: boolean("active").notNull().default(true),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "clinic_promotions_value",
      sql`${t.value} > 0 and (not ${t.percent} or ${t.value} <= 10000)`,
    ),
    check("clinic_promotions_scope", sql`${t.scope} in ('all', 'services', 'products')`),
    check(
      "clinic_promotions_window",
      sql`(${t.startsOn} is null or ${t.endsOn} is null or ${t.endsOn} >= ${t.startsOn}) and (${t.fromMinute} is null) = (${t.toMinute} is null) and (${t.fromMinute} is null or ${t.toMinute} > ${t.fromMinute})`,
    ),
  ],
);

export const ticketPromotions = clinic.table(
  "ticket_promotions",
  {
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id),
    promotionId: uuid("promotion_id")
      .notNull()
      .references(() => promotions.id),
    sortOrder: smallint("sort_order").notNull().default(0),
    addedBy: uuid("added_by")
      .notNull()
      .references(() => users.id),
  },
  (t) => [
    primaryKey({ columns: [t.ticketId, t.promotionId] }),
    index("clinic_ticket_promotions_promotion_idx").on(t.promotionId),
  ],
);

/** Each automatic discount on each line, with its name as it stood. */
export const ticketDiscounts = clinic.table(
  "ticket_discounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id),
    // Lines are rewritten while a ticket is open, and take these with them.
    lineId: uuid("line_id")
      .notNull()
      .references(() => ticketLines.id, { onDelete: "cascade" }),
    kind: text("kind").$type<DiscountKind>().notNull(),
    name: text("name"),
    promotionId: uuid("promotion_id").references(() => promotions.id),
    rewardId: uuid("reward_id").references((): AnyPgColumn => loyaltyRewards.id),
    amount: money("amount").notNull(),
  },
  (t) => [
    index("clinic_ticket_discounts_ticket_idx").on(t.ticketId),
    index("clinic_ticket_discounts_line_idx").on(t.lineId),
    check("clinic_ticket_discounts_amount", sql`${t.amount} > 0`),
    check(
      "clinic_ticket_discounts_kind",
      sql`${t.kind} in ('client', 'membership', 'promotion', 'loyalty', 'ticket')`,
    ),
  ],
);

/* ---------------------------------------------------------- loyalty points */

export const loyaltyRewards = clinic.table(
  "loyalty_rewards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    kind: text("kind").$type<RewardKind>().notNull(),
    name: text("name").notNull(),
    points: integer("points").notNull(),
    amount: money("amount"),
    serviceId: uuid("service_id").references(() => services.id),
    itemId: uuid("item_id"),
    archivedAt: ts("archived_at"),
  },
  (t) => [
    check("clinic_loyalty_rewards_points", sql`${t.points} > 0`),
    check(
      "clinic_loyalty_rewards_kind",
      sql`(${t.kind} = 'discount' and ${t.amount} > 0 and ${t.serviceId} is null and ${t.itemId} is null)
        or (${t.kind} = 'service' and ${t.serviceId} is not null and ${t.amount} is null and ${t.itemId} is null)
        or (${t.kind} = 'product' and ${t.itemId} is not null and ${t.amount} is null and ${t.serviceId} is null)`,
    ),
  ],
);

/** Rewards put on an open ticket. The points leave when it closes. */
export const ticketRewards = clinic.table(
  "ticket_rewards",
  {
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id),
    rewardId: uuid("reward_id")
      .notNull()
      .references(() => loyaltyRewards.id),
    points: integer("points").notNull(),
  },
  (t) => [primaryKey({ columns: [t.ticketId, t.rewardId] })],
);

export const loyaltyEntries = clinic.table(
  "loyalty_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    delta: integer("delta").notNull(),
    kind: text("kind").$type<"earned" | "redeemed" | "referral" | "manual" | "void">().notNull(),
    ticketId: uuid("ticket_id").references(() => tickets.id),
    /** The new client they sent, for referral points: once each. */
    referredId: uuid("referred_id").references(() => clients.id),
    comment: text("comment"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("clinic_loyalty_entries_client_idx").on(t.clientId, t.createdAt),
    uniqueIndex("clinic_loyalty_entries_referral_once").on(t.referredId).where(sql`${t.kind} = 'referral'`),
    check("clinic_loyalty_entries_not_zero", sql`${t.delta} <> 0`),
    check(
      "clinic_loyalty_entries_kind",
      sql`${t.kind} in ('earned', 'redeemed', 'referral', 'manual', 'void')`,
    ),
    check(
      "clinic_loyalty_entries_explained",
      sql`${t.kind} <> 'manual' or length(trim(coalesce(${t.comment}, ''))) > 0`,
    ),
  ],
);

/* ------------------------------------------------------------- memberships */

export const membershipPlans = clinic.table(
  "membership_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    code: text("code"),
    name: text("name").notNull(),
    price: money("price").notNull(),
    everyMonths: smallint("every_months").notNull().default(1),
    taxable: boolean("taxable").notNull().default(false),
    serviceDiscountBps: integer("service_discount_bps").notNull().default(0),
    productDiscountBps: integer("product_discount_bps").notNull().default(0),
    comment: text("comment"),
    /** Archived stops new sales only; those sold run on. */
    archivedAt: ts("archived_at"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "clinic_membership_plans_sane",
      sql`${t.price} >= 0 and ${t.everyMonths} between 1 and 60 and ${t.serviceDiscountBps} between 0 and 10000 and ${t.productDiscountBps} between 0 and 10000`,
    ),
  ],
);

export const membershipPlanServices = clinic.table(
  "membership_plan_services",
  {
    planId: uuid("plan_id")
      .notNull()
      .references(() => membershipPlans.id),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    /** Visits in each paid period. */
    qty: integer("qty").notNull(),
    /** What whoever does one is paid, since the client pays nothing for it. */
    commission: money("commission").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.planId, t.serviceId] }),
    check("clinic_membership_plan_services_sane", sql`${t.qty} >= 0 and ${t.commission} >= 0`),
  ],
);

/**
 * A membership somebody bought. It has no status column: whether it is active,
 * overdue, paused or over follows from its paid periods and these dates.
 */
export const memberships = clinic.table(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    planId: uuid("plan_id")
      .notNull()
      .references(() => membershipPlans.id),
    name: text("name").notNull(),
    /** What each period costs them. A new plan price does not change it. */
    price: money("price").notNull(),
    everyMonths: smallint("every_months").notNull(),
    serviceDiscountBps: integer("service_discount_bps").notNull().default(0),
    productDiscountBps: integer("product_discount_bps").notNull().default(0),
    startedOn: date("started_on", { mode: "string" }).notNull(),
    comment: text("comment"),
    pausedOn: date("paused_on", { mode: "string" }),
    /** Null while paused means until somebody resumes it. */
    resumesOn: date("resumes_on", { mode: "string" }),
    /** Not to be renewed: ends when the paid period does. */
    endsAtPeriod: boolean("ends_at_period").notNull().default(false),
    endedOn: date("ended_on", { mode: "string" }),
    endReason: text("end_reason"),
    endedBy: uuid("ended_by").references(() => users.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("clinic_memberships_client_idx").on(t.clientId),
    uniqueIndex("clinic_memberships_one_running").on(t.clientId).where(sql`${t.endedOn} is null`),
    check(
      "clinic_memberships_pause",
      sql`${t.resumesOn} is null or (${t.pausedOn} is not null and ${t.resumesOn} > ${t.pausedOn})`,
    ),
  ],
);

/** Each stretch that was paid for, and the ticket that paid for it. */
export const membershipPeriods = clinic.table(
  "membership_periods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    membershipId: uuid("membership_id")
      .notNull()
      .references(() => memberships.id),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    /** The last day it covers. A pause moves it out. */
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id),
    /** What each covered service may be used for, copied from the plan. */
    services: jsonb("services").$type<Array<{ serviceId: string; name: string; qty: number }>>().notNull().default([]),
    voidedAt: ts("voided_at"),
  },
  (t) => [
    index("clinic_membership_periods_membership_idx").on(t.membershipId, t.startsOn),
    check("clinic_membership_periods_span", sql`${t.endsOn} >= ${t.startsOn}`),
  ],
);

export const membershipUses = clinic.table(
  "membership_uses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    periodId: uuid("period_id")
      .notNull()
      .references(() => membershipPeriods.id),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id),
    /** Negative gives it back when the ticket is voided. */
    qty: integer("qty").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("clinic_membership_uses_period_idx").on(t.periodId),
    check("clinic_membership_uses_not_zero", sql`${t.qty} <> 0`),
  ],
);

/* ----------------------------------------------------------------- refunds */

/**
 * Part of a closed ticket given back. The ticket keeps what it says; this is
 * a record of its own, counted on the day it was given.
 */
export const refunds = clinic.table(
  "refunds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    refundNumber: text("refund_number").notNull(),
    /** Its ticket's clinic, here because the number is that clinic's. */
    branchId: branchId(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id),
    lineId: uuid("line_id")
      .notNull()
      .references(() => ticketLines.id),
    employeeId: uuid("employee_id").references(() => clinicEmployees.userId),
    qty: qty("qty").notNull(),
    /** Handed back, taxes included. */
    amount: money("amount").notNull(),
    /** The part that comes off sales, and the PPN and own taxes inside it. */
    net: money("net").notNull(),
    tax: money("tax").notNull().default(0),
    extraTax: money("extra_tax").notNull().default(0),
    /** How it went back; `client_credit` stays with the clinic as credit. */
    tender: tender("tender").notNull(),
    tenderName: text("tender_name"),
    reason: text("reason").notNull(),
    /** The pharmacy return the product came back on. */
    returnId: uuid("return_id"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("clinic_refunds_number_idx").on(t.refundNumber, t.branchId),
    index("clinic_refunds_ticket_idx").on(t.ticketId),
    index("clinic_refunds_created_idx").on(t.createdAt),
    check(
      "clinic_refunds_adds_up",
      sql`${t.qty} > 0 and ${t.amount} > 0 and ${t.net} >= 0 and ${t.tax} >= 0 and ${t.extraTax} >= 0 and ${t.amount} = ${t.net} + ${t.tax} + ${t.extraTax}`,
    ),
    check("clinic_refunds_reason", sql`length(trim(${t.reason})) > 0`),
  ],
);

/* ------------------------------------------------------------- cash drawer */

/** Counting the drawer: what was in it, against what should have been. */
export const drawerCounts = clinic.table(
  "drawer_counts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    day: date("day", { mode: "string" }).notNull(),
    fromAt: ts("from_at").notNull(),
    toAt: ts("to_at").notNull(),
    starting: money("starting").notNull(),
    /** What the system says came in and out in cash. */
    expected: money("expected").notNull(),
    counted: money("counted").notNull(),
    /** Notes and coins, as value to how many. */
    pieces: jsonb("pieces").$type<Record<string, number>>().notNull().default({}),
    /** What was taken any other way, by payment type. */
    nonCash: jsonb("non_cash").$type<Array<{ tender: string; name: string | null; amount: number }>>().notNull().default([]),
    comment: text("comment"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    voidedAt: ts("voided_at"),
    voidedBy: uuid("voided_by").references(() => users.id),
  },
  (t) => [
    index("clinic_drawer_counts_to_idx").on(t.toAt),
    check("clinic_drawer_counts_sane", sql`${t.toAt} > ${t.fromAt} and ${t.counted} >= 0 and ${t.starting} >= 0`),
  ],
);

/** Cash that moved without a ticket: petty cash either way, or taken to the bank. */
export const drawerEntries = clinic.table(
  "drawer_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    kind: text("kind").$type<"petty" | "drop">().notNull(),
    /** Negative leaves the drawer. A drop always does. */
    amount: money("amount").notNull(),
    category: text("category"),
    comment: text("comment"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    voidedAt: ts("voided_at"),
    voidedBy: uuid("voided_by").references(() => users.id),
  },
  (t) => [
    index("clinic_drawer_entries_created_idx").on(t.createdAt),
    check(
      "clinic_drawer_entries_kind",
      sql`${t.kind} in ('petty', 'drop') and ${t.amount} <> 0 and (${t.kind} <> 'drop' or ${t.amount} < 0)`,
    ),
  ],
);

export const expenses = clinic.table(
  "expenses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    day: date("day", { mode: "string" }).notNull(),
    category: text("category").notNull(),
    vendor: text("vendor"),
    description: text("description"),
    amount: money("amount").notNull(),
    paidBy: text("paid_by"),
    /** Paid out of the drawer, so the drawer is short by it. */
    drawerEntryId: uuid("drawer_entry_id").references(() => drawerEntries.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    voidedAt: ts("voided_at"),
    voidedBy: uuid("voided_by").references(() => users.id),
    voidReason: text("void_reason"),
  },
  (t) => [
    index("clinic_expenses_day_idx").on(t.day),
    check("clinic_expenses_amount", sql`${t.amount} > 0`),
    check(
      "clinic_expenses_void",
      sql`(${t.voidedAt} is null) = (${t.voidedBy} is null) and (${t.voidedAt} is null or length(trim(coalesce(${t.voidReason}, ''))) > 0)`,
    ),
  ],
);

/* --------------------------------------------------------------------- pay */

/** One run of pay. The latest can be withdrawn; an earlier one is history. */
export const payrolls = clinic.table(
  "payrolls",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The clinic it paid for. Null paid everybody, as every run does while the clinics are one. */
    branchId: uuid("branch_id").references(() => branches.id),
    fromDay: date("from_day", { mode: "string" }).notNull(),
    toDay: date("to_day", { mode: "string" }).notNull(),
    payDay: date("pay_day", { mode: "string" }).notNull(),
    comment: text("comment"),
    calculatedAt: ts("calculated_at").notNull().defaultNow(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    voidedAt: ts("voided_at"),
    voidedBy: uuid("voided_by").references(() => users.id),
  },
  (t) => [check("clinic_payrolls_span", sql`${t.toDay} >= ${t.fromDay}`)],
);
