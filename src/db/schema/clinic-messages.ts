import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  smallint,
  text,
  uniqueIndex,
  uuid,
  boolean,
} from "drizzle-orm/pg-core";
import type { CampaignKind, ImageKind, LinkKind, MessageChannel } from "@/lib/clinic/enums";
import { bytea, clinic } from "./clinic-base";
import { clients, clinicEmployees, forms, giftCards, tickets } from "./clinic";
import { money, ts } from "./columns";
import { users } from "./users";
import { branches, branchId } from "./branches";

/** What the clinic sends its clients, and the pages it opens to them. */

export type Audience = {
  /** `ids` hand-picks; the rest are filters that all have to hold. */
  ids?: string[];
  categories?: string[];
  visitedWithinDays?: number | null;
  notVisitedForDays?: number | null;
  serviceIds?: string[];
  minSpent?: number | null;
};

export const campaigns = clinic.table(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    name: text("name").notNull(),
    kind: text("kind").$type<CampaignKind>().notNull(),
    channel: text("channel").$type<MessageChannel>().notNull().default("email"),
    subject: text("subject").notNull().default(""),
    body: text("body").notNull(),
    audience: jsonb("audience").$type<Audience>().notNull().default({}),
    /** Days after the visit, or since the last one, for the repeating kinds. */
    days: integer("days"),
    status: text("status").$type<"draft" | "scheduled" | "active" | "done" | "cancelled">().notNull().default("draft"),
    sendAt: ts("send_at"),
    startedAt: ts("started_at"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check("clinic_campaigns_status", sql`${t.status} in ('draft', 'scheduled', 'active', 'done', 'cancelled')`),
    check("clinic_campaigns_channel", sql`${t.channel} in ('email', 'whatsapp')`),
  ],
);

/**
 * Everything sent or waiting to be. `dedupeKey` is what makes the job safe to
 * run twice: the same reminder for the same visit is one row, whoever asks.
 */
export const messages = clinic.table(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** `reminder`, `scheduled`, `campaign`, `form`...: a key under `clinic.message.kind`. */
    kind: text("kind").notNull(),
    channel: text("channel").$type<MessageChannel>().notNull(),
    clientId: uuid("client_id").references(() => clients.id),
    employeeId: uuid("employee_id").references(() => clinicEmployees.userId),
    ticketId: uuid("ticket_id").references(() => tickets.id),
    campaignId: uuid("campaign_id").references(() => campaigns.id),
    /** The clinic that wrote it. Null when it is about a visit, which says so itself, and for what was written before this was kept. */
    branchId: uuid("branch_id").references(() => branches.id),
    /** An address or a number, as it was when this was written. */
    recipient: text("recipient").notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    status: text("status").$type<"queued" | "sent" | "failed" | "skipped">().notNull().default("queued"),
    error: text("error"),
    attempts: smallint("attempts").notNull().default(0),
    dedupeKey: text("dedupe_key"),
    dueAt: ts("due_at").notNull().defaultNow(),
    sentAt: ts("sent_at"),
    /** Who pressed send. Null when the daily job did, from the owner's settings. */
    sentBy: uuid("sent_by").references(() => users.id),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("clinic_messages_dedupe_idx").on(t.dedupeKey),
    index("clinic_messages_queue_idx").on(t.dueAt).where(sql`${t.status} = 'queued'`),
    index("clinic_messages_client_idx").on(t.clientId, t.createdAt),
    index("clinic_messages_ticket_idx").on(t.ticketId),
    check("clinic_messages_status", sql`${t.status} in ('queued', 'sent', 'failed', 'skipped')`),
    check("clinic_messages_channel", sql`${t.channel} in ('email', 'whatsapp')`),
  ],
);

/**
 * A link that lets one client do one thing without an account. Only the hash
 * is kept, like a password: a backup must not hold working links.
 */
export const clientLinks = clinic.table(
  "client_links",
  {
    tokenHash: text("token_hash").primaryKey(),
    kind: text("kind").$type<LinkKind>().notNull(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    ticketId: uuid("ticket_id").references(() => tickets.id),
    formId: uuid("form_id").references(() => forms.id),
    expiresAt: ts("expires_at").notNull(),
    usedAt: ts("used_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("clinic_client_links_client_idx").on(t.clientId),
    check(
      "clinic_client_links_kind",
      sql`${t.kind} in ('visit', 'form', 'review', 'account', 'session', 'unsubscribe')`,
    ),
  ],
);

/** A client's own sign-in for the booking page. Not a staff account. */
export const clientAccounts = clinic.table("client_accounts", {
  clientId: uuid("client_id")
    .primaryKey()
    .references(() => clients.id),
  passwordHash: text("password_hash").notNull(),
  failedCount: integer("failed_count").notNull().default(0),
  lockedUntil: ts("locked_until"),
  disabledAt: ts("disabled_at"),
  lastLoginAt: ts("last_login_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const reviews = clinic.table(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id),
    ticketId: uuid("ticket_id").references(() => tickets.id),
    stars: smallint("stars").notNull(),
    comment: text("comment"),
    /** They were happy, and pressed on to Google. */
    wentPublic: boolean("went_public").notNull().default(false),
    /** Written down by staff from what the client said. */
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    reply: text("reply"),
    repliedBy: uuid("replied_by").references(() => users.id),
    repliedAt: ts("replied_at"),
    /** They said it may stand on the website, with their first name. */
    mayShow: boolean("may_show").notNull().default(false),
    shownAt: ts("shown_at"),
    shownBy: uuid("shown_by").references(() => users.id),
  },
  (t) => [
    check("clinic_reviews_shown", sql`(${t.shownAt} is null) = (${t.shownBy} is null) and (${t.shownAt} is null or ${t.mayShow})`),
    uniqueIndex("clinic_reviews_one_per_visit").on(t.ticketId),
    index("clinic_reviews_created_idx").on(t.createdAt),
    check("clinic_reviews_stars", sql`${t.stars} between 1 and 5`),
  ],
);

/** Pictures the clinic shows: its logo, its people, its gallery. Read through `picturesOf`. */
export const clinicImages = clinic.table(
  "images",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Whose logo, gallery or card design it is. A person's or a category's goes by its owner. */
    branchId: branchId(),
    kind: text("kind").$type<ImageKind>().notNull(),
    /** The employee or category it belongs to. */
    ownerId: uuid("owner_id"),
    caption: text("caption"),
    mime: text("mime").notNull(),
    bytes: bytea("bytes").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    removedAt: ts("removed_at"),
  },
  (t) => [
    index("clinic_images_kind_idx").on(t.kind, t.ownerId),
    check("clinic_images_mime", sql`${t.mime} in ('image/jpeg', 'image/png', 'image/webp')`),
    check("clinic_images_size", sql`octet_length(${t.bytes}) between 1 and 4194304`),
  ],
);

/**
 * A tablet at the front desk where clients check themselves in. Its browser
 * holds this key and nothing else: no account, no menu, no client list.
 */
export const kiosks = clinic.table(
  "kiosks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The clinic whose front desk it stands at. */
    branchId: branchId(),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    lastSeenAt: ts("last_seen_at"),
    revokedAt: ts("revoked_at"),
  },
  (t) => [uniqueIndex("clinic_kiosks_token_idx").on(t.tokenHash)],
);

/**
 * A gift card ordered on the public page. Nobody can pay there, so it is an
 * order: the card exists once staff have seen the money.
 */
export const giftCardOrders = clinic.table(
  "gift_card_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    orderNumber: text("order_number").notNull(),
    amount: money("amount").notNull(),
    design: text("design").notNull().default("plain"),
    senderName: text("sender_name").notNull(),
    senderPhone: text("sender_phone").notNull(),
    senderEmail: text("sender_email"),
    recipientName: text("recipient_name"),
    recipientEmail: text("recipient_email"),
    recipientPhone: text("recipient_phone"),
    message: text("message"),
    status: text("status").$type<"waiting" | "paid" | "cancelled">().notNull().default("waiting"),
    giftCardId: uuid("gift_card_id").references(() => giftCards.id),
    ticketId: uuid("ticket_id").references(() => tickets.id),
    createdAt: ts("created_at").notNull().defaultNow(),
    decidedAt: ts("decided_at"),
    decidedBy: uuid("decided_by").references(() => users.id),
  },
  (t) => [
    uniqueIndex("clinic_gift_card_orders_number_idx").on(t.orderNumber, t.branchId),
    check("clinic_gift_card_orders_amount", sql`${t.amount} > 0`),
    check("clinic_gift_card_orders_status", sql`${t.status} in ('waiting', 'paid', 'cancelled')`),
  ],
);
