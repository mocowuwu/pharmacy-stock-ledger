import { and, asc, eq, inArray, isNull, lte, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { campaigns, clients, loyaltyEntries, messages, type Audience } from "@/db/schema";
import { addDay } from "@/lib/attendance/schedule";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { happenedAt, listedAt } from "@/lib/branches/separate";
import { today } from "@/lib/format/date";
import { CAMPAIGN_KINDS, type CampaignKind, type MessageChannel } from "./enums";
import { ClinicError } from "./errors";
import { activeRewards } from "./loyalty";
import { looksLikeEmail, mailSetupOf } from "./mail";
import { nextDue, translator } from "./messages";
import { loadOptions } from "./options";
import { fill } from "./words";

/**
 * Offers and greetings to clients who agreed to be sent them.
 *
 * A one-time campaign goes to a list worked out when it is sent. The repeating
 * kinds look every day for whoever has come due, starting a day after they are
 * switched on so a mistake can still be caught. Nobody who has not opted in,
 * or who pressed unsubscribe, is ever written to, whoever picked them.
 *
 * A campaign is its clinic's. While the clinics are kept separate it reaches the
 * clients on that clinic's list, and asks only about visits made there.
 */

/** Closed visits of a client, as this clinic may count them. */
const visits = (at: string) => sql`from clinic.tickets t where t.client_id = "clinic"."clients"."id" and t.status = 'closed' and ${happenedAt(sql`t.branch_id`, at)}`;
const lastVisit = (at: string) => sql`(select max(coalesce(t.starts_at, t.closed_at)) ${visits(at)})`;
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

export function audienceWhere(a: Audience, at: string): SQL | undefined {
  const rules: Array<SQL | undefined> = [isNull(clients.archivedAt), isNull(clients.mergedInto), listedAt(clients, at)];
  if (a.ids) rules.push(a.ids.length ? inArray(clients.id, a.ids) : sql`false`);
  if (a.categories?.length) rules.push(inArray(clients.category, a.categories));
  if (a.visitedWithinDays) rules.push(sql`${lastVisit(at)} >= ${daysAgo(a.visitedWithinDays)}::timestamptz`);
  if (a.notVisitedForDays) rules.push(sql`${lastVisit(at)} < ${daysAgo(a.notVisitedForDays)}::timestamptz`);
  if (a.serviceIds?.length)
    rules.push(sql`exists (select 1 from clinic.tickets t join clinic.ticket_lines l on l.ticket_id = t.id where t.client_id = "clinic"."clients"."id" and t.status = 'closed' and ${happenedAt(sql`t.branch_id`, at)} and l.service_id in (${sql.join(a.serviceIds.map((s) => sql`${s}::uuid`), sql`, `)}))`);
  if (a.minSpent) rules.push(sql`(select coalesce(sum(t.total), 0) ${visits(at)}) >= ${a.minSpent}`);
  return and(...rules);
}

export type Ineligible = "unsubscribed" | "no_opt_in" | "no_email" | "no_phone";
type Reach = { promoOptIn: boolean; unsubscribedAt: Date | null; email: string | null; phone: string | null };
export function whyNot(client: Reach, channel: MessageChannel): Ineligible | null {
  if (client.unsubscribedAt) return "unsubscribed";
  if (!client.promoOptIn) return "no_opt_in";
  if (channel === "email") return looksLikeEmail(client.email) ? null : "no_email";
  return client.phone ? null : "no_phone";
}

const person = {
  id: clients.id, firstName: clients.firstName, name: sql<string>`trim(${clients.firstName} || ' ' || ${clients.lastName})`,
  email: clients.email, phone: clients.phone, promoOptIn: clients.promoOptIn, unsubscribedAt: clients.unsubscribedAt,
};

/** Everybody the filter finds, with why some of them cannot be written to. */
export async function recipients(tx: Database, audience: Audience, channel: MessageChannel, at: string, limit = 5000) {
  const rows = await tx.select(person).from(clients).where(audienceWhere(audience, at)).orderBy(asc(clients.firstName), asc(clients.lastName)).limit(limit);
  return rows.map((r) => ({ ...r, reason: whyNot(r, channel) }));
}

export type CampaignInput = {
  id?: string | null; name: string; kind: CampaignKind; channel: MessageChannel; subject: string; body: string; audience: Audience; days?: number | null;
};
/** Kinds that count days from a visit. */
export const DAY_KINDS: readonly CampaignKind[] = ["thank_you", "rebooking", "after_visit"];

async function lockCampaign(tx: Database, id: string) {
  const [row] = await tx.select().from(campaigns).where(eq(campaigns.id, id)).for("update");
  if (!row) throw new ClinicError("not_found");
  return row;
}

export async function saveCampaign(tx: Database, input: CampaignInput, actorId: string, branchId: string = MAIN_BRANCH_ID) {
  if (!input.name.trim()) throw new ClinicError("name_required");
  if (!CAMPAIGN_KINDS.includes(input.kind)) throw new ClinicError("invalid_setting");
  const days = DAY_KINDS.includes(input.kind) ? (input.days ?? 1) : null;
  if (days != null && (!Number.isInteger(days) || days < 0 || days > 730)) throw new ClinicError("invalid_quantity");
  const values = {
    name: input.name.trim().slice(0, 120), kind: input.kind, channel: input.channel, subject: input.subject.trim().slice(0, 200),
    body: input.body.trim().slice(0, 10_000), audience: input.audience, days, updatedAt: new Date(),
  };
  if (!input.id) return (await tx.insert(campaigns).values({ ...values, branchId, createdBy: actorId }).returning())[0];
  const row = await lockCampaign(tx, input.id);
  // Changing the words of one that is under way would leave no record of what the first half read.
  if (row.status !== "draft") throw new ClinicError("campaign_started");
  return (await tx.update(campaigns).set(values).where(eq(campaigns.id, row.id)).returning())[0];
}

export async function launchCampaign(tx: Database, input: { id: string; sendAt?: Date | null }) {
  const row = await lockCampaign(tx, input.id);
  if (row.status !== "draft") throw new ClinicError("campaign_started");
  if (!row.body.trim() || (row.channel === "email" && !row.subject.trim())) throw new ClinicError("campaign_empty");
  const setup = await mailSetupOf(tx, row.branchId);
  if (row.channel === "email") {
    if (!setup.configured) throw new ClinicError("mail_off");
    // Marketing email has to say who sent it and from where.
    if (!setup.address?.trim()) throw new ClinicError("address_missing");
  }
  const once = row.kind === "once";
  const [saved] = await tx
    .update(campaigns)
    .set(once ? { status: "scheduled", sendAt: input.sendAt ?? new Date(), updatedAt: new Date() } : { status: "active", sendAt: new Date(Date.now() + 86_400_000), updatedAt: new Date() })
    .where(eq(campaigns.id, row.id))
    .returning();
  return saved;
}

/** Stops it. What was already sent stays sent; what was waiting does not go. */
export async function cancelCampaign(tx: Database, id: string) {
  const row = await lockCampaign(tx, id);
  if (row.status === "cancelled" || row.status === "done") {
    const waiting = await tx.$count(messages, and(eq(messages.campaignId, id), eq(messages.status, "queued")));
    if (row.status === "cancelled" || waiting === 0) throw new ClinicError("campaign_over");
  }
  await tx.update(campaigns).set({ status: "cancelled", updatedAt: new Date() }).where(eq(campaigns.id, id));
  await tx.update(messages).set({ status: "skipped", error: "campaign_cancelled" }).where(and(eq(messages.campaignId, id), eq(messages.status, "queued")));
  return row;
}

/** Who a repeating campaign has reached today, and the key that makes it once. */
async function dueNow(tx: Database, c: typeof campaigns.$inferSelect): Promise<Array<Awaited<ReturnType<typeof recipients>>[number] & { key: string; ticketId?: string | null; points?: number }>> {
  const base = audienceWhere(c.audience, c.branchId);
  const on = today();
  if (c.kind === "birthday") {
    // 29 February is kept on the 28th in a year without one.
    const leap = new Date(`${on.slice(0, 4)}-02-29T00:00:00Z`).getUTCDate() === 29;
    const days = on.slice(5) === "02-28" && !leap ? ["02-28", "02-29"] : [on.slice(5)];
    const rows = await tx.select(person).from(clients).where(and(base, sql`to_char(${clients.birthday}, 'MM-DD') in (${sql.join(days.map((d) => sql`${d}`), sql`, `)})`));
    return rows.map((r) => ({ ...r, reason: whyNot(r, c.channel), key: on.slice(0, 4) }));
  }
  if (c.kind === "loyalty") {
    const [cheapest] = await activeRewards(tx, c.branchId);
    if (!cheapest) return [];
    const rows = await tx
      .select({ ...person, points: sql<number>`sum(${loyaltyEntries.delta})::int` })
      .from(clients)
      .innerJoin(loyaltyEntries, eq(loyaltyEntries.clientId, clients.id))
      .where(base)
      .groupBy(clients.id)
      .having(sql`sum(${loyaltyEntries.delta}) >= ${cheapest.points}`);
    return rows.map((r) => ({ ...r, reason: whyNot(r, c.channel), key: on.slice(0, 7) }));
  }
  const days = c.days ?? 1;
  // A week's slack, for a clinic that was closed on the day itself.
  const rows = await tx
    .select({
      ...person,
      ticketId: sql<string>`(select t.id ${visits(c.branchId)} order by coalesce(t.starts_at, t.closed_at) desc limit 1)`,
    })
    .from(clients)
    .where(
      and(
        base,
        sql`${lastVisit(c.branchId)} <= ${daysAgo(days)}::timestamptz`, sql`${lastVisit(c.branchId)} > ${daysAgo(days + 7)}::timestamptz`,
        c.kind === "rebooking" ? sql`not exists (select 1 from clinic.tickets t where t.client_id = "clinic"."clients"."id" and t.status in ('requested', 'scheduled', 'checked_in') and t.starts_at > now() and ${happenedAt(sql`t.branch_id`, c.branchId)})` : undefined,
      ),
    );
  return rows.map((r) => ({ ...r, reason: whyNot(r, c.channel), key: r.ticketId }));
}

/** Writes the messages of every campaign that has come due. */
export async function runCampaigns(tx: Database, now = new Date()) {
  const due = await tx.select().from(campaigns).where(and(inArray(campaigns.status, ["scheduled", "active"]), lte(campaigns.sendAt, now))).for("update", { skipLocked: true });
  if (due.length === 0) return 0;
  let made = 0;
  for (const c of due) {
    const options = await loadOptions(tx, c.branchId);
    const setup = await mailSetupOf(tx, c.branchId);
    const t = translator(setup.locale);
    const found = c.kind === "once" ? (await recipients(tx, c.audience, c.channel, c.branchId)).map((r) => ({ ...r, key: "once", points: undefined })) : await dueNow(tx, c);
    const reached = found.filter((r) => r.reason == null);
    const rows = reached.map((r) => {
      const blanks = { client: r.firstName, clinic: setup.clinic, phone: setup.phone ?? "", points: r.points != null ? String(r.points) : "", link: setup.page("/book") };
      const stop = setup.site ? t("clinic.message.unsubscribe", { link: "{link:unsubscribe}" }) : t("clinic.message.unsubscribeReply");
      const body = fill(c.body, blanks);
      return {
        kind: "campaign", channel: c.channel, clientId: r.id, campaignId: c.id, branchId: c.branchId, createdBy: c.createdBy, dueAt: nextDue(options.messages, now),
        recipient: c.channel === "email" ? r.email!.trim() : r.phone!, dedupeKey: `campaign:${c.id}:${r.id}:${r.key}`,
        subject: fill(c.subject, { ...blanks, link: "" }), body: `${body}\n\n---\n${stop}`,
      };
    });
    for (let i = 0; i < rows.length; i += 200) {
      const saved = await tx.insert(messages).values(rows.slice(i, i + 200)).onConflictDoNothing({ target: messages.dedupeKey }).returning({ id: messages.id });
      made += saved.length;
    }
    if (c.kind === "once") await tx.update(campaigns).set({ status: "done", startedAt: now, updatedAt: now }).where(eq(campaigns.id, c.id));
    else if (!c.startedAt) await tx.update(campaigns).set({ startedAt: now }).where(eq(campaigns.id, c.id));
  }
  return made;
}

/** The next day a birthday campaign would look, for the screen that explains it. */
export const firstRun = (from = today()) => addDay(from, 1);
