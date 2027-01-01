import { and, asc, desc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clientAccounts, clientLinks, clients, clinicEmployees, formResponses, messages, reviews, services, ticketLines, tickets } from "@/db/schema";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { checkPasswordPolicy } from "@/lib/auth/password-policy";
import { clockIn, localDay } from "@/lib/attendance/schedule";
import { clinicCards } from "@/lib/branches/branches";
import { listedAt } from "@/lib/branches/separate";
import { pharmacyTimezone } from "@/lib/format/date";
import { checkIn, lockDay, lockOpenTicket, moveAppointment, paidSoFar, writeLog } from "./book";
import { activeForms } from "./catalogue";
import { ClinicError } from "./errors";
import { formsNeeded } from "./forms";
import { createLink, linkHash, readLink } from "./links";
import { looksLikeEmail, mailSetupOf } from "./mail";
import { enqueue, queueVisit, translator, wordsFor } from "./messages";
import { fitsAt, onlineSlots, type OnlineChoice, type OwnVisit } from "./online";
import { loadOptions, type ClinicOptions } from "./options";
import { normalisePhone } from "./phone";
import { fill } from "./words";

/**
 * What clients do for themselves: see a visit, say they are coming, move it,
 * call it off, and sign in to do the same without a link.
 *
 * Every function takes the client it is for, worked out by the caller from a
 * link or a sign-in, never from what the page sent.
 */

export async function visitsOf(tx: Database, clientId: string, input: { ticketId?: string; upcoming?: boolean; limit?: number } = {}) {
  const rows = await tx
    .select()
    .from(tickets)
    .where(
      and(
        eq(tickets.clientId, clientId),
        input.ticketId ? eq(tickets.id, input.ticketId) : undefined,
        input.upcoming === true ? and(gt(tickets.endsAt, new Date()), inArray(tickets.status, ["requested", "scheduled", "checked_in"])) : undefined,
        input.upcoming === false ? and(lt(tickets.startsAt, new Date()), inArray(tickets.status, ["closed", "scheduled", "checked_in"])) : undefined,
      ),
    )
    .orderBy(input.upcoming === false ? desc(tickets.startsAt) : asc(tickets.startsAt))
    .limit(input.limit ?? 20);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const at = [...new Set(rows.map((r) => r.branchId))];
  const siteAt = new Map<string, ClinicOptions["site"]>();
  for (const clinic of at) siteAt.set(clinic, (await loadOptions(tx, clinic)).site);
  const [lines, formsAt, answers] = await Promise.all([
    tx
      .select({ ticketId: ticketLines.ticketId, serviceId: ticketLines.serviceId, name: ticketLines.name, employeeId: ticketLines.employeeId, employee: clinicEmployees.displayName, startsAt: ticketLines.startsAt, days: services.days })
      .from(ticketLines)
      .leftJoin(services, eq(services.id, ticketLines.serviceId))
      .leftJoin(clinicEmployees, eq(clinicEmployees.userId, ticketLines.employeeId))
      .where(and(inArray(ticketLines.ticketId, ids), eq(ticketLines.kind, "service")))
      .orderBy(asc(ticketLines.sortOrder)),
    Promise.all(at.map(async (clinic) => [clinic, await activeForms(tx, clinic)] as const)).then((lists) => new Map(lists)),
    tx.select({ formId: formResponses.formId, ticketId: formResponses.ticketId, createdAt: formResponses.createdAt }).from(formResponses).where(eq(formResponses.clientId, clientId)),
  ]);
  const clinics = await clinicCards(tx);
  const zone = pharmacyTimezone();
  const now = Date.now();
  return rows.map((ticket) => {
    const mine = lines.filter((l) => l.ticketId === ticket.id);
    const [rules, site] = [formsAt.get(ticket.branchId)!, siteAt.get(ticket.branchId)!];
    const live = ticket.status === "requested" || ticket.status === "scheduled";
    const inTime = ticket.startsAt != null && ticket.startsAt.getTime() - now > site.changeHours * 3_600_000;
    const needed = live && ticket.startsAt
      ? formsNeeded(rules, answers, { ticketId: ticket.id, serviceIds: mine.map((l) => l.serviceId).filter((x) => x != null), on: ticket.startsAt }).filter((n) => !n.done)
      : [];
    return {
      id: ticket.id, number: ticket.ticketNumber, status: ticket.status, confirmation: ticket.confirmation, branchId: ticket.branchId,
      /** Which clinic to come to, once there is more than one. */
      clinic: clinics.length > 1 ? (clinics.find((c) => c.id === ticket.branchId) ?? null) : null,
      day: ticket.startsAt && localDay(ticket.startsAt, zone), time: ticket.startsAt && clockIn(ticket.startsAt, zone),
      over: ticket.startsAt == null || ticket.startsAt.getTime() <= now,
      services: mine.map((l) => l.name), employees: [...new Set(mine.map((l) => l.employee).filter((x) => x != null))],
      address: ticket.address, meetingUrl: live || ticket.status === "checked_in" ? ticket.meetingUrl : null, deposit: ticket.depositRequired,
      mayMove: live && inTime && site.mayReschedule && mine.length > 0 && mine.every((l) => l.serviceId && l.employeeId && l.days === 1),
      mayCancel: live && inTime && site.mayCancel,
      changeHours: site.changeHours,
      forms: needed.map((n) => ({ id: n.formId, name: rules.find((f) => f.id === n.formId)!.name })),
      choices: mine.map((l) => ({ serviceId: l.serviceId, employeeId: l.employeeId })),
    };
  });
}
export type ClientVisit = Awaited<ReturnType<typeof visitsOf>>[number];

/** One visit of theirs, or a refusal that says nothing about whose it might be. */
export async function visitOf(tx: Database, clientId: string, ticketId: string): Promise<ClientVisit> {
  const [visit] = await visitsOf(tx, clientId, { ticketId });
  if (!visit) throw new ClinicError("ticket_not_found");
  return visit;
}

/** "I'm coming." Said again it is still only said once. */
export async function confirmVisit(tx: Database, clientId: string, ticketId: string) {
  const visit = await visitOf(tx, clientId, ticketId);
  if (visit.over || visit.status !== "scheduled") throw new ClinicError("ticket_not_open");
  if (visit.confirmation === "online") return;
  await lockOpenTicket(tx, ticketId);
  await tx.update(tickets).set({ confirmation: "online", updatedAt: new Date() }).where(eq(tickets.id, ticketId));
  await writeLog(tx, ticketId, null, "confirmed_online");
}

/** Called off by the client. Once money has been taken for it, what becomes of that is the clinic's to say. */
export async function cancelVisit(tx: Database, clientId: string, ticketId: string, reason?: string | null) {
  await tx.select({ id: tickets.id }).from(tickets).where(eq(tickets.id, ticketId)).for("update");
  const visit = await visitOf(tx, clientId, ticketId);
  if (!visit.mayCancel) throw new ClinicError("change_too_late", { hours: visit.changeHours });
  if ((await paidSoFar(tx, ticketId)) > 0) throw new ClinicError("cancel_paid");
  const said = reason?.trim().slice(0, 300) || null;
  await tx.update(tickets).set({ status: "cancelled", endedAt: new Date(), endedBy: null, endReason: said, updatedAt: new Date() }).where(eq(tickets.id, ticketId));
  await writeLog(tx, ticketId, null, "cancelled_online", { reason: said });
  await queueVisit(tx, "cancelled", ticketId, null);
}

function own(visit: ClientVisit): { choices: OnlineChoice[]; own: OwnVisit } {
  const choices = visit.choices.map((c) => ({ serviceId: c.serviceId!, employeeId: c.employeeId }));
  return { choices, own: { ticketId: visit.id, serviceIds: choices.map((c) => c.serviceId), employeeIds: choices.map((c) => c.employeeId!) } };
}

/** The other times this very visit could be held, with the same people. */
export async function moveSlots(tx: Database, clientId: string, ticketId: string, day: string) {
  const visit = await visitOf(tx, clientId, ticketId);
  if (!visit.mayMove) throw new ClinicError("change_too_late", { hours: visit.changeHours });
  const { choices, own: mine } = own(visit);
  return onlineSlots(tx, visit.branchId, day, choices, mine);
}

/**
 * Moves a visit. The page never double-books, so the time is checked under the
 * day's lock by the same rules that offered it before the book is written.
 */
export async function moveVisit(tx: Database, clientId: string, input: { ticketId: string; day: string; minute: number }) {
  await tx.select({ id: tickets.id }).from(tickets).where(eq(tickets.id, input.ticketId)).for("update");
  const visit = await visitOf(tx, clientId, input.ticketId);
  if (!visit.mayMove) throw new ClinicError("change_too_late", { hours: visit.changeHours });
  await lockDay(tx, input.day);
  const { choices, own: mine } = own(visit);
  if (!(await fitsAt(tx, visit.branchId, input.day, input.minute, choices, mine))) throw new ClinicError("slot_taken");
  await moveAppointment(tx, { ticketId: input.ticketId, day: input.day, startMinute: input.minute, acceptWarnings: true }, { id: null });
  await writeLog(tx, input.ticketId, null, "moved_online", { day: input.day, minute: input.minute });
  await queueVisit(tx, "changed", input.ticketId, null);
}

/* ---------------------------------------------------------------- reviews */

export async function giveReview(tx: Database, input: { clientId: string; ticketId: string | null; stars: number; comment?: string | null; mayShow?: boolean }) {
  if (!Number.isInteger(input.stars) || input.stars < 1 || input.stars > 5) throw new ClinicError("stars_required");
  const [row] = await tx
    .insert(reviews)
    .values({ clientId: input.clientId, ticketId: input.ticketId, stars: input.stars, comment: input.comment?.trim().slice(0, 2000) || null, mayShow: input.mayShow ?? false })
    .onConflictDoNothing()
    .returning({ id: reviews.id });
  if (!row) throw new ClinicError("already_reviewed");
  const [visit] = input.ticketId ? await tx.select({ at: tickets.branchId }).from(tickets).where(eq(tickets.id, input.ticketId)) : [];
  const [client] = await tx.select({ at: clients.branchId }).from(clients).where(eq(clients.id, input.clientId));
  const { reviews: rule } = await loadOptions(tx, visit?.at ?? client.at);
  return { id: row.id, google: rule.googleUrl && input.stars >= rule.googleFrom ? rule.googleUrl : null };
}

/* --------------------------------------------------------------- accounts */

const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;
/** Verified against when nobody matches, so a wrong name takes as long as a wrong password. */
let nobody: Promise<string> | null = null;

/** Makes or replaces a client's password. Only ever behind a link sent to them, or right after they made the profile. */
export async function setAccountPassword(tx: Database, clientId: string, password: string) {
  const [problem] = checkPasswordPolicy(password);
  if (problem) throw new ClinicError(problem === "too_short" ? "password_short" : "password_common");
  const passwordHash = await hashPassword(password);
  await tx
    .insert(clientAccounts)
    .values({ clientId, passwordHash })
    .onConflictDoUpdate({ target: clientAccounts.clientId, set: { passwordHash, failedCount: 0, lockedUntil: null, disabledAt: null } });
  // Whoever was signed in with the old password no longer is.
  await tx.update(clientLinks).set({ expiresAt: new Date() }).where(and(eq(clientLinks.clientId, clientId), eq(clientLinks.kind, "session")));
}

/** Who this is, by phone or email and password. A family may share a phone, so each match is tried. */
export async function signInClient(tx: Database, input: { who: string; password: string }, at: string | null = null): Promise<{ clientId: string; branchId: string } | null> {
  const phone = normalisePhone(input.who);
  const email = input.who.trim().toLowerCase();
  const rows = await tx
    .select({ clientId: clientAccounts.clientId, branchId: clients.branchId, hash: clientAccounts.passwordHash, failed: clientAccounts.failedCount, lockedUntil: clientAccounts.lockedUntil })
    .from(clientAccounts)
    .innerJoin(clients, eq(clients.id, clientAccounts.clientId))
    .where(and(isNull(clientAccounts.disabledAt), isNull(clients.archivedAt), at ? listedAt(clients, at) : undefined, or(phone ? eq(clients.phone, phone) : undefined, eq(sql`lower(${clients.email})`, email))))
    .limit(6);
  const open = rows.filter((r) => !r.lockedUntil || r.lockedUntil < new Date());
  if (open.length === 0) {
    nobody ??= hashPassword("nobody has this one");
    await verifyPassword(await nobody, input.password);
    return null;
  }
  for (const row of open) {
    if (!(await verifyPassword(row.hash, input.password))) continue;
    await tx.update(clientAccounts).set({ failedCount: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(clientAccounts.clientId, row.clientId));
    return { clientId: row.clientId, branchId: row.branchId };
  }
  for (const row of open) {
    const locked = row.failed + 1 >= LOCK_AFTER;
    await tx
      .update(clientAccounts)
      .set({ failedCount: locked ? 0 : sql`${clientAccounts.failedCount} + 1`, lockedUntil: locked ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null })
      .where(eq(clientAccounts.clientId, row.clientId));
  }
  return null;
}

export const startClientSession = (tx: Database, clientId: string) => createLink(tx, { kind: "session", clientId });
export async function clientOfSession(tx: Database, token: string | undefined): Promise<string | null> {
  if (!token) return null;
  const link = await readLink(tx, token, "session").catch((error) => {
    if (error instanceof ClinicError) return null;
    throw error;
  });
  if (!link) return null;
  const [client] = await tx.select({ id: clients.id }).from(clients).where(and(eq(clients.id, link.clientId), isNull(clients.archivedAt)));
  return client?.id ?? null;
}
export async function endClientSession(tx: Database, token: string) {
  await tx.update(clientLinks).set({ expiresAt: new Date() }).where(and(eq(clientLinks.tokenHash, linkHash(token)), eq(clientLinks.kind, "session")));
}

/**
 * Sends the link that makes an account or a new password, to an address the
 * clinic already has. What the page answers is the same whether anyone was
 * found, so it cannot be used to ask who the clinic's clients are.
 */
export async function sendAccountLink(tx: Database, typed: string, at: string | null = null) {
  if (!looksLikeEmail(typed)) return;
  const rows = await tx
    .select({ id: clients.id, firstName: clients.firstName, email: clients.email, branchId: clients.branchId })
    .from(clients)
    .where(and(eq(sql`lower(${clients.email})`, typed.trim().toLowerCase()), isNull(clients.archivedAt), at ? listedAt(clients, at) : undefined))
    .limit(5);
  for (const client of rows) {
    const recent = await tx.$count(messages, and(eq(messages.clientId, client.id), eq(messages.kind, "account"), gt(messages.createdAt, new Date(Date.now() - 3_600_000))));
    if (recent >= 3) continue;
    // Somebody known to two separate clinics has a profile, and so an account, at each.
    const from = await mailSetupOf(tx, client.branchId);
    if (!from.configured || !from.site || !(await loadOptions(tx, client.branchId)).site.accounts) continue;
    const words = wordsFor(translator(from.locale), "account", { subject: null, body: null });
    const blanks = { client: client.firstName, clinic: from.clinic, phone: from.phone ?? "", link: "{link:account}" };
    await enqueue(tx, { kind: "account", channel: "email", recipient: client.email!, clientId: client.id, branchId: client.branchId, subject: fill(words.subject, { ...blanks, link: "" }), body: fill(words.body, blanks) });
  }
}

/* ------------------------------------------------------------------ kiosk */

/** Today's visits under a phone number, as somebody standing at the desk may see them. */
export async function visitsToday(tx: Database, branchId: string, phone: string, from: Date, to: Date) {
  return tx
    .select({ id: tickets.id, firstName: clients.firstName, startsAt: tickets.startsAt, status: tickets.status, services: sql<string>`(select string_agg(l.name, ', ' order by l.sort_order) from clinic.ticket_lines l where l.ticket_id = "clinic"."tickets"."id" and l.kind = 'service')` })
    .from(tickets)
    .innerJoin(clients, eq(clients.id, tickets.clientId))
    .where(and(eq(clients.phone, phone), eq(tickets.branchId, branchId), inArray(tickets.status, ["scheduled", "checked_in"]), gt(tickets.startsAt, from), lt(tickets.startsAt, to)))
    .orderBy(asc(tickets.startsAt));
}

export async function arrive(tx: Database, branchId: string, ticketId: string, phone: string) {
  // The number again: an id alone must not check in somebody else.
  const [row] = await tx.select({ id: tickets.id }).from(tickets).innerJoin(clients, eq(clients.id, tickets.clientId)).where(and(eq(tickets.id, ticketId), eq(tickets.branchId, branchId), eq(clients.phone, phone)));
  if (!row) throw new ClinicError("ticket_not_found");
  await checkIn(tx, ticketId, null, true);
}
