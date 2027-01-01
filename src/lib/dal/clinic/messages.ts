import "server-only";

import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { campaigns, clients, clinicEmployees, clinicImages, forms, messages, reviews, serviceCategories, services, tickets, users, type Audience } from "@/db/schema";
import { instantAt } from "@/lib/attendance/schedule";
import { clinicsSeparate, happenedAt, listedAt, staffListedAt } from "@/lib/branches/separate";
import { dayRange } from "@/lib/clinic/book";
import { cancelCampaign, launchCampaign, recipients, saveCampaign, type CampaignInput } from "@/lib/clinic/campaigns";
import type { MessageChannel } from "@/lib/clinic/enums";
import { ClinicError } from "@/lib/clinic/errors";
import { composeMail, deliver, looksLikeEmail, mailSetup, mailSetupOf } from "@/lib/clinic/mail";
import { enqueue, queueReview, translator, wordsFor } from "@/lib/clinic/messages";
import { loadOptions } from "@/lib/clinic/options";
import { openWhatsApp, retryMessage, sendEmail, skipMessage } from "@/lib/clinic/outbox";
import { picturesOf } from "@/lib/clinic/pictures";
import { normalisePhone } from "@/lib/clinic/phone";
import { fill } from "@/lib/clinic/words";
import { pharmacyTimezone } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { assertKnown, isMine, known } from "../branches";
import { readTicket } from "./book";
import type { Database } from "@/db/client";
import type { ActiveSession } from "@/lib/auth/session";
import { assertMine, clinicRead, clinicWrite, sendSoon } from "./write";

const clientName = sql<string | null>`trim(${clients.firstName} || ' ' || ${clients.lastName})`;
/**
 * A message about a visit belongs to the clinic of that visit. One about nothing
 * in particular belongs to all of them, or, while they are kept separate, to the
 * clinic that wrote it -- and where that was not kept, to whoever knows the client.
 */
const ofClinic = (session: ActiveSession) =>
  or(
    eq(tickets.branchId, session.branch.id),
    and(isNull(tickets.id), happenedAt(sql`coalesce(${messages.branchId}, ${session.branch.id}::uuid)`, session.branch.id), or(isNotNull(messages.branchId), isNull(messages.clientId), listedAt(clients, session.branch.id))),
  );
async function assertMessage(tx: Database, session: ActiveSession, id: string) {
  const [row] = await tx.select({ ticketId: messages.ticketId, clientId: messages.clientId, branchId: messages.branchId }).from(messages).where(eq(messages.id, id));
  if (row?.ticketId) await assertMine(tx, session, tickets, row.ticketId, "message_gone");
  else if (row && (await clinicsSeparate(tx))) {
    if (row.branchId && !isMine(session, row.branchId)) throw new ClinicError("message_gone");
    await assertKnown(tx, session, clients, [row.clientId], "message_gone");
  }
}

/** What the clinic can send at all, so a screen never offers what cannot work. */
export async function sendingState() {
  const { db, session } = await clinicRead("clinic.view");
  const at = session.branch.id;
  const [setup, { site }] = [await mailSetupOf(db, at), await loadOptions(db, at)];
  return { mail: setup.configured, links: setup.site != null, address: setup.address != null, accounts: setup.site != null && site.accounts };
}

export type MessageView = "waiting" | "sent" | "problems";
export async function listMessages(view: MessageView, limit = 200) {
  const { db, session } = await clinicRead("clinic.book");
  const where = {
    waiting: eq(messages.status, "queued"),
    sent: eq(messages.status, "sent"),
    problems: inArray(messages.status, ["failed", "skipped"]),
  }[view];
  return db
    .select({
      id: messages.id, kind: messages.kind, channel: messages.channel, recipient: messages.recipient, subject: messages.subject, body: messages.body,
      status: messages.status, error: messages.error, dueAt: messages.dueAt, sentAt: messages.sentAt, createdAt: messages.createdAt,
      clientId: messages.clientId, client: clientName, employee: clinicEmployees.displayName, ticketId: messages.ticketId, startsAt: tickets.startsAt, by: users.fullName,
    })
    .from(messages)
    .leftJoin(clients, eq(clients.id, messages.clientId))
    .leftJoin(clinicEmployees, eq(clinicEmployees.userId, messages.employeeId))
    .leftJoin(tickets, eq(tickets.id, messages.ticketId))
    .leftJoin(users, eq(users.id, messages.sentBy))
    .where(and(where, ofClinic(session)))
    .orderBy(view === "waiting" ? asc(messages.dueAt) : desc(sql`coalesce(${messages.sentAt}, ${messages.createdAt})`))
    .limit(limit);
}
export type MessageRow = Awaited<ReturnType<typeof listMessages>>[number];

/** WhatsApp messages due now: the ones that need a person. */
export async function countToSend() {
  const { db, session } = await clinicRead("clinic.book");
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(messages)
    .leftJoin(clients, eq(clients.id, messages.clientId))
    .leftJoin(tickets, eq(tickets.id, messages.ticketId))
    .where(and(eq(messages.status, "queued"), eq(messages.channel, "whatsapp"), sql`${messages.dueAt} <= now()`, ofClinic(session)));
  return row.n;
}

export async function clientMessages(clientId: string) {
  const { db, session } = await clinicRead("clinic.clients");
  await assertKnown(db, session, clients, [clientId]);
  return db
    .select({ id: messages.id, kind: messages.kind, channel: messages.channel, subject: messages.subject, body: messages.body, status: messages.status, sentAt: messages.sentAt, createdAt: messages.createdAt })
    .from(messages)
    .where(eq(messages.clientId, clientId))
    .orderBy(desc(messages.createdAt))
    .limit(30);
}

export async function sendByHand(id: string) {
  return clinicWrite("clinic.book", async (tx, session) => { await assertMessage(tx, session, id); return openWhatsApp(tx, id, session.user.id); }, () => ({ action: "message_sent", entityType: "messages", entityId: id }));
}
export async function dropMessage(id: string) {
  return clinicWrite("clinic.book", async (tx, session) => { await assertMessage(tx, session, id); return skipMessage(tx, id); }, () => ({ action: "message_skipped", entityType: "messages", entityId: id }));
}
export async function tryAgain(id: string) {
  await clinicWrite("clinic.book", async (tx, session) => { await assertMessage(tx, session, id); return retryMessage(tx, id); }, () => ({ action: "message_retried", entityType: "messages", entityId: id }));
  sendSoon();
}

/** Writes one message, then sends it while the person waits. WhatsApp comes back as a chat to open. */
async function writeAndSend(row: { kind: string; channel: MessageChannel; recipient: string; clientId: string | null; ticketId?: string | null; subject: string; body: string }, permission: "clinic.book" | "clinic.checkout" | "clinic.clients" | "clinic.marketing") {
  const id = await clinicWrite(
    permission,
    async (tx, session) => (await enqueue(tx, { ...row, branchId: row.ticketId ? null : session.branch.id, createdBy: session.user.id }))!,
    (saved) => ({ action: "message_written", entityType: "messages", entityId: saved, after: { kind: row.kind, channel: row.channel } }),
  );
  return sendNow(id, row.channel, permission);
}
async function sendNow(id: string, channel: MessageChannel, permission: "clinic.book" | "clinic.checkout" | "clinic.clients" | "clinic.marketing") {
  if (channel === "whatsapp")
    return { url: await clinicWrite(permission, (tx, session) => openWhatsApp(tx, id, session.user.id), () => ({ action: "message_sent", entityType: "messages", entityId: id })) };
  const { db, session } = await clinicRead(permission);
  const result = await sendEmail(db, id, await mailSetup(db), session.user.id);
  if (result !== "sent") throw new ClinicError(result === "demo" ? "mail_demo" : result === "off" ? "mail_off" : "mail_failed");
  return { url: null };
}

/** A one-off number or address, or the client's own. The profile does not change. */
function recipientFor(channel: MessageChannel, to: string | null | undefined, client: { phone: string | null; email: string | null }) {
  const value = to?.trim() || (channel === "email" ? client.email : client.phone);
  const good = channel === "email" ? (looksLikeEmail(value) ? value.trim() : null) : value ? normalisePhone(value) : null;
  if (!good) throw new ClinicError(channel === "email" ? "no_email" : "invalid_phone");
  return good;
}

export async function sendFormLink(input: { formId: string; clientId: string; ticketId?: string | null; channel: MessageChannel; to?: string | null }) {
  const { db, session } = await clinicRead("clinic.clients");
  if (input.ticketId) await assertMine(db, session, tickets, input.ticketId, "ticket_not_found");
  const [setup, options] = [await mailSetup(db, session.branch.id), await loadOptions(db, session.branch.id)];
  if (!setup.site) throw new ClinicError("site_missing");
  const [client] = await db.select().from(clients).where(and(eq(clients.id, input.clientId), known(session, clients)));
  const [form] = await db.select().from(forms).where(and(eq(forms.id, input.formId), isNull(forms.archivedAt), known(session, forms)));
  if (!client || !form) throw new ClinicError("not_found");
  const words = wordsFor(translator(setup.locale), "form", options.messages.form);
  // Sent from the profile there is no visit to speak of, so the lines about one go.
  const blanks = { client: client.firstName, clinic: setup.clinic, place: "", phone: setup.phone ?? "", employee: "", services: "", date: "", time: "", meeting: "", points: "", link: `{link:form:${form.id}}` };
  return writeAndSend({ kind: "form", channel: input.channel, recipient: recipientFor(input.channel, input.to, client), clientId: client.id, ticketId: input.ticketId, subject: fill(words.subject, { ...blanks, link: "" }), body: fill(words.body, blanks) }, "clinic.clients");
}

export async function askForReview(input: { ticketId: string; channel: MessageChannel }) {
  const id = await clinicWrite(
    "clinic.marketing",
    async (tx, session) => {
      await assertMine(tx, session, tickets, input.ticketId, "ticket_not_found");
      const [visit] = await tx.select({ at: tickets.branchId }).from(tickets).where(eq(tickets.id, input.ticketId));
      if (!(await mailSetup(tx, visit.at)).site) throw new ClinicError("site_missing");
      const made = await queueReview(tx, input.ticketId, session.user.id, { channel: input.channel });
      if (!made) throw new ClinicError(input.channel === "email" ? "no_email" : "invalid_phone");
      return made;
    },
    (made) => ({ action: "message_written", entityType: "messages", entityId: made, after: { kind: "review", channel: input.channel } }),
  );
  return sendNow(id, input.channel, "clinic.marketing");
}

/** An invitation to make their own account on the booking page. */
export async function inviteClient(input: { clientId: string; channel: MessageChannel }) {
  const { db, session } = await clinicRead("clinic.clients");
  const [setup, options] = [await mailSetupOf(db, session.branch.id), await loadOptions(db, session.branch.id)];
  if (!setup.site) throw new ClinicError("site_missing");
  if (!options.site.accounts) throw new ClinicError("accounts_off");
  const [client] = await db.select().from(clients).where(and(eq(clients.id, input.clientId), isNull(clients.archivedAt), known(session, clients)));
  if (!client) throw new ClinicError("not_found");
  const words = wordsFor(translator(setup.locale), "invite", { subject: null, body: null });
  const blanks = { client: client.firstName, clinic: setup.clinic, phone: setup.phone ?? "", link: "{link:account}" };
  return writeAndSend({ kind: "invite", channel: input.channel, recipient: recipientFor(input.channel, null, client), clientId: client.id, subject: fill(words.subject, { ...blanks, link: "" }), body: fill(words.body, blanks) }, "clinic.clients");
}

/** The receipt as a message. Its amounts are the ones the ticket closed at. */
export async function sendReceipt(input: { ticketId: string; channel: MessageChannel; to?: string | null }) {
  const { db } = await clinicRead("clinic.checkout");
  const ticket = await readTicket(input.ticketId);
  const setup = await mailSetup(db, ticket.branchId);
  if (ticket.status !== "closed") throw new ClinicError("ticket_not_closed");
  const t = translator(setup.locale);
  const row = (label: string, amount: number) => `${label}: ${formatMoney(amount)}`;
  const body = [
    `# ${t("clinic.receipt.title")} ${ticket.number}`,
    // Before discounts: the row below takes all of them off at once.
    ticket.lines.map((l) => `- ${l.qty > 1 ? `${l.qty}× ` : ""}${l.kind === "credit" ? t("clinic.line.credit") : l.name.replace(/[[\]*]/gu, "")}: ${l.covered ? t("clinic.ticket.prepaid") : formatMoney(l.qty * l.unitPrice)}`).join("\n"),
    [
      ticket.totals.discount > 0 ? row(t("clinic.receipt.discount"), ticket.totals.discount) : null,
      ticket.totals.tax + ticket.totals.extraTax > 0 ? row(t("clinic.receipt.tax"), ticket.totals.tax + ticket.totals.extraTax) : null,
      `**${row(t("common.total"), ticket.totals.total)}**`,
      ...ticket.payments.map((p) => row(p.tenderName ?? t(`clinic.tender.${p.tender}`), p.amount)),
    ].filter(Boolean).join("\n"),
    (await loadOptions(db, ticket.branchId)).receipt.note ?? t("clinic.receipt.thanks"),
  ].join("\n\n");
  return writeAndSend({ kind: "receipt", channel: input.channel, recipient: recipientFor(input.channel, input.to, { phone: ticket.client?.phone ?? null, email: ticket.client?.email ?? null }), clientId: ticket.client?.id ?? null, ticketId: ticket.id, subject: t("clinic.receipt.subject", { number: ticket.number, clinic: setup.clinic }), body }, "clinic.checkout");
}

/* --------------------------------------------------------------- campaigns */

export async function listCampaigns() {
  const { db, session } = await clinicRead("clinic.marketing");
  return db
    .select({
      id: campaigns.id, name: campaigns.name, kind: campaigns.kind, channel: campaigns.channel, status: campaigns.status, sendAt: campaigns.sendAt, days: campaigns.days, createdAt: campaigns.createdAt, by: users.fullName,
      sent: sql<number>`(select count(*) from clinic.messages m where m.campaign_id = "clinic"."campaigns"."id" and m.status = 'sent')::int`,
      waiting: sql<number>`(select count(*) from clinic.messages m where m.campaign_id = "clinic"."campaigns"."id" and m.status = 'queued')::int`,
      failed: sql<number>`(select count(*) from clinic.messages m where m.campaign_id = "clinic"."campaigns"."id" and m.status = 'failed')::int`,
    })
    .from(campaigns)
    .innerJoin(users, eq(users.id, campaigns.createdBy))
    .where(listedAt(campaigns, session.branch.id))
    .orderBy(desc(campaigns.createdAt))
    .limit(200);
}

export async function readCampaign(id: string) {
  const { db, session } = await clinicRead("clinic.marketing");
  const [row] = await db.select().from(campaigns).where(and(eq(campaigns.id, id), known(session, campaigns)));
  if (!row) throw new ClinicError("not_found");
  return row;
}

/** Who one campaign wrote to, and what became of each. */
export async function campaignMessages(id: string) {
  const { db, session } = await clinicRead("clinic.marketing");
  await assertKnown(db, session, campaigns, [id]);
  return db
    .select({ id: messages.id, clientId: messages.clientId, client: clientName, recipient: messages.recipient, status: messages.status, error: messages.error, sentAt: messages.sentAt })
    .from(messages)
    .leftJoin(clients, eq(clients.id, messages.clientId))
    .where(eq(messages.campaignId, id))
    .orderBy(desc(messages.createdAt))
    .limit(500);
}

/** What the campaign editor offers: categories in use, services, pictures. Of the campaign's own clinic, or the one that is open for a new one. */
export async function campaignChoices(campaignId?: string | null) {
  const { db, session } = await clinicRead("clinic.marketing");
  const at = await campaignHome(db, session, campaignId);
  const [categories, serviceRows, pictures, setup] = [
    await db.selectDistinct({ c: clients.category }).from(clients).where(and(isNotNull(clients.category), listedAt(clients, at))).orderBy(asc(clients.category)),
    await db.select({ id: services.id, name: services.name, category: serviceCategories.name }).from(services).innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId)).where(and(isNull(services.archivedAt), listedAt(services, at))).orderBy(asc(serviceCategories.sortOrder), asc(services.name)),
    await db.select({ id: clinicImages.id, caption: clinicImages.caption }).from(clinicImages).where(and(eq(clinicImages.kind, "gallery"), picturesOf(at))).orderBy(asc(clinicImages.sortOrder)),
    await mailSetupOf(db, at),
  ];
  return { categories: categories.map((r) => r.c!), services: serviceRows, pictures, mail: setup.configured, address: Boolean(setup.address?.trim()), site: setup.site, color: setup.color, brand: setup.clinic };
}

async function campaignHome(db: Database, session: ActiveSession, id: string | null | undefined): Promise<string> {
  if (!id) return session.branch.id;
  const [row] = await db.select({ at: campaigns.branchId }).from(campaigns).where(and(eq(campaigns.id, id), known(session, campaigns)));
  if (!row) throw new ClinicError("not_found");
  return row.at;
}

export async function previewAudience(audience: Audience, channel: MessageChannel, campaignId?: string | null) {
  const { db, session } = await clinicRead("clinic.marketing");
  const found = await recipients(db, audience, channel, await campaignHome(db, session, campaignId));
  const rows = found.map((r) => ({ id: r.id, name: r.name, reason: r.reason }));
  return { reached: rows.filter((r) => !r.reason).length, rows: rows.slice(0, 300), total: rows.length };
}

const campaignAudit = (action: string) => (row: { id: string; name: string }) => ({ action, entityType: "campaigns", entityId: row.id, after: { name: row.name } });
export async function writeCampaign(input: CampaignInput) {
  return clinicWrite("clinic.marketing", async (tx, session) => { await assertKnown(tx, session, campaigns, [input.id]); return saveCampaign(tx, input, session.user.id, session.branch.id); }, campaignAudit("campaign_saved"));
}
/** A chosen time is a time at the clinic, whatever clock the browser keeps. */
export async function startCampaign(input: { id: string; day?: string | null; minute?: number }) {
  if (input.day && !/^\d{4}-\d{2}-\d{2}$/u.test(input.day)) throw new ClinicError("invalid_date");
  await clinicRead("clinic.marketing");
  const at = input.day ? instantAt(input.day, Math.max(0, Math.min(1439, Math.trunc(input.minute ?? 540))), pharmacyTimezone()) : null;
  const row = await clinicWrite("clinic.marketing", async (tx, session) => { await assertKnown(tx, session, campaigns, [input.id]); return launchCampaign(tx, { id: input.id, sendAt: at }); }, campaignAudit("campaign_started"));
  sendSoon();
  return row;
}
export async function stopCampaign(id: string) {
  return clinicWrite("clinic.marketing", async (tx, session) => { await assertKnown(tx, session, campaigns, [id]); return cancelCampaign(tx, id); }, campaignAudit("campaign_cancelled"));
}

/** The email as it will arrive, sent to one address, with the blanks showing sample words. */
export async function testCampaign(input: { subject: string; body: string; to: string }) {
  const { db, session } = await clinicRead("clinic.marketing");
  const setup = await mailSetupOf(db, session.branch.id);
  if (!setup.configured) throw new ClinicError("mail_off");
  if (!looksLikeEmail(input.to)) throw new ClinicError("no_email");
  if (!input.body.trim()) throw new ClinicError("campaign_empty");
  const blanks = { client: session.user.fullName.split(" ")[0], clinic: setup.clinic, phone: setup.phone ?? "", points: "100", link: setup.page("/book") };
  const sent = await deliver(setup, await composeMail(db, setup, { to: input.to, subject: fill(input.subject, { ...blanks, link: "" }) || setup.clinic, text: fill(input.body, blanks), footer: [setup.clinic, setup.address].filter(Boolean).join(" · ") })).catch(() => "failed" as const);
  if (sent !== "sent") throw new ClinicError(sent === "demo" ? "mail_demo" : sent === "failed" ? "mail_failed" : "mail_off");
  await clinicWrite("clinic.marketing", async () => null, () => ({ action: "campaign_tested", entityType: "campaigns" }));
}

/* ----------------------------------------------------------------- reviews */

export type ReviewFilter = { from: string; to: string; stars?: number | null; employeeId?: string | null; categoryId?: string | null; source?: "link" | "staff" | null };
export async function listReviews(filter: ReviewFilter) {
  const { db, session } = await clinicRead("clinic.marketing");
  const on = (extra: ReturnType<typeof sql>) => sql`exists (select 1 from clinic.ticket_lines l left join clinic.services s on s.id = l.service_id where l.ticket_id = "clinic"."reviews"."ticket_id" and ${extra})`;
  const rows = await db
    .select({
      id: reviews.id, stars: reviews.stars, comment: reviews.comment, wentPublic: reviews.wentPublic, createdAt: reviews.createdAt, reply: reviews.reply, repliedAt: reviews.repliedAt, mayShow: reviews.mayShow, shown: sql<boolean>`${reviews.shownAt} is not null`,
      clientId: reviews.clientId, client: clientName, email: clients.email, staff: users.fullName, ticketId: reviews.ticketId, visit: tickets.startsAt,
      services: sql<string | null>`(select string_agg(l.name, ', ' order by l.sort_order) from clinic.ticket_lines l where l.ticket_id = "clinic"."reviews"."ticket_id" and l.kind = 'service')`,
      employees: sql<string | null>`(select string_agg(distinct e.display_name, ', ') from clinic.ticket_lines l join clinic.employees e on e.user_id = l.employee_id where l.ticket_id = "clinic"."reviews"."ticket_id")`,
    })
    .from(reviews)
    .innerJoin(clients, eq(clients.id, reviews.clientId))
    .leftJoin(tickets, eq(tickets.id, reviews.ticketId))
    .leftJoin(users, eq(users.id, reviews.createdBy))
    .where(
      and(
        or(eq(tickets.branchId, session.branch.id), and(isNull(tickets.id), listedAt(clients, session.branch.id))), gte(reviews.createdAt, dayRange(filter.from).from), lt(reviews.createdAt, dayRange(filter.to).to),
        filter.stars ? eq(reviews.stars, filter.stars) : undefined,
        filter.employeeId ? on(sql`l.employee_id = ${filter.employeeId}`) : undefined,
        filter.categoryId ? on(sql`s.category_id = ${filter.categoryId}`) : undefined,
        filter.source === "staff" ? sql`${reviews.createdBy} is not null` : filter.source === "link" ? isNull(reviews.createdBy) : undefined,
      ),
    )
    .orderBy(desc(reviews.createdAt))
    .limit(500);
  return rows;
}
export type ReviewRow = Awaited<ReturnType<typeof listReviews>>[number];

export async function reviewChoices() {
  const { db, session } = await clinicRead("clinic.marketing");
  const [employees, categories, setup] = [
    await db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName }).from(clinicEmployees).where(staffListedAt(session.branch.id)).orderBy(asc(clinicEmployees.displayName)),
    await db.select({ id: serviceCategories.id, name: serviceCategories.name }).from(serviceCategories).where(and(isNull(serviceCategories.archivedAt), listedAt(serviceCategories, session.branch.id))).orderBy(asc(serviceCategories.name)),
    await mailSetup(db),
  ];
  return { employees, categories, mail: setup.configured };
}

/** What a client said at the desk, written down by whoever heard it. */
export async function writeReview(input: { clientId: string; ticketId?: string | null; stars: number; comment?: string | null; mayShow?: boolean }) {
  if (!Number.isInteger(input.stars) || input.stars < 1 || input.stars > 5) throw new ClinicError("stars_required");
  return clinicWrite(
    "clinic.marketing",
    async (tx, session) => {
      if (input.ticketId) await assertMine(tx, session, tickets, input.ticketId, "ticket_not_found");
      await assertKnown(tx, session, clients, [input.clientId], "client_not_found");
      const [row] = await tx
        .insert(reviews)
        .values({ clientId: input.clientId, ticketId: input.ticketId ?? null, stars: input.stars, comment: input.comment?.trim().slice(0, 2000) || null, mayShow: input.mayShow === true, createdBy: session.user.id })
        .onConflictDoNothing()
        .returning({ id: reviews.id });
      if (!row) throw new ClinicError("review_exists");
      return row;
    },
    (row) => ({ action: "review_written", entityType: "reviews", entityId: row.id, after: { stars: input.stars } }),
  );
}

/** Puts a review on the website or takes it off. Only one whose writer allowed it can go on. */
export async function showReview(reviewId: string, shown: boolean) {
  return clinicWrite(
    "clinic.marketing",
    async (tx, session) => {
      const [row] = await tx.select({ mayShow: reviews.mayShow, clientId: reviews.clientId }).from(reviews).where(eq(reviews.id, reviewId)).for("update");
      if (!row) throw new ClinicError("not_found");
      await assertKnown(tx, session, clients, [row.clientId]);
      if (shown && !row.mayShow) throw new ClinicError("review_not_allowed");
      await tx.update(reviews).set(shown ? { shownAt: new Date(), shownBy: session.user.id } : { shownAt: null, shownBy: null }).where(eq(reviews.id, reviewId));
    },
    () => ({ action: shown ? "review_shown" : "review_hidden", entityType: "reviews", entityId: reviewId }),
  );
}

/** Keeps the answer, and emails it when there is an address and a mailbox. */
export async function replyToReview(input: { reviewId: string; reply: string }) {
  const reply = input.reply.trim().slice(0, 2000);
  if (!reply) throw new ClinicError("reply_required");
  const result = await clinicWrite(
    "clinic.marketing",
    async (tx, session) => {
      const [row] = await tx.select({ review: reviews, client: clients }).from(reviews).innerJoin(clients, eq(clients.id, reviews.clientId)).where(and(eq(reviews.id, input.reviewId), known(session, clients))).for("update", { of: reviews });
      if (!row) throw new ClinicError("not_found");
      if (row.review.reply) throw new ClinicError("review_answered");
      await tx.update(reviews).set({ reply, repliedBy: session.user.id, repliedAt: new Date() }).where(eq(reviews.id, row.review.id));
      const setup = await mailSetupOf(tx, row.client.branchId);
      const mailed = setup.configured && row.client.remindBy !== "none" && looksLikeEmail(row.client.email);
      if (mailed) await enqueue(tx, { kind: "review_reply", channel: "email", recipient: row.client.email!.trim(), clientId: row.client.id, ticketId: row.review.ticketId, createdBy: session.user.id, subject: translator(setup.locale)("clinic.review.replySubject", { clinic: setup.brand }), body: reply });
      return { mailed };
    },
    () => ({ action: "review_answered", entityType: "reviews", entityId: input.reviewId }),
  );
  sendSoon();
  return result;
}
