import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  clients,
  clinicEmployees,
  clinicImages,
  resources,
  serviceCategories,
  services,
  tickets,
} from "@/db/schema";
import { addDay, clockIn, instantAt, localDay } from "@/lib/attendance/schedule";
import { clinicCards } from "@/lib/branches/branches";
import { clinicsSeparate, listedAt } from "@/lib/branches/separate";
import { pharmacyTimezone, today } from "@/lib/format/date";
import {
  dayRange,
  loadBusy,
  loadLimits,
  loadSettings,
  loadShifts,
  loadTerms,
  lockDay,
  servicesAt,
  shiftsAt,
  staffAt,
  writeAppointment,
  writeLog,
  type DayShift,
  type PlannedLine,
  type TermsOf,
  roomOpen,
} from "./book";
import { createClient, parseClient, type ClientInput } from "./clients";
import type { WeekHours } from "./enums";
import { ClinicError } from "./errors";
import { readOptions } from "./options";
import { freeWindow, handsOn, minutesFrom, overlaps, pickResource, type Busy } from "./scheduling";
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

/** A visit being moved: its own time is free to it, and what is on it may stay on it. */
export type OwnVisit = {
  ticketId: string | null; serviceIds: readonly string[]; employeeIds: readonly string[];
  /** Nobody but these people: who is in the clinic, for somebody standing in it. */
  only?: boolean;
};

const MAX_SERVICES = 6;
/** Upcoming bookings one phone number may hold: enough for a family. */
const MAX_OPEN_PER_PHONE = 3;
/** Bookings an hour from everyone together, so a script cannot fill the book. */
const MAX_PER_HOUR = 30;

/** The clinics that take bookings from the page, as a visitor may see them. */
export async function onlineClinics(tx: Database) {
  const named = (await clinicCards(tx)).filter((c) => c.online);
  // While they are kept separate each has a page of its own, and switches it on itself.
  const own = (await clinicsSeparate(tx)) ? await Promise.all(named.map((c) => loadSettings(tx, c.id))) : null;
  return named.filter((_, i) => !own || own[i].onlineEnabled).map(({ id, name, address, phone }) => ({ id, name, address, phone }));
}

/** The clinic a visitor chose, or the only one there is. Null while they still have to choose. */
export async function onlineClinic(tx: Database, chosen?: string | null) {
  const clinics = await onlineClinics(tx);
  return clinics.find((c) => c.id === chosen) ?? (clinics.length === 1 ? clinics[0] : null);
}

export async function onlineCatalogue(tx: Database, branchId: string) {
  const settings = await loadSettings(tx, branchId);
  if (!settings.onlineEnabled) return null;
  const doneHere = await servicesAt(tx, branchId);
  const [all, people] = await Promise.all([
    tx
      .select({
        id: services.id,
        name: services.name,
        description: services.clientDescription,
        category: serviceCategories.name,
        price: services.price,
        minutes: services.durationMinutes,
        video: services.video,
        categoryId: serviceCategories.id,
        depositMode: services.depositMode,
        depositValue: services.depositValue,
      })
      .from(services)
      .innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
      .where(and(eq(services.onlineBookable, true), isNull(services.archivedAt), isNull(serviceCategories.archivedAt)))
      .orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.name), asc(services.sortOrder), asc(services.name)),
    onlineEmployees(tx, branchId),
  ]);
  const rows = all.filter((r) => doneHere(r.id));
  const limits = await loadLimits(tx, rows.map((r) => r.id), branchId);
  const { site } = readOptions(settings.options);
  const pictures = await tx.select({ id: clinicImages.id, kind: clinicImages.kind, ownerId: clinicImages.ownerId }).from(clinicImages).where(and(inArray(clinicImages.kind, ["employee", "category"]), isNull(clinicImages.removedAt)));
  const photos = site.showPhotos ? pictures.filter((p) => p.kind === "employee") : [];
  return {
    askAddress: site.askAddress,
    requireEmail: site.requireEmail,
    accounts: site.accounts,
    payWords: site.payWords,
    approval: settings.onlineApproval,
    policy: settings.onlinePolicy,
    firstDay: localDay(minutesFrom(new Date(), settings.onlineMinNoticeHours * 60), pharmacyTimezone()),
    lastDay: addDay(today(), settings.onlineMaxDays),
    services: rows.map(({ depositMode, depositValue, ...r }) => ({
      ...r,
      picture: pictures.find((p) => p.kind === "category" && p.ownerId === r.categoryId)?.id ?? null,
      price: settings.onlineShowPrices ? r.price : null,
      deposit: settings.onlineShowPrices ? depositFor({ depositMode, depositValue }, r.price) : 0,
      employeeIds: people
        .map((p) => p.id)
        .filter((id) => (limits.people.get(r.id) ?? [id]).includes(id)),
    })),
    // Names and what they do; nothing else about staff belongs on a public page.
    employees: people.map((p) => ({ ...p, photo: photos.find((x) => x.ownerId === p.id)?.id ?? null })),
  };
}

async function onlineEmployees(tx: Database, branchId: string, also: readonly string[] = []) {
  const { site } = readOptions((await loadSettings(tx, branchId)).options);
  const here = await staffAt(tx, branchId);
  const rows = await tx
    .select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, title: clinicEmployees.title })
    .from(clinicEmployees)
    .where(and(eq(clinicEmployees.active, true), eq(clinicEmployees.onBook, true), or(eq(clinicEmployees.onlineBookable, true), also.length ? inArray(clinicEmployees.userId, [...also]) : undefined)))
    .orderBy(...(site.employeeOrder === "site" ? [asc(clinicEmployees.sortOrder)] : []), asc(clinicEmployees.displayName));
  return rows.filter((p) => here.has(p.id) || also.includes(p.id));
}

type DayContext = {
  branchId: string;
  day: string;
  settings: Awaited<ReturnType<typeof loadSettings>>;
  /** `rooms` is null when the service needs none, and empty when this clinic has none for it. */
  chosen: Array<{ service: typeof services.$inferSelect; candidates: string[]; rooms: string[] | null }>;
  names: Map<string, string>;
  roomOf: Map<string, { name: string; hours: WeekHours | null }>;
  shiftOf: (userId: string, day: string) => DayShift;
  busy: Busy[];
  termsOf: TermsOf;
};

async function loadDay(tx: Database, branchId: string, day: string, choices: readonly OnlineChoice[], own?: OwnVisit): Promise<DayContext> {
  const settings = await loadSettings(tx, branchId);
  if (!settings.onlineEnabled && !own) throw new ClinicError("online_off");
  if (choices.length === 0) throw new ClinicError("service_required");
  if (choices.length > MAX_SERVICES) throw new ClinicError("too_many_services");
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day) || day < today() || day > addDay(today(), settings.onlineMaxDays)) {
    throw new ClinicError("day_not_offered");
  }

  const ids = [...new Set(choices.map((c) => c.serviceId))];
  const rows = await tx
    .select()
    .from(services)
    .where(and(inArray(services.id, ids), or(eq(services.onlineBookable, true), own?.serviceIds.length ? inArray(services.id, [...own.serviceIds]) : undefined), isNull(services.archivedAt)));
  const doneHere = await servicesAt(tx, branchId);
  if (rows.length !== ids.length || ids.some((id) => !doneHere(id) && !own?.serviceIds.includes(id))) throw new ClinicError("service_not_found");

  const people = (await onlineEmployees(tx, branchId, own?.employeeIds)).filter((p) => !own?.only || own.employeeIds.includes(p.id));
  const limits = await loadLimits(tx, ids, branchId);
  const roomRows = await tx.select({ id: resources.id, name: resources.name, hours: resources.hours }).from(resources);
  const { from, to } = dayRange(day);
  return {
    branchId,
    day,
    settings,
    chosen: choices.map((choice) => {
      const allowed = limits.people.get(choice.serviceId);
      return {
        service: rows.find((r) => r.id === choice.serviceId)!,
        candidates: people
          .map((p) => p.id)
          .filter((id) => (!allowed || allowed.includes(id)) && (!choice.employeeId || choice.employeeId === id)),
        rooms: limits.rooms.get(choice.serviceId) ?? null,
      };
    }),
    names: new Map(people.map((p) => [p.id, p.name])),
    roomOf: new Map(roomRows.map((r) => [r.id, r])),
    shiftOf: shiftsAt(await loadShifts(tx, [day]), branchId),
    busy: await loadBusy(tx, from, to, own?.ticketId ?? undefined),
    termsOf: await loadTerms(tx, ids),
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
    const minutesOf = (id: string) => ctx.termsOf(service, id).minutes;
    const free = candidates.filter((id) => {
      const shift = ctx.shiftOf(id, ctx.day);
      const minutes = minutesOf(id);
      if (!shift || minute < shift.start || minute + minutes > shift.end) return false;
      const needed = handsOn({ start, end: minutesFrom(start, minutes), free: freeWindow(start, minutes, service) });
      const rest = shift.breakStart != null
        ? [{ start: instantAt(ctx.day, shift.breakStart, zone), end: instantAt(ctx.day, shift.breakEnd!, zone) }]
        : [];
      return ![...rest, ...ctx.busy.filter((b) => b.employeeId === id)].some((b) => needed.some((n) => overlaps(b, n)));
    });
    // Whoever has them already, so a visit is not handed around needlessly.
    const employeeId: string | undefined = free.find((id) => id === previous) ?? free[0];
    if (!employeeId) return null;
    const minutes = minutesOf(employeeId);
    const span = { start, end: minutesFrom(start, minutes) };
    const usable = (rooms ?? []).filter((id) => roomOpen(ctx.roomOf.get(id)?.hours, ctx.day, minute, minute + minutes));
    const resourceId = rooms ? pickResource(usable, [...ctx.busy, ...taken], span) : null;
    if (rooms && !resourceId) return null;
    if (resourceId) taken.push({ ...span, kind: "ticket", employeeId: null, resourceId });

    lines.push({
      ...span,
      day: ctx.day,
      startMinute: minute,
      employeeId,
      employeeName: ctx.names.get(employeeId)!,
      serviceName: service.name,
      resourceId,
      resourceName: resourceId ? (ctx.roomOf.get(resourceId)?.name ?? null) : null,
      needsResource: rooms != null,
      allowed: true,
      shift: ctx.shiftOf(employeeId, ctx.day),
      free: freeWindow(start, minutes, service),
      input: { serviceId: service.id, employeeId, startMinute: minute, durationMinutes: minutes },
      service,
    });
    previous = employeeId;
    minute += minutes;
  }
  return lines;
}

function tooSoon(ctx: DayContext, minute: number): boolean {
  const earliest = minutesFrom(new Date(), ctx.settings.onlineMinNoticeHours * 60);
  return instantAt(ctx.day, minute, pharmacyTimezone()) < earliest;
}

/** The times that can still be booked on a day, with who would do each. */
export async function onlineSlots(tx: Database, branchId: string, day: string, choices: readonly OnlineChoice[], own?: OwnVisit) {
  const ctx = await loadDay(tx, branchId, day, choices, own);
  const slots: Array<{ minute: number; employees: string[] }> = [];
  for (let at = ctx.settings.dayStart; at < ctx.settings.dayEnd; at += ctx.settings.onlineIntervalMinutes) {
    if (tooSoon(ctx, at)) continue;
    const plan = planAt(ctx, at);
    if (plan) slots.push({ minute: at, employees: [...new Set(plan.map((l) => l.employeeName))] });
  }
  return slots;
}

/** The first day after one with nothing free, so nobody has to press through empty weeks. */
export async function nextFreeDay(tx: Database, branchId: string, after: string, choices: readonly OnlineChoice[]): Promise<string | null> {
  const last = addDay(today(), (await loadSettings(tx, branchId)).onlineMaxDays);
  for (let day = after < today() ? today() : after; day <= last; day = addDay(day, 1)) {
    if ((await onlineSlots(tx, branchId, day, choices)).length) return day;
  }
  return null;
}

/** The same visit at another time, or null when it does not fit there. */
export async function fitsAt(tx: Database, branchId: string, day: string, minute: number, choices: readonly OnlineChoice[], own: OwnVisit) {
  const ctx = await loadDay(tx, branchId, day, choices, own);
  if (!Number.isInteger(minute) || minute < ctx.settings.dayStart || minute >= ctx.settings.dayEnd) return null;
  if ((minute - ctx.settings.dayStart) % ctx.settings.onlineIntervalMinutes !== 0 || tooSoon(ctx, minute)) return null;
  return planAt(ctx, minute);
}

/** What can start in the clinic right now, for somebody standing in it. */
export async function walkInNow(tx: Database, branchId: string, choices: readonly OnlineChoice[], employeeIds: readonly string[]) {
  const ctx = await loadDay(tx, branchId, today(), choices, { ticketId: null, serviceIds: choices.map((c) => c.serviceId), employeeIds, only: true });
  const [h, m] = clockIn(new Date(), pharmacyTimezone()).split(":").map(Number);
  // Walk-ins sit on the book's five-minute marks, not on the booking page's grid.
  for (let at = Math.max(ctx.settings.dayStart, Math.ceil((h * 60 + m) / 5) * 5); at < ctx.settings.dayEnd; at += 5) {
    const plan = planAt(ctx, at);
    if (plan) return { minute: at, plan };
  }
  return null;
}

export type OnlineBooking = {
  /** Which clinic they are coming to. May be left out while there is only one. */
  clinic?: string | null;
  day: string;
  minute: number;
  choices: OnlineChoice[];
  client: Pick<ClientInput, "firstName" | "lastName" | "phone" | "email">;
  notes?: string | null;
  acceptPolicy: boolean;
  /** Where to come, when the clinic asks. */
  address?: string | null;
};

/**
 * Books, or asks for, a time from the booking page.
 *
 * A client is recognised by phone *and* first name together. Either alone would
 * put a stranger's booking in somebody's record; a new profile that turns out
 * to be a duplicate is merged by staff, which is the safe way round.
 */
export async function bookOnline(tx: Database, input: OnlineBooking, signedIn?: string | null) {
  const clinic = await onlineClinic(tx, input.clinic);
  if (!clinic) throw new ClinicError("clinic_required");
  // A profile at another, separate clinic is nobody here.
  const [mine] = signedIn ? await tx.select().from(clients).where(and(eq(clients.id, signedIn), isNull(clients.archivedAt), listedAt(clients, clinic.id))) : [];
  // Signed in, it is their own profile and nobody else's, whatever was typed.
  const details = parseClient(mine ? { ...input.client, firstName: mine.firstName, lastName: mine.lastName, phone: mine.phone ?? input.client.phone, email: mine.email ?? input.client.email } : input.client);
  if (!details.phone) throw new ClinicError("phone_required");
  if ((input.notes ?? "").length > 300) throw new ClinicError("notes_too_long");
  await lockDay(tx, input.day);

  const ctx = await loadDay(tx, clinic.id, input.day, input.choices);
  const { site } = readOptions(ctx.settings.options);
  if (site.requireEmail && !details.email) throw new ClinicError("email_required");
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
        listedAt(clients, clinic.id),
      ),
    )
    .orderBy(asc(clients.createdAt))
    .limit(1);
  const address = site.askAddress ? input.address?.trim().slice(0, 500) || null : null;
  const clientId = mine?.id ?? known?.id ?? (await createClient(tx, { ...input.client, address }, { actorId: null, allowDuplicate: true, branchId: clinic.id })).id;

  const status = ctx.settings.onlineApproval ? ("requested" as const) : ("scheduled" as const);
  const saved = await writeAppointment(
    tx,
    { branchId: clinic.id, clientId, day: input.day, lines: plan.map((l) => l.input), notes: input.notes, ...(address && { address }) },
    { day: input.day, lines: plan },
    { id: null },
    null,
    { status },
  );
  if (ctx.settings.onlinePolicy) {
    // The wording they agreed to, since the setting can change after.
    await writeLog(tx, saved.id, null, "policy_accepted", { policy: ctx.settings.onlinePolicy });
  }
  return { ...saved, clientId, status, minute: input.minute, employees: [...new Set(plan.map((l) => l.employeeName))] };
}

