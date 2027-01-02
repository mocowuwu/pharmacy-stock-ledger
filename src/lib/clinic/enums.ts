/**
 * The clinic's enum values as plain data, for the same reason
 * `src/lib/catalogue/enums.ts` exists: the schema builds its `pgEnum`s from
 * these, and forms render the options without pulling pg-core into the browser.
 * Stable keys only; the words live in the message catalogues.
 */

/**
 * Where a ticket stands. An appointment and its bill are one record: it is
 * booked, the client arrives, and the same row is what they pay.
 *
 * `requested` holds its slot until staff decide; `closed` is paid and can only
 * be voided. Nothing goes back to `scheduled` from an ending.
 */
export const TICKET_STATUSES = [
  "requested",
  "scheduled",
  "checked_in",
  "closed",
  "cancelled",
  "no_show",
  "rejected",
  "voided",
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** The statuses that occupy a slot on the book. */
export const OCCUPYING_STATUSES = ["requested", "scheduled", "checked_in", "closed"] as const;

/** Still being worked on: may be edited, moved, cancelled or checked out. */
export const OPEN_STATUSES = ["scheduled", "checked_in"] as const;

export const TICKET_SOURCES = ["staff", "online", "kiosk"] as const;

/** How the client said they are coming. */
export const CONFIRMATIONS = ["none", "whatsapp", "phone", "email", "in_person", "online"] as const;
export type Confirmation = (typeof CONFIRMATIONS)[number];

/** What can decide a tile's colour on the book, in whatever order the owner puts them. */
export const TILE_FILLS = ["confirmation", "type", "service", "employee", "category"] as const;
export type TileFill = (typeof TILE_FILLS)[number];

/**
 * `product` lines are pharmacy items and leave stock through the till's own
 * `commitSale`; `credit` puts money on the client's balance, which is how both
 * "add credit" and "pay off what they owe" are sold.
 */
export const LINE_KINDS = ["service", "product", "package", "gift_card", "credit", "membership"] as const;
export type LineKind = (typeof LINE_KINDS)[number];

/** Money that comes in from outside. The rest move money already recorded. */
export const REAL_TENDERS = [
  "tunai",
  "qris",
  "transfer",
  "kartu_debit",
  "kartu_kredit",
  "gopay",
  "ovo",
  "dana",
  "shopeepay",
  "lainnya",
] as const;
export const TENDERS = [...REAL_TENDERS, "gift_card", "client_credit", "pay_later"] as const;
export type Tender = (typeof TENDERS)[number];

/** A `correction` swaps how a closed ticket was paid: one row out, one in. */
export const PAYMENT_KINDS = ["payment", "deposit", "refund", "correction"] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

/** Direct: handed to the person. Withheld: held by the clinic until paid out. */
export const TIP_KINDS = ["direct", "withheld"] as const;

export const BALANCE_KINDS = [
  "pay_later",
  "redeemed",
  "credit_sold",
  "refund",
  "manual",
  "void",
  "referral",
] as const;

export const WAITLIST_STATUSES = ["waiting", "booked", "removed"] as const;

export const RESOURCE_KINDS = ["room", "bed", "chair", "machine"] as const;

export const DEPOSIT_MODES = ["none", "percent", "fixed"] as const;

/** Each scheduling rule either warns and lets staff decide, or refuses. */
export const RULE_LEVELS = ["off", "warn", "block"] as const;
export type RuleLevel = (typeof RULE_LEVELS)[number];

export const FORM_REQUIREMENTS = ["none", "every", "first", "expires"] as const;
export type FormRequirement = (typeof FORM_REQUIREMENTS)[number];

export const PHOTO_KINDS = ["before", "after", "other"] as const;

export const CONTACT_CHANNELS = ["whatsapp", "email", "none"] as const;

export const FORM_FIELD_TYPES = [
  "short",
  "long",
  "single",
  "multiple",
  "dropdown",
  "scale",
  "date",
  "time",
  "signature",
  "client_info",
  "file",
  "header",
  "paragraph",
  "separator",
] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

/** Types that only show text and take no answer. */
export const FORM_TEXT_TYPES: readonly FormFieldType[] = ["header", "paragraph", "separator"];

/** The client's own details, kept in this order so the answer can be read back. */
export const CLIENT_INFO = ["name", "phone", "email", "address", "birthday", "reminders", "promotions"] as const;

export type FormField = {
  id: string;
  type: FormFieldType;
  label: string;
  required?: boolean;
  options?: string[];
};

/* ------------------------------------------------- discounts and rewards */

/** Where an automatic discount on a line came from. */
export const DISCOUNT_KINDS = ["client", "membership", "promotion", "loyalty", "ticket"] as const;
export type DiscountKind = (typeof DISCOUNT_KINDS)[number];

export const PROMOTION_SCOPES = ["all", "services", "products"] as const;
export type PromotionScope = (typeof PROMOTION_SCOPES)[number];

export const REWARD_KINDS = ["discount", "service", "product"] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];

export const POINT_KINDS = ["earned", "redeemed", "referral", "manual", "void"] as const;

export const PACKAGE_PRICE_MODES = ["fixed", "percent", "full"] as const;
export type PackagePriceMode = (typeof PACKAGE_PRICE_MODES)[number];

/** Weekday ("1" Monday ... "7" Sunday) to opening minutes. A missing day is closed. */
export type WeekHours = Partial<Record<string, { start: number; end: number }>>;

export type ExtraTax = { id: string; name: string; rateBps: number };

/* ------------------------------------------------------------- memberships */

/** What a sold membership is doing today; worked out, never stored. */
export const MEMBERSHIP_STATES = ["active", "expiring", "overdue", "paused", "ending", "ended"] as const;
export type MembershipState = (typeof MEMBERSHIP_STATES)[number];

/* ------------------------------------------------------------------- staff */

export const COMMISSION_MODES = ["none", "fixed", "amount", "sliding", "stepped"] as const;
/**
 * `fixed` is one rate, and `amount` is whole rupiah for each one sold,
 * whatever was paid for it. With `sliding` the bracket reached sets the rate for
 * everything sold; with `stepped` each bracket's rate is paid on its own slice.
 */
export type CommissionRule = {
  mode: (typeof COMMISSION_MODES)[number];
  bps: number;
  /** Rupiah each, only for `amount`. */
  amount?: number;
  tiers: Array<{ from: number; bps: number }>;
};

/* ---------------------------------------------------------------- messages */

export const MESSAGE_CHANNELS = ["email", "whatsapp"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

/**
 * An email is `queued` until the job sends it. A WhatsApp message is queued
 * until somebody presses its button: the clinic has no way to send one by
 * itself, so a person does and the app writes down who.
 */
export const MESSAGE_STATUSES = ["queued", "sent", "failed", "skipped"] as const;

/** What an appointment sets off, each switched on and worded by the owner. */
export const VISIT_MESSAGES = ["reminder", "scheduled", "changed", "cancelled", "accepted", "rejected"] as const;
export type VisitMessage = (typeof VISIT_MESSAGES)[number];

export const CAMPAIGN_KINDS = [
  "once",
  "birthday",
  "thank_you",
  "rebooking",
  "loyalty",
  "after_visit",
] as const;
export type CampaignKind = (typeof CAMPAIGN_KINDS)[number];
export const CAMPAIGN_STATUSES = ["draft", "scheduled", "active", "done", "cancelled"] as const;

/** A link sent to a client opens exactly one thing. */
export const LINK_KINDS = ["visit", "form", "review", "account", "session", "unsubscribe"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export const IMAGE_KINDS = ["logo", "employee", "gallery", "gift_card", "kiosk", "category"] as const;
export type ImageKind = (typeof IMAGE_KINDS)[number];

/** What a merge can take from the profile that goes. */
export const MERGE_FIELDS = [
  "name", "phone", "email", "address", "birthday", "category", "heardFrom", "discount",
] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];

/** Why somebody is off for a day; `other` is typed instead. */
export const OFF_REASONS = ["leave", "sick", "public_holiday", "training", "personal", "maternity", "unpaid", "other"] as const;
