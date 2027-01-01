import { randomUUID } from "node:crypto";
import { cache } from "react";
import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  clients,
  clinicEmployees,
  closedDays,
  clinicSettings,
  clinicShiftDays,
  clinicShifts,
  resources,
  serviceBranches,
  serviceEmployees,
  serviceResources,
  services,
  serviceStaffTerms,
  ticketLines,
  ticketLog,
  ticketPayments,
  tickets,
  timeBlocks,
  waitlist,
} from "@/db/schema";
import { addDay, instantAt, isoWeekday, localDay } from "@/lib/attendance/schedule";
import { allBranches } from "@/lib/branches/branches";
import { assertListed, clinicsSeparate, listedAt, seriesAt, settingsOf, startSettings } from "@/lib/branches/separate";
import { pharmacyTimezone, today } from "@/lib/format/date";
import { lockNumberSeries } from "@/lib/stock/numbering";
import { ClinicError } from "./errors";
import { OCCUPYING_STATUSES, OPEN_STATUSES, type Confirmation, type WeekHours } from "./enums";
import { readOptions } from "./options";
import {
  bookingIssues,
  freeWindow,
  handsOn,
  minutesBetween,
  minutesFrom,
  occurrences,
  pickResource,
  type BookingIssue,
  type Busy,
  type ProposedLine,
  type Recurrence,
  type RuleSet,
  type Shift,
} from "./scheduling";
import { repriceTicket } from "./pricing";
import { taxesOf } from "./taxes";
import { depositFor } from "./totals";

/**
 * The Appointment Book: booking, moving, blocking and ending appointments.
 *
 * No session and no permissions here -- those are the DAL's -- so the part that
 * decides whether two people get the same room at the same time can be tested
 * against a real schema. Every function runs inside the caller's transaction.
 */

export type Actor = {
  /** Null only when the client books for themself on the public page. */
  id: string | null;
  /** May charge something other than the catalogue price. */
  mayPrice?: boolean;
};

export type BookingLine = {
  serviceId: string;
  employeeId: string;
  resourceId?: string | null;
  startMinute: number;
  durationMinutes: number;
  qty?: number;
  unitPrice?: number | null;
  /** Uses a session of a package the client already paid for. */
  redeemsItemId?: string | null;
  /** Or a visit their membership includes. */
  membershipId?: string | null;
};

export type BookingInput = {
  ticketId?: string | null;
  /** Where it takes place. Another one than the ticket's own moves it there. */
  branchId: string;
  clientId: string | null;
  day: string;
  lines: BookingLine[];
  appointmentType?: string | null;
  confirmation?: Confirmation;
  notes?: string | null;
  blockBefore?: number;
  blockAfter?: number;
  /** Null works it out from the services. */
  depositRequired?: number | null;
  recurrence?: Recurrence | null;
  /** Staff have seen the warnings and want it booked anyway. */
  acceptWarnings?: boolean;
  waitlistId?: string | null;
  /** Who sent them this time, a home visit's address, a video call's link. */
  referredBy?: string | null;
  address?: string | null;
  meetingUrl?: string | null;
};

/**
 * The settings this clinic goes by: its own while the clinics are kept separate,
 * the main clinic's while they are one. Once per page, however many parts of it
 * ask; an action reads it fresh each time (see `settings-row.ts`).
 */
export const loadSettings = cache(async (tx: Database, branchId: string) => {
  const read = () => tx.select().from(clinicSettings).where(eq(clinicSettings.branchId, settingsOf(branchId)));
  const [row] = await read();
  if (row) return row;
  // First use: the row is created rather than imagined, so a save has one to update.
  await startSettings(tx, branchId);
  return (await read())[0];
});
export type ClinicSettings = Awaited<ReturnType<typeof loadSettings>>;

function ruleSet(settings: ClinicSettings): RuleSet {
  return {
    overlap: settings.ruleOverlap,
    notWorking: settings.ruleNotWorking,
    past: settings.rulePast,
    oddHours: settings.ruleOddHours,
    limitation: settings.ruleLimitation,
    resource: settings.ruleResource,
  };
}

/**
 * Makes booking on a day single-file.
 *
 * Whether a slot is free is a question about rows that may not exist yet, so
 * no row lock can answer it: two bookings would both look, both see nothing,
 * and both insert. The lock is on the day itself and is held to the commit.
 */
export async function lockDay(tx: Database, day: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`clinic-book:${day}`})::bigint)`);
}

export async function writeLog(
  tx: Database,
  ticketId: string,
  userId: string | null,
  action: string,
  detail?: Record<string, string | number | null>,
) {
  await tx.insert(ticketLog).values({ ticketId, userId, action, detail: detail ?? null });
}

export async function nextTicketNumber(tx: Database, on: string, branchId: string): Promise<string> {
  await lockNumberSeries(tx, "clinic_ticket", on);
  const prefix = `K${on.replaceAll("-", "").slice(2)}`;
  const [last] = await tx
    .select({ number: tickets.ticketNumber })
    .from(tickets)
    .where(and(sql`${tickets.ticketNumber} like ${`${prefix}-%`}`, seriesAt(tickets.branchId, branchId)))
    .orderBy(desc(tickets.ticketNumber))
    .limit(1);
  const seq = last ? Number(last.number.split("-")[1]) + 1 : 1;
  return `${prefix}-${String(seq).padStart(4, "0")}`;
}

/* ------------------------------------------------------------ availability */

/**
 * Blocks that still hold their time. One held for a later day of an appointment
 * goes with it: cancelling the visit frees every day of it at once.
 */
export const blockStands = () =>
  and(
    isNull(timeBlocks.removedAt),
    or(
      isNull(timeBlocks.ticketId),
      sql`exists (select 1 from ${tickets} k where k.id = ${timeBlocks.ticketId} and k.status in ${[...OCCUPYING_STATUSES]})`,
    ),
  );

/** Everything that occupies someone or some room between two instants. */
export async function loadBusy(
  tx: Database,
  from: Date,
  to: Date,
  excludeTicketId?: string | null,
): Promise<Busy[]> {
  // An hour either side: another appointment's own padding can reach into this
  // window from outside it, and is capped at an hour by the schema.
  const wideFrom = minutesFrom(from, -60);
  const wideTo = minutesFrom(to, 60);

  const [lines, blocks] = await Promise.all([
    tx
      .select({
        employeeId: ticketLines.employeeId,
        resourceId: ticketLines.resourceId,
        start: ticketLines.startsAt,
        end: ticketLines.endsAt,
        freeFrom: ticketLines.freeFrom,
        freeTo: ticketLines.freeTo,
        ticketId: tickets.id,
        ticketStart: tickets.startsAt,
        ticketEnd: tickets.endsAt,
        before: tickets.blockBefore,
        after: tickets.blockAfter,
      })
      .from(ticketLines)
      .innerJoin(tickets, eq(tickets.id, ticketLines.ticketId))
      .where(
        and(
          inArray(tickets.status, [...OCCUPYING_STATUSES]),
          lt(ticketLines.startsAt, wideTo),
          gt(ticketLines.endsAt, wideFrom),
        ),
      ),
    tx
      .select({ employeeId: timeBlocks.employeeId, resourceId: timeBlocks.resourceId, startsAt: timeBlocks.startsAt, endsAt: timeBlocks.endsAt, ticketId: timeBlocks.ticketId })
      .from(timeBlocks)
      .where(and(blockStands(), lt(timeBlocks.startsAt, to), gt(timeBlocks.endsAt, from))),
  ]);

  return [
    ...lines
      .filter((l) => l.ticketId !== excludeTicketId)
      .flatMap((l) => {
        const kind = "ticket" as const;
        const span = {
          start: l.start!.getTime() === l.ticketStart?.getTime() ? minutesFrom(l.start!, -l.before) : l.start!,
          end: l.end!.getTime() === l.ticketEnd?.getTime() ? minutesFrom(l.end!, l.after) : l.end!,
        };
        if (!l.freeFrom || !l.freeTo) return [{ kind, employeeId: l.employeeId, resourceId: l.resourceId, ...span }];
        // Something is setting: the room is held throughout, the person is not.
        return [
          { kind, employeeId: null, resourceId: l.resourceId, ...span },
          ...handsOn({ ...span, free: { start: l.freeFrom, end: l.freeTo } }).map((s) => ({ kind, employeeId: l.employeeId, resourceId: null, ...s })),
        ];
      })
      .filter((l) => l.start < to && l.end > from),
    ...blocks.filter((b) => !b.ticketId || b.ticketId !== excludeTicketId).map((b) => ({
      kind: b.ticketId ? ("ticket" as const) : ("block" as const),
      employeeId: b.employeeId,
      resourceId: b.resourceId,
      start: b.startsAt,
      end: b.endsAt,
    })),
  ];
}

/** Somebody's hours on a day, and the clinic they work them at. */
export type DayShift = (Shift & { branchId: string }) | null;

/**
 * Each person's working hours on each day asked for: the date's own row, or the
 * week's. A row says which clinic it is at, or it is the one they belong to;
 * nobody is at two on one day.
 */
export async function loadShifts(
  tx: Database,
  days: readonly string[],
): Promise<(userId: string, day: string) => DayShift> {
  const [people, week, closed, exceptions] = await Promise.all([
    tx.select({ id: clinicEmployees.userId, branchId: clinicEmployees.branchId }).from(clinicEmployees),
    tx.select().from(clinicShifts),
    days.length
      ? tx.select({ day: closedDays.day, branchId: closedDays.branchId }).from(closedDays).where(inArray(closedDays.day, [...days]))
      : Promise.resolve([]),
    days.length
      ? tx.select().from(clinicShiftDays).where(inArray(clinicShiftDays.day, [...days]))
      : Promise.resolve([]),
  ]);
  const byWeekday = new Map(week.map((r) => [`${r.userId}|${r.weekday}`, r]));
  const byDay = new Map(exceptions.map((r) => [`${r.userId}|${r.day}`, r]));
  const home = new Map(people.map((p) => [p.id, p.branchId]));
  const shut = new Set(closed.map((c) => `${c.branchId}|${c.day}`));
  return (userId, day) => {
    const row = byDay.get(`${userId}|${day}`) ?? byWeekday.get(`${userId}|${isoWeekday(day)}`);
    const branchId = row?.branchId ?? home.get(userId);
    if (!row || row.startMinute == null || !branchId || shut.has(`${branchId}|${day}`)) return null;
    return { start: row.startMinute, end: row.endMinute!, breakStart: row.breakStart, breakEnd: row.breakEnd, branchId };
  };
}

/** The same, for one clinic: a day spent at another one is a day off here. */
export function shiftsAt(shiftOf: (userId: string, day: string) => DayShift, branchId: string) {
  return (userId: string, day: string): DayShift => {
    const shift = shiftOf(userId, day);
    return shift?.branchId === branchId ? shift : null;
  };
}

/**
 * Everybody who works at a clinic: it is the one they belong to, or their week
 * or a day still to come puts them there.
 */
export async function staffAt(tx: Database, branchId: string): Promise<Set<string>> {
  const rows = await tx
    .select({ id: clinicEmployees.userId })
    .from(clinicEmployees)
    .where(
      or(
        eq(clinicEmployees.branchId, branchId),
        sql`exists (select 1 from ${clinicShifts} w where w.user_id = "clinic"."employees"."user_id" and w.branch_id = ${branchId})`,
        sql`exists (select 1 from ${clinicShiftDays} d where d.user_id = "clinic"."employees"."user_id" and d.branch_id = ${branchId} and d.day >= ${today()})`,
      ),
    );
  return new Set(rows.map((row) => row.id));
}

/** The services one clinic does: those on its list, less the ones that name other clinics. */
export async function servicesAt(tx: Database, branchId: string): Promise<(serviceId: string) => boolean> {
  const [rows, listed] = await Promise.all([
    tx.select().from(serviceBranches),
    tx.select({ id: services.id }).from(services).where(listedAt(services, branchId)),
  ]);
  const on = new Set(listed.map((row) => row.id));
  const named = new Set(rows.map((row) => row.serviceId));
  const here = new Set(rows.filter((row) => row.branchId === branchId).map((row) => row.serviceId));
  return (id) => on.has(id) && (!named.has(id) || here.has(id));
}

/**
 * Who may do which services, and which rooms each needs. No rows means no limit.
 * With a clinic, only its own rooms can be used; a service that needs a room
 * still needs one where there is none, so nobody books the laser at the clinic
 * without one.
 */
export async function loadLimits(tx: Database, serviceIds: readonly string[], branchId?: string) {
  if (serviceIds.length === 0) return { people: new Map<string, string[]>(), rooms: new Map<string, string[]>() };
  const [people, staff, allRooms] = await Promise.all([
    tx.select().from(serviceEmployees).where(inArray(serviceEmployees.serviceId, [...serviceIds])),
    tx.select({ id: clinicEmployees.userId, services: clinicEmployees.services }).from(clinicEmployees),
    tx
      .select({ serviceId: serviceResources.serviceId, resourceId: resources.id, branchId: resources.branchId })
      .from(serviceResources)
      .innerJoin(resources, eq(resources.id, serviceResources.resourceId))
      .where(and(inArray(serviceResources.serviceId, [...serviceIds]), isNull(resources.archivedAt)))
      .orderBy(asc(resources.sortOrder), asc(resources.name)),
  ]);
  const group = <T>(rows: T[], key: (r: T) => string, value: (r: T) => string) => {
    const map = new Map<string, string[]>();
    for (const row of rows) map.set(key(row), [...(map.get(key(row)) ?? []), value(row)]);
    return map;
  };
  // Limited from either side: the service names who does it, or the person's own
  // record names what they do. Both have to agree.
  const named = group(people, (r) => r.serviceId, (r) => r.userId);
  if (staff.some((p) => p.services)) {
    for (const id of serviceIds) {
      const able = (named.get(id) ?? staff.map((p) => p.id)).filter((who) => staff.find((p) => p.id === who)?.services?.includes(id) ?? true);
      if (named.has(id) || able.length < staff.length) named.set(id, able);
    }
  }
  const rooms = group(allRooms, (r) => r.serviceId, (r) => r.resourceId);
  if (branchId) {
    for (const [service, ids] of rooms) rooms.set(service, ids.filter((id) => allRooms.some((r) => r.resourceId === id && r.branchId === branchId)));
  }
  return { people: named, rooms };
}

/** Whether a room can be used for the whole of a stretch. No hours means always. */
export function roomOpen(hours: WeekHours | null | undefined, day: string, from: number, to: number): boolean {
  if (!hours) return true;
  const on = hours[String(isoWeekday(day))];
  return on != null && from >= on.start && to <= on.end;
}

/** What a client last paid for each service, before discounts. Visits that were already covered say nothing. */
export async function previousPrices(tx: Database, clientId: string, serviceIds: readonly string[]) {
  if (serviceIds.length === 0) return new Map<string, number>();
  const rows = await tx
    .selectDistinctOn([ticketLines.serviceId], { serviceId: ticketLines.serviceId, price: ticketLines.unitPrice })
    .from(ticketLines)
    .innerJoin(tickets, eq(tickets.id, ticketLines.ticketId))
    .where(
      and(
        eq(tickets.clientId, clientId), eq(tickets.status, "closed"), eq(ticketLines.kind, "service"),
        inArray(ticketLines.serviceId, [...new Set(serviceIds)]),
        isNull(ticketLines.redeemsItemId), isNull(ticketLines.membershipId), isNull(ticketLines.usesPackageId), eq(ticketLines.usesPrepaid, false),
      ),
    )
    .orderBy(ticketLines.serviceId, desc(tickets.closedAt));
  return new Map(rows.map((r) => [r.serviceId!, r.price]));
}

/** A video call's address. Only a real web link: it is shown to be pressed. */
function meetingLink(value: string | null): string | null {
  const text = value?.trim();
  if (!text) return null;
  if (!/^https:\/\/[^\s]{4,500}$/u.test(text)) throw new ClinicError("invalid_link");
  return text;
}

/** What a service costs and takes when a particular person does it. */
export async function loadTerms(tx: Database, serviceIds: readonly string[]) {
  const rows = serviceIds.length
    ? await tx.select().from(serviceStaffTerms).where(inArray(serviceStaffTerms.serviceId, [...serviceIds]))
    : [];
  const own = new Map(rows.map((r) => [`${r.serviceId}|${r.userId}`, r]));
  return (service: { id: string; price: number; durationMinutes: number }, userId: string | null) => {
    const terms = own.get(`${service.id}|${userId}`);
    return { price: terms?.price ?? service.price, minutes: terms?.durationMinutes ?? service.durationMinutes };
  };
}
export type TermsOf = Awaited<ReturnType<typeof loadTerms>>;

/* ----------------------------------------------------------------- booking */

export type PlannedLine = ProposedLine & { input: BookingLine; service: typeof services.$inferSelect };

async function planDay(
  tx: Database,
  input: BookingInput,
  day: string,
  context: {
    serviceRows: Map<string, typeof services.$inferSelect>;
    employeeNames: Map<string, string>;
    resources: Map<string, { name: string; hours: WeekHours | null }>;
    limits: Awaited<ReturnType<typeof loadLimits>>;
    shiftOf: (userId: string, day: string) => DayShift;
    clinics: Map<string, string>;
    rules: RuleSet;
    now: { instant: Date; day: string };
  },
): Promise<{ lines: PlannedLine[]; issues: BookingIssue[] }> {
  const zone = pharmacyTimezone();
  const spans = input.lines.map((line) => {
    const start = instantAt(day, line.startMinute, zone);
    return { start, end: minutesFrom(start, line.durationMinutes) };
  });
  const padding = { before: input.blockBefore ?? 0, after: input.blockAfter ?? 0 };
  const from = minutesFrom(new Date(Math.min(...spans.map((s) => s.start.getTime()))), -padding.before);
  const to = minutesFrom(new Date(Math.max(...spans.map((s) => s.end.getTime()))), padding.after);
  const busy = await loadBusy(tx, from, to, input.ticketId);

  // Rooms handed out as we go, so two lines at the same time get two rooms.
  const taken: Busy[] = [];
  const lines = input.lines.map((line, i): PlannedLine => {
    const service = context.serviceRows.get(line.serviceId)!;
    const rooms = context.limits.rooms.get(line.serviceId);
    const people = context.limits.people.get(line.serviceId);
    const shift = context.shiftOf(line.employeeId, day);
    const here = shift?.branchId === input.branchId;
    // The first and last services carry the preparation and cleaning time, and
    // the room is kept for it.
    const held = {
      start: spans[i].start.getTime() === minutesFrom(from, padding.before).getTime() ? from : spans[i].start,
      end: spans[i].end.getTime() === minutesFrom(to, -padding.after).getTime() ? to : spans[i].end,
    };
    const endMinute = line.startMinute + line.durationMinutes;
    const open = (id: string) => roomOpen(context.resources.get(id)?.hours, day, line.startMinute, endMinute);
    // A room of the clinic it is moving away from is no room here.
    const asked = line.resourceId && context.resources.has(line.resourceId) ? line.resourceId : null;
    const resourceId = asked || pickResource((rooms ?? []).filter(open), [...busy, ...taken], held);
    if (resourceId) {
      taken.push({ ...held, kind: "ticket", employeeId: null, resourceId });
    }
    return {
      ...spans[i],
      free: freeWindow(spans[i].start, line.durationMinutes, service),
      day,
      startMinute: line.startMinute,
      employeeId: line.employeeId,
      employeeName: context.employeeNames.get(line.employeeId)!,
      serviceName: service.name,
      resourceId,
      resourceName: resourceId ? (context.resources.get(resourceId)?.name ?? null) : null,
      resourceClosed: resourceId != null && !open(resourceId),
      needsResource: rooms != null,
      allowed: !people || people.includes(line.employeeId),
      shift: here ? shift : null,
      elsewhere: shift && !here ? context.clinics.get(shift.branchId) : null,
      input: line,
      service,
    };
  });

  return { lines, issues: bookingIssues(lines, busy, context.rules, context.now, padding) };
}

/**
 * Books an appointment, or saves changes to one that is still open.
 *
 * The scheduling rules are answered under the day's lock. A `block` always
 * refuses; a `warn` refuses too until the caller says staff have seen it, and
 * comes back as `booking_warnings` with the list. A recurring booking is every
 * occurrence or none: half a course of treatments booked is worse than an
 * error message.
 */
export async function saveAppointment(tx: Database, input: BookingInput, actor: Actor) {
  if (input.lines.length === 0) throw new ClinicError("service_required");
  for (const line of input.lines) {
    if (
      !Number.isInteger(line.startMinute) || line.startMinute < 0 || line.startMinute > 1439 ||
      !Number.isInteger(line.durationMinutes) || line.durationMinutes < 5 || line.durationMinutes > 720
    ) {
      throw new ClinicError("invalid_time");
    }
    if (line.qty != null && (!Number.isInteger(line.qty) || line.qty < 1)) {
      throw new ClinicError("invalid_quantity");
    }
  }
  // The ticket before the day, here and in `moveAppointment`: two people
  // changing one appointment must queue in the same order or deadlock.
  const before = input.ticketId ? await lockOpenTicket(tx, input.ticketId) : null;
  if (before && before.branchId !== input.branchId) await moveClinic(tx, before);
  const settings = await loadSettings(tx, input.branchId);

  const serviceIds = [...new Set(input.lines.map((l) => l.serviceId))];
  const [serviceRows, employees, resourceRows, limits, clinics, doneHere, kept] = await Promise.all([
    tx.select().from(services).where(inArray(services.id, serviceIds)),
    tx.select().from(clinicEmployees),
    tx.select().from(resources).where(eq(resources.branchId, input.branchId)),
    loadLimits(tx, serviceIds, input.branchId),
    allBranches(tx),
    servicesAt(tx, input.branchId),
    // What a visit is already for stays bookable where it already is.
    before?.branchId === input.branchId
      ? tx.select({ id: ticketLines.serviceId }).from(ticketLines).where(eq(ticketLines.ticketId, before.id))
      : Promise.resolve([]),
  ]);
  const byId = new Map(serviceRows.map((s) => [s.id, s]));
  const active = new Map(employees.filter((e) => e.active).map((e) => [e.userId, e.displayName]));
  if (serviceIds.some((id) => !byId.has(id))) throw new ClinicError("service_not_found");
  if (!clinics.some((c) => c.id === input.branchId)) throw new ClinicError("branch_not_found");
  const absent = serviceIds.find((id) => !doneHere(id) && !kept.some((line) => line.id === id));
  if (absent) throw new ClinicError("service_not_here", { service: byId.get(absent)!.name });
  if (input.lines.some((l) => !active.has(l.employeeId))) throw new ClinicError("employee_not_found");
  if (input.clientId) {
    const [client] = await tx
      .select({ id: clients.id, archivedAt: clients.archivedAt })
      .from(clients)
      // Whoever a visit is already for may stay on it, where it already is.
      .where(and(eq(clients.id, input.clientId), before?.clientId === input.clientId && before.branchId === input.branchId ? undefined : listedAt(clients, input.branchId)));
    if (!client || client.archivedAt) throw new ClinicError("client_not_found");
  } else {
    throw new ClinicError("client_required");
  }
  if (input.referredBy && input.referredBy !== before?.referredBy) await assertListed(tx, clients, [input.referredBy], input.branchId, "client_not_found");

  const recurring = !input.ticketId && input.recurrence;
  const days = recurring ? occurrences(input.day, recurring) : [input.day];
  if (days.length === 0) throw new ClinicError("recurrence_empty");
  // A service over several days holds its person and a room on the days after
  // the first, at the same hour and under the same rules.
  const length = Math.max(...input.lines.map((l) => byId.get(l.serviceId)!.days));
  if (length > 1 && !actor.id) throw new ClinicError("multi_day_by_staff");
  if (days.some((day, i) => i > 0 && day < addDay(days[i - 1], length))) throw new ClinicError("recurrence_overlap");
  const after = (day: string) =>
    Array.from({ length: length - 1 }, (_, i) => ({
      day: addDay(day, i + 1), nth: i + 2,
      input: { ...input, blockBefore: 0, blockAfter: 0, lines: input.lines.filter((l) => byId.get(l.serviceId)!.days > i + 1) },
    }));
  const every = [...new Set(days.flatMap((day) => [day, ...after(day).map((a) => a.day)]))].sort();
  for (const day of every) await lockDay(tx, day);

  const now = { instant: new Date(), day: today() };
  const context = {
    serviceRows: byId,
    employeeNames: active,
    resources: new Map(resourceRows.map((r) => [r.id, { name: r.name, hours: r.hours }])),
    limits,
    shiftOf: await loadShifts(tx, every),
    clinics: new Map(clinics.map((c) => [c.id, c.name])),
    rules: ruleSet(settings),
    now,
  };

  const plans = [];
  for (const day of days) {
    const held = [];
    for (const later of after(day)) held.push({ nth: later.nth, ...(await planDay(tx, later.input, later.day, context)) });
    plans.push({ day, ...(await planDay(tx, input, day, context)), held });
  }
  const issues = plans.flatMap((p) => [...p.issues, ...p.held.flatMap((h) => h.issues)]);
  if (issues.some((i) => i.level === "block")) {
    throw new ClinicError("booking_blocked", undefined, issues);
  }
  if (issues.length > 0 && !input.acceptWarnings) {
    throw new ClinicError("booking_warnings", undefined, issues);
  }

  const seriesId = recurring && days.length > 1 ? randomUUID() : null;
  const saved: Array<{ id: string; ticketNumber: string; day: string }> = [];
  for (const plan of plans) {
    const ticket = await writeAppointment(tx, input, plan, actor, seriesId);
    saved.push(ticket);
    if (actor.id) await holdLaterDays(tx, ticket.id, plan.held, actor.id);
  }

  if (input.waitlistId && actor.id) {
    await tx
      .update(waitlist)
      .set({ status: "booked", ticketId: saved[0].id, endedAt: new Date(), endedBy: actor.id })
      .where(and(eq(waitlist.id, input.waitlistId), eq(waitlist.status, "waiting")));
  }
  return saved;
}

/**
 * Lets an open visit go to another clinic. Money already taken for it is in
 * this one's drawer and its figures, so that has to be settled here first; a
 * batch picked off this shelf is not on the other.
 */
async function moveClinic(tx: Database, ticket: { id: string }) {
  if ((await tx.$count(ticketPayments, eq(ticketPayments.ticketId, ticket.id))) > 0) throw new ClinicError("move_has_payment");
  await tx.update(ticketLines).set({ batchId: null, batchReason: null }).where(eq(ticketLines.ticketId, ticket.id));
}

/** Puts the later days of an appointment on the book, in place of the ones it held before. */
async function holdLaterDays(tx: Database, ticketId: string, held: Array<{ nth: number; lines: PlannedLine[] }>, actorId: string) {
  await tx
    .update(timeBlocks)
    .set({ removedAt: new Date(), removedBy: actorId })
    .where(and(eq(timeBlocks.ticketId, ticketId), isNull(timeBlocks.removedAt)));
  const rows = held.flatMap(({ nth, lines }) =>
    lines.flatMap((l) => {
      const row = { startsAt: l.start, endsAt: l.end, description: `${l.serviceName} ${nth}/${l.service.days}`, ticketId, createdBy: actorId };
      return [{ ...row, employeeId: l.employeeId }, ...(l.resourceId ? [{ ...row, resourceId: l.resourceId }] : [])];
    }),
  );
  if (rows.length) await tx.insert(timeBlocks).values(rows);
}

/** The price a line is charged at: typed only by those who may, free when redeemed. */
function linePrice(line: PlannedLine, actor: Actor, listed: number): number {
  if (line.input.unitPrice == null || line.input.unitPrice === listed) return listed;
  if (!actor.mayPrice) throw new ClinicError("price_not_allowed");
  if (!Number.isInteger(line.input.unitPrice) || line.input.unitPrice < 0) {
    throw new ClinicError("invalid_price");
  }
  return line.input.unitPrice;
}

/** Writes a planned appointment. The caller has already answered the rules. */
export async function writeAppointment(
  tx: Database,
  input: BookingInput,
  plan: { day: string; lines: PlannedLine[] },
  actor: Actor,
  seriesId: string | null,
  /** Set when the client booked it themself, at home or at the kiosk. */
  online?: { status: "requested" | "scheduled"; source?: "online" | "kiosk" },
) {
  const startsAt = new Date(Math.min(...plan.lines.map((l) => l.start.getTime())));
  const endsAt = new Date(Math.max(...plan.lines.map((l) => l.end.getTime())));
  let ticketId = input.ticketId ?? null;
  let ticketNumber: string;
  let movedFrom: string | null = null;
  // What a line was already sold at stays its price: raising a service's price
  // must not raise the bill of someone who booked last week. The same goes for
  // what staff took off it, and for a package or membership covering it.
  const agreed = new Map<string, typeof ticketLines.$inferSelect>();

  if (ticketId) {
    const ticket = await lockOpenTicket(tx, ticketId);
    ticketNumber = ticket.ticketNumber;
    if (ticket.branchId !== input.branchId) movedFrom = ticket.branchId;
    const before = await tx.select().from(ticketLines).where(eq(ticketLines.ticketId, ticketId));
    for (const line of before) {
      if (line.kind === "service") agreed.set(line.serviceId!, line);
    }
  } else {
    ticketNumber = "";
  }

  const termsOf = await loadTerms(tx, plan.lines.map((l) => l.service.id));
  // What they paid last time is a price staff may always give, if the owner lets it be used at all.
  const { book: { previousPrice }, site: { videoBase } } = readOptions((await loadSettings(tx, input.branchId)).options);
  const paidBefore = previousPrice === "off" || !input.clientId
    ? new Map<string, number>()
    : await previousPrices(tx, input.clientId, plan.lines.map((l) => l.service.id));
  const priced = [];
  for (const line of plan.lines) {
    const before = agreed.get(line.input.serviceId);
    const redeemsItemId = line.input.redeemsItemId ?? null;
    const membershipId = redeemsItemId
      ? null
      : line.input.membershipId === undefined ? (before?.membershipId ?? null) : line.input.membershipId;
    const sold = redeemsItemId || membershipId ? null : before;
    const cover = {
      redeemsItemId, membershipId, usesPackageId: sold?.usesPackageId ?? null, usesPrepaid: sold?.usesPrepaid ?? false,
    };
    const free = Boolean(redeemsItemId || membershipId || cover.usesPackageId || cover.usesPrepaid);
    const wasFree = Boolean(before && (before.redeemsItemId || before.membershipId || before.usesPackageId || before.usesPrepaid));
    const standard = termsOf(line.service, line.employeeId).price;
    const last = paidBefore.get(line.service.id);
    const listed = before && !wasFree ? before.unitPrice : previousPrice === "on" ? (last ?? standard) : standard;
    const unitPrice = free ? 0 : line.input.unitPrice != null && line.input.unitPrice === last ? last : linePrice(line, actor, listed);
    priced.push({
      line, unitPrice, free, cover,
      manualDiscount: free ? 0 : Math.min(before?.manualDiscount ?? 0, unitPrice * (line.input.qty ?? 1)),
      extraTaxes: await taxesOf(tx, line.service.id, input.branchId),
    });
  }
  const deposit =
    input.depositRequired ??
    priced.reduce(
      (sum, p) => sum + (p.free ? 0 : depositFor(p.line.service, p.unitPrice * (p.line.input.qty ?? 1))),
      0,
    );
  const fields: Partial<typeof tickets.$inferInsert> = {
    branchId: input.branchId,
    clientId: input.clientId,
    startsAt,
    endsAt,
    blockBefore: input.blockBefore ?? 0,
    blockAfter: input.blockAfter ?? 0,
    appointmentType: input.appointmentType?.trim() || null,
    confirmation: input.confirmation ?? ("none" as const),
    notes: input.notes?.trim() || null,
    depositRequired: deposit,
    ...(input.referredBy !== undefined && { referredBy: input.referredBy === input.clientId ? null : input.referredBy }),
    ...(input.address !== undefined && { address: input.address?.trim().slice(0, 500) || null }),
    ...(input.meetingUrl !== undefined && { meetingUrl: meetingLink(input.meetingUrl) }),
  };
  // A consultation by video needs somewhere to be held. The room's name is
  // random and says nothing about who is in it.
  const heldAt = ticketId ? (await tx.select({ url: tickets.meetingUrl }).from(tickets).where(eq(tickets.id, ticketId)))[0]?.url : null;
  if (videoBase && !fields.meetingUrl && !heldAt && plan.lines.some((l) => l.service.video)) fields.meetingUrl = `${videoBase}/visit-${randomUUID().replaceAll("-", "")}`;

  let formerNumber: string | null = null;
  if (ticketId) {
    // A visit that goes to another clinic takes a number there when the clinics
    // count on their own, or when that clinic already has one like it.
    if (movedFrom && ((await clinicsSeparate(tx)) || (await tx.$count(tickets, and(eq(tickets.ticketNumber, ticketNumber), eq(tickets.branchId, input.branchId)))) > 0)) {
      formerNumber = ticketNumber;
      ticketNumber = await nextTicketNumber(tx, today(), input.branchId);
      fields.ticketNumber = ticketNumber;
    }
    await tx.update(tickets).set({ ...fields, updatedAt: new Date() }).where(eq(tickets.id, ticketId));
    // Only the services are the book's to rewrite; products and gift cards
    // added at checkout belong to the checkout screen.
    await tx
      .delete(ticketLines)
      .where(and(eq(ticketLines.ticketId, ticketId), eq(ticketLines.kind, "service")));
  } else {
    // Last lock taken, immediately before the insert that uses the number.
    ticketNumber = await nextTicketNumber(tx, today(), input.branchId);
    const [created] = await tx
      .insert(tickets)
      .values({
        ...fields,
        ticketNumber,
        seriesId,
        createdBy: actor.id,
        source: online ? (online.source ?? "online") : "staff",
        status: online?.status ?? "scheduled",
      })
      .returning({ id: tickets.id });
    ticketId = created.id;
  }

  await tx.insert(ticketLines).values(
    priced.map(({ line, unitPrice, manualDiscount, extraTaxes, cover }, i) => ({
      ticketId: ticketId!,
      kind: "service" as const,
      sortOrder: i,
      name: line.service.name,
      serviceId: line.service.id,
      employeeId: line.employeeId,
      resourceId: line.resourceId,
      startsAt: line.start,
      endsAt: line.end,
      freeFrom: line.free?.start ?? null,
      freeTo: line.free?.end ?? null,
      qty: line.input.qty ?? 1,
      unitPrice,
      manualDiscount,
      discount: manualDiscount,
      taxable: line.service.taxable,
      extraTaxes,
      ...cover,
    })),
  );
  await repriceTicket(tx, ticketId);
  await writeLog(tx, ticketId, actor.id, online ? (online.source === "kiosk" ? "booked_kiosk" : "booked_online") : input.ticketId ? "edited" : "booked", {
    day: plan.day,
    minute: plan.lines[0].startMinute,
    services: plan.lines.map((l) => l.serviceName).join(", "),
    employee: plan.lines[0].employeeName,
    ...(formerNumber && { formerNumber }),
  });
  return { id: ticketId, ticketNumber, day: plan.day };
}

/** Locks a ticket that may still be changed, or says why it may not. */
export async function lockOpenTicket(tx: Database, ticketId: string) {
  const [ticket] = await tx.select().from(tickets).where(eq(tickets.id, ticketId)).for("update").limit(1);
  if (!ticket) throw new ClinicError("ticket_not_found");
  if (!(OPEN_STATUSES as readonly string[]).includes(ticket.status)) {
    throw new ClinicError("ticket_not_open");
  }
  return ticket;
}

/** Drags an appointment to another time, day or person. Same rules as booking. */
export async function moveAppointment(
  tx: Database,
  input: {
    ticketId: string;
    day: string;
    startMinute: number;
    /** The column it was dropped on, and the one it was dragged from. */
    employeeId?: string | null;
    fromEmployeeId?: string | null;
    /** Dropped on a room's column rather than a person's. */
    resourceId?: string | null;
    acceptWarnings?: boolean;
  },
  actor: Actor,
) {
  const ticket = await lockOpenTicket(tx, input.ticketId);
  if (!ticket.startsAt) throw new ClinicError("ticket_not_scheduled");
  const zone = pharmacyTimezone();
  const lines = await tx
    .select()
    .from(ticketLines)
    .where(and(eq(ticketLines.ticketId, ticket.id), eq(ticketLines.kind, "service")))
    .orderBy(asc(ticketLines.sortOrder));

  return saveAppointment(
    tx,
    {
      ticketId: ticket.id,
      branchId: ticket.branchId,
      clientId: ticket.clientId,
      day: input.day,
      lines: lines.map((l) => ({
        serviceId: l.serviceId!,
        employeeId:
          input.employeeId && l.employeeId === (input.fromEmployeeId ?? l.employeeId)
            ? input.employeeId
            : l.employeeId!,
        // The room is picked afresh: the one it had may be busy at the new time.
        resourceId: input.resourceId ?? null,
        startMinute: input.startMinute + minutesBetween(ticket.startsAt!, l.startsAt!),
        durationMinutes: minutesBetween(l.startsAt!, l.endsAt!),
        qty: l.qty,
        redeemsItemId: l.redeemsItemId,
        membershipId: l.membershipId,
      })),
      appointmentType: ticket.appointmentType,
      // They agreed to the old time, not to this one.
      confirmation: localDay(ticket.startsAt, zone) === input.day ? ticket.confirmation : "none",
      notes: ticket.notes,
      blockBefore: ticket.blockBefore,
      blockAfter: ticket.blockAfter,
      depositRequired: ticket.depositRequired,
      acceptWarnings: input.acceptWarnings,
    },
    { ...actor, mayPrice: true },
  );
}

/* ------------------------------------------------------------------ status */

export async function checkIn(tx: Database, ticketId: string, actorId: string | null, arrived: boolean) {
  const ticket = await lockOpenTicket(tx, ticketId);
  const status = arrived ? ("checked_in" as const) : ("scheduled" as const);
  if (ticket.status === status) return ticket;
  await tx
    .update(tickets)
    .set({ status, checkedInAt: arrived ? new Date() : null, updatedAt: new Date() })
    .where(eq(tickets.id, ticketId));
  await writeLog(tx, ticketId, actorId, arrived ? "checked_in" : "check_in_removed");
  return ticket;
}

export async function setConfirmation(
  tx: Database,
  ticketId: string,
  confirmation: Confirmation,
  actorId: string,
) {
  await lockOpenTicket(tx, ticketId);
  await tx.update(tickets).set({ confirmation, updatedAt: new Date() }).where(eq(tickets.id, ticketId));
  await writeLog(tx, ticketId, actorId, "confirmation", { confirmation });
}

/** What has been paid toward a ticket and not given back. */
export async function paidSoFar(tx: Database, ticketId: string): Promise<number> {
  const [row] = await tx
    .select({ paid: sql<string>`coalesce(sum(${ticketPayments.amount}), 0)` })
    .from(ticketPayments)
    .where(eq(ticketPayments.ticketId, ticketId));
  return Number(row?.paid ?? 0);
}

/** Decides a request from the booking page. Approving books it; the slot was held. */
export async function decideRequest(
  tx: Database,
  input: { ticketId: string; approve: boolean; reason?: string | null },
  actorId: string,
) {
  const [ticket] = await tx
    .select()
    .from(tickets)
    .where(eq(tickets.id, input.ticketId))
    .for("update")
    .limit(1);
  if (!ticket) throw new ClinicError("ticket_not_found");
  if (ticket.status !== "requested") throw new ClinicError("request_decided");
  await tx
    .update(tickets)
    .set(
      input.approve
        ? { status: "scheduled", updatedAt: new Date() }
        : {
            status: "rejected",
            endedAt: new Date(),
            endedBy: actorId,
            endReason: input.reason?.trim() || null,
            updatedAt: new Date(),
          },
    )
    .where(eq(tickets.id, ticket.id));
  await writeLog(tx, ticket.id, actorId, input.approve ? "request_approved" : "request_rejected");
  return ticket;
}

/* ------------------------------------------------------------- time blocks */

export type BlockInput = {
  employeeId?: string | null;
  resourceId?: string | null;
  day: string;
  startMinute: number;
  endMinute: number;
  description?: string | null;
  recurrence?: Recurrence | null;
};

/** Reserves time. Blocks may sit over an appointment: a machine does break mid-day. */
export async function saveTimeBlock(tx: Database, input: BlockInput, actorId: string) {
  if ((input.employeeId ? 1 : 0) + (input.resourceId ? 1 : 0) !== 1) {
    throw new ClinicError("block_owner_required");
  }
  if (input.endMinute <= input.startMinute || input.startMinute < 0 || input.endMinute > 1440) {
    throw new ClinicError("invalid_time");
  }
  const zone = pharmacyTimezone();
  const days = input.recurrence ? occurrences(input.day, input.recurrence) : [input.day];
  if (days.length === 0) throw new ClinicError("recurrence_empty");
  for (const day of days) await lockDay(tx, day);
  const seriesId = days.length > 1 ? randomUUID() : null;
  return tx
    .insert(timeBlocks)
    .values(
      days.map((day) => ({
        employeeId: input.employeeId || null,
        resourceId: input.resourceId || null,
        startsAt: instantAt(day, input.startMinute, zone),
        // 1440 is midnight, which is the next day's minute zero.
        endsAt: minutesFrom(instantAt(day, input.startMinute, zone), input.endMinute - input.startMinute),
        description: input.description?.trim() || null,
        seriesId,
        createdBy: actorId,
      })),
    )
    .returning({ id: timeBlocks.id });
}

/** Takes many blocks off at once, from the list. Ones already gone are passed over. */
export async function removeTimeBlocks(tx: Database, ids: readonly string[], actorId: string) {
  if (ids.length === 0) return 0;
  const removed = await tx
    .update(timeBlocks)
    .set({ removedAt: new Date(), removedBy: actorId })
    .where(and(isNull(timeBlocks.removedAt), inArray(timeBlocks.id, ids.slice(0, 1000))))
    .returning({ id: timeBlocks.id });
  return removed.length;
}

/** Takes a block off the book, alone or with the rest of its series from here on. */
export async function removeTimeBlock(
  tx: Database,
  input: { blockId: string; following?: boolean },
  actorId: string,
) {
  const [block] = await tx.select().from(timeBlocks).where(eq(timeBlocks.id, input.blockId));
  if (!block || block.removedAt) throw new ClinicError("block_not_found");
  const removed = await tx
    .update(timeBlocks)
    .set({ removedAt: new Date(), removedBy: actorId })
    .where(
      and(
        isNull(timeBlocks.removedAt),
        input.following && block.seriesId
          ? and(eq(timeBlocks.seriesId, block.seriesId), sql`${timeBlocks.startsAt} >= ${block.startsAt.toISOString()}::timestamptz`)
          : eq(timeBlocks.id, block.id),
      ),
    )
    .returning({ id: timeBlocks.id });
  return removed.length;
}

/** The instants a run of days covers, in the clinic's own timezone. */
export function dayRange(from: string, days = 1): { from: Date; to: Date } {
  const zone = pharmacyTimezone();
  return { from: instantAt(from, 0, zone), to: instantAt(addDay(from, days), 0, zone) };
}
