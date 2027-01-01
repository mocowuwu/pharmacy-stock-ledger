import { createHash } from "node:crypto";
import { and, eq, gte, inArray, isNotNull, isNull, or } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  calendarEvents, calendarStaff, calendarSync, clients, clinicEmployees, settings, ticketLines, tickets, timeBlocks, type CalendarProblem,
} from "@/db/schema";
import { branchCard, clinicTitle } from "@/lib/branches/branches";
import { adoptPharmacyTimezone } from "@/lib/format/date";
import { connect, GoogleRefusal, type GoogleEvent } from "./google";
import { translator } from "./messages";

/**
 * Keeps Google Calendar saying what the book says.
 *
 * Nothing that changes a booking has to remember to tell Google: each round
 * works out what every calendar should hold and sends the difference. A moved,
 * cancelled or voided appointment is caught the same way as a new one, and a
 * round that fails is simply made again.
 */

/** Booked or happened. A request nobody has accepted yet is not an appointment. */
const SHOWN = ["scheduled", "checked_in", "closed"] as const;
const LOOK_BACK_MS = 24 * 60 * 60 * 1000;
const PER_ROUND = 300;

type Wanted = { calendarId: string; key: string; ticketId: string; endsAt: Date; hash: string; event: GoogleEvent };
type Span = { from: Date; to: Date };

const widen = (span: Span | undefined, from: Date, to: Date): Span =>
  span ? { from: from < span.from ? from : span.from, to: to > span.to ? to : span.to } : { from, to };

async function wanted(db: Database, config: typeof calendarSync.$inferSelect, staff: Map<string, string>, since: Date): Promise<{ events: Wanted[]; tickets: string[] }> {
  const mapped = db.select({ id: calendarEvents.ticketId }).from(calendarEvents).where(gte(calendarEvents.endsAt, since));
  const held = db.select({ id: timeBlocks.ticketId }).from(timeBlocks).where(and(isNotNull(timeBlocks.ticketId), gte(timeBlocks.endsAt, since)));
  const rows = await db
    .select({
      id: tickets.id, status: tickets.status, branchId: tickets.branchId, startsAt: tickets.startsAt, endsAt: tickets.endsAt, firstName: clients.firstName,
    })
    .from(tickets)
    .leftJoin(clients, eq(clients.id, tickets.clientId))
    .where(or(gte(tickets.endsAt, since), inArray(tickets.id, mapped), inArray(tickets.id, held)));
  const candidates = rows.map((row) => row.id);
  const shown = rows.filter((row) => (SHOWN as readonly string[]).includes(row.status));
  if (!shown.length) return { events: [], tickets: candidates };

  const ids = shown.map((row) => row.id);
  const lines = await db
    .select({ ticketId: ticketLines.ticketId, employeeId: ticketLines.employeeId, name: ticketLines.name, startsAt: ticketLines.startsAt, endsAt: ticketLines.endsAt })
    .from(ticketLines)
    .where(and(inArray(ticketLines.ticketId, ids), eq(ticketLines.kind, "service")))
    .orderBy(ticketLines.sortOrder);
  const blocks = await db
    .select({ id: timeBlocks.id, ticketId: timeBlocks.ticketId, employeeId: timeBlocks.employeeId, startsAt: timeBlocks.startsAt, endsAt: timeBlocks.endsAt })
    .from(timeBlocks)
    .where(and(inArray(timeBlocks.ticketId, ids), isNull(timeBlocks.removedAt)));
  const names = new Map((await db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName }).from(clinicEmployees)).map((e) => [e.id, e.name]));

  const [{ locale }] = await db.select({ locale: settings.receiptLocale }).from(settings).where(eq(settings.id, 1));
  const untitled = translator(locale === "en" ? "en" : "id")("clinic.calendar.untitled");
  const places = new Map<string, string>();
  for (const branchId of new Set(shown.map((row) => row.branchId))) {
    const card = await branchCard(db, branchId);
    places.set(branchId, [clinicTitle(card.name, card.branch), card.address].filter(Boolean).join(", "));
  }

  const out: Wanted[] = [];
  const add = (calendarId: string, key: string, ticket: (typeof shown)[number], span: Span, parts: Array<string | null | undefined>) => {
    const body = {
      summary: parts.filter(Boolean).join(" · "),
      location: places.get(ticket.branchId),
      start: { dateTime: span.from.toISOString() },
      end: { dateTime: span.to.toISOString() },
    };
    out.push({
      calendarId, key, ticketId: ticket.id, endsAt: span.to,
      hash: createHash("sha256").update(JSON.stringify(body)).digest("hex"),
      // Google takes ids of a-v and 0-9; hex is inside that.
      event: { id: createHash("sha256").update(`${calendarId}\n${key}`).digest("hex").slice(0, 40), ...body },
    });
  };

  for (const ticket of shown) {
    const mine = lines.filter((line) => line.ticketId === ticket.id);
    const who = ticket.firstName?.trim() || untitled;
    const what = (of: typeof mine) => (config.showServices ? [...new Set(of.map((line) => line.name))].join(", ") : null);
    const people = (ids: Array<string | null>) => [...new Set(ids.flatMap((id) => (id && names.get(id)) || []))].join(", ");

    const own = new Map<string, Span>();
    for (const line of mine) {
      if (line.employeeId && line.startsAt && line.endsAt) own.set(line.employeeId, widen(own.get(line.employeeId), line.startsAt, line.endsAt));
    }
    for (const [userId, span] of own) {
      const calendarId = staff.get(userId);
      if (calendarId) add(calendarId, `${ticket.id}:${userId}`, ticket, span, [who, what(mine.filter((line) => line.employeeId === userId))]);
    }
    const master = config.masterCalendarId;
    if (master && ticket.startsAt && ticket.endsAt) {
      add(master, `${ticket.id}:all`, ticket, { from: ticket.startsAt, to: ticket.endsAt }, [who, what(mine), people(mine.map((line) => line.employeeId))]);
    }
    // The later days of a treatment that runs over several.
    for (const block of blocks.filter((b) => b.ticketId === ticket.id)) {
      const span = { from: block.startsAt, to: block.endsAt };
      const calendarId = block.employeeId ? staff.get(block.employeeId) : undefined;
      if (calendarId) add(calendarId, `block:${block.id}`, ticket, span, [who, what(mine)]);
      if (master && block.employeeId) add(master, `block:${block.id}`, ticket, span, [who, what(mine), people([block.employeeId])]);
    }
  }
  return { events: out, tickets: candidates };
}

export type SyncResult = { written: number; removed: number; waiting: number; problems: CalendarProblem[] };

/** One round. Null when there is nothing to do: switched off, not set up, or the demo. */
export async function syncCalendars(db: Database, google = connect, now = new Date()): Promise<SyncResult | null> {
  if (process.env.DEMO_MODE === "1") return null;
  const [app] = await db.select({ on: settings.clinicEnabled, timezone: settings.timezone }).from(settings).where(eq(settings.id, 1));
  if (!app?.on) return null;
  const [config] = await db.select().from(calendarSync).where(eq(calendarSync.id, 1));
  if (!config?.enabled || !config.robotEmail || !config.robotKey) return null;
  adoptPharmacyTimezone(app.timezone);

  const since = new Date(now.getTime() - LOOK_BACK_MS);
  const staff = new Map((await db.select().from(calendarStaff)).map((row) => [row.userId, row.calendarId]));
  const want = await wanted(db, config, staff, since);
  const have = want.tickets.length ? await db.select().from(calendarEvents).where(inArray(calendarEvents.ticketId, want.tickets)) : [];

  const id = (row: { calendarId: string; key: string }) => `${row.calendarId}\n${row.key}`;
  const sent = new Map(have.map((row) => [id(row), row.hash]));
  const keep = new Set(want.events.map(id));
  const writes = want.events.filter((w) => sent.get(id(w)) !== w.hash);
  const removals = have.filter((row) => !keep.has(id(row)));

  const result: SyncResult = { written: 0, removed: 0, waiting: 0, problems: [] };
  const finish = async () => {
    await db.update(calendarSync).set({ lastRunAt: now, problems: result.problems }).where(eq(calendarSync.id, 1));
    return result;
  };
  if (!writes.length && !removals.length) return finish();

  const row = (w: { calendarId: string; key: string }) => and(eq(calendarEvents.calendarId, w.calendarId), eq(calendarEvents.key, w.key));
  const inUse = new Set([config.masterCalendarId, ...staff.values()]);
  /** A calendar that refused is left alone for the rest of the round. */
  const broken = new Set<string>();
  const refused = (calendarId: string, status: number) => {
    broken.add(calendarId);
    result.problems.push({ code: "calendar", calendar: calendarId, status });
  };
  try {
    const api = await google({ email: config.robotEmail, key: config.robotKey });
    let left = PER_ROUND;
    // Removals first: what should not be there matters more than what is missing.
    for (const old of removals) {
      if (broken.has(old.calendarId)) continue;
      if (left-- <= 0) break;
      try {
        await api.remove(old.calendarId, createHash("sha256").update(id(old)).digest("hex").slice(0, 40));
      } catch (error) {
        if (!(error instanceof GoogleRefusal)) throw error;
        // A calendar no longer listed and no longer shared: there is nothing more to do there.
        if (inUse.has(old.calendarId) || error.status !== 403) {
          refused(old.calendarId, error.status);
          continue;
        }
      }
      await db.delete(calendarEvents).where(row(old));
      result.removed += 1;
    }
    for (const w of writes) {
      if (broken.has(w.calendarId)) continue;
      if (left-- <= 0) break;
      try {
        await api.put(w.calendarId, w.event);
      } catch (error) {
        if (!(error instanceof GoogleRefusal)) throw error;
        refused(w.calendarId, error.status);
        continue;
      }
      await db
        .insert(calendarEvents)
        .values({ calendarId: w.calendarId, key: w.key, ticketId: w.ticketId, hash: w.hash, endsAt: w.endsAt })
        .onConflictDoUpdate({ target: [calendarEvents.calendarId, calendarEvents.key], set: { hash: w.hash, endsAt: w.endsAt } });
      result.written += 1;
    }
  } catch (error) {
    if (error instanceof GoogleRefusal) result.problems.push({ code: "key", status: error.status });
    else if (error instanceof TypeError || (error as Error).name === "TimeoutError") result.problems.push({ code: "offline" });
    else throw error;
  }
  result.waiting = writes.length + removals.length - result.written - result.removed;
  return finish();
}
