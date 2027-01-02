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
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { CommissionRule } from "@/lib/clinic/enums";
import { clinic } from "./clinic-base";
import { clinicEmployees, services } from "./clinic";
import { payrolls } from "./clinic-money";
import { money, qty, ts } from "./columns";
import { users } from "./users";
import { branchId } from "./branches";

/** Hours, pay, access levels and orders to suppliers. */

/* -------------------------------------------------------------- time clock */

/**
 * A stretch somebody worked. Never rewritten: a manager's fix is a new row
 * that names the one it replaces, so what was clocked stays readable.
 */
export const timeEntries = clinic.table(
  "time_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => clinicEmployees.userId),
    inAt: ts("in_at").notNull(),
    outAt: ts("out_at"),
    comment: text("comment"),
    replacesId: uuid("replaces_id").references((): AnyPgColumn => timeEntries.id),
    /** Themself, or the manager who wrote it in. */
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    voidedAt: ts("voided_at"),
    voidedBy: uuid("voided_by").references(() => users.id),
  },
  (t) => [
    index("clinic_time_entries_user_idx").on(t.userId, t.inAt),
    uniqueIndex("clinic_time_entries_one_open")
      .on(t.userId)
      .where(sql`${t.outAt} is null and ${t.voidedAt} is null`),
    check("clinic_time_entries_span", sql`${t.outAt} is null or ${t.outAt} > ${t.inAt}`),
  ],
);

/* --------------------------------------------------------------------- pay */

const rule = (name: string) =>
  jsonb(name).$type<CommissionRule>().notNull().default({ mode: "none", bps: 0, tiers: [] });

/** A set of commission rates several people share. */
export const payProfiles = clinic.table("pay_profiles", {
  id: uuid("id").primaryKey().defaultRandom(),
  branchId: branchId(),
  name: text("name").notNull(),
  service: rule("service"),
  product: rule("product"),
  packageSale: rule("package_sale"),
  archivedAt: ts("archived_at"),
});

export const employeePay = clinic.table(
  "employee_pay",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => clinicEmployees.userId),
    /** Per hour on the time clock. Null earns no wage by the hour. */
    hourly: money("hourly"),
    /** Paid every run whatever the hours: a salary, or a fixed adjustment. */
    fixed: money("fixed").notNull().default(0),
    /** The wage or the commission, whichever comes to more, instead of both. */
    higherOf: boolean("higher_of").notNull().default(false),
    /** Rates from a shared profile; null uses the ones here. */
    profileId: uuid("profile_id").references(() => payProfiles.id),
    service: rule("service"),
    product: rule("product"),
    /** On selling a package or membership; doing the sessions pays separately. */
    packageSale: rule("package_sale"),
    /** A share of every service and every product sale, whoever did or sold it. Basis points. */
    cutServiceBps: integer("cut_service_bps").notNull().default(0),
    cutProductBps: integer("cut_product_bps").notNull().default(0),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("clinic_employee_pay_hourly", sql`${t.hourly} is null or ${t.hourly} >= 0`),
    check("clinic_employee_pay_cut", sql`${t.cutServiceBps} between 0 and 10000 and ${t.cutProductBps} between 0 and 10000`),
  ],
);

/** One service or product paid differently, for one person or for everybody. */
export const payExceptions = clinic.table(
  "pay_exceptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => clinicEmployees.userId),
    serviceId: uuid("service_id").references(() => services.id),
    itemId: uuid("item_id"),
    percent: boolean("percent").notNull(),
    /** Basis points, or rupiah each. */
    value: money("value").notNull(),
  },
  (t) => [
    index("clinic_pay_exceptions_user_idx").on(t.userId),
    check("clinic_pay_exceptions_one", sql`(${t.serviceId} is null) <> (${t.itemId} is null)`),
    check("clinic_pay_exceptions_value", sql`${t.value} >= 0 and (not ${t.percent} or ${t.value} <= 10000)`),
  ],
);

/** What a run came to for each person, with every line it was built from. */
export const payrollLines = clinic.table(
  "payroll_lines",
  {
    payrollId: uuid("payroll_id")
      .notNull()
      .references(() => payrolls.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => clinicEmployees.userId),
    regularMinutes: integer("regular_minutes").notNull().default(0),
    overtimeMinutes: integer("overtime_minutes").notNull().default(0),
    wage: money("wage").notNull().default(0),
    fixed: money("fixed").notNull().default(0),
    serviceSales: money("service_sales").notNull().default(0),
    productSales: money("product_sales").notNull().default(0),
    commission: money("commission").notNull().default(0),
    bonus: money("bonus").notNull().default(0),
    tips: money("tips").notNull().default(0),
    total: money("total").notNull(),
    detail: jsonb("detail")
      .$type<Array<{ day: string; ticket: string; name: string; kind: string; base: number; commission: number; bonus: number }>>()
      .notNull()
      .default([]),
  },
  (t) => [primaryKey({ columns: [t.payrollId, t.userId] })],
);

/* ----------------------------------------------------------- access levels */

/** A named set of permissions. Saving one changes it for everybody on it. */
export const accessLevels = clinic.table(
  "access_levels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
    archivedAt: ts("archived_at"),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("clinic_access_levels_name_idx").on(sql`lower(${t.name})`)],
);

export const accessLevelUsers = clinic.table("access_level_users", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  levelId: uuid("level_id")
    .notNull()
    .references(() => accessLevels.id),
});

/* --------------------------------------------------------- purchase orders */

/**
 * An order to a supplier. It moves no stock: what arrives is received on the
 * pharmacy's own screen, lot and expiry date and all, and counted here.
 */
export const purchaseOrders = clinic.table(
  "purchase_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Whose shelf it is ordered for. */
    branchId: branchId(),
    orderNumber: text("order_number").notNull(),
    /** No foreign key, for the same reason items have none. */
    supplierId: uuid("supplier_id").notNull(),
    supplierName: text("supplier_name").notNull(),
    dueOn: date("due_on", { mode: "string" }),
    shipping: money("shipping").notNull().default(0),
    paid: boolean("paid").notNull().default(false),
    comment: text("comment"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    closedAt: ts("closed_at"),
    cancelledAt: ts("cancelled_at"),
    cancelReason: text("cancel_reason"),
  },
  (t) => [uniqueIndex("clinic_purchase_orders_number_idx").on(t.orderNumber, t.branchId)],
);

export const purchaseOrderLines = clinic.table(
  "purchase_order_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => purchaseOrders.id),
    itemId: uuid("item_id").notNull(),
    name: text("name").notNull(),
    unit: text("unit").notNull(),
    unitCost: money("unit_cost").notNull(),
    qtyOrdered: qty("qty_ordered").notNull(),
    qtyReceived: qty("qty_received").notNull().default(0),
  },
  (t) => [
    index("clinic_purchase_order_lines_order_idx").on(t.orderId),
    check(
      "clinic_purchase_order_lines_sane",
      sql`${t.qtyOrdered} > 0 and ${t.qtyReceived} >= 0 and ${t.unitCost} >= 0`,
    ),
  ],
);

/** How one pharmacy item is reordered, beyond the pharmacy's own reorder point. */
export const itemOrdering = clinic.table("item_ordering", {
  /** No foreign key, as everywhere an item is named. */
  itemId: uuid("item_id").primaryKey(),
  /** Off keeps it off the list of things to order. */
  auto: boolean("auto").notNull().default(true),
  holdUntil: date("hold_until", { mode: "string" }),
  updatedBy: uuid("updated_by")
    .notNull()
    .references(() => users.id),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** Reports somebody starred. */
export const reportFavorites = clinic.table(
  "report_favorites",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    report: text("report").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.report] })],
);
