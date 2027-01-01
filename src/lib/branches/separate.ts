import { and, asc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import type { Database } from "@/db/client";
import {
  batches, branches, branchUsers, campaigns, categories, clientPackageItems, clientPackages, clients, clinicEmployees, clinicImages, clinicSettings, clinicShifts, clinicTaxes,
  employeePay, formResponses, forms, formServices, giftCardEntries, giftCards, items, loyaltyRewards, membershipPlans, membershipPlanServices, memberships, packageItems,
  packageProducts, packages, payProfiles, promotions, purchaseOrderLines, purchaseOrders, saleLines, sales, serviceBranches, serviceCategories, serviceConsumables, services,
  serviceTaxes, settings, sharedRecords, stockTransfers, suppliers,
  ticketLines, ticketPromotions, ticketRewards, tickets, waitlist,
} from "@/db/schema";
import { ClinicError } from "@/lib/clinic/errors";
import { MAIN_BRANCH_ID } from "./ids";

/**
 * Whether the clinics are run as one or each on its own: one list of clients,
 * products, services, suppliers and offers or a list each, one payroll and one
 * set of clinic settings or a set each.
 *
 * As one is how it starts. Separate is the owner's switch, and it can be turned
 * back. It moves no record: every one remembers the clinic it was made in
 * (`branch_id`) from the first day, whichever way the switch stands, and
 * separating only starts to read it.
 *
 * **What both had already used stays on both lists** (`shared_records`). A
 * patient seen in two clinics has notes, photos and prepaid visits that either
 * may need; a product standing on two shelves has a ledger that names one item.
 * Hiding such a record would hide its history with it, and the ledger is never
 * rewritten to split it in two. It is worked out once, on the day of the switch:
 * from then on nothing new can be used by a clinic that does not have it.
 *
 * Document numbers follow the switch too: one series for the business while the
 * clinics are one, one for each clinic while they are separate (`seriesAt`).
 *
 * So do the clinic's settings (`settingsOf`): the main clinic's hold for
 * everybody while the clinics are one. Another clinic starts on its own with a
 * copy of them, and finds its own again if it is separated a second time.
 *
 * What belongs to the company or the machine stays shared either way: accounts
 * and access levels, PPN, the mailbox, the timezone, the pharmacy's own settings
 * row. Who may open which clinic is a list per person already.
 */

/** Anything that is on a clinic's list. */
export type Listed = PgTable & { id: AnyPgColumn; branchId: AnyPgColumn };

/** One clinic, or any of several: a person may open what is on the list of any clinic they work at. */
export type At = string | readonly string[];

const separate = sql`coalesce((select apart.clinics_separate from ${settings} apart where apart.id = 1), false)`;

/** The one rule, over whatever names the record's id and its clinic. */
function rule(id: SQL | AnyPgColumn, home: SQL | AnyPgColumn, at: At): SQL {
  const clinics = typeof at === "string" ? [at] : at;
  if (clinics.length === 0) return sql`false`;
  const here = sql`in (${sql.join(clinics.map((clinic) => sql`${clinic}::uuid`), sql`, `)})`;
  return sql`(not ${separate} or ${home} ${here} or exists (select 1 from ${sharedRecords} on_list where on_list.record_id = ${id} and on_list.branch_id ${here}))`;
}

/**
 * Rows on this clinic's list. Every query that lists, looks up or checks one of
 * the records above says this; the switch is read inside the query, so nobody
 * has to ask which way it stands.
 */
export const listedAt = (table: Listed, at: At): SQL => rule(table.id, table.branchId, at);

/** The same for SQL written by hand, where the table goes by another name. */
export const listedAs = (alias: string, at: At): SQL => rule(sql.raw(`${alias}.id`), sql.raw(`${alias}.branch_id`), at);

/** Suppliers, with the one behind the opening balance, which every clinic counts in with. */
export const suppliersAt = (at: At): SQL => or(eq(suppliers.isSystem, true), listedAt(suppliers, at))!;

/**
 * Who is on a clinic's staff list: those who belong to it, may open it, or have a
 * usual day there. The accounts themselves are the business's, so one person can
 * be on two lists and is still one person. The owner opens every clinic without
 * being on any list but their own.
 */
export function staffListedAt(at: At): SQL {
  const clinics = typeof at === "string" ? [at] : at;
  if (clinics.length === 0) return sql`false`;
  const here = sql`in (${sql.join(clinics.map((clinic) => sql`${clinic}::uuid`), sql`, `)})`;
  return sql`(not ${separate} or ${clinicEmployees.branchId} ${here}
    or exists (select 1 from ${branchUsers} b where b.user_id = ${clinicEmployees.userId} and b.branch_id ${here})
    or exists (select 1 from ${clinicShifts} w where w.user_id = ${clinicEmployees.userId} and w.branch_id ${here}))`;
}

/** Puts a clinic's own record before another's, for when one code stands on two lists that became one. */
export const ownFirst = (table: Listed, clinic: string): SQL => sql`(${table.branchId} = ${clinic}) desc`;

/** What happened at this clinic, for a question about a client's past: everything that happened, while the clinics are one. */
export const happenedAt = (branch: SQL | AnyPgColumn, at: string): SQL => sql`(not ${separate} or ${branch} = ${at}::uuid)`;

/**
 * The documents a new number counts on from: this clinic's own while the clinics
 * are separate, everybody's while they are one. Two clinics may then hold the
 * same number, so the unique indexes are on the number and its clinic together,
 * and a list that covers several clinics says whose each number is.
 */
export const seriesAt = happenedAt;

/** Whose settings and pictures a clinic goes by: its own while the clinics are separate, the main clinic's while they are one. */
export const settingsOf = (at: string): SQL => whileSeparate(sql`${at}::uuid`, sql`${MAIN_BRANCH_ID}::uuid`);

/** One question while the clinics are kept separate, another while they are one. */
export const whileSeparate = (apart: SQL, together: SQL): SQL => sql`(case when ${separate} then ${apart} else ${together} end)`;

/** A name and the clinic whose it is, for a screen that stays the whole business's: payroll. Both are SQL over the query's own table. */
export const nameAndClinic = (name: SQL, branch: SQL) => sql<string>`${name} || ${whileSeparate(
  sql`' · ' || coalesce(nullif((select b.name from ${branches} b where b.id = ${branch}), ''), (select s.business_name from ${settings} s where s.id = 1), '')`, sql`''`,
)}`;

export async function clinicsSeparate(tx: Database): Promise<boolean> {
  const [row] = await tx.select({ on: settings.clinicsSeparate }).from(settings).where(eq(settings.id, 1));
  return row?.on ?? false;
}

/** Which of these are on the clinic's list. */
export async function listedIds(tx: Database, table: Listed, ids: readonly string[], at: At): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await tx.select({ id: sql<string>`${table.id}` }).from(table as typeof items).where(and(inArray(table.id, [...new Set(ids)]), listedAt(table, at)));
  return new Set(rows.map((row) => row.id));
}

/** Refuses what is not on the clinic's list, as if it did not exist. Blank ids are nothing to refuse. */
export async function assertListed(tx: Database, table: Listed, ids: ReadonlyArray<string | null | undefined>, at: At, code = "not_found") {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length && (await listedIds(tx, table, wanted, at)).size !== wanted.length) throw new ClinicError(code);
}

/** Every pair of a record and a clinic that has it on its list, as things stand. */
const pairs = (table: Listed) => sql`(
  select t.id, t.branch_id as at from ${table} t
  union select t.id, k.branch_id from ${table} t join ${sharedRecords} k on k.record_id = t.id)`;

/** What has been used where, as (record, clinic). Read in order: later ones build on what earlier ones found. */
const USES: ReadonlyArray<readonly [Listed, SQL]> = [
  [clients, sql`select client_id, branch_id from ${tickets} union select client_id, branch_id from ${waitlist}`],
  [giftCards, sql`
    select c.id, t.branch_id from ${giftCards} c join ${tickets} t on t.id = c.ticket_id
    union select e.gift_card_id, t.branch_id from ${giftCardEntries} e join ${tickets} t on t.id = e.ticket_id`],
  [packages, sql`
    select l.package_id, t.branch_id from ${ticketLines} l join ${tickets} t on t.id = l.ticket_id
    union select p.package_id, c.at from ${clientPackages} p join ${pairs(clients)} c on c.id = p.client_id where p.voided_at is null`],
  [membershipPlans, sql`
    select l.membership_plan_id, t.branch_id from ${ticketLines} l join ${tickets} t on t.id = l.ticket_id
    union select m.plan_id, c.at from ${memberships} m join ${pairs(clients)} c on c.id = m.client_id`],
  [promotions, sql`select p.promotion_id, t.branch_id from ${ticketPromotions} p join ${tickets} t on t.id = p.ticket_id`],
  [loyaltyRewards, sql`select r.reward_id, t.branch_id from ${ticketRewards} r join ${tickets} t on t.id = r.ticket_id`],
  [forms, sql`select r.form_id, t.branch_id from ${formResponses} r join ${tickets} t on t.id = r.ticket_id`],
  [services, sql`
    select l.service_id, t.branch_id from ${ticketLines} l join ${tickets} t on t.id = l.ticket_id
    union select l.prepaid_service_id, t.branch_id from ${ticketLines} l join ${tickets} t on t.id = l.ticket_id
    union select service_id, branch_id from ${waitlist}
    union select service_id, branch_id from ${serviceBranches}
    union select i.service_id, c.at from ${clientPackageItems} i join ${clientPackages} p on p.id = i.client_package_id join ${pairs(clients)} c on c.id = p.client_id where p.voided_at is null
    union select i.service_id, p.at from ${packageItems} i join ${pairs(packages)} p on p.id = i.package_id
    union select i.service_id, p.at from ${membershipPlanServices} i join ${pairs(membershipPlans)} p on p.id = i.plan_id
    union select r.service_id, p.at from ${loyaltyRewards} r join ${pairs(loyaltyRewards)} p on p.id = r.id
    union select i.service_id, f.at from ${formServices} i join ${pairs(forms)} f on f.id = i.form_id`],
  [serviceCategories, sql`select s.category_id, p.at from ${services} s join ${pairs(services)} p on p.id = s.id`],
  [items, sql`
    select item_id, branch_id from ${batches}
    union select l.item_id, s.branch_id from ${saleLines} l join ${sales} s on s.id = l.sale_id
    union select l.item_id, t.branch_id from ${ticketLines} l join ${tickets} t on t.id = l.ticket_id
    union select l.item_id, o.branch_id from ${purchaseOrderLines} l join ${purchaseOrders} o on o.id = l.order_id
    union select i.item_id, c.at from ${clientPackageItems} i join ${clientPackages} p on p.id = i.client_package_id join ${pairs(clients)} c on c.id = p.client_id where p.voided_at is null
    union select i.item_id, p.at from ${packageProducts} i join ${pairs(packages)} p on p.id = i.package_id
    union select i.item_id, p.at from ${serviceConsumables} i join ${pairs(services)} p on p.id = i.service_id
    union select r.item_id, p.at from ${loyaltyRewards} r join ${pairs(loyaltyRewards)} p on p.id = r.id`],
  [clinicTaxes, sql`select x.tax_id, p.at from ${serviceTaxes} x join ${pairs(services)} p on p.id = x.service_id`],
  [payProfiles, sql`select p.profile_id, e.branch_id from ${employeePay} p join ${clinicEmployees} e on e.user_id = p.user_id where e.branch_id is not null`],
  [categories, sql`select i.category_id, p.at from ${items} i join ${pairs(items)} p on p.id = i.id`],
  [suppliers, sql`select supplier_id, branch_id from ${batches} union select supplier_id, branch_id from ${purchaseOrders}`],
];

/** Every kind of record that is on a clinic's list, for whoever has to go through them all. */
export const LISTED = {
  clients, services, serviceCategories, packages, membershipPlans, promotions, loyaltyRewards, forms, giftCards, campaigns, clinicTaxes, payProfiles, items, categories, suppliers,
} as const satisfies Record<string, Listed>;

/**
 * The settings a clinic goes by, made the first time they are asked for. Another
 * clinic than the main one starts with a copy of the main one's, pictures
 * included, so that nothing at its desk changes on the day it goes its own way.
 * Only its website waits: the words on it were written about somebody else.
 */
export async function startSettings(tx: Database, clinic: string): Promise<void> {
  await tx.insert(clinicSettings).values({ branchId: MAIN_BRANCH_ID }).onConflictDoNothing();
  if (clinic === MAIN_BRANCH_ID || !(await clinicsSeparate(tx))) return;
  const [main] = await tx.select().from(clinicSettings).where(eq(clinicSettings.branchId, MAIN_BRANCH_ID));
  const online = await tx.$count(branches, and(eq(branches.id, clinic), eq(branches.online, true)));
  // Nothing goes public in its name that it did not already have there.
  const quiet = {
    ...(main.options.website != null && { website: { ...(main.options.website as Record<string, unknown>), published: false } }),
    ...(main.options.onlineGifts != null && online === 0 && { onlineGifts: { ...(main.options.onlineGifts as Record<string, unknown>), enabled: false } }),
  };
  const made = await tx
    .insert(clinicSettings)
    .values({ ...main, branchId: clinic, options: { ...main.options, ...quiet }, updatedBy: null, updatedAt: new Date() })
    .onConflictDoNothing()
    .returning({ at: clinicSettings.branchId });
  if (made.length === 0) return;
  await tx.execute(sql`
    insert into ${clinicImages} (branch_id, kind, caption, mime, bytes, sort_order, created_by)
    select ${clinic}::uuid, i.kind, i.caption, i.mime, i.bytes, i.sort_order, i.created_by from ${clinicImages} i
    where i.branch_id = ${MAIN_BRANCH_ID}::uuid and i.owner_id is null and i.removed_at is null`);
}

/**
 * Turns the switch. Separating asks first that no stock stands between two
 * clinics: a shelf two of them share, or a delivery on the road, is one thing
 * that would have to be on two lists.
 *
 * What both have used is added to, never taken away: a second separation finds
 * what was used together in between, and what the first one found still holds.
 */
export async function separateClinics(tx: Database, on: boolean, actorId: string): Promise<{ both: number }> {
  const [before] = await tx.select({ on: settings.clinicsSeparate }).from(settings).where(eq(settings.id, 1)).for("update");
  if (!before) throw new ClinicError("not_found");
  if (before.on === on) return { both: 0 };
  let both = 0;
  if (on) {
    // One after the other with everything that opens, closes or moves a clinic's shelf.
    await tx.select({ id: branches.id }).from(branches).orderBy(asc(branches.id)).for("update");
    const shared = await tx.$count(branches, and(isNotNull(branches.stockBranchId), isNull(branches.archivedAt)));
    if (shared > 0) throw new ClinicError("separate_shelf_shared");
    const moving = await tx.$count(stockTransfers, and(isNull(stockTransfers.receivedAt), isNull(stockTransfers.cancelledAt)));
    if (moving > 0) throw new ClinicError("separate_stock_moving", { transfers: moving });
    for (const [table, used] of USES) {
      const added = await tx.execute(sql`
        insert into ${sharedRecords} (record_id, branch_id)
        select distinct r.id, u.at from (${used}) as u(id, at) join ${table} r on r.id = u.id where r.branch_id <> u.at
        on conflict do nothing returning record_id`);
      both += added.rows.length;
    }
  }
  await tx.update(settings).set({ clinicsSeparate: on, updatedBy: actorId, updatedAt: new Date() }).where(eq(settings.id, 1));
  // Today's settings, not whatever the main clinic has made of them by the time somebody opens the other one.
  if (on) for (const { id } of await tx.select({ id: branches.id }).from(branches).where(isNull(branches.archivedAt))) await startSettings(tx, id);
  return { both };
}
