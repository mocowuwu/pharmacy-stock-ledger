import "server-only";

import { and, asc, desc, eq, exists, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { Database } from "@/db";
import {
  clientNotes,
  clients,
  clinicEmployees,
  formResponses,
  resources,
  serviceCategories,
  services,
  ticketLines,
  ticketLog,
  ticketPayments,
  tickets,
  ticketTips,
  stockMovements,
  timeBlocks,
  users,
  waitlist,
} from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import type { ActiveSession } from "@/lib/auth/session";
import { addDay, clockIn, localDay } from "@/lib/attendance/schedule";
import { pharmacyTimezone } from "@/lib/format/date";
import {
  checkIn,
  dayRange,
  decideRequest,
  loadLimits,
  loadSettings,
  loadShifts,
  moveAppointment,
  removeTimeBlock,
  saveAppointment,
  saveTimeBlock,
  setConfirmation,
  type BlockInput,
  type BookingInput,
} from "@/lib/clinic/book";
import { activeForms } from "@/lib/clinic/catalogue";
import { clientBalance, endAppointment, readTotals, redeemable, TICKET_REF, type RefundMode } from "@/lib/clinic/checkout";
import { OCCUPYING_STATUSES, type Confirmation } from "@/lib/clinic/enums";
import { ClinicError } from "@/lib/clinic/errors";
import { formsNeeded, formStatus } from "@/lib/clinic/forms";
import { minutesBetween } from "@/lib/clinic/scheduling";
import { clinicRead, clinicWrite, lineNames, need } from "./write";

export { ClinicError };

/** Someone who may only see their own column sees only tickets they work on. */
function ownOnly(session: ActiveSession, db: Database) {
  if (can(session.grant, "clinic.view_all")) return undefined;
  return exists(
    db
      .select({ one: sql`1` })
      .from(ticketLines)
      .where(and(eq(ticketLines.ticketId, tickets.id), eq(ticketLines.employeeId, session.user.id))),
  );
}

const minuteOf = (at: Date) => {
  const [h, m] = clockIn(at, pharmacyTimezone()).split(":").map(Number);
  return h * 60 + m;
};

/** What the booking dialogs need to know about the clinic, whatever the day. */
export async function bookingChoices() {
  const { db } = await clinicRead("clinic.view");
  const [settings, people, serviceRows, rooms] = await Promise.all([
    loadSettings(db),
    db
      .select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, title: clinicEmployees.title })
      .from(clinicEmployees)
      .where(eq(clinicEmployees.active, true))
      .orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName)),
    db
      .select({
        id: services.id,
        code: services.code,
        name: services.name,
        price: services.price,
        minutes: services.durationMinutes,
        color: serviceCategories.color,
        category: serviceCategories.name,
      })
      .from(services)
      .innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
      .where(isNull(services.archivedAt))
      .orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.name), asc(services.sortOrder), asc(services.name)),
    db
      .select({ id: resources.id, name: resources.name, kind: resources.kind })
      .from(resources)
      .where(isNull(resources.archivedAt))
      .orderBy(asc(resources.sortOrder), asc(resources.name)),
  ]);
  const limits = await loadLimits(db, serviceRows.map((s) => s.id));
  return {
    settings: {
      dayStart: settings.dayStart,
      dayEnd: settings.dayEnd,
      slotMinutes: settings.slotMinutes,
      appointmentTypes: settings.appointmentTypes,
    },
    employees: people,
    services: serviceRows.map((s) => ({ ...s, employeeIds: limits.people.get(s.id) ?? null })),
    resources: rooms,
  };
}
export type BookingChoices = Awaited<ReturnType<typeof bookingChoices>>;

/** The book for a run of days: columns, tiles and blocks. */
export async function readBook(input: { from: string; days: number }) {
  const { session, db } = await clinicRead("clinic.view");
  const all = can(session.grant, "clinic.view_all");
  const range = dayRange(input.from, input.days);
  const days = Array.from({ length: input.days }, (_, i) => addDay(input.from, i));
  const zone = pharmacyTimezone();

  const [shiftOf, people, rows, blocks, rules, waiting, requested] = await Promise.all([
    loadShifts(db, days),
    db
      .select({ id: clinicEmployees.userId, name: clinicEmployees.displayName })
      .from(clinicEmployees)
      .where(eq(clinicEmployees.active, true))
      .orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName)),
    db
      .select({
        lineId: ticketLines.id,
        ticketId: tickets.id,
        status: tickets.status,
        source: tickets.source,
        confirmation: tickets.confirmation,
        recurring: sql<boolean>`${tickets.seriesId} is not null`,
        notes: tickets.notes,
        type: tickets.appointmentType,
        before: tickets.blockBefore,
        after: tickets.blockAfter,
        first: tickets.startsAt,
        last: tickets.endsAt,
        clientId: clients.id,
        clientName: sql<string | null>`trim(${clients.firstName} || ' ' || ${clients.lastName})`,
        service: ticketLines.name,
        serviceId: ticketLines.serviceId,
        color: serviceCategories.color,
        employeeId: ticketLines.employeeId,
        resource: resources.name,
        start: ticketLines.startsAt,
        end: ticketLines.endsAt,
      })
      .from(ticketLines)
      .innerJoin(tickets, eq(tickets.id, ticketLines.ticketId))
      .leftJoin(clients, eq(clients.id, tickets.clientId))
      .leftJoin(services, eq(services.id, ticketLines.serviceId))
      .leftJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
      .leftJoin(resources, eq(resources.id, ticketLines.resourceId))
      .where(
        and(
          inArray(tickets.status, [...OCCUPYING_STATUSES]),
          gte(ticketLines.startsAt, range.from),
          lt(ticketLines.startsAt, range.to),
          all ? undefined : eq(ticketLines.employeeId, session.user.id),
        ),
      )
      .orderBy(asc(ticketLines.startsAt)),
    db
      .select()
      .from(timeBlocks)
      .where(
        and(
          isNull(timeBlocks.removedAt),
          gte(timeBlocks.startsAt, range.from),
          lt(timeBlocks.startsAt, range.to),
          all ? undefined : eq(timeBlocks.employeeId, session.user.id),
        ),
      ),
    activeForms(db),
    db.$count(waitlist, eq(waitlist.status, "waiting")),
    db.$count(tickets, eq(tickets.status, "requested")),
  ]);

  // Form status needs every answer these clients ever gave to a form in use.
  const clientIds = [...new Set(rows.map((r) => r.clientId).filter((id): id is string => id != null))];
  const answers =
    rules.some((r) => r.requirement !== "none") && clientIds.length
      ? await db
          .select({
            clientId: formResponses.clientId, formId: formResponses.formId,
            ticketId: formResponses.ticketId, createdAt: formResponses.createdAt,
          })
          .from(formResponses)
          .where(inArray(formResponses.clientId, clientIds))
      : [];

  return {
    days: days.map((day) => ({
      day,
      shifts: Object.fromEntries(people.map((p) => [p.id, shiftOf(p.id, day)])),
    })),
    employees: all ? people : people.filter((p) => p.id === session.user.id),
    waiting,
    requested,
    tiles: rows.map((r) => {
      const services = rows.filter((x) => x.ticketId === r.ticketId).map((x) => x.serviceId!);
      return {
        lineId: r.lineId,
        ticketId: r.ticketId,
        status: r.status,
        source: r.source,
        confirmation: r.confirmation,
        recurring: r.recurring,
        hasNotes: Boolean(r.notes),
        clientName: r.clientName,
        service: r.service,
        color: r.color ?? "#3a8fb7",
        employeeId: r.employeeId,
        resource: r.resource,
        day: localDay(r.start!, zone),
        start: minuteOf(r.start!),
        minutes: minutesBetween(r.start!, r.end!),
        before: r.start!.getTime() === r.first?.getTime() ? r.before : 0,
        after: r.end!.getTime() === r.last?.getTime() ? r.after : 0,
        /** Minutes from the visit's start to this line: a drag moves the whole visit. */
        offset: minutesBetween(r.first!, r.start!),
        forms: formStatus(
          formsNeeded(rules, answers.filter((a) => a.clientId === r.clientId), {
            ticketId: r.ticketId, serviceIds: services, on: r.start!,
          }),
        ),
      };
    }),
    blocks: blocks.map((b) => ({
      id: b.id,
      employeeId: b.employeeId,
      resourceId: b.resourceId,
      description: b.description,
      recurring: b.seriesId != null,
      day: localDay(b.startsAt, zone),
      start: minuteOf(b.startsAt),
      minutes: minutesBetween(b.startsAt, b.endsAt),
    })),
  };
}
export type Book = Awaited<ReturnType<typeof readBook>>;
export type BookTile = Book["tiles"][number];
export type BookBlock = Book["blocks"][number];

/** Everything on one ticket, for the dialog, the checkout and the receipt. */
export async function readTicket(ticketId: string) {
  const { session, db } = await clinicRead("clinic.view");
  const [ticket] = await db
    .select()
    .from(tickets)
    .where(and(eq(tickets.id, ticketId), ownOnly(session, db)));
  if (!ticket) throw new ClinicError("ticket_not_found");
  const zone = pharmacyTimezone();

  const [lines, payments, tips, log, totals, client, supplies] = await Promise.all([
    db
      .select({
        line: ticketLines,
        employee: clinicEmployees.displayName,
        resource: resources.name,
      })
      .from(ticketLines)
      .leftJoin(clinicEmployees, eq(clinicEmployees.userId, ticketLines.employeeId))
      .leftJoin(resources, eq(resources.id, ticketLines.resourceId))
      .where(eq(ticketLines.ticketId, ticketId))
      .orderBy(asc(ticketLines.sortOrder)),
    db
      .select({
        id: ticketPayments.id, kind: ticketPayments.kind, tender: ticketPayments.tender,
        amount: ticketPayments.amount, comment: ticketPayments.comment,
        createdAt: ticketPayments.createdAt, by: users.fullName,
      })
      .from(ticketPayments)
      .innerJoin(users, eq(users.id, ticketPayments.createdBy))
      .where(eq(ticketPayments.ticketId, ticketId))
      .orderBy(asc(ticketPayments.createdAt)),
    db
      .select({ id: ticketTips.id, amount: ticketTips.amount, kind: ticketTips.kind, employee: clinicEmployees.displayName })
      .from(ticketTips)
      .innerJoin(clinicEmployees, eq(clinicEmployees.userId, ticketTips.employeeId))
      .where(eq(ticketTips.ticketId, ticketId)),
    db
      .select({ id: ticketLog.id, at: ticketLog.at, action: ticketLog.action, detail: ticketLog.detail, by: users.fullName })
      .from(ticketLog)
      .leftJoin(users, eq(users.id, ticketLog.userId))
      .where(eq(ticketLog.ticketId, ticketId))
      .orderBy(desc(ticketLog.at)),
    readTotals(db, ticketId),
    ticket.clientId ? clientSummary(db, ticket.clientId, ticketId) : Promise.resolve(null),
    db.$count(stockMovements, and(eq(stockMovements.refType, TICKET_REF), eq(stockMovements.refId, ticketId))),
  ]);

  // What it closed at, not what today's tax would make of it.
  const settled = ticket.total != null;
  const visitServices = lines.map((l) => l.line.serviceId).filter((id): id is string => id != null);
  const rules = await activeForms(db);
  const needed = formsNeeded(rules, client?.answers ?? [], {
    ticketId, serviceIds: visitServices, on: ticket.startsAt ?? ticket.createdAt,
  });

  return {
    id: ticket.id,
    number: ticket.ticketNumber,
    status: ticket.status,
    source: ticket.source,
    confirmation: ticket.confirmation,
    appointmentType: ticket.appointmentType,
    notes: ticket.notes,
    recurring: ticket.seriesId != null,
    blockBefore: ticket.blockBefore,
    blockAfter: ticket.blockAfter,
    depositRequired: ticket.depositRequired,
    day: ticket.startsAt ? localDay(ticket.startsAt, zone) : null,
    start: ticket.startsAt ? minuteOf(ticket.startsAt) : null,
    startsAt: ticket.startsAt,
    createdAt: ticket.createdAt,
    closedAt: ticket.closedAt,
    endReason: ticket.endReason,
    saleId: ticket.saleId,
    /** Whether closing it took anything from the pharmacy's stock for the treatment. */
    usedSupplies: supplies > 0,
    lines: lines.map(({ line, employee, resource }) => ({
      id: line.id,
      kind: line.kind,
      name: line.name,
      serviceId: line.serviceId,
      packageId: line.packageId,
      itemId: line.itemId,
      employeeId: line.employeeId,
      employee,
      resourceId: line.resourceId,
      resource,
      start: line.startsAt ? minuteOf(line.startsAt) : null,
      minutes: line.startsAt && line.endsAt ? minutesBetween(line.startsAt, line.endsAt) : null,
      qty: line.qty,
      unitPrice: line.unitPrice,
      discount: line.discount,
      taxable: line.taxable,
      redeemsItemId: line.redeemsItemId,
      giftCardCode: line.giftCardCode,
      giftCardExpiresOn: line.giftCardExpiresOn,
    })),
    payments,
    tips,
    log,
    totals: settled
      ? {
          services: ticket.servicesTotal!, products: ticket.productsTotal!, prepaid: totals.prepaid,
          discount: ticket.discount!, tax: ticket.taxAmount!, servicesTax: ticket.servicesTax!,
          total: ticket.total!, paid: totals.paid, due: 0,
        }
      : totals,
    client: client ? { ...client, answers: undefined } : null,
    forms: needed.map((n) => ({ ...n, name: rules.find((r) => r.id === n.formId)!.name })),
  };
}
export type TicketDetail = Awaited<ReturnType<typeof readTicket>>;

/** The card at the top of the booking and checkout screens. */
async function clientSummary(db: Database, clientId: string, exceptTicket?: string) {
  const [client] = await db.select().from(clients).where(eq(clients.id, clientId));
  if (!client) throw new ClinicError("client_not_found");
  const visits = (upcoming: boolean) =>
    db
      .select({
        id: tickets.id, startsAt: tickets.startsAt, status: tickets.status,
        services: lineNames,
      })
      .from(tickets)
      .where(
        and(
          eq(tickets.clientId, clientId),
          exceptTicket ? sql`${tickets.id} <> ${exceptTicket}` : undefined,
          upcoming
            ? and(sql`${tickets.startsAt} >= now()`, inArray(tickets.status, ["requested", "scheduled", "checked_in"]))
            : and(sql`coalesce(${tickets.startsAt}, ${tickets.closedAt}) < now()`, inArray(tickets.status, ["closed", "no_show", "cancelled"])),
        ),
      )
      .orderBy(upcoming ? asc(tickets.startsAt) : desc(tickets.startsAt))
      .limit(5);
  const [balance, notes, upcoming, recent, sessions, answers] = await Promise.all([
    clientBalance(db, clientId),
    db
      .select({ id: clientNotes.id, body: clientNotes.body, popup: clientNotes.popup })
      .from(clientNotes)
      .where(and(eq(clientNotes.clientId, clientId), isNull(clientNotes.removedAt)))
      .orderBy(desc(clientNotes.createdAt)),
    visits(true),
    visits(false),
    redeemable(db, clientId),
    db
      .select({ formId: formResponses.formId, ticketId: formResponses.ticketId, createdAt: formResponses.createdAt })
      .from(formResponses)
      .where(eq(formResponses.clientId, clientId)),
  ]);
  return {
    id: client.id,
    number: client.clientNumber,
    name: `${client.firstName} ${client.lastName}`.trim(),
    phone: client.phone,
    email: client.email,
    remindBy: client.remindBy,
    balance,
    notes,
    upcoming,
    recent,
    sessions: sessions.filter((s) => s.left > 0),
    answers,
  };
}

export async function readClientSummary(clientId: string) {
  const { db } = await clinicRead("clinic.view");
  return { ...(await clientSummary(db, clientId)), answers: undefined };
}
export type ClientSummary = Awaited<ReturnType<typeof readClientSummary>>;

/** The list behind the "Appointment List" and "Online Requests" tabs. */
export async function listAppointments(input: {
  from?: string;
  to?: string;
  status?: (typeof tickets.$inferSelect)["status"][];
  employeeId?: string;
  limit?: number;
}) {
  const { session, db } = await clinicRead("clinic.view");
  const from = input.from ? dayRange(input.from).from : null;
  const to = input.to ? dayRange(input.to).to : null;
  return db
    .select({
      id: tickets.id,
      number: tickets.ticketNumber,
      status: tickets.status,
      source: tickets.source,
      startsAt: tickets.startsAt,
      createdAt: tickets.createdAt,
      type: tickets.appointmentType,
      notes: tickets.notes,
      clientId: clients.id,
      clientName: sql<string | null>`trim(${clients.firstName} || ' ' || ${clients.lastName})`,
      phone: clients.phone,
      services: lineNames,
      employees: sql<string | null>`(select string_agg(distinct e.display_name, ', ') from clinic.ticket_lines l join clinic.employees e on e.user_id = l.employee_id where l.ticket_id = "clinic"."tickets"."id")`,
      total: tickets.total,
    })
    .from(tickets)
    .leftJoin(clients, eq(clients.id, tickets.clientId))
    .where(
      and(
        from ? gte(tickets.startsAt, from) : undefined,
        to ? lt(tickets.startsAt, to) : undefined,
        input.status?.length ? inArray(tickets.status, input.status) : undefined,
        input.employeeId
          ? sql`exists (select 1 from clinic.ticket_lines l where l.ticket_id = "clinic"."tickets"."id" and l.employee_id = ${input.employeeId})`
          : undefined,
        ownOnly(session, db),
      ),
    )
    .orderBy(asc(tickets.startsAt), asc(tickets.createdAt))
    .limit(input.limit ?? 300);
}

export async function listWaitlist() {
  const { db } = await clinicRead("clinic.book");
  return db
    .select({
      id: waitlist.id,
      clientId: clients.id,
      clientName: sql<string>`trim(${clients.firstName} || ' ' || ${clients.lastName})`,
      phone: clients.phone,
      service: services.name,
      serviceId: waitlist.serviceId,
      employee: clinicEmployees.displayName,
      employeeId: waitlist.employeeId,
      preferredDay: waitlist.preferredDay,
      fromMinute: waitlist.fromMinute,
      toMinute: waitlist.toMinute,
      comment: waitlist.comment,
      createdAt: waitlist.createdAt,
    })
    .from(waitlist)
    .innerJoin(clients, eq(clients.id, waitlist.clientId))
    .leftJoin(services, eq(services.id, waitlist.serviceId))
    .leftJoin(clinicEmployees, eq(clinicEmployees.userId, waitlist.employeeId))
    .where(eq(waitlist.status, "waiting"))
    .orderBy(asc(waitlist.createdAt));
}
export type WaitlistRow = Awaited<ReturnType<typeof listWaitlist>>[number];

/* ------------------------------------------------------------------ writes */

export async function bookAppointment(input: BookingInput) {
  return clinicWrite(
    "clinic.book",
    (tx, session) =>
      saveAppointment(tx, input, { id: session.user.id, mayPrice: can(session.grant, "clinic.price") }),
    (saved) => ({
      action: input.ticketId ? "appointment_edited" : "appointment_booked",
      entityType: "tickets",
      entityId: saved[0].id,
      after: { number: saved[0].ticketNumber, day: saved[0].day, visits: saved.length },
    }),
  );
}

export async function dragAppointment(input: Parameters<typeof moveAppointment>[1]) {
  return clinicWrite(
    "clinic.book",
    (tx, session) => moveAppointment(tx, input, { id: session.user.id }),
    (saved) => ({
      action: "appointment_moved", entityType: "tickets", entityId: saved[0].id,
      after: { number: saved[0].ticketNumber, day: input.day, startMinute: input.startMinute },
    }),
  );
}

export async function markArrived(ticketId: string, arrived: boolean) {
  return clinicWrite(
    "clinic.book",
    (tx, session) => checkIn(tx, ticketId, session.user.id, arrived),
    () => ({ action: arrived ? "checked_in" : "check_in_removed", entityType: "tickets", entityId: ticketId }),
  );
}

export async function confirmAppointment(ticketId: string, confirmation: Confirmation) {
  return clinicWrite(
    "clinic.book",
    (tx, session) => setConfirmation(tx, ticketId, confirmation, session.user.id),
    () => ({ action: "confirmation", entityType: "tickets", entityId: ticketId, after: { confirmation } }),
  );
}

export async function cancelAppointment(input: {
  ticketId: string; as: "cancelled" | "no_show"; reason?: string | null; refund: RefundMode;
}) {
  return clinicWrite(
    "clinic.book",
    async (tx, session) => {
      // Giving a deposit back is handling money, which booking alone is not.
      const totals = await readTotals(tx, input.ticketId);
      if (totals.paid > 0) need(session, "clinic.checkout");
      return endAppointment(tx, input, session.user.id);
    },
    (ticket) => ({
      action: input.as === "no_show" ? "no_show" : "appointment_cancelled",
      entityType: "tickets", entityId: ticket.id,
      after: { number: ticket.ticketNumber, reason: input.reason, refund: input.refund },
    }),
  );
}

export async function decideOnlineRequest(input: { ticketId: string; approve: boolean; reason?: string | null }) {
  return clinicWrite(
    "clinic.requests",
    (tx, session) => decideRequest(tx, input, session.user.id),
    (ticket) => ({
      action: input.approve ? "request_approved" : "request_rejected",
      entityType: "tickets", entityId: ticket.id, after: { number: ticket.ticketNumber },
    }),
  );
}

export async function blockTime(input: BlockInput) {
  return clinicWrite(
    "clinic.book",
    (tx, session) => saveTimeBlock(tx, input, session.user.id),
    (rows) => ({ action: "time_blocked", entityType: "time_blocks", entityId: rows[0].id, after: { ...input, count: rows.length } }),
  );
}

export async function unblockTime(input: { blockId: string; following?: boolean }) {
  return clinicWrite(
    "clinic.book",
    (tx, session) => removeTimeBlock(tx, input, session.user.id),
    (count) => ({ action: "time_unblocked", entityType: "time_blocks", entityId: input.blockId, after: { count } }),
  );
}

export async function addToWaitlist(input: {
  clientId: string; serviceId?: string | null; employeeId?: string | null; preferredDay?: string | null;
  fromMinute?: number | null; toMinute?: number | null; comment?: string | null;
}) {
  if (!input.clientId) throw new ClinicError("client_required");
  return clinicWrite(
    "clinic.book",
    async (tx, session) => {
      const [row] = await tx
        .insert(waitlist)
        .values({ ...input, comment: input.comment?.trim() || null, createdBy: session.user.id })
        .returning({ id: waitlist.id });
      return row;
    },
    (row) => ({ action: "waitlist_added", entityType: "waitlist", entityId: row.id }),
  );
}

export async function removeFromWaitlist(id: string) {
  return clinicWrite(
    "clinic.book",
    async (tx, session) =>
      tx
        .update(waitlist)
        .set({ status: "removed", endedAt: new Date(), endedBy: session.user.id })
        .where(and(eq(waitlist.id, id), eq(waitlist.status, "waiting"))),
    () => ({ action: "waitlist_removed", entityType: "waitlist", entityId: id }),
  );
}
