import { customType, pgSchema } from "drizzle-orm/pg-core";
import {
  BALANCE_KINDS,
  CONFIRMATIONS,
  CONTACT_CHANNELS,
  DEPOSIT_MODES,
  FORM_REQUIREMENTS,
  LINE_KINDS,
  PAYMENT_KINDS,
  PHOTO_KINDS,
  RESOURCE_KINDS,
  RULE_LEVELS,
  TENDERS,
  TICKET_SOURCES,
  TICKET_STATUSES,
  TIP_KINDS,
  WAITLIST_STATUSES,
} from "@/lib/clinic/enums";

/**
 * The clinic's Postgres schema and its enums, apart from the tables so that
 * the four files of tables can refer to one another. A foreign key between
 * them is written as a function, so the circular import never runs too early.
 */
export const clinic = pgSchema("clinic");

export const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
});

export const ticketStatus = clinic.enum("ticket_status", TICKET_STATUSES);
export const ticketSource = clinic.enum("ticket_source", TICKET_SOURCES);
export const confirmation = clinic.enum("confirmation", CONFIRMATIONS);
export const lineKind = clinic.enum("line_kind", LINE_KINDS);
export const tender = clinic.enum("tender", TENDERS);
export const paymentKind = clinic.enum("payment_kind", PAYMENT_KINDS);
export const tipKind = clinic.enum("tip_kind", TIP_KINDS);
export const balanceKind = clinic.enum("balance_kind", BALANCE_KINDS);
export const waitlistStatus = clinic.enum("waitlist_status", WAITLIST_STATUSES);
export const resourceKind = clinic.enum("resource_kind", RESOURCE_KINDS);
export const depositMode = clinic.enum("deposit_mode", DEPOSIT_MODES);
export const ruleLevel = clinic.enum("rule_level", RULE_LEVELS);
export const formRequirement = clinic.enum("form_requirement", FORM_REQUIREMENTS);
export const photoKind = clinic.enum("photo_kind", PHOTO_KINDS);
export const contactChannel = clinic.enum("contact_channel", CONTACT_CHANNELS);
