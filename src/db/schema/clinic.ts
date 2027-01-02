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
import type { ExtraTax, FormField, PackagePriceMode, WeekHours } from "@/lib/clinic/enums";
import {
  balanceKind,
  bytea,
  clinic,
  confirmation,
  contactChannel,
  depositMode,
  formRequirement,
  lineKind,
  paymentKind,
  photoKind,
  resourceKind,
  ruleLevel,
  tender,
  ticketSource,
  ticketStatus,
  tipKind,
  waitlistStatus,
} from "./clinic-base";
import { branches, branchId } from "./branches";
import { membershipPlans, memberships, payrolls } from "./clinic-money";
import { money, qty, ts } from "./columns";
import { items } from "./catalog";
import { taxMode } from "./enums";
import { users } from "./users";

/**
 * The clinic: appointments, clients, treatments and their bills.
 *
 * It has a Postgres schema of its own because it holds what the rest of the
 * system deliberately does not -- personal and health data (UU PDP 27/2022).
 * Access to it can then be scoped, audited and one day moved as a unit.
 *
 * **No table here but `service_consumables` references the pharmacy's items or
 * sales with a foreign key.** `resetDemoData` truncates those with CASCADE, and
 * a foreign key would take the clients' bills with it. The ids are kept, with
 * the name and price as they stood, and nothing else in the system ever deletes
 * the rows they point at.
 *
 * The house rules hold: nothing is deleted, staff writes carry a user id, money
 * is whole rupiah in BIGINT, and balances (client credit, gift cards, package
 * sessions) are sums of append-only entries, never a stored number.
 */
/* ---------------------------------------------------------------- settings */

/**
 * How a clinic runs: its hours, booking rules, messages, website, loyalty. The
 * main clinic's row holds for every clinic while they are run as one; each has
 * its own once they are kept separate. Read through `loadSettings`, which knows
 * which of the two applies.
 */
export const clinicSettings = clinic.table(
  "settings",
  {
    branchId: branchId().primaryKey(),
    /** The hours the book draws, in minutes after midnight. */
    dayStart: smallint("day_start").notNull().default(480),
    dayEnd: smallint("day_end").notNull().default(1200),
    slotMinutes: smallint("slot_minutes").notNull().default(15),

    ruleOverlap: ruleLevel("rule_overlap").notNull().default("warn"),
    ruleNotWorking: ruleLevel("rule_not_working").notNull().default("warn"),
    rulePast: ruleLevel("rule_past").notNull().default("warn"),
    ruleOddHours: ruleLevel("rule_odd_hours").notNull().default("warn"),
    ruleLimitation: ruleLevel("rule_limitation").notNull().default("block"),
    ruleResource: ruleLevel("rule_resource").notNull().default("warn"),

    /** The clinic's own list ("Referral", "Walk-in"...). Data, never translated. */
    appointmentTypes: jsonb("appointment_types").$type<string[]>().notNull().default([]),

    /**
     * Everything else the owner can set, by section. Read through
     * `readOptions` in `src/lib/clinic/options.ts`, which fills in what is
     * missing and drops what it does not know, so a new setting needs no
     * migration and an old one cannot break a screen.
     */
    options: jsonb("options").$type<Record<string, unknown>>().notNull().default({}),

    /** Off until the owner turns it on: the page is for people with no account. */
    onlineEnabled: boolean("online_enabled").notNull().default(false),
    onlineApproval: boolean("online_approval").notNull().default(true),
    onlineShowPrices: boolean("online_show_prices").notNull().default(true),
    onlineMinNoticeHours: integer("online_min_notice_hours").notNull().default(24),
    onlineMaxDays: integer("online_max_days").notNull().default(60),
    onlineIntervalMinutes: smallint("online_interval_minutes").notNull().default(30),
    onlinePolicy: text("online_policy"),

    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "clinic_settings_hours",
      sql`${t.dayStart} between 0 and 1439 and ${t.dayEnd} between 1 and 1440 and ${t.dayEnd} > ${t.dayStart}`,
    ),
    check(
      "clinic_settings_steps",
      sql`${t.slotMinutes} in (5, 10, 15, 20, 30, 60) and ${t.onlineIntervalMinutes} between 5 and 240`,
    ),
    check(
      "clinic_settings_window",
      sql`${t.onlineMinNoticeHours} between 0 and 720 and ${t.onlineMaxDays} between 1 and 365`,
    ),
  ],
);

/* --------------------------------------------------------------- employees */

/** Who has a column on the book. Every one is an account, so every booking has a name. */
export const clinicEmployees = clinic.table("employees", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  displayName: text("display_name").notNull(),
  title: text("title"),
  bio: text("bio"),
  onlineBookable: boolean("online_bookable").notNull().default(true),
  /** Shown among the team on the clinic's own page. */
  onSite: boolean("on_site").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
  /** Off for somebody who works here but takes no appointments. */
  onBook: boolean("on_book").notNull().default(true),
  /** Rents a chair or works for themself: kept out of the clinic's drawer and pay. */
  contractor: boolean("contractor").notNull().default(false),
  /** Their column's colour, when tiles are coloured by person. */
  color: text("color"),
  email: text("email"),
  phone: text("phone"),
  address: text("address"),
  birthday: date("birthday", { mode: "string" }),
  hiredOn: date("hired_on", { mode: "string" }),
  leftOn: date("left_on", { mode: "string" }),
  /** Emailed when someone books, changes or cancels with them. */
  notifyEmail: boolean("notify_email").notNull().default(false),
  /** The only services they do; null is every one. */
  services: jsonb("services").$type<string[] | null>(),
  /** Which reports they may open; null is every one their permissions allow. */
  reports: jsonb("reports").$type<string[] | null>(),
  /** Where they work unless their hours say otherwise. */
  branchId: branchId(),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** The working week. No row for a weekday is a day off. */
export const clinicShifts = clinic.table(
  "shifts",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => clinicEmployees.userId),
    /** ISO weekday: 1 Monday ... 7 Sunday. */
    weekday: smallint("weekday").notNull(),
    startMinute: smallint("start_minute").notNull(),
    endMinute: smallint("end_minute").notNull(),
    /** One break, or the gap in a split shift. */
    breakStart: smallint("break_start"),
    breakEnd: smallint("break_end"),
    /** Which clinic they are at that day. Null is the one they belong to. */
    branchId: uuid("branch_id").references(() => branches.id),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.weekday] }),
    check(
      "clinic_shifts_break",
      sql`(${t.breakStart} is null) = (${t.breakEnd} is null) and (${t.breakStart} is null or (${t.breakStart} >= ${t.startMinute} and ${t.breakEnd} > ${t.breakStart} and ${t.breakEnd} <= ${t.endMinute}))`,
    ),
    check(
      "clinic_shifts_sane",
      sql`${t.weekday} between 1 and 7 and ${t.startMinute} between 0 and 1439 and ${t.endMinute} between 1 and 1440 and ${t.endMinute} > ${t.startMinute}`,
    ),
  ],
);

/** One date that differs from the week: a day off with a reason, or other hours. */
export const clinicShiftDays = clinic.table(
  "shift_days",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => clinicEmployees.userId),
    day: date("day", { mode: "string" }).notNull(),
    /** Both null is a day off. */
    startMinute: smallint("start_minute"),
    endMinute: smallint("end_minute"),
    breakStart: smallint("break_start"),
    breakEnd: smallint("break_end"),
    /** Which clinic they are at that day. Null is the one they belong to. */
    branchId: uuid("branch_id").references(() => branches.id),
    reason: text("reason"),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.day] }),
    check(
      "clinic_shift_days_whole",
      sql`(${t.startMinute} is null) = (${t.endMinute} is null) and (${t.startMinute} is null or ${t.endMinute} > ${t.startMinute})`,
    ),
  ],
);

/** A day a clinic is closed. Nobody is bookable there, whatever their week says. */
export const closedDays = clinic.table(
  "closed_days",
  {
    day: date("day", { mode: "string" }).notNull(),
    branchId: branchId(),
    reason: text("reason"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "clinic_closed_days_pk", columns: [t.day, t.branchId] })],
);

/**
 * Which clinics an account may open. No rows is the main clinic alone, which is
 * everybody until there is a second one; the owner may open them all.
 */
export const branchUsers = clinic.table(
  "branch_users",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
  },
  (t) => [primaryKey({ columns: [t.userId, t.branchId] }), index("clinic_branch_users_branch_idx").on(t.branchId)],
);

/* --------------------------------------------------------------- catalogue */

export const serviceCategories = clinic.table(
  "service_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    name: text("name").notNull(),
    /** Fills the tile on the book. */
    color: text("color").notNull().default("#3a8fb7"),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: ts("archived_at"),
  },
  (t) => [
    uniqueIndex("clinic_service_categories_name_idx").on(t.branchId, sql`lower(${t.name})`),
    check("clinic_service_categories_color", sql`${t.color} ~ '^#[0-9a-fA-F]{6}$'`),
  ],
);

export const services = clinic.table(
  "services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    /** What the client reads on the booking page. */
    clientDescription: text("client_description"),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => serviceCategories.id),
    price: money("price").notNull(),
    durationMinutes: smallint("duration_minutes").notNull(),
    /** A treatment over several days holds its person and room on each, at the same hour. */
    days: smallint("days").notNull().default(1),
    /**
     * The part of the duration the person is not needed for -- a mask setting,
     * numbing cream working. They can be booked for someone else then; the room
     * stays taken.
     */
    setupMinutes: smallint("setup_minutes").notNull().default(0),
    processingMinutes: smallint("processing_minutes").notNull().default(0),
    /** Overrides the category's colour on the book. */
    color: text("color"),
    /** Supply cost and flat bonus, for working out commission. */
    backbar: money("backbar").notNull().default(0),
    backbarAfter: boolean("backbar_after").notNull().default(false),
    bonus: money("bonus").notNull().default(0),
    /** Numbers of visits usually sold ahead, each at its own price. */
    prepaidOffers: jsonb("prepaid_offers").$type<Array<{ qty: number; price: number }>>().notNull().default([]),
    /** Whether PPN applies, when the business charges it at all. */
    taxable: boolean("taxable").notNull().default(false),
    depositMode: depositMode("deposit_mode").notNull().default("none"),
    /** Basis points for `percent`, rupiah for `fixed`. */
    depositValue: money("deposit_value").notNull().default(0),
    /** Held by video: booking it makes the call's link. */
    video: boolean("video").notNull().default(false),
    onlineBookable: boolean("online_bookable").notNull().default(false),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: ts("archived_at"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("clinic_services_code_idx").on(t.branchId, sql`lower(${t.code})`),
    index("clinic_services_category_idx").on(t.categoryId),
    check("clinic_services_sane", sql`${t.price} >= 0 and ${t.durationMinutes} between 5 and 720`),
    // Nobody online can weigh several days against the book, so staff book those.
    check("clinic_services_days", sql`${t.days} between 1 and 30 and (${t.days} = 1 or not ${t.onlineBookable})`),
    check(
      "clinic_services_processing",
      sql`${t.setupMinutes} >= 0 and ${t.processingMinutes} >= 0 and ${t.setupMinutes} + ${t.processingMinutes} <= ${t.durationMinutes}`,
    ),
    check("clinic_services_pay", sql`${t.backbar} >= 0 and ${t.bonus} >= 0`),
    check(
      "clinic_services_deposit",
      sql`${t.depositValue} >= 0 and (${t.depositMode} <> 'percent' or ${t.depositValue} <= 10000) and (${t.depositMode} <> 'none' or ${t.depositValue} = 0)`,
    ),
  ],
);

/** Who may do a service. No rows for a service means everyone may. */
export const serviceEmployees = clinic.table(
  "service_employees",
  {
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => clinicEmployees.userId),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.userId] })],
);

/** One person's own price or length for a service. Null keeps the service's. */
export const serviceStaffTerms = clinic.table(
  "service_staff_terms",
  {
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => clinicEmployees.userId),
    price: money("price"),
    durationMinutes: smallint("duration_minutes"),
    backbar: money("backbar"),
  },
  (t) => [
    primaryKey({ columns: [t.serviceId, t.userId] }),
    check(
      "clinic_service_staff_terms_sane",
      sql`(${t.price} is not null or ${t.durationMinutes} is not null or ${t.backbar} is not null) and coalesce(${t.backbar}, 0) >= 0 and (${t.price} is null or ${t.price} >= 0) and (${t.durationMinutes} is null or ${t.durationMinutes} between 5 and 720)`,
    ),
  ],
);

/**
 * A tax or charge of the clinic's own, besides PPN: a regional levy, a service
 * charge. Always added on top. PPN stays the pharmacy's setting.
 */
export const clinicTaxes = clinic.table(
  "taxes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    name: text("name").notNull(),
    rateBps: integer("rate_bps").notNull(),
    archivedAt: ts("archived_at"),
  },
  (t) => [check("clinic_taxes_rate", sql`${t.rateBps} between 1 and 10000`)],
);

export const serviceTaxes = clinic.table(
  "service_taxes",
  {
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    taxId: uuid("tax_id")
      .notNull()
      .references(() => clinicTaxes.id),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.taxId] })],
);

/** What one session uses up. Leaves stock when the ticket closes. */
export const serviceConsumables = clinic.table(
  "service_consumables",
  {
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    // The one foreign key into the catalogue: a recipe line for an item the
    // demo reset removed is meaningless, and nothing hangs off this table.
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id),
    qty: qty("qty").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.serviceId, t.itemId] }),
    check("clinic_service_consumables_qty", sql`${t.qty} > 0`),
  ],
);

export const resources = clinic.table("resources", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  kind: resourceKind("kind").notNull().default("room"),
  category: text("category"),
  /** When it can be used, by weekday. Null is whenever the clinic is open. */
  hours: jsonb("hours").$type<WeekHours | null>(),
  branchId: branchId(),
  sortOrder: integer("sort_order").notNull().default(0),
  archivedAt: ts("archived_at"),
});

/** The only clinics that do a service. None listed is every one. */
export const serviceBranches = clinic.table(
  "service_branches",
  {
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    branchId: uuid("branch_id")
      .notNull()
      .references(() => branches.id),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.branchId] })],
);

/** A service with any rows here needs one of these, free, for its whole length. */
export const serviceResources = clinic.table(
  "service_resources",
  {
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    resourceId: uuid("resource_id")
      .notNull()
      .references(() => resources.id),
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.resourceId] })],
);

export const packages = clinic.table(
  "packages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    name: text("name").notNull(),
    /** `fixed` is a price of its own; the others follow what is inside. */
    priceMode: text("price_mode").$type<PackagePriceMode>().notNull().default("fixed"),
    price: money("price").notNull(),
    discountBps: integer("discount_bps").notNull().default(0),
    category: text("category"),
    /** Uses one of each service on the ticket that sells it. */
    autoRedeem: boolean("auto_redeem").notNull().default(false),
    taxable: boolean("taxable").notNull().default(false),
    archivedAt: ts("archived_at"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    check("clinic_packages_price", sql`${t.price} >= 0 and ${t.discountBps} between 0 and 10000`),
    check("clinic_packages_mode", sql`${t.priceMode} in ('fixed', 'percent', 'full')`),
  ],
);

export const packageItems = clinic.table(
  "package_items",
  {
    packageId: uuid("package_id")
      .notNull()
      .references(() => packages.id),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
    qty: integer("qty").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.packageId, t.serviceId] }),
    check("clinic_package_items_qty", sql`${t.qty} > 0`),
  ],
);

/** A named rate, such as VVIP, that any number of patients can be put in. */
export const discountLevels = clinic.table(
  "discount_levels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    serviceDiscountBps: integer("service_discount_bps").notNull().default(0),
    productDiscountBps: integer("product_discount_bps").notNull().default(0),
    /** Switched off: it takes nothing off anybody, and is offered to nobody new. */
    archivedAt: ts("archived_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("clinic_discount_levels_name_idx").on(sql`lower(${t.name})`).where(sql`${t.archivedAt} is null`),
    check(
      "clinic_discount_levels_rates",
      sql`${t.serviceDiscountBps} between 0 and 10000 and ${t.productDiscountBps} between 0 and 10000`,
    ),
  ],
);

/** Pharmacy items inside a package. No foreign key to the item: see the top. */
export const packageProducts = clinic.table(
  "package_products",
  {
    packageId: uuid("package_id")
      .notNull()
      .references(() => packages.id),
    itemId: uuid("item_id").notNull(),
    qty: integer("qty").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.packageId, t.itemId] }),
    check("clinic_package_products_qty", sql`${t.qty} > 0`),
  ],
);

/* ----------------------------------------------------------------- clients */

export const clients = clinic.table(
  "clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    clientNumber: text("client_number").notNull(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull().default(""),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    city: text("city"),
    birthday: date("birthday", { mode: "string" }),
    category: text("category"),
    /** How they heard of the clinic, in the clinic's own words. */
    heardFrom: text("heard_from"),
    referredBy: uuid("referred_by").references((): AnyPgColumn => clients.id),
    remindBy: contactChannel("remind_by").notNull().default("whatsapp"),
    /** Agreed to be sent promotions. Off unless they said so. */
    promoOptIn: boolean("promo_opt_in").notNull().default(false),
    /** They pressed "unsubscribe". Only they can undo it. */
    unsubscribedAt: ts("unsubscribed_at"),
    province: text("province"),
    postalCode: text("postal_code"),
    gender: text("gender"),
    /** Taken off every service or product they buy, in basis points. */
    serviceDiscountBps: integer("service_discount_bps").notNull().default(0),
    productDiscountBps: integer("product_discount_bps").notNull().default(0),
    /** A rate of their own for one service or product category, used there in place of the two above. */
    categoryDiscounts: jsonb("category_discounts")
      .$type<Array<{ kind: "service" | "product"; categoryId: string; bps: number }>>()
      .notNull()
      .default([]),
    /** The named rate they are in. The better of it and their own is taken. */
    discountLevelId: uuid("discount_level_id").references(() => discountLevels.id),
    /** Why they have it: "family of staff", "VIP". */
    discountNote: text("discount_note"),
    /** Days worth remembering beside a birthday: an anniversary, a surgery. */
    keyDates: jsonb("key_dates").$type<Array<{ label: string; day: string }>>().notNull().default([]),
    /** When whoever referred them was thanked for it. */
    referralCreditedAt: ts("referral_credited_at"),
    referralCreditedBy: uuid("referral_credited_by").references(() => users.id),
    /** Folded into another profile. The row stays, so an old link still resolves. */
    mergedInto: uuid("merged_into").references((): AnyPgColumn => clients.id),
    archivedAt: ts("archived_at"),
    /** Null only when the client registered themself on the booking page. */
    createdBy: uuid("created_by").references(() => users.id),
    source: ticketSource("source").notNull().default("staff"),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("clinic_clients_number_idx").on(t.branchId, t.clientNumber),
    index("clinic_clients_name_idx").on(sql`lower(${t.firstName})`, sql`lower(${t.lastName})`),
    index("clinic_clients_phone_idx").on(t.phone),
    check("clinic_clients_staff_named", sql`${t.source} <> 'staff' or ${t.createdBy} is not null`),
    check(
      "clinic_clients_discounts",
      sql`${t.serviceDiscountBps} between 0 and 10000 and ${t.productDiscountBps} between 0 and 10000`,
    ),
    check("clinic_clients_not_self", sql`${t.mergedInto} is null or ${t.mergedInto} <> ${t.id}`),
  ],
);

export const clientNotes = clinic.table(
  "client_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    body: text("body").notNull(),
    /** Shown the moment the client is picked for a booking or a checkout. */
    popup: boolean("popup").notNull().default(false),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    removedAt: ts("removed_at"),
    removedBy: uuid("removed_by").references(() => users.id),
  },
  (t) => [
    index("clinic_client_notes_client_idx").on(t.clientId),
    check("clinic_client_notes_removal", sql`(${t.removedAt} is null) = (${t.removedBy} is null)`),
  ],
);

/**
 * One visit's medical record. Never edited: a correction is a new entry that
 * names the one it amends, so what was believed at the time stays readable.
 */
export const treatmentRecords = clinic.table(
  "treatment_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    ticketId: uuid("ticket_id").references((): AnyPgColumn => tickets.id),
    amendsId: uuid("amends_id").references((): AnyPgColumn => treatmentRecords.id),
    complaint: text("complaint"),
    findings: text("findings"),
    diagnosis: text("diagnosis"),
    /** ICD-10, when they code it. */
    diagnosisCode: text("diagnosis_code"),
    treatment: text("treatment").notNull(),
    plan: text("plan"),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
  },
  (t) => [
    index("clinic_treatment_records_client_idx").on(t.clientId, t.recordedAt),
    check("clinic_treatment_records_text", sql`length(trim(${t.treatment})) > 0`),
  ],
);

/** Kept in the database so the daily backup holds them with the record. */
export const clientPhotos = clinic.table(
  "client_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    ticketId: uuid("ticket_id").references((): AnyPgColumn => tickets.id),
    kind: photoKind("kind").notNull().default("other"),
    caption: text("caption"),
    mime: text("mime").notNull(),
    bytes: bytea("bytes").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    removedAt: ts("removed_at"),
    removedBy: uuid("removed_by").references(() => users.id),
  },
  (t) => [
    index("clinic_client_photos_client_idx").on(t.clientId),
    check("clinic_client_photos_mime", sql`${t.mime} in ('image/jpeg', 'image/png', 'image/webp')`),
    check("clinic_client_photos_size", sql`octet_length(${t.bytes}) between 1 and 4194304`),
    check("clinic_client_photos_removal", sql`(${t.removedAt} is null) = (${t.removedBy} is null)`),
  ],
);

/* ----------------------------------------------------------------- tickets */

/** The appointment and its bill, one record from booking to payment. */
export const tickets = clinic.table(
  "tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Allocated under `lockNumberSeries`, in the series of the day it was made. */
    ticketNumber: text("ticket_number").notNull(),
    /** Where it takes place: whose book it is on, whose drawer it is paid into, whose shelf it uses. */
    branchId: branchId(),
    status: ticketStatus("status").notNull().default("scheduled"),
    source: ticketSource("source").notNull().default("staff"),
    /** Null for a walk-in sale to nobody in particular. */
    clientId: uuid("client_id").references(() => clients.id),

    /** The span of its service lines; both null when nothing was scheduled. */
    startsAt: ts("starts_at"),
    endsAt: ts("ends_at"),
    /** Time kept clear on either side, for prep and cleaning. */
    blockBefore: smallint("block_before").notNull().default(0),
    blockAfter: smallint("block_after").notNull().default(0),

    appointmentType: text("appointment_type"),
    confirmation: confirmation("confirmation").notNull().default("none"),
    notes: text("notes"),
    seriesId: uuid("series_id"),
    depositRequired: money("deposit_required").notNull().default(0),
    /** Who sent them this time, when it is not on their profile. */
    referredBy: uuid("referred_by").references(() => clients.id),
    /** Where to go, for a home visit. */
    address: text("address"),
    /** The video call, for a consultation held online. */
    meetingUrl: text("meeting_url"),

    /** Leaves out the client's own and their membership's discount, this once. */
    skipStanding: boolean("skip_standing").notNull().default(false),
    /** Off the whole ticket: a percentage, or an amount. */
    ticketDiscountBps: integer("ticket_discount_bps").notNull().default(0),
    ticketDiscount: money("ticket_discount").notNull().default(0),

    /** Tickets paid together share this, and name who paid. */
    groupId: uuid("group_id"),
    payerClientId: uuid("payer_client_id").references(() => clients.id),

    checkedInAt: ts("checked_in_at"),

    /* Written once, when it closes. Services and products are kept apart: the
       products are a pharmacy sale (`sale_id`) and already count there. */
    servicesTotal: money("services_total"),
    productsTotal: money("products_total"),
    discount: money("discount"),
    /** All PPN on the ticket, for the receipt... */
    taxAmount: money("tax_amount"),
    /** ...and the part on services alone; the rest is on the pharmacy sale. */
    servicesTax: money("services_tax"),
    taxMode: taxMode("tax_mode"),
    taxRateBps: integer("tax_rate_bps"),
    /** The clinic's own taxes, on top, as they stood. */
    extraTax: money("extra_tax").notNull().default(0),
    extraTaxes: jsonb("extra_taxes").$type<Array<ExtraTax & { amount: number }>>().notNull().default([]),
    total: money("total"),
    /** The pharmacy sale its products left on. No foreign key: see the top. */
    saleId: uuid("sale_id"),
    closedAt: ts("closed_at"),
    closedBy: uuid("closed_by").references(() => users.id),

    /** Why it ended without being paid, or was voided after. */
    endedAt: ts("ended_at"),
    endedBy: uuid("ended_by").references(() => users.id),
    endReason: text("end_reason"),

    /** Null only for a booking the client made themself. */
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("clinic_tickets_number_idx").on(t.ticketNumber, t.branchId),
    index("clinic_tickets_starts_idx").on(t.branchId, t.startsAt),
    index("clinic_tickets_client_idx").on(t.clientId),
    index("clinic_tickets_closed_idx").on(t.closedAt),
    index("clinic_tickets_requested_idx").on(t.createdAt).where(sql`${t.status} = 'requested'`),
    // Each answers a question asked many times a day out of years of tickets.
    index("clinic_tickets_open_idx").on(t.branchId).where(sql`${t.status} in ('scheduled', 'checked_in')`),
    index("clinic_tickets_ended_idx").on(t.endedAt).where(sql`${t.endedAt} is not null`),
    index("clinic_tickets_online_idx").on(t.createdAt).where(sql`${t.source} = 'online'`),
    check("clinic_tickets_staff_named", sql`${t.source} <> 'staff' or ${t.createdBy} is not null`),
    check(
      "clinic_tickets_span",
      sql`(${t.startsAt} is null) = (${t.endsAt} is null) and (${t.startsAt} is null or ${t.endsAt} > ${t.startsAt})`,
    ),
    check(
      "clinic_tickets_blocks",
      sql`${t.blockBefore} between 0 and 60 and ${t.blockAfter} between 0 and 60`,
    ),
    check(
      "clinic_tickets_discount",
      sql`${t.ticketDiscountBps} between 0 and 10000 and ${t.ticketDiscount} >= 0 and (${t.ticketDiscountBps} = 0 or ${t.ticketDiscount} = 0)`,
    ),
    check("clinic_tickets_notes_short", sql`length(${t.notes}) <= 300`),
    check(
      "clinic_tickets_closed_whole",
      sql`(${t.status} not in ('closed', 'voided')) or (${t.closedAt} is not null and ${t.closedBy} is not null and ${t.total} is not null)`,
    ),
    check(
      "clinic_tickets_end_explained",
      sql`${t.status} not in ('cancelled', 'no_show', 'rejected', 'voided') or ${t.endedAt} is not null`,
    ),
    check(
      "clinic_tickets_void_explained",
      sql`${t.status} <> 'voided' or (${t.endedBy} is not null and ${t.endReason} is not null)`,
    ),
  ],
);

export const ticketLines = clinic.table(
  "ticket_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id),
    kind: lineKind("kind").notNull(),
    sortOrder: smallint("sort_order").notNull().default(0),
    /** As it read when it was added: a renamed service does not rewrite a bill. */
    name: text("name").notNull(),

    serviceId: uuid("service_id").references(() => services.id),
    packageId: uuid("package_id").references(() => packages.id),
    /** A pharmacy item. No foreign key: see the top of the file. */
    itemId: uuid("item_id"),
    /** The batch picked by hand, and why it is not the first to expire. Null: the first to expire. */
    batchId: uuid("batch_id"),
    batchReason: text("batch_reason"),

    employeeId: uuid("employee_id").references(() => clinicEmployees.userId),
    resourceId: uuid("resource_id").references(() => resources.id),
    startsAt: ts("starts_at"),
    endsAt: ts("ends_at"),
    /** While it sets: the person is free, the room is not. */
    freeFrom: ts("free_from"),
    freeTo: ts("free_to"),

    qty: qty("qty").notNull().default(1),
    unitPrice: money("unit_price").notNull(),
    /**
     * Off the whole line, in rupiah: what staff typed (`manualDiscount`) plus
     * every automatic discount, which `ticket_discounts` lists one by one.
     */
    discount: money("discount").notNull().default(0),
    manualDiscount: money("manual_discount").notNull().default(0),
    extraTaxes: jsonb("extra_taxes").$type<ExtraTax[]>().notNull().default([]),
    taxable: boolean("taxable").notNull().default(false),

    /** Paid for already: this line uses one session of a package they own. */
    redeemsItemId: uuid("redeems_item_id").references((): AnyPgColumn => clientPackageItems.id),
    /**
     * Covered by a package this same ticket sells. Which of the client's
     * packages that is exists only once it closes, and is then written into
     * `redeemsItemId`.
     */
    usesPackageId: uuid("uses_package_id").references(() => packages.id),
    /** Visits of one service sold ahead, without a package made for it. */
    prepaidServiceId: uuid("prepaid_service_id").references(() => services.id),
    prepaidQty: integer("prepaid_qty"),
    /** On a service: covered by the visits this same ticket sells. */
    usesPrepaid: boolean("uses_prepaid").notNull().default(false),
    /** A new membership or, with `membershipId`, the next period of one. */
    membershipPlanId: uuid("membership_plan_id").references((): AnyPgColumn => membershipPlans.id),
    /** On a service: covered by this membership, and free. */
    membershipId: uuid("membership_id").references((): AnyPgColumn => memberships.id),
    giftCardCode: text("gift_card_code"),
    giftCardExpiresOn: date("gift_card_expires_on", { mode: "string" }),
  },
  (t) => [
    index("clinic_ticket_lines_ticket_idx").on(t.ticketId),
    index("clinic_ticket_lines_employee_idx").on(t.employeeId, t.startsAt),
    index("clinic_ticket_lines_resource_idx").on(t.resourceId, t.startsAt),
    check(
      "clinic_ticket_lines_kind",
      sql`(${t.kind} = 'service') = (${t.serviceId} is not null)
        and (${t.kind} = 'package') = (${t.packageId} is not null or ${t.prepaidServiceId} is not null)
        and (${t.kind} = 'product') = (${t.itemId} is not null)
        and (${t.kind} = 'gift_card') = (${t.giftCardCode} is not null)
        and (${t.kind}::text = 'membership') = (${t.membershipPlanId} is not null)`,
    ),
    check(
      "clinic_ticket_lines_money",
      sql`${t.qty} > 0 and ${t.unitPrice} >= 0 and ${t.discount} >= 0 and ${t.discount} <= ${t.qty} * ${t.unitPrice}`,
    ),
    check(
      "clinic_ticket_lines_redeemed_free",
      sql`(${t.redeemsItemId} is null and ${t.usesPackageId} is null and not ${t.usesPrepaid}) or (${t.kind} in ('service', 'product') and ${t.unitPrice} = 0)`,
    ),
    check(
      "clinic_ticket_lines_prepaid",
      sql`(${t.prepaidServiceId} is null) = (${t.prepaidQty} is null) and (${t.prepaidQty} is null or (${t.prepaidQty} > 0 and ${t.packageId} is null and ${t.qty} = 1))`,
    ),
    check(
      "clinic_ticket_lines_member_free",
      sql`${t.membershipId} is null or ${t.kind}::text = 'membership' or (${t.kind} = 'service' and ${t.unitPrice} = 0 and ${t.redeemsItemId} is null)`,
    ),
    check("clinic_ticket_lines_manual", sql`${t.manualDiscount} between 0 and ${t.discount}`),
    check(
      "clinic_ticket_lines_free_time",
      sql`(${t.freeFrom} is null) = (${t.freeTo} is null) and (${t.freeFrom} is null or (${t.freeFrom} >= ${t.startsAt} and ${t.freeTo} > ${t.freeFrom} and ${t.freeTo} <= ${t.endsAt}))`,
    ),
    check(
      "clinic_ticket_lines_span",
      sql`(${t.startsAt} is null) = (${t.endsAt} is null) and (${t.startsAt} is null or ${t.endsAt} > ${t.startsAt})`,
    ),
  ],
);

/** Every rupiah in or out of a ticket. Append-only: a refund is a new row. */
export const ticketPayments = clinic.table(
  "ticket_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id),
    kind: paymentKind("kind").notNull().default("payment"),
    tender: tender("tender").notNull(),
    /** The clinic's own payment type, when `tender` is `lainnya`. */
    tenderName: text("tender_name"),
    /** Positive in, negative back to the client. */
    amount: money("amount").notNull(),
    giftCardId: uuid("gift_card_id").references((): AnyPgColumn => giftCards.id),
    comment: text("comment"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("clinic_ticket_payments_ticket_idx").on(t.ticketId),
    index("clinic_ticket_payments_created_idx").on(t.createdAt),
    check(
      "clinic_ticket_payments_sign",
      sql`(${t.kind} = 'refund' and ${t.amount} < 0) or (${t.kind}::text = 'correction' and ${t.amount} <> 0) or (${t.kind} in ('payment', 'deposit') and ${t.amount} > 0)`,
    ),
    check(
      "clinic_ticket_payments_gift_card",
      sql`(${t.tender} = 'gift_card') = (${t.giftCardId} is not null)`,
    ),
  ],
);

export const ticketTips = clinic.table(
  "ticket_tips",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => clinicEmployees.userId),
    kind: tipKind("kind").notNull().default("withheld"),
    amount: money("amount").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    /** Handed over to them, by hand or with a payroll. */
    settledAt: ts("settled_at"),
    settledBy: uuid("settled_by").references(() => users.id),
    payrollId: uuid("payroll_id").references((): AnyPgColumn => payrolls.id),
    /** Replaced by a correction to the split. */
    removedAt: ts("removed_at"),
    removedBy: uuid("removed_by").references(() => users.id),
  },
  (t) => [
    index("clinic_ticket_tips_ticket_idx").on(t.ticketId),
    check("clinic_ticket_tips_amount", sql`${t.amount} > 0`),
  ],
);

/** The Appointment Log: every change to a ticket, who made it, and when. */
export const ticketLog = clinic.table(
  "ticket_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id),
    at: ts("at").notNull().defaultNow(),
    /** Null when the client did it on the booking page. */
    userId: uuid("user_id").references(() => users.id),
    /** A key under `clinic.log`, rendered in the reader's language. */
    action: text("action").notNull(),
    detail: jsonb("detail").$type<Record<string, string | number | null>>(),
  },
  (t) => [
    index("clinic_ticket_log_ticket_idx").on(t.ticketId, t.at),
    index("clinic_ticket_log_at_idx").on(t.at),
  ],
);

/** Time nobody can book: a break, a delivery, a machine being serviced. */
export const timeBlocks = clinic.table(
  "time_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id").references(() => clinicEmployees.userId),
    resourceId: uuid("resource_id").references(() => resources.id),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    description: text("description"),
    seriesId: uuid("series_id"),
    /** Held for a later day of this appointment; free again once that is off the book. */
    ticketId: uuid("ticket_id").references((): AnyPgColumn => tickets.id),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    removedAt: ts("removed_at"),
    removedBy: uuid("removed_by").references(() => users.id),
  },
  (t) => [
    index("clinic_time_blocks_starts_idx").on(t.startsAt),
    index("clinic_time_blocks_ticket_idx").on(t.ticketId),
    check("clinic_time_blocks_one_owner", sql`(${t.employeeId} is null) <> (${t.resourceId} is null)`),
    check("clinic_time_blocks_span", sql`${t.endsAt} > ${t.startsAt}`),
    check("clinic_time_blocks_removal", sql`(${t.removedAt} is null) = (${t.removedBy} is null)`),
  ],
);

export const waitlist = clinic.table(
  "waitlist",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    /** Null is "first available". */
    employeeId: uuid("employee_id").references(() => clinicEmployees.userId),
    serviceId: uuid("service_id").references(() => services.id),
    preferredDay: date("preferred_day", { mode: "string" }),
    fromMinute: smallint("from_minute"),
    toMinute: smallint("to_minute"),
    /** More days and times that would suit them. */
    alternatives: jsonb("alternatives")
      .$type<Array<{ day: string; from: number | null; to: number | null }>>()
      .notNull()
      .default([]),
    /** They walked in and are sitting here now. */
    arrivedAt: ts("arrived_at"),
    comment: text("comment"),
    status: waitlistStatus("status").notNull().default("waiting"),
    ticketId: uuid("ticket_id").references(() => tickets.id),
    /** Null when the client put themself on it at the kiosk. */
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    endedAt: ts("ended_at"),
    endedBy: uuid("ended_by").references(() => users.id),
  },
  (t) => [index("clinic_waitlist_waiting_idx").on(t.createdAt).where(sql`${t.status} = 'waiting'`)],
);

/* --------------------------------------------- balances, sold as ledgers */

/** Positive is the client's credit, negative is what they owe. Never edited. */
export const balanceEntries = clinic.table(
  "balance_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    delta: money("delta").notNull(),
    kind: balanceKind("kind").notNull(),
    ticketId: uuid("ticket_id").references(() => tickets.id),
    comment: text("comment"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("clinic_balance_entries_client_idx").on(t.clientId, t.createdAt),
    check("clinic_balance_entries_not_zero", sql`${t.delta} <> 0`),
    // Money that moves without a ticket behind it has to say why. The coalesce
    // matters: a check that comes out null passes.
    check(
      "clinic_balance_entries_manual_explained",
      sql`${t.kind} <> 'manual' or length(trim(coalesce(${t.comment}, ''))) > 0`,
    ),
  ],
);

/** A package a client bought. What is left is its items minus their uses. */
export const clientPackages = clinic.table(
  "client_packages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    /** Null for prepaid visits of one service. */
    packageId: uuid("package_id").references(() => packages.id),
    /** Null only for visits brought over from another system: nothing was sold here. */
    ticketId: uuid("ticket_id").references(() => tickets.id),
    name: text("name").notNull(),
    price: money("price").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
    voidedAt: ts("voided_at"),
  },
  (t) => [index("clinic_client_packages_client_idx").on(t.clientId)],
);

export const clientPackageItems = clinic.table(
  "client_package_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientPackageId: uuid("client_package_id")
      .notNull()
      .references(() => clientPackages.id),
    /** A service or, no foreign key, a pharmacy item. */
    serviceId: uuid("service_id").references(() => services.id),
    itemId: uuid("item_id"),
    serviceName: text("service_name").notNull(),
    qty: integer("qty").notNull(),
  },
  (t) => [
    index("clinic_client_package_items_package_idx").on(t.clientPackageId),
    check("clinic_client_package_items_one", sql`(${t.serviceId} is null) <> (${t.itemId} is null)`),
    check("clinic_client_package_items_qty", sql`${t.qty} > 0`),
  ],
);

/** Sessions used (positive) and given back when a ticket is voided (negative). */
export const packageUses = clinic.table(
  "package_uses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => clientPackageItems.id),
    /** Null for a correction to the count, which says why. */
    ticketId: uuid("ticket_id").references(() => tickets.id),
    comment: text("comment"),
    qty: integer("qty").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "clinic_package_uses_explained",
      sql`${t.ticketId} is not null or length(trim(coalesce(${t.comment}, ''))) > 0`,
    ),
    index("clinic_package_uses_item_idx").on(t.itemId),
    check("clinic_package_uses_not_zero", sql`${t.qty} <> 0`),
  ],
);

export const giftCards = clinic.table(
  "gift_cards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    code: text("code").notNull(),
    expiresOn: date("expires_on", { mode: "string" }),
    comment: text("comment"),
    ticketId: uuid("ticket_id").references(() => tickets.id),
    /** Switched off: a lost card, or the sale that made it was voided. */
    disabledAt: ts("disabled_at"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("clinic_gift_cards_code_idx").on(sql`upper(${t.code})`),
    check("clinic_gift_cards_code", sql`${t.code} ~ '^[A-Za-z0-9]{4,20}$'`),
  ],
);

export const giftCardEntries = clinic.table(
  "gift_card_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    giftCardId: uuid("gift_card_id")
      .notNull()
      .references(() => giftCards.id),
    delta: money("delta").notNull(),
    ticketId: uuid("ticket_id").references(() => tickets.id),
    comment: text("comment"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("clinic_gift_card_entries_card_idx").on(t.giftCardId),
    check("clinic_gift_card_entries_not_zero", sql`${t.delta} <> 0`),
    check(
      "clinic_gift_card_entries_explained",
      sql`${t.ticketId} is not null or length(trim(coalesce(${t.comment}, ''))) > 0`,
    ),
  ],
);

/* ------------------------------------------------------------------- forms */

export const forms = clinic.table(
  "forms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    name: text("name").notNull(),
    subheading: text("subheading"),
    color: text("color").notNull().default("#3a6ae8"),
    fields: jsonb("fields").$type<FormField[]>().notNull().default([]),
    requirement: formRequirement("requirement").notNull().default("none"),
    expiresMonths: smallint("expires_months"),
    /** Sent by itself when a booking needs it. */
    autoSend: boolean("auto_send").notNull().default(false),
    showLogo: boolean("show_logo").notNull().default(false),
    /** Still being written: not offered, not asked for. */
    draft: boolean("draft").notNull().default(false),
    archivedAt: ts("archived_at"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("clinic_forms_color", sql`${t.color} ~ '^#[0-9a-fA-F]{6}$'`),
    check(
      "clinic_forms_expiry",
      sql`(${t.requirement} = 'expires') = (${t.expiresMonths} is not null) and (${t.expiresMonths} is null or ${t.expiresMonths} between 1 and 60)`,
    ),
  ],
);

export const formServices = clinic.table(
  "form_services",
  {
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id),
  },
  (t) => [primaryKey({ columns: [t.formId, t.serviceId] })],
);

/**
 * A signed form. The questions are copied with the answers: a consent has to
 * show what the client actually read, not what the form says today.
 */
export const formResponses = clinic.table(
  "form_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    formId: uuid("form_id")
      .notNull()
      .references(() => forms.id),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    ticketId: uuid("ticket_id").references(() => tickets.id),
    formName: text("form_name").notNull(),
    fields: jsonb("fields").$type<FormField[]>().notNull(),
    answers: jsonb("answers").$type<Record<string, string | string[]>>().notNull(),
    /** The account whose device it was filled in on; null when they used a link. */
    takenBy: uuid("taken_by").references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("clinic_form_responses_client_idx").on(t.clientId, t.formId),
    index("clinic_form_responses_ticket_idx").on(t.ticketId),
  ],
);

/** A file a client attached to an answer. Kept with the record, like a photo. */
export const formFiles = clinic.table(
  "form_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    responseId: uuid("response_id")
      .notNull()
      .references(() => formResponses.id),
    fieldId: text("field_id").notNull(),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    bytes: bytea("bytes").notNull(),
  },
  (t) => [
    index("clinic_form_files_response_idx").on(t.responseId),
    check("clinic_form_files_mime", sql`${t.mime} in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')`),
    check("clinic_form_files_size", sql`octet_length(${t.bytes}) between 1 and 6291456`),
  ],
);
