import "server-only";

import { and, asc, desc, eq, exists, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "@/db";
import {
  clientNotes,
  clients,
  clinicEmployees,
  closedDays,
  formResponses,
  items,
  promotions,
  resources,
  serviceCategories,
  serviceConsumables,
  services,
  serviceStaffTerms,
  ticketLines,
  ticketLog,
  ticketPayments,
  ticketDiscounts,
  ticketPromotions,
  ticketRewards,
  tickets,
  ticketTips,
  stockMovements,
  timeBlocks,
  users,
  waitlist,
} from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import type { ActiveSession } from "@/lib/auth/session";
import { addDay, clockIn, isoWeekday, localDay } from "@/lib/attendance/schedule";
import { pharmacyTimezone } from "@/lib/format/date";
import {
  checkIn,
  dayRange,
  decideRequest,
  blockStands,
  loadLimits,
  loadSettings,
  loadShifts,
  servicesAt,
  shiftsAt,
  staffAt,
  moveAppointment,
  previousPrices,
  removeTimeBlock,
  removeTimeBlocks,
  saveAppointment,
  saveTimeBlock,
  setConfirmation,
  type BlockInput,
  type BookingInput,
} from "@/lib/clinic/book";
import { allBranches } from "@/lib/branches/branches";
import { clinicsSeparate, listedAt } from "@/lib/branches/separate";
import { activeForms } from "@/lib/clinic/catalogue";
import { standingTips } from "@/lib/clinic/closed";
import {
  clientBalance, endAppointment, membershipBenefits, promoteTickets, readTotals, redeemable, saveCheckoutLines, TICKET_REF, type ExtraLine, type RefundMode,
} from "@/lib/clinic/checkout";
import { OCCUPYING_STATUSES, type Confirmation } from "@/lib/clinic/enums";
import { ClinicError } from "@/lib/clinic/errors";
import { formsNeeded, formStatus } from "@/lib/clinic/forms";
import { pointsBalance } from "@/lib/clinic/loyalty";
import { queueVisit, visitShape } from "@/lib/clinic/messages";
import { loadOptions, readOptions } from "@/lib/clinic/options";
import { standingDiscounts } from "@/lib/clinic/pricing";
import { minutesBetween } from "@/lib/clinic/scheduling";
import { saveWaitlist, waitlistRequest, type WaitlistInput } from "@/lib/clinic/waitlist";
import { assertKnown, mine } from "../branches";
import { assertClinics, assertMine, clinicOf, clinicRead, clinicWrite, lineNames, need, sendSoon } from "./write";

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

/** What the booking dialogs need to know about one clinic, whatever the day: the one that is open, or the one a ticket is at. */
export async function bookingChoices(clinicId?: string) {
  const { db, session } = await clinicRead("clinic.view");
  const clinic = clinicOf(session, clinicId);
  const [settings, everybody, allServices, rooms, worksHere, doneHere] = await Promise.all([
    loadSettings(db, clinic.id),
    db
      .select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, title: clinicEmployees.title })
      .from(clinicEmployees)
      .where(and(eq(clinicEmployees.active, true), eq(clinicEmployees.onBook, true)))
      .orderBy(asc(clinicEmployees.sortOrder), asc(clinicEmployees.displayName)),
    db
      .select({
        id: services.id,
        code: services.code,
        name: services.name,
        price: services.price,
        minutes: services.durationMinutes,
        taxable: services.taxable,
        prepaidOffers: services.prepaidOffers,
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
      .where(and(isNull(resources.archivedAt), eq(resources.branchId, clinic.id)))
      .orderBy(asc(resources.sortOrder), asc(resources.name)),
    staffAt(db, clinic.id),
    servicesAt(db, clinic.id),
  ]);
  const people = everybody.filter((p) => worksHere.has(p.id));
  const serviceRows = allServices.filter((s) => doneHere(s.id));
  const ids = serviceRows.map((s) => s.id);
  const [limits, terms, supplies, offers, apart] = await Promise.all([
    loadLimits(db, ids, clinic.id),
    db.select().from(serviceStaffTerms),
    db
      .select({
        serviceId: serviceConsumables.serviceId, qty: serviceConsumables.qty, unit: items.unit,
        name: sql<string>`trim(${items.genericName} || ' ' || coalesce(${items.strength}, ''))`,
      })
      .from(serviceConsumables)
      .innerJoin(items, eq(items.id, serviceConsumables.itemId))
      .orderBy(asc(items.genericName)),
    db.select({ id: promotions.id, name: promotions.name }).from(promotions).where(and(eq(promotions.active, true), listedAt(promotions, clinic.id))).orderBy(asc(promotions.name)),
    clinicsSeparate(db),
  ]);
  return {
    clinicId: clinic.id,
    /** Where else a visit could be; empty while there is one clinic, or each keeps to itself. */
    clinics: !apart && session.branches.length > 1 ? session.branches.map(({ id, name }) => ({ id, name })) : [],
    settings: {
      dayStart: settings.dayStart,
      dayEnd: settings.dayEnd,
      slotMinutes: settings.slotMinutes,
      appointmentTypes: settings.appointmentTypes,
      previousPrice: readOptions(settings.options).book.previousPrice,
    },
    employees: people,
    services: serviceRows.map((s) => ({
      ...s, employeeIds: limits.people.get(s.id) ?? null, roomIds: limits.rooms.get(s.id) ?? [],
      /** What differs when a particular person does it. */
      supplies: supplies.filter((x) => x.serviceId === s.id).map(({ name, qty, unit }) => ({ name, qty, unit })),
      terms: terms.filter((x) => x.serviceId === s.id && (x.price != null || x.durationMinutes != null)).map((x) => ({ userId: x.userId, price: x.price, minutes: x.durationMinutes })),
    })),
    resources: rooms,
    /** Running now. Whether one applies is worked out when it is put on a ticket. */
    promotions: offers,
  };
}
export type BookingChoices = Awaited<ReturnType<typeof bookingChoices>>;

/** The open clinic's book for a run of days: columns, tiles and blocks. */
export async function readBook(input: { from: string; days: number }) {
  const { session, db } = await clinicRead("clinic.view");
  const all = can(session.grant, "clinic.view_all");
  const range = dayRange(input.from, input.days);
  const days = Array.from({ length: input.days }, (_, i) => addDay(input.from, i));
  const zone = pharmacyTimezone();
  const here = session.branch.id;

  const [settings, closed, rooms, anywhere, staff, rows, allBlocks, rules, waiting, requested, places] = await Promise.all([
    loadSettings(db, here),
    db.select({ day: closedDays.day, reason: closedDays.reason }).from(closedDays).where(and(inArray(closedDays.day, days), eq(closedDays.branchId, here))),
    db.select({ id: resources.id, name: resources.name, hours: resources.hours }).from(resources).where(and(isNull(resources.archivedAt), eq(resources.branchId, here))).orderBy(asc(resources.sortOrder), asc(resources.name)),
    loadShifts(db, days),
    db
      .select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, color: clinicEmployees.color, onBook: clinicEmployees.onBook, branchId: clinicEmployees.branchId })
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
        reminded: sql<boolean>`exists (select 1 from clinic.messages m where m.ticket_id = "clinic"."tickets"."id" and m.kind = 'reminder' and m.status = 'sent')`,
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
        serviceColor: services.color,
        employeeId: ticketLines.employeeId,
        resourceId: ticketLines.resourceId,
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
          eq(tickets.branchId, here),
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
          blockStands(),
          gte(timeBlocks.startsAt, range.from),
          lt(timeBlocks.startsAt, range.to),
          all ? undefined : eq(timeBlocks.employeeId, session.user.id),
        ),
      ),
    activeForms(db, here),
    db.$count(waitlist, and(eq(waitlist.status, "waiting"), eq(waitlist.branchId, here))),
    db.$count(tickets, and(eq(tickets.status, "requested"), eq(tickets.branchId, here))),
    allBranches(db),
  ]);

  // A column for whoever is here on one of these days: it is their clinic and
  // they are not at another one, or their hours that day are here. Somebody
  // taken off the book keeps theirs while they still have visits on it.
  const shiftOf = shiftsAt(anywhere, here);
  const isHere = (p: (typeof staff)[number], day: string) => { const at = anywhere(p.id, day)?.branchId; return at ? at === here : p.branchId === here; };
  const people = staff.filter((p) => (p.onBook && days.some((day) => isHere(p, day))) || rows.some((r) => r.employeeId === p.id));
  // A room's held time is its own clinic's. A person's is drawn on the days they are here, or have a visit here all the same.
  const drawn = (b: (typeof allBlocks)[number]) => {
    if (b.resourceId) return rooms.some((r) => r.id === b.resourceId);
    const [day, person] = [localDay(b.startsAt, zone), people.find((p) => p.id === b.employeeId)];
    return person != null && (isHere(person, day) || rows.some((r) => r.employeeId === person.id && localDay(r.start!, zone) === day));
  };
  const blocks = allBlocks.filter(drawn);
  const look = readOptions(settings.options).book;
  const fillOf = (r: (typeof rows)[number]) => {
    const by = {
      confirmation: look.confirmationColors[r.confirmation], type: r.type ? look.typeColors[r.type] : undefined,
      service: r.serviceColor, employee: staff.find((p) => p.id === r.employeeId)?.color, category: r.color,
    };
    return look.fill.map((key) => by[key]).find(Boolean) ?? r.color ?? "#3a8fb7";
  };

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
      /** Which other clinic somebody is at, for a week they divide between two. */
      elsewhere: Object.fromEntries(
        people.flatMap((p) => { const at = anywhere(p.id, day)?.branchId; return at && at !== here ? [[p.id, places.find((b) => b.id === at)?.name ?? ""]] : []; }),
      ) as Record<string, string>,
      /** Set when the whole clinic is shut; empty when no reason was written. */
      closed: closed.some((c) => c.day === day) ? (closed.find((c) => c.day === day)?.reason ?? "") : null,
    })),
    employees: (all ? people : people.filter((p) => p.id === session.user.id)).map(({ id, name }) => ({ id, name })),
    rooms: all ? rooms.map((r) => ({ id: r.id, name: r.name, hours: Object.fromEntries(days.map((day) => [day, r.hours ? (r.hours[String(isoWeekday(day))] ?? null) : undefined])) })) : [],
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
        reminded: r.reminded,
        hasNotes: Boolean(r.notes),
        clientName: r.clientName,
        service: r.service,
        color: fillOf(r),
        stripe: r.type ? (look.typeColors[r.type] ?? null) : null,
        type: r.type,
        employeeId: r.employeeId,
        resourceId: r.resourceId,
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
      ticketId: b.ticketId,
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
    .where(and(eq(tickets.id, ticketId), mine(session, tickets.branchId), ownOnly(session, db)));
  if (!ticket) throw new ClinicError("ticket_not_found");
  const zone = pharmacyTimezone();

  const [lines, payments, tips, log, totals, client, supplies, discounts, promos, rewards] = await Promise.all([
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
        tenderName: ticketPayments.tenderName, amount: ticketPayments.amount, comment: ticketPayments.comment,
        createdAt: ticketPayments.createdAt, by: users.fullName,
      })
      .from(ticketPayments)
      .innerJoin(users, eq(users.id, ticketPayments.createdBy))
      .where(eq(ticketPayments.ticketId, ticketId))
      .orderBy(asc(ticketPayments.createdAt)),
    db
      .select({
        id: ticketTips.id, amount: ticketTips.amount, kind: ticketTips.kind, employeeId: ticketTips.employeeId,
        employee: clinicEmployees.displayName, settledAt: ticketTips.settledAt,
      })
      .from(ticketTips)
      .innerJoin(clinicEmployees, eq(clinicEmployees.userId, ticketTips.employeeId))
      .where(standingTips(ticketId)),
    db
      .select({ id: ticketLog.id, at: ticketLog.at, action: ticketLog.action, detail: ticketLog.detail, by: users.fullName })
      .from(ticketLog)
      .leftJoin(users, eq(users.id, ticketLog.userId))
      .where(eq(ticketLog.ticketId, ticketId))
      .orderBy(desc(ticketLog.at)),
    readTotals(db, ticketId),
    ticket.clientId ? clientSummary(db, ticket.clientId, session.branch.id, ticketId) : Promise.resolve(null),
    db.$count(stockMovements, and(eq(stockMovements.refType, TICKET_REF), eq(stockMovements.refId, ticketId))),
    db
      .select({ lineId: ticketDiscounts.lineId, kind: ticketDiscounts.kind, name: ticketDiscounts.name, amount: ticketDiscounts.amount })
      .from(ticketDiscounts)
      .where(eq(ticketDiscounts.ticketId, ticketId)),
    db.select({ id: ticketPromotions.promotionId }).from(ticketPromotions)
      .where(eq(ticketPromotions.ticketId, ticketId)).orderBy(asc(ticketPromotions.sortOrder)),
    db.select({ id: ticketRewards.rewardId }).from(ticketRewards).where(eq(ticketRewards.ticketId, ticketId)),
  ]);

  const [referrer] = ticket.referredBy
    ? await db.select({ id: clients.id, name: sql<string>`trim(${clients.firstName} || ' ' || ${clients.lastName})`, phone: clients.phone }).from(clients).where(eq(clients.id, ticket.referredBy))
    : [];

  // What it closed at, not what today's tax would make of it.
  const settled = ticket.total != null;
  const visitServices = lines.map((l) => l.line.serviceId).filter((id): id is string => id != null);
  const rules = await activeForms(db, ticket.branchId);
  const needed = formsNeeded(rules, client?.answers ?? [], {
    ticketId, serviceIds: visitServices, on: ticket.startsAt ?? ticket.createdAt,
  });

  return {
    id: ticket.id,
    branchId: ticket.branchId,
    /** Named when it is at another clinic than the one that is open. */
    clinic: ticket.branchId === session.branch.id ? null : (session.branches.find((b) => b.id === ticket.branchId)?.name ?? null),
    number: ticket.ticketNumber,
    status: ticket.status,
    source: ticket.source,
    confirmation: ticket.confirmation,
    appointmentType: ticket.appointmentType,
    notes: ticket.notes,
    address: ticket.address,
    meetingUrl: ticket.meetingUrl,
    referredBy: referrer ?? null,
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
    groupId: ticket.groupId,
    payerClientId: ticket.payerClientId,
    /** Whether closing it took anything from the pharmacy's stock for the treatment. */
    usedSupplies: supplies > 0,
    lines: lines.map(({ line, employee, resource }) => ({
      id: line.id,
      kind: line.kind,
      name: line.name,
      serviceId: line.serviceId,
      packageId: line.packageId,
      itemId: line.itemId,
      batchId: line.batchId,
      batchReason: line.batchReason,
      employeeId: line.employeeId,
      employee,
      resourceId: line.resourceId,
      resource,
      start: line.startsAt ? minuteOf(line.startsAt) : null,
      minutes: line.startsAt && line.endsAt ? minutesBetween(line.startsAt, line.endsAt) : null,
      qty: line.qty,
      unitPrice: line.unitPrice,
      discount: line.discount,
      manualDiscount: line.manualDiscount,
      taxable: line.taxable,
      extraTaxes: line.extraTaxes,
      redeemsItemId: line.redeemsItemId,
      membershipId: line.membershipId,
      membershipPlanId: line.membershipPlanId,
      usesPackageId: line.usesPackageId,
      usesPrepaid: line.usesPrepaid,
      prepaidServiceId: line.prepaidServiceId,
      prepaidQty: line.prepaidQty,
      /** Paid for already, one way or another: it costs nothing here. */
      covered: line.redeemsItemId != null || line.usesPackageId != null || line.usesPrepaid || (line.kind === "service" && line.membershipId != null),
      giftCardCode: line.giftCardCode,
      giftCardExpiresOn: line.giftCardExpiresOn,
    })),
    payments,
    tips,
    log,
    discounts,
    offers: {
      promotionIds: promos.map((p) => p.id), rewardIds: rewards.map((r) => r.id),
      skipStanding: ticket.skipStanding, ticketBps: ticket.ticketDiscountBps, ticketAmount: ticket.ticketDiscount,
    },
    totals: settled
      ? {
          services: ticket.servicesTotal!, products: ticket.productsTotal!, prepaid: totals.prepaid,
          discount: ticket.discount!, tax: ticket.taxAmount!, servicesTax: ticket.servicesTax!,
          extraTax: ticket.extraTax, extraTaxes: ticket.extraTaxes,
          total: ticket.total!, paid: totals.paid, due: 0,
        }
      : totals,
    client: client ? { ...client, answers: undefined } : null,
    forms: needed.map((n) => ({ ...n, name: rules.find((r) => r.id === n.formId)!.name })),
  };
}
export type TicketDetail = Awaited<ReturnType<typeof readTicket>>;

/** The card at the top of the booking and checkout screens. */
async function clientSummary(db: Database, clientId: string, here: string, exceptTicket?: string) {
  const [client] = await db.select().from(clients).where(eq(clients.id, clientId));
  if (!client) throw new ClinicError("client_not_found");
  const visits = (upcoming: boolean) =>
    db
      .select({
        id: tickets.id, startsAt: tickets.startsAt, status: tickets.status, branchId: tickets.branchId,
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
  const [options, standing, membership, points, balance, notes, upcoming, recent, sessions, answers, places] = await Promise.all([
    loadOptions(db, here),
    standingDiscounts(db, clientId),
    membershipBenefits(db, clientId),
    pointsBalance(db, clientId),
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
    allBranches(db),
  ]);
  // What they had at another clinic is part of the story, and says where it was. Clinics that are kept separate each tell their own.
  const placed = <T extends { branchId: string }>(list: T[]) =>
    list.map(({ branchId, ...visit }) => ({ ...visit, clinic: branchId === here ? null : (places.find((b) => b.id === branchId)?.name ?? null) }));
  return {
    id: client.id,
    number: client.clientNumber,
    name: `${client.firstName} ${client.lastName}`.trim(),
    phone: client.phone,
    email: client.email,
    remindBy: client.remindBy,
    category: client.category,
    /** Discounts they bring to every ticket, and the membership they are on. */
    standing,
    membership,
    points: options.loyalty.enabled ? points : null,
    balance,
    notes,
    upcoming: placed(upcoming),
    recent: placed(recent),
    sessions: sessions.filter((s) => s.left > 0),
    answers,
  };
}

export async function readClientSummary(clientId: string) {
  const { db, session } = await clinicRead("clinic.view");
  await assertKnown(db, session, clients, [clientId], "client_not_found");
  return { ...(await clientSummary(db, clientId, session.branch.id)), answers: undefined };
}
export type ClientSummary = Awaited<ReturnType<typeof readClientSummary>>;

/** The list behind the "Appointment List" and "Online Requests" tabs, for the clinic that is open. */
export async function listAppointments(input: {
  from?: string;
  to?: string;
  status?: (typeof tickets.$inferSelect)["status"][];
  employeeId?: string;
  source?: "online";
  /** Part of a client's name, their phone number, or the visit's own number. */
  search?: string;
  newestFirst?: boolean;
  limit?: number;
}) {
  const { session, db } = await clinicRead("clinic.view");
  const from = input.from ? dayRange(input.from).from : null;
  const to = input.to ? dayRange(input.to).to : null;
  const text = input.search?.trim().slice(0, 60) ?? "";
  const like = `%${text.replace(/[\\%_]/gu, "\\$&")}%`;
  const digits = text.replace(/\D/gu, "").replace(/^(?:0|62)/u, "");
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
      address: tickets.address,
      depositRequired: tickets.depositRequired,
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
        eq(tickets.branchId, session.branch.id),
        from ? gte(tickets.startsAt, from) : undefined,
        to ? lt(tickets.startsAt, to) : undefined,
        input.status?.length ? inArray(tickets.status, input.status) : undefined,
        input.source ? eq(tickets.source, input.source) : undefined,
        text
          ? or(sql`trim(${clients.firstName} || ' ' || ${clients.lastName}) ilike ${like}`, sql`${tickets.ticketNumber} ilike ${like}`, digits.length >= 4 ? sql`${clients.phone} like ${`%${digits}%`}` : undefined)
          : undefined,
        input.employeeId
          ? sql`exists (select 1 from clinic.ticket_lines l where l.ticket_id = "clinic"."tickets"."id" and l.employee_id = ${input.employeeId})`
          : undefined,
        ownOnly(session, db),
      ),
    )
    .orderBy(...(input.newestFirst ? [desc(tickets.createdAt)] : [asc(tickets.startsAt), asc(tickets.createdAt)]))
    .limit(input.limit ?? 300);
}

export async function listWaitlist() {
  const { db, session } = await clinicRead("clinic.book");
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
      alternatives: waitlist.alternatives,
      arrivedAt: waitlist.arrivedAt,
      comment: waitlist.comment,
      createdAt: waitlist.createdAt,
    })
    .from(waitlist)
    .innerJoin(clients, eq(clients.id, waitlist.clientId))
    .leftJoin(services, eq(services.id, waitlist.serviceId))
    .leftJoin(clinicEmployees, eq(clinicEmployees.userId, waitlist.employeeId))
    .where(and(eq(waitlist.status, "waiting"), eq(waitlist.branchId, session.branch.id)))
    .orderBy(asc(waitlist.createdAt));
}
export type WaitlistRow = Awaited<ReturnType<typeof listWaitlist>>[number];

/* ------------------------------------------------------------------ writes */

/**
 * Books, or changes a booking. `extras` are products and packages sold along
 * with a new one; `promotionIds`, when given, is the whole set it should carry.
 */
export async function bookAppointment({ branchId, ...input }: Omit<BookingInput, "branchId"> & {
  /** Which clinic. Left out, a new one is at the clinic that is open and an old one stays where it is. */
  branchId?: string;
  extras?: ExtraLine[]; promotionIds?: string[];
}) {
  const saved = await clinicWrite(
    "clinic.book",
    async (tx, session) => {
      if (input.ticketId) await assertMine(tx, session, tickets, input.ticketId, "ticket_not_found");
      assertClinics(session, [branchId]);
      const [now] = input.ticketId ? await tx.select({ at: tickets.branchId }).from(tickets).where(eq(tickets.id, input.ticketId)) : [];
      const before = input.ticketId ? await visitShape(tx, input.ticketId) : null;
      const rows = await saveAppointment(tx, { ...input, branchId: branchId ?? now?.at ?? session.branch.id }, { id: session.user.id, mayPrice: can(session.grant, "clinic.price") });
      if (!input.ticketId && input.extras?.length) {
        need(session, "clinic.checkout");
        // A pharmacy item sold here is a pharmacy sale, and takes the same right.
        if (input.extras.some((e) => e.kind === "product")) need(session, "sales.create");
        await saveCheckoutLines(tx, { ticketId: rows[0].id, services: [], extras: input.extras }, { id: session.user.id, mayPrice: can(session.grant, "clinic.price") });
      }
      if (input.promotionIds) {
        const has = await tx.select({ id: ticketPromotions.promotionId }).from(ticketPromotions).where(eq(ticketPromotions.ticketId, rows[0].id));
        const on = has.map((p) => p.id);
        const changed = [...on.filter((id) => !input.promotionIds!.includes(id)), ...input.promotionIds.filter((id) => !on.includes(id))];
        if (changed.length > 0) need(session, "clinic.checkout");
        for (const id of changed) await promoteTickets(tx, { ticketIds: [rows[0].id], promotionId: id, on: !on.includes(id) }, { id: session.user.id });
      }
      // One message for a booking that repeats: ten at once would bury the first.
      if (!input.ticketId) await queueVisit(tx, "scheduled", rows[0].id, session.user.id);
      else if ((await visitShape(tx, rows[0].id)) !== before) await queueVisit(tx, "changed", rows[0].id, session.user.id);
      return rows;
    },
    (saved) => ({
      action: input.ticketId ? "appointment_edited" : "appointment_booked",
      entityType: "tickets",
      entityId: saved[0].id,
      after: { number: saved[0].ticketNumber, day: saved[0].day, visits: saved.length },
    }),
  );
  sendSoon();
  return saved;
}

export async function dragAppointment(input: Parameters<typeof moveAppointment>[1]) {
  const moved = await clinicWrite(
    "clinic.book",
    async (tx, session) => {
      await assertMine(tx, session, tickets, input.ticketId, "ticket_not_found");
      const before = await visitShape(tx, input.ticketId);
      const rows = await moveAppointment(tx, input, { id: session.user.id });
      if ((await visitShape(tx, rows[0].id)) !== before) await queueVisit(tx, "changed", rows[0].id, session.user.id);
      return rows;
    },
    (saved) => ({
      action: "appointment_moved", entityType: "tickets", entityId: saved[0].id,
      after: { number: saved[0].ticketNumber, day: input.day, startMinute: input.startMinute },
    }),
  );
  sendSoon();
  return moved;
}

export async function markArrived(ticketId: string, arrived: boolean) {
  return clinicWrite(
    "clinic.book",
    async (tx, session) => {
      await assertMine(tx, session, tickets, ticketId, "ticket_not_found");
      return checkIn(tx, ticketId, session.user.id, arrived);
    },
    () => ({ action: arrived ? "checked_in" : "check_in_removed", entityType: "tickets", entityId: ticketId }),
  );
}

export async function confirmAppointment(ticketId: string, confirmation: Confirmation) {
  return clinicWrite(
    "clinic.book",
    async (tx, session) => {
      await assertMine(tx, session, tickets, ticketId, "ticket_not_found");
      return setConfirmation(tx, ticketId, confirmation, session.user.id);
    },
    () => ({ action: "confirmation", entityType: "tickets", entityId: ticketId, after: { confirmation } }),
  );
}

export async function cancelAppointment(input: {
  ticketId: string; as: "cancelled" | "no_show"; reason?: string | null; refund: RefundMode;
}) {
  const ended = await clinicWrite(
    "clinic.book",
    async (tx, session) => {
      await assertMine(tx, session, tickets, input.ticketId, "ticket_not_found");
      // Giving a deposit back is handling money, which booking alone is not.
      const totals = await readTotals(tx, input.ticketId);
      if (totals.paid > 0) need(session, "clinic.checkout");
      const ticket = await endAppointment(tx, input, session.user.id);
      if (input.as === "cancelled") await queueVisit(tx, "cancelled", ticket.id, session.user.id);
      return ticket;
    },
    (ticket) => ({
      action: input.as === "no_show" ? "no_show" : "appointment_cancelled",
      entityType: "tickets", entityId: ticket.id,
      after: { number: ticket.ticketNumber, reason: input.reason, refund: input.refund },
    }),
  );
  sendSoon();
  return ended;
}

export async function decideOnlineRequest(input: { ticketId: string; approve: boolean; reason?: string | null }) {
  const decided = await clinicWrite(
    "clinic.requests",
    async (tx, session) => {
      await assertMine(tx, session, tickets, input.ticketId, "ticket_not_found");
      const ticket = await decideRequest(tx, input, session.user.id);
      await queueVisit(tx, input.approve ? "accepted" : "rejected", ticket.id, session.user.id);
      return ticket;
    },
    (ticket) => ({
      action: input.approve ? "request_approved" : "request_rejected",
      entityType: "tickets", entityId: ticket.id, after: { number: ticket.ticketNumber },
    }),
  );
  sendSoon();
  return decided;
}

export async function waitlistOnlineRequest(ticketId: string) {
  return clinicWrite(
    "clinic.requests",
    async (tx, session) => {
      await assertMine(tx, session, tickets, ticketId, "ticket_not_found");
      return waitlistRequest(tx, ticketId, session.user.id);
    },
    ({ ticket }) => ({ action: "request_waitlisted", entityType: "tickets", entityId: ticketId, after: { number: ticket.ticketNumber } }),
  );
}

/** How many are waiting, and the newest, for the notice that pops up on every clinic screen. */
export async function newestRequest() {
  const { db, session } = await clinicRead("clinic.requests");
  const [row] = await db.select({ count: sql<number>`count(*)::int`, newest: sql<string | null>`max(${tickets.createdAt})::text` }).from(tickets).where(and(eq(tickets.status, "requested"), eq(tickets.branchId, session.branch.id)));
  return row;
}

/** Whether somebody, or a room, is at a clinic this person may open. Anything else is not theirs to block or free. */
async function reach(tx: Database, session: ActiveSession) {
  if (session.user.isOwner) return () => true;
  const [people, rooms] = await Promise.all([
    Promise.all(session.branches.map((b) => staffAt(tx, b.id))),
    tx.select({ id: resources.id }).from(resources).where(mine(session, resources.branchId)),
  ]);
  return (owner: { employeeId?: string | null; resourceId?: string | null }) =>
    owner.resourceId ? rooms.some((r) => r.id === owner.resourceId) : people.some((set) => set.has(owner.employeeId ?? ""));
}

export async function blockTime(input: BlockInput) {
  return clinicWrite(
    "clinic.book",
    async (tx, session) => {
      if ((input.employeeId || input.resourceId) && !(await reach(tx, session))(input)) throw new ClinicError("not_found");
      return saveTimeBlock(tx, input, session.user.id);
    },
    (rows) => ({ action: "time_blocked", entityType: "time_blocks", entityId: rows[0].id, after: { ...input, count: rows.length } }),
  );
}

export async function unblockMany(ids: string[]) {
  return clinicWrite(
    "clinic.book",
    async (tx, session) => {
      const asked = ids.length ? await tx.select().from(timeBlocks).where(inArray(timeBlocks.id, ids.slice(0, 1000))) : [];
      return removeTimeBlocks(tx, asked.filter(await reach(tx, session)).map((b) => b.id), session.user.id);
    },
    (count) => ({ action: "time_unblocked", entityType: "time_blocks", after: { count } }),
  );
}

/** Reserved time in a run of days, for the list that clears many at once. */
export async function listTimeBlocks(input: { from: string; to: string; owner?: string | null }) {
  const { session, db } = await clinicRead("clinic.view");
  const zone = pharmacyTimezone();
  const { from } = dayRange(input.from);
  const { to } = dayRange(input.to);
  const own = can(session.grant, "clinic.view_all") ? undefined : eq(timeBlocks.employeeId, session.user.id);
  const here = [...(await staffAt(db, session.branch.id))];
  const rows = await db
    .select({
      id: timeBlocks.id, startsAt: timeBlocks.startsAt, endsAt: timeBlocks.endsAt, description: timeBlocks.description,
      seriesId: timeBlocks.seriesId, employee: clinicEmployees.displayName, resource: resources.name, by: users.fullName,
    })
    .from(timeBlocks)
    .leftJoin(clinicEmployees, eq(clinicEmployees.userId, timeBlocks.employeeId))
    .leftJoin(resources, eq(resources.id, timeBlocks.resourceId))
    .leftJoin(users, eq(users.id, timeBlocks.createdBy))
    .where(
      and(
        blockStands(), gte(timeBlocks.startsAt, from), lt(timeBlocks.startsAt, to), own,
        or(eq(resources.branchId, session.branch.id), here.length ? inArray(timeBlocks.employeeId, here) : undefined),
        input.owner ? or(eq(timeBlocks.employeeId, input.owner), eq(timeBlocks.resourceId, input.owner)) : undefined,
      ),
    )
    .orderBy(asc(timeBlocks.startsAt))
    .limit(500);
  return rows.map(({ seriesId, ...r }) => ({ ...r, recurring: seriesId != null, day: localDay(r.startsAt, zone), start: minuteOf(r.startsAt), minutes: minutesBetween(r.startsAt, r.endsAt) }));
}

/** What this client last paid for these services, when the owner lets that be used. */
export async function lastPrices(clientId: string, serviceIds: string[]) {
  const { db, session } = await clinicRead("clinic.book");
  if ((await loadOptions(db, session.branch.id)).book.previousPrice === "off") return {};
  await assertKnown(db, session, clients, [clientId], "client_not_found");
  return Object.fromEntries(await previousPrices(db, clientId, serviceIds));
}

export async function unblockTime(input: { blockId: string; following?: boolean }) {
  return clinicWrite(
    "clinic.book",
    async (tx, session) => {
      const [block] = await tx.select().from(timeBlocks).where(eq(timeBlocks.id, input.blockId));
      if (!block || !(await reach(tx, session))(block)) throw new ClinicError("block_not_found");
      return removeTimeBlock(tx, input, session.user.id);
    },
    (count) => ({ action: "time_unblocked", entityType: "time_blocks", entityId: input.blockId, after: { count } }),
  );
}

export async function writeWaitlist(input: Omit<WaitlistInput, "branchId">) {
  return clinicWrite(
    "clinic.book",
    async (tx, session) => {
      if (input.id) await assertMine(tx, session, waitlist, input.id);
      return saveWaitlist(tx, { ...input, branchId: session.branch.id }, session.user.id);
    },
    (row) => ({ action: input.id ? "waitlist_edited" : "waitlist_added", entityType: "waitlist", entityId: row.id }),
  );
}

export async function removeFromWaitlist(id: string) {
  return clinicWrite(
    "clinic.book",
    async (tx, session) =>
      tx
        .update(waitlist)
        .set({ status: "removed", endedAt: new Date(), endedBy: session.user.id })
        .where(and(eq(waitlist.id, id), eq(waitlist.status, "waiting"), mine(session, waitlist.branchId))),
    () => ({ action: "waitlist_removed", entityType: "waitlist", entityId: id }),
  );
}

/** Visits held by video, from today on: who, when, and the room to walk into. */
export async function videoVisits() {
  const { session, db } = await clinicRead("clinic.view");
  const zone = pharmacyTimezone();
  const from = dayRange(localDay(new Date(), zone)).from;
  const rows = await db
    .select({
      id: tickets.id, number: tickets.ticketNumber, status: tickets.status, confirmation: tickets.confirmation, startsAt: tickets.startsAt, endsAt: tickets.endsAt, url: tickets.meetingUrl,
      client: sql<string | null>`trim(${clients.firstName} || ' ' || ${clients.lastName})`, phone: clients.phone, email: clients.email, lines: lineNames,
      employees: sql<string | null>`(select string_agg(distinct e.display_name, ', ') from clinic.ticket_lines l join clinic.employees e on e.user_id = l.employee_id where l.ticket_id = "clinic"."tickets"."id" and l.kind = 'service')`,
    })
    .from(tickets)
    .leftJoin(clients, eq(clients.id, tickets.clientId))
    .where(and(eq(tickets.branchId, session.branch.id), sql`${tickets.meetingUrl} is not null`, gte(tickets.startsAt, from), inArray(tickets.status, ["requested", "scheduled", "checked_in"]), ownOnly(session, db)))
    .orderBy(asc(tickets.startsAt))
    .limit(200);
  return rows.map((r) => ({ ...r, day: localDay(r.startsAt!, zone), minute: minuteOf(r.startsAt!) }));
}

/** The kinds of consultation offered by video, for the consults screen. */
export async function videoServices() {
  const { db, session } = await clinicRead("clinic.view");
  return db
    .select({ id: services.id, name: services.name, minutes: services.durationMinutes, price: services.price, online: services.onlineBookable })
    .from(services).where(and(eq(services.video, true), isNull(services.archivedAt), listedAt(services, session.branch.id))).orderBy(asc(services.sortOrder), asc(services.name));
}
