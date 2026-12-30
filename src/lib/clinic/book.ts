import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  clients,
  clinicEmployees,
  clinicSettings,
  clinicShiftDays,
  clinicShifts,
  resources,
  serviceEmployees,
  serviceResources,
  services,
  ticketLines,
  ticketLog,
  ticketPayments,
  tickets,
  timeBlocks,
  waitlist,
} from "@/db/schema";
import { addDay, instantAt, isoWeekday, localDay } from "@/lib/attendance/schedule";
import { pharmacyTimezone, today } from "@/lib/format/date";
import { lockNumberSeries } from "@/lib/stock/numbering";
import { ClinicError } from "./errors";
import { OCCUPYING_STATUSES, OPEN_STATUSES, type Confirmation } from "./enums";
import {
  bookingIssues,
  minutesBetween,
  minutesFrom,
  occurrences,
  pickResource,
  type BookingIssue,
  type Busy,
  type ProposedLine,
  type Recurrence,
  type RuleSet,
} from "./scheduling";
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
};

export type BookingInput = {
  ticketId?: string | null;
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
};

export async function loadSettings(tx: Database) {
  const [row] = await tx.select().from(clinicSettings).where(eq(clinicSettings.id, 1));
  if (row) return row;
  // First use: the row is created rather than imagined, so a save has one to update.
  await tx.insert(clinicSettings).values({ id: 1 }).onConflictDoNothing();
  const [created] = await tx.select().from(clinicSettings).where(eq(clinicSettings.id, 1));
  return created;
}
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

export async function nextTicketNumber(tx: Database, on: string): Promise<string> {
  await lockNumberSeries(tx, "clinic_ticket", on);
  const prefix = `K${on.replaceAll("-", "").slice(2)}`;
  const [last] = await tx
    .select({ number: tickets.ticketNumber })
    .from(tickets)
    .where(sql`${tickets.ticketNumber} like ${`${prefix}-%`}`)
    .orderBy(desc(tickets.ticketNumber))
    .limit(1);
  const seq = last ? Number(last.number.split("-")[1]) + 1 : 1;
  return `${prefix}-${String(seq).padStart(4, "0")}`;
}

/* ------------------------------------------------------------ availability */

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
      .select()
      .from(timeBlocks)
      .where(
        and(isNull(timeBlocks.removedAt), lt(timeBlocks.startsAt, to), gt(timeBlocks.endsAt, from)),
      ),
  ]);

  return [
    ...lines
      .filter((l) => l.ticketId !== excludeTicketId)
      .map((l) => ({
        kind: "ticket" as const,
        employeeId: l.employeeId,
        resourceId: l.resourceId,
        start:
          l.start!.getTime() === l.ticketStart?.getTime() ? minutesFrom(l.start!, -l.before) : l.start!,
        end: l.end!.getTime() === l.ticketEnd?.getTime() ? minutesFrom(l.end!, l.after) : l.end!,
      }))
      .filter((l) => l.start < to && l.end > from),
    ...blocks.map((b) => ({
      kind: "block" as const,
      employeeId: b.employeeId,
      resourceId: b.resourceId,
      start: b.startsAt,
      end: b.endsAt,
    })),
  ];
}

export type DayShift = { start: number; end: number } | null;

/** Each person's working hours on each day asked for: the date's own row, or the week's. */
export async function loadShifts(
  tx: Database,
  days: readonly string[],
): Promise<(userId: string, day: string) => DayShift> {
  const [week, exceptions] = await Promise.all([
    tx.select().from(clinicShifts),
    days.length
      ? tx.select().from(clinicShiftDays).where(inArray(clinicShiftDays.day, [...days]))
      : Promise.resolve([]),
  ]);
  const byWeekday = new Map(week.map((r) => [`${r.userId}|${r.weekday}`, r]));
  const byDay = new Map(exceptions.map((r) => [`${r.userId}|${r.day}`, r]));
  return (userId, day) => {
    const exception = byDay.get(`${userId}|${day}`);
    if (exception) {
      return exception.startMinute == null
        ? null
        : { start: exception.startMinute, end: exception.endMinute! };
    }
    const row = byWeekday.get(`${userId}|${isoWeekday(day)}`);
    return row ? { start: row.startMinute, end: row.endMinute } : null;
  };
}

/** Who may do which services, and which rooms each needs. No rows means no limit. */
export async function loadLimits(tx: Database, serviceIds: readonly string[]) {
  if (serviceIds.length === 0) return { people: new Map<string, string[]>(), rooms: new Map<string, string[]>() };
  const [people, rooms] = await Promise.all([
    tx.select().from(serviceEmployees).where(inArray(serviceEmployees.serviceId, [...serviceIds])),
    tx
      .select({ serviceId: serviceResources.serviceId, resourceId: resources.id })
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
  return {
    people: group(people, (r) => r.serviceId, (r) => r.userId),
    rooms: group(rooms, (r) => r.serviceId, (r) => r.resourceId),
  };
}

/* ----------------------------------------------------------------- booking */

export type PlannedLine = ProposedLine & { input: BookingLine; service: typeof services.$inferSelect };

async function planDay(
  tx: Database,
  input: BookingInput,
  day: string,
  context: {
    serviceRows: Map<string, typeof services.$inferSelect>;
    employeeNames: Map<string, string>;
    resourceNames: Map<string, string>;
    limits: Awaited<ReturnType<typeof loadLimits>>;
    shiftOf: (userId: string, day: string) => DayShift;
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
    const rooms = context.limits.rooms.get(line.serviceId) ?? [];
    const people = context.limits.people.get(line.serviceId);
    // The first and last services carry the preparation and cleaning time, and
    // the room is kept for it.
    const held = {
      start: spans[i].start.getTime() === minutesFrom(from, padding.before).getTime() ? from : spans[i].start,
      end: spans[i].end.getTime() === minutesFrom(to, -padding.after).getTime() ? to : spans[i].end,
    };
    const resourceId = line.resourceId || pickResource(rooms, [...busy, ...taken], held);
    if (resourceId) {
      taken.push({ ...held, kind: "ticket", employeeId: null, resourceId });
    }
    return {
      ...spans[i],
      day,
      startMinute: line.startMinute,
      employeeId: line.employeeId,
      employeeName: context.employeeNames.get(line.employeeId)!,
      serviceName: service.name,
      resourceId,
      resourceName: resourceId ? (context.resourceNames.get(resourceId) ?? null) : null,
      needsResource: rooms.length > 0,
      allowed: !people || people.includes(line.employeeId),
      shift: context.shiftOf(line.employeeId, day),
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
  if (input.ticketId) await lockOpenTicket(tx, input.ticketId);
  const settings = await loadSettings(tx);

  const serviceIds = [...new Set(input.lines.map((l) => l.serviceId))];
  const [serviceRows, employees, resourceRows, limits] = await Promise.all([
    tx.select().from(services).where(inArray(services.id, serviceIds)),
    tx.select().from(clinicEmployees),
    tx.select().from(resources),
    loadLimits(tx, serviceIds),
  ]);
  const byId = new Map(serviceRows.map((s) => [s.id, s]));
  const active = new Map(employees.filter((e) => e.active).map((e) => [e.userId, e.displayName]));
  if (serviceIds.some((id) => !byId.has(id))) throw new ClinicError("service_not_found");
  if (input.lines.some((l) => !active.has(l.employeeId))) throw new ClinicError("employee_not_found");
  if (input.clientId) {
    const [client] = await tx
      .select({ id: clients.id, archivedAt: clients.archivedAt })
      .from(clients)
      .where(eq(clients.id, input.clientId));
    if (!client || client.archivedAt) throw new ClinicError("client_not_found");
  } else {
    throw new ClinicError("client_required");
  }

  const recurring = !input.ticketId && input.recurrence;
  const days = recurring ? occurrences(input.day, recurring) : [input.day];
  if (days.length === 0) throw new ClinicError("recurrence_empty");
  for (const day of days) await lockDay(tx, day);

  const now = { instant: new Date(), day: today() };
  const context = {
    serviceRows: byId,
    employeeNames: active,
    resourceNames: new Map(resourceRows.map((r) => [r.id, r.name])),
    limits,
    shiftOf: await loadShifts(tx, days),
    rules: ruleSet(settings),
    now,
  };

  const plans = [];
  for (const day of days) plans.push({ day, ...(await planDay(tx, input, day, context)) });
  const issues = plans.flatMap((p) => p.issues);
  if (issues.some((i) => i.level === "block")) {
    throw new ClinicError("booking_blocked", undefined, issues);
  }
  if (issues.length > 0 && !input.acceptWarnings) {
    throw new ClinicError("booking_warnings", undefined, issues);
  }

  const seriesId = recurring && days.length > 1 ? randomUUID() : null;
  const saved: Array<{ id: string; ticketNumber: string; day: string }> = [];
  for (const plan of plans) saved.push(await writeAppointment(tx, input, plan, actor, seriesId));

  if (input.waitlistId && actor.id) {
    await tx
      .update(waitlist)
      .set({ status: "booked", ticketId: saved[0].id, endedAt: new Date(), endedBy: actor.id })
      .where(and(eq(waitlist.id, input.waitlistId), eq(waitlist.status, "waiting")));
  }
  return saved;
}

/** The price a line is charged at: typed only by those who may, free when redeemed. */
function linePrice(line: PlannedLine, actor: Actor, previous?: number): number {
  if (line.input.redeemsItemId) return 0;
  const listed = previous ?? line.service.price;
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
  /** Set when the client booked it themself. */
  online?: { status: "requested" | "scheduled" },
) {
  const startsAt = new Date(Math.min(...plan.lines.map((l) => l.start.getTime())));
  const endsAt = new Date(Math.max(...plan.lines.map((l) => l.end.getTime())));
  let ticketId = input.ticketId ?? null;
  let ticketNumber: string;
  // What a line was already sold at stays its price: raising a service's price
  // must not raise the bill of someone who booked last week.
  const agreed = new Map<string, number>();

  if (ticketId) {
    const ticket = await lockOpenTicket(tx, ticketId);
    ticketNumber = ticket.ticketNumber;
    const before = await tx.select().from(ticketLines).where(eq(ticketLines.ticketId, ticketId));
    for (const line of before) {
      if (line.serviceId && !line.redeemsItemId) agreed.set(line.serviceId, line.unitPrice);
    }
  } else {
    ticketNumber = "";
  }

  const priced = plan.lines.map((l) => ({
    line: l,
    unitPrice: linePrice(l, actor, agreed.get(l.input.serviceId)),
  }));
  const deposit =
    input.depositRequired ??
    priced.reduce(
      (sum, p) => sum + (p.line.input.redeemsItemId ? 0 : depositFor(p.line.service, p.unitPrice * (p.line.input.qty ?? 1))),
      0,
    );
  const fields = {
    clientId: input.clientId,
    startsAt,
    endsAt,
    blockBefore: input.blockBefore ?? 0,
    blockAfter: input.blockAfter ?? 0,
    appointmentType: input.appointmentType?.trim() || null,
    confirmation: input.confirmation ?? ("none" as const),
    notes: input.notes?.trim() || null,
    depositRequired: deposit,
  };

  if (ticketId) {
    await tx.update(tickets).set({ ...fields, updatedAt: new Date() }).where(eq(tickets.id, ticketId));
    // Only the services are the book's to rewrite; products and gift cards
    // added at checkout belong to the checkout screen.
    await tx
      .delete(ticketLines)
      .where(and(eq(ticketLines.ticketId, ticketId), eq(ticketLines.kind, "service")));
  } else {
    // Last lock taken, immediately before the insert that uses the number.
    ticketNumber = await nextTicketNumber(tx, today());
    const [created] = await tx
      .insert(tickets)
      .values({
        ...fields,
        ticketNumber,
        seriesId,
        createdBy: actor.id,
        source: online ? "online" : "staff",
        status: online?.status ?? "scheduled",
      })
      .returning({ id: tickets.id });
    ticketId = created.id;
  }

  await tx.insert(ticketLines).values(
    priced.map(({ line, unitPrice }, i) => ({
      ticketId: ticketId!,
      kind: "service" as const,
      sortOrder: i,
      name: line.service.name,
      serviceId: line.service.id,
      employeeId: line.employeeId,
      resourceId: line.resourceId,
      startsAt: line.start,
      endsAt: line.end,
      qty: line.input.qty ?? 1,
      unitPrice,
      taxable: line.service.taxable,
      redeemsItemId: line.input.redeemsItemId ?? null,
    })),
  );
  await writeLog(tx, ticketId, actor.id, online ? "booked_online" : input.ticketId ? "edited" : "booked", {
    day: plan.day,
    minute: plan.lines[0].startMinute,
    services: plan.lines.map((l) => l.serviceName).join(", "),
    employee: plan.lines[0].employeeName,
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
      clientId: ticket.clientId,
      day: input.day,
      lines: lines.map((l) => ({
        serviceId: l.serviceId!,
        employeeId:
          input.employeeId && l.employeeId === (input.fromEmployeeId ?? l.employeeId)
            ? input.employeeId
            : l.employeeId!,
        // The room is picked afresh: the one it had may be busy at the new time.
        resourceId: null,
        startMinute: input.startMinute + minutesBetween(ticket.startsAt!, l.startsAt!),
        durationMinutes: minutesBetween(l.startsAt!, l.endsAt!),
        qty: l.qty,
        redeemsItemId: l.redeemsItemId,
        unitPrice: l.redeemsItemId ? null : l.unitPrice,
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

export async function checkIn(tx: Database, ticketId: string, actorId: string, arrived: boolean) {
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
