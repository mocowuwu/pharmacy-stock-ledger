import { boolean, jsonb, primaryKey, smallint, text, uuid } from "drizzle-orm/pg-core";
import { clinic } from "./clinic-base";
import { ts } from "./columns";
import { users } from "./users";

/**
 * The book, copied one way into Google Calendar: one master calendar that gets
 * everything, and one per person who has one. Nothing is ever read back.
 */
export type CalendarProblem = { code: "key" | "offline" | "calendar"; calendar?: string; status?: number };

/** One row, id 1. */
export const calendarSync = clinic.table("calendar_sync", {
  id: smallint("id").primaryKey().default(1),
  enabled: boolean("enabled").notNull().default(false),
  /** The Google service account. The key is a secret: never sent to a browser, never logged. */
  robotEmail: text("robot_email"),
  robotKey: text("robot_key"),
  masterCalendarId: text("master_calendar_id"),
  /** Off: Google is told a first name and a time, and nothing about the treatment. */
  showServices: boolean("show_services").notNull().default(false),
  lastRunAt: ts("last_run_at"),
  problems: jsonb("problems").$type<CalendarProblem[]>().notNull().default([]),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const calendarStaff = clinic.table("calendar_staff", {
  userId: uuid("user_id").primaryKey().references(() => users.id),
  calendarId: text("calendar_id").notNull(),
});

/**
 * What has been written to Google, so that only changes are sent. Working state,
 * not a record: a row goes when its event does.
 */
export const calendarEvents = clinic.table(
  "calendar_events",
  {
    calendarId: text("calendar_id").notNull(),
    key: text("key").notNull(),
    ticketId: uuid("ticket_id").notNull(),
    hash: text("hash").notNull(),
    endsAt: ts("ends_at").notNull(),
  },
  (t) => [primaryKey({ name: "clinic_calendar_events_pk", columns: [t.calendarId, t.key] })],
);
