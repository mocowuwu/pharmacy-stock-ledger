import { and, asc, eq, exists, gt, gte, inArray, isNotNull, isNull, lt, lte, notExists, or, sql } from "drizzle-orm";
import { createTranslator } from "next-intl";
import type { Database } from "@/db/client";
import { branches, clients, clinicEmployees, formResponses, messages, reviews, ticketLines, tickets } from "@/db/schema";
import en from "@/i18n/messages/en.json";
import id from "@/i18n/messages/id.json";
import { addDay, clockIn, instantAt, localDay } from "@/lib/attendance/schedule";
import { pharmacyTimezone } from "@/lib/format/date";
import { activeForms } from "./catalogue";
import type { MessageChannel, VisitMessage } from "./enums";
import { formsNeeded } from "./forms";
import { looksLikeEmail, mailSetup, type MailSetup } from "./mail";
import { loadOptions, type ClinicOptions } from "./options";
import { BLANK_SELF, fill, type Blank } from "./words";

/**
 * What the clinic tells its clients, written down before any of it is sent.
 *
 * Every message is a row first. An email waits for the sender in `outbox.ts`;
 * a WhatsApp message waits for a person, because the clinic has no way to send
 * one by itself. A link in a waiting message is a placeholder, made real only
 * as it goes out.
 */

export type Translate = (key: string, values?: Record<string, string | number>) => string;
/** The catalogue outside a request, where the daily job runs. */
export function translator(locale: "id" | "en"): Translate {
  return createTranslator({ locale, messages: (locale === "en" ? en : id) as Record<string, unknown> }) as unknown as Translate;
}

/** The owner's words, or the catalogue's where they left them alone. */
export function wordsFor(t: Translate, kind: string, own: { subject: string | null; body: string | null }) {
  return { subject: own.subject ?? t(`clinic.message.default.${kind}.subject`, BLANK_SELF), body: own.body ?? t(`clinic.message.default.${kind}.body`, BLANK_SELF) };
}

/** Now, or the next time messages may go out. */
export function nextDue(window: { from: number; to: number }, now = new Date()): Date {
  const zone = pharmacyTimezone();
  const day = localDay(now, zone);
  const opens = instantAt(day, window.from, zone);
  if (window.to <= window.from || now < opens) return window.to <= window.from ? now : opens;
  return now < instantAt(day, window.to, zone) ? now : instantAt(addDay(day, 1), window.from, zone);
}

type Contact = { remindBy: "whatsapp" | "email" | "none"; phone: string | null; email: string | null };
/** The way they asked for if it is on and possible, else the other. `none` is respected. */
export function wayTo(client: Contact, on: { email: boolean; whatsapp: boolean }, mailReady: boolean): { channel: MessageChannel; recipient: string } | null {
  if (client.remindBy === "none") return null;
  const ways = {
    email: on.email && mailReady && looksLikeEmail(client.email) ? { channel: "email" as const, recipient: client.email.trim() } : null,
    whatsapp: on.whatsapp && client.phone ? { channel: "whatsapp" as const, recipient: client.phone } : null,
  };
  return client.remindBy === "email" ? (ways.email ?? ways.whatsapp) : (ways.whatsapp ?? ways.email);
}

type NewMessage = typeof messages.$inferInsert;
/** One row, or nothing when this very message was already written. */
export async function enqueue(tx: Database, row: NewMessage): Promise<string | null> {
  const [saved] = await tx.insert(messages).values(row).onConflictDoNothing({ target: messages.dedupeKey }).returning({ id: messages.id });
  return saved?.id ?? null;
}

async function readVisit(tx: Database, ticketId: string) {
  const [row] = await tx
    .select({ ticket: tickets, client: clients })
    .from(tickets)
    .leftJoin(clients, eq(clients.id, tickets.clientId))
    .where(eq(tickets.id, ticketId));
  if (!row) return null;
  const lines = await tx
    .select({ name: ticketLines.name, serviceId: ticketLines.serviceId, employeeId: ticketLines.employeeId, employee: clinicEmployees.displayName, email: clinicEmployees.email, notify: clinicEmployees.notifyEmail })
    .from(ticketLines)
    .leftJoin(clinicEmployees, eq(clinicEmployees.userId, ticketLines.employeeId))
    .where(and(eq(ticketLines.ticketId, ticketId), eq(ticketLines.kind, "service")))
    .orderBy(asc(ticketLines.sortOrder));
  const people = [...new Map(lines.filter((l) => l.employeeId).map((l) => [l.employeeId!, { id: l.employeeId!, name: l.employee!, email: l.email, notify: l.notify }])).values()];
  return { ...row, lines, people };
}
type Visit = NonNullable<Awaited<ReturnType<typeof readVisit>>>;

export function dayWords(at: Date, locale: "id" | "en"): string {
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: pharmacyTimezone() }).format(at);
}

function visitBlanks(visit: Visit, setup: MailSetup, link: string): Partial<Record<Blank, string>> {
  return {
    client: visit.client?.firstName ?? "", clinic: setup.clinic, place: visit.ticket.address ? "" : setup.place, phone: setup.phone ?? "", points: "",
    employee: visit.people.map((p) => p.name).join(", "), services: visit.lines.map((l) => l.name).join(", "),
    date: visit.ticket.startsAt ? dayWords(visit.ticket.startsAt, setup.locale) : "",
    time: visit.ticket.startsAt ? clockIn(visit.ticket.startsAt, pharmacyTimezone()) : "",
    meeting: visit.ticket.meetingUrl ?? "", link: setup.site ? link : "",
  };
}

/** What a client would want to hear had changed: when, what, with whom and where. Notes are not among them. */
export async function visitShape(tx: Database, ticketId: string): Promise<string | null> {
  const visit = await readVisit(tx, ticketId);
  if (!visit) return null;
  const { startsAt, meetingUrl, address, branchId } = visit.ticket;
  return JSON.stringify([startsAt?.toISOString(), meetingUrl, address, branchId, visit.lines.map((l) => [l.name, l.employeeId])]);
}

/** A visit that moved or went: what was about to be said of it no longer holds. */
export async function dropWaiting(tx: Database, ticketId: string, kinds: string[]) {
  await tx.update(messages).set({ status: "skipped", error: "superseded" })
    .where(and(eq(messages.ticketId, ticketId), eq(messages.status, "queued"), inArray(messages.kind, kinds)));
}

/** Tells the client, and staff who asked to be told, that something happened to a visit. */
export async function queueVisit(tx: Database, kind: Exclude<VisitMessage, "reminder">, ticketId: string, actorId: string | null) {
  if (kind !== "scheduled" && kind !== "accepted") await dropWaiting(tx, ticketId, ["reminder", "scheduled", "changed", "accepted"]);
  const visit = await readVisit(tx, ticketId);
  if (!visit?.ticket.startsAt || visit.ticket.startsAt <= new Date()) return;
  const options = await loadOptions(tx, visit.ticket.branchId);
  const rule = options.messages[kind];
  const setup = await mailSetup(tx, visit.ticket.branchId);
  const t = translator(setup.locale);
  const blanks = visitBlanks(visit, setup, "{link:visit}");
  const way = visit.client && wayTo(visit.client, rule, setup.configured);
  if (way) {
    const words = wordsFor(t, kind, rule);
    await enqueue(tx, {
      kind, ...way, clientId: visit.client!.id, ticketId, createdBy: actorId, dueAt: nextDue(options.messages),
      subject: fill(words.subject, { ...blanks, link: "" }), body: fill(words.body, blanks),
    });
  }
  if (rule.staff && setup.configured) await tellStaff(tx, `staff_${kind}`, visit, setup, t, actorId);
  if (kind === "scheduled" || kind === "accepted") await queueForms(tx, visit, options, setup, t, actorId);
}

async function tellStaff(tx: Database, kind: string, visit: Visit, setup: MailSetup, t: Translate, actorId: string | null) {
  const blanks = { ...visitBlanks(visit, setup, ""), client: [visit.client?.firstName, visit.client?.lastName].filter(Boolean).join(" ") || t("clinic.book.walkIn") };
  const words = wordsFor(t, kind, { subject: null, body: null });
  for (const person of visit.people) {
    // Whoever did it knows.
    if (!person.notify || person.id === actorId || !looksLikeEmail(person.email)) continue;
    await enqueue(tx, {
      kind, channel: "email", recipient: person.email.trim(), employeeId: person.id, ticketId: visit.ticket.id, createdBy: actorId,
      subject: fill(words.subject, blanks), body: fill(words.body, blanks),
    });
  }
}

/** Forms this visit needs that send themselves. One that is already filled in is not asked for again. */
async function queueForms(tx: Database, visit: Visit, options: ClinicOptions, setup: MailSetup, t: Translate, actorId: string | null) {
  if (!visit.client || !setup.site) return;
  const rules = (await activeForms(tx, visit.ticket.branchId)).filter((f) => f.autoSend);
  const way = rules.length ? wayTo(visit.client, options.messages.form, setup.configured) : null;
  if (!way) return;
  const answers = await tx
    .select({ formId: formResponses.formId, ticketId: formResponses.ticketId, createdAt: formResponses.createdAt })
    .from(formResponses)
    .where(eq(formResponses.clientId, visit.client.id));
  const needed = formsNeeded(rules, answers, { ticketId: visit.ticket.id, serviceIds: visit.lines.map((l) => l.serviceId).filter((x) => x != null), on: visit.ticket.startsAt! });
  for (const form of needed.filter((n) => !n.done)) {
    const words = wordsFor(t, "form", options.messages.form);
    const blanks = visitBlanks(visit, setup, `{link:form:${form.formId}}`);
    await enqueue(tx, {
      kind: "form", ...way, clientId: visit.client.id, ticketId: visit.ticket.id, createdBy: actorId, dueAt: nextDue(options.messages),
      dedupeKey: `form:${visit.ticket.id}:${form.formId}`, subject: fill(words.subject, { ...blanks, link: "" }), body: fill(words.body, blanks),
    });
  }
}

/** A booking that waits for approval, told to whoever should look at it. */
export async function queueRequest(tx: Database, ticketId: string) {
  const visit = await readVisit(tx, ticketId);
  if (!visit) return;
  const { site } = await loadOptions(tx, visit.ticket.branchId);
  const setup = await mailSetup(tx, visit.ticket.branchId);
  if (!setup.configured) return;
  const to = new Map<string, string | null>(site.notifyTo.map((address) => [address, null]));
  if (site.notifyEmployee) for (const p of visit.people) if (looksLikeEmail(p.email)) to.set(p.email.trim().toLowerCase(), p.id);
  if (to.size === 0) return;
  const t = translator(setup.locale);
  const kind = visit.ticket.status === "requested" ? "staff_request" : "staff_scheduled";
  const words = wordsFor(t, kind, { subject: null, body: null });
  const open = site.approveByEmail && kind === "staff_request" && site.staffAddress ? `${site.staffAddress}/clinic/requests?ticket=${ticketId}` : "";
  const blanks = { ...visitBlanks(visit, setup, ""), client: [visit.client?.firstName, visit.client?.lastName].filter(Boolean).join(" "), link: open };
  for (const [recipient, employeeId] of to)
    await enqueue(tx, { kind, channel: "email", recipient, employeeId, ticketId, subject: fill(words.subject, { ...blanks, link: "" }), body: fill(words.body, blanks) });
}

/**
 * Reminders that have come due. Safe to run as often as anybody likes: the key
 * names the visit, its day and which reminder, so a moved visit is reminded of
 * its new day and an unmoved one only once. A clinic that was switched off
 * when a reminder fell due sends it late, and only the nearest one.
 */
export async function queueReminders(tx: Database, now = new Date()) {
  const ahead = and(eq(tickets.status, "scheduled"), gt(tickets.startsAt, now));
  const rulesAt = new Map<string, ClinicOptions["messages"]>();
  for (const { at } of await tx.selectDistinct({ at: tickets.branchId }).from(tickets).where(ahead)) {
    const { messages: rules } = await loadOptions(tx, at);
    if (rules.reminder.email || rules.reminder.whatsapp) rulesAt.set(at, rules);
  }
  if (rulesAt.size === 0) return 0;
  const zone = pharmacyTimezone();
  const furthest = Math.max(...[...rulesAt.values()].flatMap((r) => r.reminderDays));
  const rows = await tx
    .select({ id: tickets.id, branchId: tickets.branchId, startsAt: tickets.startsAt, createdAt: tickets.createdAt, client: { remindBy: clients.remindBy, phone: clients.phone, email: clients.email } })
    .from(tickets)
    .innerJoin(clients, eq(clients.id, tickets.clientId))
    .where(and(ahead, inArray(tickets.branchId, [...rulesAt.keys()]), lt(tickets.startsAt, instantAt(addDay(localDay(now, zone), furthest + 1), 0, zone))));
  if (rows.length === 0) return 0;
  const setups = new Map<string, MailSetup>();
  let made = 0;
  for (const row of rows) {
    if (!setups.has(row.branchId)) setups.set(row.branchId, await mailSetup(tx, row.branchId));
    const [setup, rules] = [setups.get(row.branchId)!, rulesAt.get(row.branchId)!];
    const words = wordsFor(translator(setup.locale), "reminder", rules.reminder);
    const day = localDay(row.startsAt!, zone);
    const due = [...rules.reminderDays].sort((a, b) => a - b).find((d) => now >= instantAt(addDay(day, -d), rules.from, zone));
    // Booked after its reminder would have gone: they have only just been told.
    if (due == null || row.createdAt >= instantAt(addDay(day, -due), rules.from, zone)) continue;
    const way = wayTo(row.client, rules.reminder, setup.configured);
    if (!way) continue;
    const dedupeKey = `reminder:${row.id}:${row.startsAt!.toISOString()}:${due}`;
    if (await tx.$count(messages, eq(messages.dedupeKey, dedupeKey))) continue;
    const visit = (await readVisit(tx, row.id))!;
    const blanks = visitBlanks(visit, setup, "{link:visit}");
    if (await enqueue(tx, { kind: "reminder", ...way, clientId: visit.client!.id, ticketId: row.id, dedupeKey, dueAt: nextDue(rules, now), subject: fill(words.subject, { ...blanks, link: "" }), body: fill(words.body, blanks) })) made += 1;
  }
  return made;
}

/** Asks for a review some days after a visit, never the same person too often. Each clinic by its own rule. */
export async function queueReviews(tx: Database, now = new Date()) {
  const asked = new Set<string>();
  for (const { id } of await tx.select({ id: branches.id }).from(branches).orderBy(asc(branches.sortOrder), asc(branches.id))) await reviewsAt(tx, id, asked, now);
  return asked.size;
}

async function reviewsAt(tx: Database, branchId: string, asked: Set<string>, now: Date) {
  const { reviews: rule, messages: window } = await loadOptions(tx, branchId);
  // Without a page to open there is nowhere to write one.
  if (!rule.enabled || !(await mailSetup(tx, branchId)).site) return;
  const at = sql<Date>`coalesce(${tickets.startsAt}, ${tickets.closedAt})`;
  const until = new Date(now.getTime() - rule.afterDays * 86_400_000);
  const rows = await tx
    .select({ id: tickets.id, client: clients })
    .from(tickets)
    .innerJoin(clients, eq(clients.id, tickets.clientId))
    .where(
      and(
        eq(tickets.status, "closed"), eq(tickets.branchId, branchId), isNull(clients.archivedAt), isNull(clients.mergedInto), isNull(clients.unsubscribedAt),
        sql`${at} <= ${until.toISOString()}::timestamptz`, sql`${at} > ${new Date(until.getTime() - 7 * 86_400_000).toISOString()}::timestamptz`,
        exists(tx.select({ one: sql`1` }).from(ticketLines).where(and(eq(ticketLines.ticketId, tickets.id), eq(ticketLines.kind, "service")))),
        notExists(tx.select({ one: sql`1` }).from(reviews).where(eq(reviews.ticketId, tickets.id))),
        notExists(tx.select({ one: sql`1` }).from(messages).where(and(eq(messages.clientId, clients.id), eq(messages.kind, "review"), gte(messages.createdAt, new Date(now.getTime() - rule.everyDays * 86_400_000))))),
      ),
    )
    .orderBy(sql`${at} desc`)
    .limit(200);
  for (const row of rows) {
    if (asked.has(row.client.id)) continue;
    if (await queueReview(tx, row.id, null, { dueAt: nextDue(window, now) })) asked.add(row.client.id);
  }
}

/** The request for one visit; staff can send it again by hand. */
export async function queueReview(tx: Database, ticketId: string, actorId: string | null, over: { dueAt?: Date; channel?: MessageChannel } = {}) {
  const visit = await readVisit(tx, ticketId);
  if (!visit?.client) return null;
  const { reviews: rule } = await loadOptions(tx, visit.ticket.branchId);
  const setup = await mailSetup(tx, visit.ticket.branchId);
  if (!setup.site) return null;
  const way = wayTo(visit.client, over.channel ? { email: over.channel === "email", whatsapp: over.channel === "whatsapp" } : rule, setup.configured);
  if (!way) return null;
  const words = wordsFor(translator(setup.locale), "review", rule);
  const blanks = visitBlanks(visit, setup, "{link:review}");
  return enqueue(tx, {
    kind: "review", ...way, clientId: visit.client.id, ticketId, createdBy: actorId, dueAt: over.dueAt,
    dedupeKey: actorId ? null : `review:${ticketId}`, subject: fill(words.subject, { ...blanks, link: "" }), body: fill(words.body, blanks),
  });
}

/** Waiting messages about something that is over, or was called off. */
export async function skipStale(tx: Database, now = new Date()) {
  const over = tx.select({ id: tickets.id }).from(tickets).where(or(lte(tickets.startsAt, now), inArray(tickets.status, ["cancelled", "no_show", "rejected", "voided"])));
  await tx.update(messages).set({ status: "skipped", error: "too_late" })
    .where(and(eq(messages.status, "queued"), inArray(messages.kind, ["reminder", "scheduled", "changed", "accepted", "form"]), isNotNull(messages.ticketId), inArray(messages.ticketId, over)));
}
