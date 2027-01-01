import { and, desc, eq, gte, inArray, like, lt, sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { auditLog, clients, clinicEmployees, tickets, users } from "@/db/schema";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { happenedAt, LISTED, listedAs, staffListedAt, type Listed } from "@/lib/branches/separate";

/** What was touched, sorted into the few heaps somebody would look in. */
export const ACTIVITY_GROUPS = {
  book: ["tickets", "waitlist", "time_blocks"],
  clients: ["clients", "client_notes", "client_photos", "treatment_records", "form_responses"],
  money: ["drawer_counts", "drawer_entries", "expenses", "ticket_tips", "gift_cards", "gift_card_orders", "memberships", "client_package_items", "purchase_orders"],
  marketing: ["messages", "campaigns", "reviews"],
  staff: ["employees", "time_entries", "pay_profiles", "payrolls", "access_levels", "users"],
} as const;
export type ActivityGroup = keyof typeof ACTIVITY_GROUPS | "setup";
export const ACTIVITY_GROUP_KEYS: readonly ActivityGroup[] = [...(Object.keys(ACTIVITY_GROUPS) as Array<keyof typeof ACTIVITY_GROUPS>), "setup"];

/** The page shows this many and offers the ones before them. */
export const ACTIVITY_PAGE = 100;

export type ActivityFilter = { from: Date; to: Date; /** Whose entries, once the clinics are kept separate. */ branchId?: string; userId?: string | null; group?: ActivityGroup | null; before?: { at: Date; id: string } | null };

/**
 * What belongs to one clinic once they are kept separate, by what the entry is
 * about. The rest -- settings, accounts, payroll -- is the business's.
 */
const entryOf = (table: Listed) => (at: string) => sql`exists (select 1 from ${table} x where x.id = ${auditLog.entityId} and ${listedAs("x", at)})`;
const OF_CLINIC: ReadonlyArray<readonly [string, (at: string) => SQL]> = [
  ["tickets", (at) => sql`exists (select 1 from ${tickets} x where x.id = ${auditLog.entityId} and ${happenedAt(sql`x.branch_id`, at)})`],
  ["clients", entryOf(LISTED.clients)], ["services", entryOf(LISTED.services)], ["service_categories", entryOf(LISTED.serviceCategories)], ["packages", entryOf(LISTED.packages)],
  ["forms", entryOf(LISTED.forms)], ["gift_cards", entryOf(LISTED.giftCards)], ["membership_plans", entryOf(LISTED.membershipPlans)], ["promotions", entryOf(LISTED.promotions)],
  ["loyalty_rewards", entryOf(LISTED.loyaltyRewards)], ["campaigns", entryOf(LISTED.campaigns)], ["items", entryOf(LISTED.items)],
  ["employees", (at) => sql`exists (select 1 from ${clinicEmployees} where ${clinicEmployees.userId} = ${auditLog.entityId} and ${staffListedAt(at)})`],
];

/**
 * Who did what in the clinic, newest first.
 *
 * It reads the audit log every write already leaves an entry in, so nothing
 * can be done here without appearing, and an entry says that a treatment
 * record was added, never what is in it.
 */
export async function readActivity(tx: Database, filter: ActivityFilter) {
  const kinds = (names: readonly string[]) => names.map((name) => `clinic.${name}`);
  const group: SQL | undefined =
    filter.group === "setup" ? sql`${auditLog.entityType} not in (${sql.join(kinds(Object.values(ACTIVITY_GROUPS).flat()).map((k) => sql`${k}`), sql`, `)})`
    : filter.group ? inArray(auditLog.entityType, kinds(ACTIVITY_GROUPS[filter.group]))
    : undefined;
  const at = sql`date_trunc('milliseconds', ${auditLog.createdAt})`;
  // The page is chosen from the log alone, so names are looked up for a hundred entries and not for the whole stretch.
  const page = tx
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(and(
      like(auditLog.action, "clinic.%"), gte(auditLog.createdAt, filter.from), lt(auditLog.createdAt, filter.to),
      filter.userId ? eq(auditLog.userId, filter.userId) : undefined, group,
      ...OF_CLINIC.map(([entity, here]) => sql`(${auditLog.entityType} <> ${`clinic.${entity}`} or ${here(filter.branchId ?? MAIN_BRANCH_ID)})`),
      // The address carries milliseconds, the database keeps microseconds.
      filter.before ? sql`(${at}, ${auditLog.id}) < (${filter.before.at.toISOString()}::timestamptz, ${filter.before.id}::uuid)` : undefined,
    ))
    .orderBy(desc(at), desc(auditLog.id))
    .limit(ACTIVITY_PAGE + 1);
  const rows = await tx
    .select({
      id: auditLog.id, at: auditLog.createdAt, action: sql<string>`substr(${auditLog.action}, 8)`, entity: sql<string>`substr(${auditLog.entityType}, 8)`, entityId: auditLog.entityId, after: auditLog.after,
      by: users.fullName, label: auditLog.actorLabel, ticket: tickets.ticketNumber, clientId: clients.id,
      client: sql<string | null>`nullif(trim(coalesce(${clients.firstName}, '') || ' ' || coalesce(${clients.lastName}, '')), '')`, employee: clinicEmployees.displayName,
    })
    .from(auditLog)
    .leftJoin(users, eq(users.id, auditLog.userId))
    .leftJoin(tickets, and(eq(auditLog.entityType, "clinic.tickets"), eq(tickets.id, auditLog.entityId)))
    .leftJoin(clients, sql`${clients.id} = coalesce(${tickets.clientId}, case when ${auditLog.entityType} = 'clinic.clients' then ${auditLog.entityId} end)`)
    .leftJoin(clinicEmployees, and(inArray(auditLog.entityType, ["clinic.employees", "clinic.users"]), eq(clinicEmployees.userId, auditLog.entityId)))
    .where(inArray(auditLog.id, page))
    .orderBy(desc(at), desc(auditLog.id));
  return { rows: rows.slice(0, ACTIVITY_PAGE).map(({ after, ...r }) => ({ ...r, detail: safeDetail(after) })), more: rows.length > ACTIVITY_PAGE };
}
export type ActivityRow = Awaited<ReturnType<typeof readActivity>>["rows"][number];

/** The few facts worth a line, by name: anything new in an entry stays out until it is added here. */
function safeDetail(after: unknown) {
  const v = (after ?? {}) as Record<string, unknown>;
  const word = (key: string) => (typeof v[key] === "string" && v[key] ? (v[key] as string).slice(0, 120) : null);
  const amount = [v.amount, v.total, v.price].find((n): n is number => typeof n === "number");
  return { name: word("name") ?? word("number"), section: word("section"), day: /^\d{4}-\d{2}-\d{2}$/u.test(word("day") ?? "") ? word("day") : null, reason: word("reason"), amount: amount ?? null, count: typeof v.count === "number" ? v.count : null };
}
