import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  clients,
  clinicEmployees,
  resources,
  serviceCategories,
  services,
  tickets,
} from "@/db/schema";
import { addDay, instantAt, localDay } from "@/lib/attendance/schedule";
import { pharmacyTimezone, today } from "@/lib/format/date";
import {
  dayRange,
  loadBusy,
  loadLimits,
  loadSettings,
  loadShifts,
  lockDay,
  writeAppointment,
  writeLog,
  type DayShift,
  type PlannedLine,
} from "./book";
import { createClient, parseClient, type ClientInput } from "./clients";
import { ClinicError } from "./errors";
import { minutesFrom, overlaps, pickResource, type Busy } from "./scheduling";
import { depositFor } from "./totals";

/**
 * The booking page's side of the book, for people with no account.
 *
 * Two promises differ from what staff may do. It never double-books, whatever
 * the clinic's rules say -- nobody is there to judge a warning. And it never
 * says whether a phone number already belongs to a client, so it cannot be used
 * to find out who the clinic's patients are.
 *
 * The times offered and the time booked come out of the same function, so a
 * slot that was shown is refused only because somebody took it in between.
 */

export type OnlineChoice = { serviceId: string; employeeId: string | null };

const MAX_SERVICES = 6;
/** Upcoming bookings one phone number may hold: enough for a family. */
const MAX_OPEN_PER_PHONE = 3;
/** Bookings an hour from everyone together, so a script cannot fill the book. */
const MAX_PER_HOUR = 30;

export async function onlineCatalogue(tx: Database) {
  const settings = await loadSettings(tx);
  if (!settings.onlineEnabled) return null;
  const [rows, people] = await Promise.all([
    tx
      .select({
        id: services.id,
        name: services.name,
        description: services.clientDescription,
        category: serviceCategories.name,
        price: services.price,
        minutes: services.durationMinutes,
        depositMode: services.depositMode,
        depositValue: services.depositValue,
      })
      .from(services)
      .innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
      .where(and(eq(services.onlineBookable, true), isNull(services.archivedAt), isNull(serviceCategories.archivedAt)))
      .orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.name), asc(services.sortOrder), asc(services.name)),
    onlineEmployees(tx),
  ]);
  const limits = await loadLimits(tx, rows.map((r) => r.id));
  return {
    approval: settings.onlineApproval,
    policy: settings.onlinePolicy,
    firstDay: localDay(minutesFrom(new Date(), settings.onlineMinNoticeHours * 60), pharmacyTimezone()),
    lastDay: addDay(today(), settings.onlineMaxDays),
    services: rows.map(({ depositMode, depositValue, ...r }) => ({
      ...r,
      price: settings.onlineShowPrices ? r.price : null,
      deposit: settings.onlineShowPrices ? depositFor({ depositMode, depositValue }, r.price) : 0,
      employeeIds: people
        .map((p) => p.id)
        .filter((id) => (limits.people.get(r.id) ?? [id]).includes(id)),
    })),
    // Names and what they do; nothing else about staff belongs on a public page.
    employees: people,
  };
}

function onlineEmployees(tx: Database) {
  return tx
    .select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, title: clinicEmployees.title })
    .from(clinicEmployees)
    .where(and(eq(clinicEmployees.active, true), eq(clinicEmployees.onlineBookable, true)))
    .orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName));
}

type DayContext = {
  day: string;
  settings: Awaited<ReturnType<typeof loadSettings>>;
  chosen: Array<{ service: typeof services.$inferSelect; candidates: string[]; rooms: string[] }>;
  names: Map<string, string>;
  roomNames: Map<string, string>;
  shiftOf: (userId: string, day: string) => DayShift;
  busy: Busy[];
};

async function loadDay(tx: Database, day: string, choices: readonly OnlineChoice[]): Promise<DayContext> {
  const settings = await loadSettings(tx);
  if (!settings.onlineEnabled) throw new ClinicError("online_off");
  if (choices.length === 0) throw new ClinicError("service_required");
  if (choices.length > MAX_SERVICES) throw new ClinicError("too_many_services");
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day) || day < today() || day > addDay(today(), settings.onlineMaxDays)) {
    throw new ClinicError("day_not_offered");
  }

  const ids = [...new Set(choices.map((c) => c.serviceId))];
  const rows = await tx
    .select()
    .from(services)
    .where(and(inArray(services.id, ids), eq(services.onlineBookable, true), isNull(services.archivedAt)));
  if (rows.length !== ids.length) throw new ClinicError("service_not_found");

  const people = await onlineEmployees(tx);
  const limits = await loadLimits(tx, ids);
  const roomRows = await tx.select({ id: resources.id, name: resources.name }).from(resources);
  const { from, to } = dayRange(day);
  return {
    day,
    settings,
    chosen: choices.map((choice) => {
      const allowed = limits.people.get(choice.serviceId);
      return {
        service: rows.find((r) => r.id === choice.serviceId)!,
        candidates: people
          .map((p) => p.id)
          .filter((id) => (!allowed || allowed.includes(id)) && (!choice.employeeId || choice.employeeId === id)),
        rooms: limits.rooms.get(choice.serviceId) ?? [],
      };
    }),
    names: new Map(people.map((p) => [p.id, p.name])),
    roomNames: new Map(roomRows.map((r) => [r.id, r.name])),
    shiftOf: await loadShifts(tx, [day]),
    busy: await loadBusy(tx, from, to),
  };
}

/** The visit starting at a minute, one service after another, or null if it does not fit. */
function planAt(ctx: DayContext, startMinute: number): PlannedLine[] | null {
  const zone = pharmacyTimezone();
  const lines: PlannedLine[] = [];
  const taken: Busy[] = [];
  let minute = startMinute;
  let previous: string | null = null;

  for (const { service, candidates, rooms } of ctx.chosen) {
    const start = instantAt(ctx.day, minute, zone);
    const span = { start, end: minutesFrom(start, service.durationMinutes) };
    const end = minute + service.durationMinutes;
    const free = candidates.filter((id) => {
      const shift = ctx.shiftOf(id, ctx.day);
      return (
        shift && minute >= shift.start && end <= shift.end &&
        !ctx.busy.some((b) => b.employeeId === id && overlaps(b, span))
      );
    });
    // Whoever has them already, so a visit is not handed around needlessly.
    const employeeId: string | undefined = free.find((id) => id === previous) ?? free[0];
    if (!employeeId) return null;
    const resourceId = rooms.length ? pickResource(rooms, [...ctx.busy, ...taken], span) : null;
    if (rooms.length && !resourceId) return null;
    if (resourceId) taken.push({ ...span, kind: "ticket", employeeId: null, resourceId });

    lines.push({
      ...span,
      day: ctx.day,
      startMinute: minute,
      employeeId,
      employeeName: ctx.names.get(employeeId)!,
      serviceName: service.name,
      resourceId,
      resourceName: resourceId ? (ctx.roomNames.get(resourceId) ?? null) : null,
      needsResource: rooms.length > 0,
      allowed: true,
      shift: ctx.shiftOf(employeeId, ctx.day),
      input: { serviceId: service.id, employeeId, startMinute: minute, durationMinutes: service.durationMinutes },
      service,
    });
    previous = employeeId;
    minute = end;
  }
  return lines;
}

function tooSoon(ctx: DayContext, minute: number): boolean {
  const earliest = minutesFrom(new Date(), ctx.settings.onlineMinNoticeHours * 60);
  return instantAt(ctx.day, minute, pharmacyTimezone()) < earliest;
}

/** The times that can still be booked on a day, with who would do each. */
export async function onlineSlots(tx: Database, day: string, choices: readonly OnlineChoice[]) {
  const ctx = await loadDay(tx, day, choices);
  const slots: Array<{ minute: number; employees: string[] }> = [];
  for (let at = ctx.settings.dayStart; at < ctx.settings.dayEnd; at += ctx.settings.onlineIntervalMinutes) {
    if (tooSoon(ctx, at)) continue;
    const plan = planAt(ctx, at);
    if (plan) slots.push({ minute: at, employees: [...new Set(plan.map((l) => l.employeeName))] });
  }
  return slots;
}

export type OnlineBooking = {
  day: string;
  minute: number;
  choices: OnlineChoice[];
  client: Pick<ClientInput, "firstName" | "lastName" | "phone" | "email">;
  notes?: string | null;
  acceptPolicy: boolean;
};

/**
 * Books, or asks for, a time from the booking page.
 *
 * A client is recognised by phone *and* first name together. Either alone would
 * put a stranger's booking in somebody's record; a new profile that turns out
 * to be a duplicate is merged by staff, which is the safe way round.
 */
export async function bookOnline(tx: Database, input: OnlineBooking) {
  const details = parseClient(input.client);
  if (!details.phone) throw new ClinicError("phone_required");
  if ((input.notes ?? "").length > 300) throw new ClinicError("notes_too_long");
  await lockDay(tx, input.day);

  const ctx = await loadDay(tx, input.day, input.choices);
  if (ctx.settings.onlinePolicy && !input.acceptPolicy) throw new ClinicError("policy_not_accepted");
  if (!Number.isInteger(input.minute) || (input.minute - ctx.settings.dayStart) % ctx.settings.onlineIntervalMinutes !== 0) {
    throw new ClinicError("slot_taken");
  }

  const [recent] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(tickets)
    .where(and(eq(tickets.source, "online"), gt(tickets.createdAt, minutesFrom(new Date(), -60))));
  if (recent.n >= MAX_PER_HOUR) throw new ClinicError("online_busy");
  const [open] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(tickets)
    .innerJoin(clients, eq(clients.id, tickets.clientId))
    .where(
      and(
        eq(clients.phone, details.phone),
        eq(tickets.source, "online"),
        inArray(tickets.status, ["requested", "scheduled"]),
        gt(tickets.startsAt, new Date()),
      ),
    );
  if (open.n >= MAX_OPEN_PER_PHONE) throw new ClinicError("too_many_bookings");

  const plan =
    input.minute >= ctx.settings.dayStart && input.minute < ctx.settings.dayEnd && !tooSoon(ctx, input.minute)
      ? planAt(ctx, input.minute)
      : null;
  if (!plan) throw new ClinicError("slot_taken");

  const [known] = await tx
    .select({ id: clients.id })
    .from(clients)
    .where(
      and(
        eq(clients.phone, details.phone),
        sql`lower(${clients.firstName}) = lower(${details.firstName})`,
        isNull(clients.archivedAt),
      ),
    )
    .orderBy(asc(clients.createdAt))
    .limit(1);
  const clientId = known?.id ?? (await createClient(tx, input.client, { actorId: null, allowDuplicate: true })).id;

  const status = ctx.settings.onlineApproval ? ("requested" as const) : ("scheduled" as const);
  const saved = await writeAppointment(
    tx,
    { clientId, day: input.day, lines: plan.map((l) => l.input), notes: input.notes },
    { day: input.day, lines: plan },
    { id: null },
    null,
    { status },
  );
  if (ctx.settings.onlinePolicy) {
    // The wording they agreed to, since the setting can change after.
    await writeLog(tx, saved.id, null, "policy_accepted", { policy: ctx.settings.onlinePolicy });
  }
  return { ...saved, status, minute: input.minute, employees: [...new Set(plan.map((l) => l.employeeName))] };
}

