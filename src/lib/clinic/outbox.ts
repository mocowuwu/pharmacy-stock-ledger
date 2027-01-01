import { and, asc, eq, lte, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clients, messages, settings, tickets } from "@/db/schema";
import { adoptPharmacyTimezone } from "@/lib/format/date";
import { writeLog } from "./book";
import { runCampaigns } from "./campaigns";
import { ClinicError } from "./errors";
import { createLink, LINK_PATH } from "./links";
import { composeMail, deliver, mailSetup, mailSetupOf, type MailSetup } from "./mail";
import { queueReminders, queueReviews, skipStale } from "./messages";
import { whatsappLink } from "./phone";
import { toPlain } from "./words";

/**
 * Sending what is waiting.
 *
 * Email goes by itself. A row is claimed before it is sent, by pushing its due
 * time ten minutes out in one statement, so two senders never post the same
 * message and one that dies half way is tried again. Three failures and it
 * stays failed, with the reason, for a person to look at.
 */

const TRIES = 3;
const LEASE_MS = 10 * 60 * 1000;
type Row = typeof messages.$inferSelect;

/** Placeholders become links here and nowhere sooner; the row keeps the placeholder. */
async function withLinks(db: Database, row: Row, site: string | null): Promise<string> {
  let text = row.body;
  for (const [all, kind, formId] of row.body.matchAll(/\{link:(visit|form|review|account|unsubscribe)(?::([0-9a-f-]{36}))?\}/gu)) {
    if (!site || !row.clientId) throw new ClinicError("site_missing");
    const token = await createLink(db, { kind: kind as keyof typeof LINK_PATH, clientId: row.clientId, ticketId: row.ticketId, formId: formId ?? null });
    text = text.replace(all, `${site}/book/${LINK_PATH[kind as keyof typeof LINK_PATH]}/${token}`);
  }
  return text;
}

/**
 * The clinic a message speaks for: the one the visit is at, or the one that wrote
 * it, or the client's own. So a reply goes to the right desk, and a link opens the
 * right site.
 */
async function senderOf(db: Database, row: Row): Promise<MailSetup> {
  const [visit] = row.ticketId ? await db.select({ at: tickets.branchId }).from(tickets).where(eq(tickets.id, row.ticketId)) : [];
  if (visit) return mailSetup(db, visit.at);
  const [client] = !row.branchId && row.clientId ? await db.select({ at: clients.branchId }).from(clients).where(eq(clients.id, row.clientId)) : [];
  return mailSetupOf(db, row.branchId ?? client?.at);
}

async function finish(db: Database, row: Row, actorId: string | null) {
  await db.update(messages).set({ status: "sent", sentAt: new Date(), sentBy: actorId, error: null }).where(eq(messages.id, row.id));
  if (row.ticketId) await writeLog(db, row.ticketId, actorId, "message_sent", { kind: row.kind, channel: row.channel });
}

/** Sends one email now. Gives back what happened to it. */
export async function sendEmail(db: Database, id: string, setup: MailSetup, actorId: string | null = null): Promise<"sent" | "failed" | "retry" | "off" | "demo" | "gone"> {
  if (!setup.configured) return "off";
  const [row] = await db
    .update(messages)
    .set({ attempts: sql`${messages.attempts} + 1`, dueAt: new Date(Date.now() + LEASE_MS) })
    .where(and(eq(messages.id, id), eq(messages.status, "queued"), eq(messages.channel, "email"), actorId ? undefined : lte(messages.dueAt, new Date())))
    .returning();
  if (!row) return "gone";
  try {
    const from = await senderOf(db, row);
    const text = await withLinks(db, row, from.site);
    const footer = [from.clinic, from.address, from.phone].filter(Boolean).join(" · ");
    const result = await deliver(from, await composeMail(db, from, { to: row.recipient, subject: row.subject || from.brand, text, footer }));
    if (result === "demo") {
      await db.update(messages).set({ status: "skipped", error: "demo" }).where(eq(messages.id, id));
      return "demo";
    }
    await finish(db, row, actorId);
    return "sent";
  } catch (error) {
    const dead = row.attempts >= TRIES || error instanceof ClinicError;
    await db.update(messages).set({ error: String((error as Error).message ?? error).slice(0, 300), ...(dead && { status: "failed" as const }) }).where(eq(messages.id, id));
    return dead ? "failed" : "retry";
  }
}

/**
 * A WhatsApp chat with the message written in it. Opening it is the sending:
 * the app cannot see whether the person then pressed the arrow, so it writes
 * down who opened it.
 */
export async function openWhatsApp(tx: Database, id: string, actorId: string): Promise<string> {
  const [row] = await tx.select().from(messages).where(eq(messages.id, id)).for("update");
  if (!row || row.channel !== "whatsapp" || row.status !== "queued") throw new ClinicError("message_gone");
  const text = toPlain(await withLinks(tx, row, (await senderOf(tx, row)).site), "whatsapp");
  await finish(tx, row, actorId);
  return whatsappLink(row.recipient, text);
}

export async function skipMessage(tx: Database, id: string) {
  const [row] = await tx.update(messages).set({ status: "skipped", error: "by_hand" }).where(and(eq(messages.id, id), sql`${messages.status} in ('queued', 'failed')`)).returning();
  if (!row) throw new ClinicError("message_gone");
  return row;
}

/** Puts a failed one back in line, as though it had never been tried. */
export async function retryMessage(tx: Database, id: string) {
  const [row] = await tx.update(messages).set({ status: "queued", attempts: 0, error: null, dueAt: new Date() }).where(and(eq(messages.id, id), eq(messages.status, "failed"))).returning();
  if (!row) throw new ClinicError("message_gone");
  return row;
}

/** Everything due, sent. */
export async function sendDue(db: Database, limit = 200) {
  const setup = await mailSetup(db);
  const count = { sent: 0, failed: 0 };
  if (!setup.configured) return count;
  const due = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.status, "queued"), eq(messages.channel, "email"), lte(messages.dueAt, new Date())))
    .orderBy(asc(messages.dueAt))
    .limit(limit);
  for (const { id } of due) {
    const result = await sendEmail(db, id, setup);
    if (result === "sent") count.sent += 1;
    else if (result === "failed" || result === "retry") count.failed += 1;
  }
  return count;
}

/** The whole round: what has come due is written down, then sent. Nothing while the clinic is off. */
export async function runClinicMessages(db: Database) {
  const [row] = await db.select({ on: settings.clinicEnabled, timezone: settings.timezone }).from(settings).where(eq(settings.id, 1));
  if (!row?.on) return null;
  adoptPharmacyTimezone(row.timezone);
  const written = await db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    await skipStale(tx);
    return { reminders: await queueReminders(tx), reviews: await queueReviews(tx), campaigns: await runCampaigns(tx) };
  });
  return { ...written, ...(await sendDue(db)) };
}
