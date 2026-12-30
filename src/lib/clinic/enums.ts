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

export const TICKET_SOURCES = ["staff", "online"] as const;

/** How the client said they are coming. */
export const CONFIRMATIONS = ["none", "whatsapp", "phone", "email", "in_person"] as const;
export type Confirmation = (typeof CONFIRMATIONS)[number];

/**
 * `product` lines are pharmacy items and leave stock through the till's own
 * `commitSale`; `credit` puts money on the client's balance, which is how both
 * "add credit" and "pay off what they owe" are sold.
 */
export const LINE_KINDS = ["service", "product", "package", "gift_card", "credit"] as const;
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

export const PAYMENT_KINDS = ["payment", "deposit", "refund"] as const;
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
  "header",
  "paragraph",
  "separator",
] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

/** Types that only show text and take no answer. */
export const FORM_TEXT_TYPES: readonly FormFieldType[] = ["header", "paragraph", "separator"];

export type FormField = {
  id: string;
  type: FormFieldType;
  label: string;
  required?: boolean;
  options?: string[];
};
