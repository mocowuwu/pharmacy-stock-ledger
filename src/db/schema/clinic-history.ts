import { sql } from "drizzle-orm";
import { check, date, index, integer, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { clinic } from "./clinic-base";
import { clients } from "./clinic";
import { money, ts } from "./columns";
import { users } from "./users";
import { branchId } from "./branches";

/**
 * What an Orchid backup says happened before this system: closed tickets with
 * their lines, and the time clock. Read-only -- nothing updates a figure here
 * and nothing deletes a row. It is not a ticket, a sale, a payment or a time
 * entry: no stock, no ledger, no drawer, no commission and no payroll reads it.
 * Only the history reports and a client's record do.
 */
export const historyTickets = clinic.table(
  "history_tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    /** Orchid's ticket number, which is how a second run knows it. */
    number: integer("number").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    /** Filled in later if the client was not here when the ticket came over. */
    clientId: uuid("client_id").references(() => clients.id),
    /** What Orchid says the ticket came to: the sum of its lines. */
    total: money("total").notNull(),
    payment: text("payment"),
    importedBy: uuid("imported_by").notNull().references(() => users.id),
    importedAt: ts("imported_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("clinic_history_tickets_number_idx").on(t.branchId, t.number),
    index("clinic_history_tickets_client_idx").on(t.clientId, t.day),
    index("clinic_history_tickets_day_idx").on(t.day),
  ],
);

export const historyLines = clinic.table(
  "history_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ticketId: uuid("ticket_id").notNull().references(() => historyTickets.id),
    position: integer("position").notNull(),
    /** Orchid's line type: see `HISTORY_KINDS`. */
    kind: text("kind").notNull(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    qty: integer("qty").notNull(),
    /** Signed: discounts, returns and credit used are below zero. */
    total: money("total").notNull(),
    /** Orchid's name for whoever did it, not necessarily an account here. */
    staffName: text("staff_name"),
  },
  (t) => [
    uniqueIndex("clinic_history_lines_position_idx").on(t.ticketId, t.position),
    check("clinic_history_lines_kind", sql`${t.kind} in ('service', 'product', 'discount', 'returned', 'credit', 'balance', 'other')`),
  ],
);

export const historyHours = clinic.table(
  "history_hours",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    branchId: branchId(),
    number: integer("number").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    staffName: text("staff_name").notNull(),
    /** The clinic's wall clock, `HH:MM`, as Orchid showed it. */
    inTime: text("in_time"),
    outTime: text("out_time"),
    /** Empty where Orchid has no clock-out, or one more than a day later. */
    minutes: integer("minutes"),
    comment: text("comment"),
    importedBy: uuid("imported_by").notNull().references(() => users.id),
    importedAt: ts("imported_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("clinic_history_hours_number_idx").on(t.branchId, t.number),
    index("clinic_history_hours_day_idx").on(t.day),
    check("clinic_history_hours_minutes", sql`${t.minutes} is null or ${t.minutes} between 0 and 1440`),
  ],
);
