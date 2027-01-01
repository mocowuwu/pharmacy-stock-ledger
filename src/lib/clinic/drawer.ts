import { and, asc, desc, eq, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { drawerCounts, drawerEntries, expenses, returns, sales, ticketPayments, ticketTips } from "@/db/schema";
import { instantAt } from "@/lib/attendance/schedule";
import { dayOf, pharmacyTimezone, today } from "@/lib/format/date";
import { ClinicError } from "./errors";
import { loadOptions, type ClinicOptions } from "./options";
import { REAL_TENDERS } from "./enums";

/**
 * The cash drawer: one in each clinic, counted now and then.
 *
 * A count covers everything since the one before it, and says what the drawer
 * should have held. What it said is kept as it was -- a ticket voided tomorrow
 * takes its cash out tomorrow, and never makes yesterday's count wrong.
 */

export type NonCash = Array<{ tender: string; name: string | null; amount: number }>;
export type DrawerMoney = {
  /** Cash on tickets, and at the pharmacy's till when the drawer is shared. */
  tickets: number;
  pharmacy: number;
  petty: number;
  drops: number;
  nonCash: NonCash;
};

const instant = (d: Date) => sql`${d.toISOString()}::timestamptz`;

/** What moved between two moments: after the first, up to and including the second. */
export async function drawerMoney(
  tx: Database, branchId: string, from: Date, to: Date, options: Pick<ClinicOptions["drawer"], "includePharmacy" | "includeContractors">,
): Promise<DrawerMoney> {
  const within = (column: string) => sql`${sql.raw(column)} > ${instant(from)} and ${sql.raw(column)} <= ${instant(to)}`;
  const ticketOf = sql.raw(`"clinic"."ticket_payments"."ticket_id"`);
  // A ticket whose every service was a contractor's is their money, not the
  // clinic's, unless the clinic keeps it in the same drawer.
  const theirs = sql`exists (
    select 1 from clinic.ticket_lines l join clinic.employees e on e.user_id = l.employee_id
    where l.ticket_id = ${ticketOf} and l.kind = 'service' and e.contractor
  ) and not exists (
    select 1 from clinic.ticket_lines l left join clinic.employees e on e.user_id = l.employee_id
    where l.ticket_id = ${ticketOf} and (l.kind <> 'service' or not coalesce(e.contractor, false))
  )`;
  const rows = (
    await tx
      .select({ tender: ticketPayments.tender, name: ticketPayments.tenderName, amount: sql<string>`sum(${ticketPayments.amount})` })
      .from(ticketPayments)
      .where(and(
        // A payment is in the drawer of the clinic its ticket is at.
        sql`${ticketOf} in (select t.id from clinic.tickets t where t.branch_id = ${branchId})`,
        within(`"clinic"."ticket_payments"."created_at"`), inArray(ticketPayments.tender, REAL_TENDERS),
        options.includeContractors ? undefined : sql`not (${theirs})`,
      ))
      .groupBy(ticketPayments.tender, ticketPayments.tenderName)
      .orderBy(sql`3 desc`)
  ).map((r) => ({ ...r, amount: Number(r.amount) }));

  let pharmacy = 0;
  if (options.includePharmacy) {
    // Sales a ticket made are already in its payments; the same cash must not
    // be expected twice. The same goes for what came back on a ticket's refund.
    const own = sql`not exists (select 1 from clinic.tickets t where t.sale_id = "sales"."id")`;
    const sum = async (column: string, voided: boolean) => {
      const [row] = await tx
        .select({ amount: sql<string>`coalesce(sum(${sales.total}), 0)` })
        .from(sales)
        .where(and(eq(sales.branchId, branchId), eq(sales.paymentMethod, "tunai"), voided ? eq(sales.status, "voided") : undefined, within(column), own));
      return Number(row.amount);
    };
    const [back] = await tx
      .select({ amount: sql<string>`coalesce(sum(${returns.refundTotal}), 0)` })
      .from(returns)
      .where(and(
        sql`${returns.saleId} in (select s.id from sales s where s.branch_id = ${branchId})`,
        eq(returns.refundMethod, "tunai"), within(`"returns"."returned_at"`),
        sql`not exists (select 1 from clinic.refunds c where c.return_id = "returns"."id")`,
      ));
    pharmacy = (await sum(`"sales"."sold_at"`, false)) - (await sum(`"sales"."voided_at"`, true)) - Number(back.amount);
  }
  const moved = await tx
    .select({ kind: drawerEntries.kind, amount: sql<string>`sum(${drawerEntries.amount})` })
    .from(drawerEntries)
    .where(and(eq(drawerEntries.branchId, branchId), isNull(drawerEntries.voidedAt), within(`"clinic"."drawer_entries"."created_at"`)))
    .groupBy(drawerEntries.kind);
  const of = (kind: string) => Number(moved.find((m) => m.kind === kind)?.amount ?? 0);
  return {
    tickets: rows.find((r) => r.tender === "tunai")?.amount ?? 0,
    pharmacy, petty: of("petty"), drops: of("drop"),
    nonCash: rows.filter((r) => r.tender !== "tunai" && r.amount !== 0),
  };
}

const total = (m: DrawerMoney) => m.tickets + m.pharmacy + m.petty + m.drops;

async function lastCount(tx: Database, branchId: string, before = new Date()) {
  const [row] = await tx
    .select()
    .from(drawerCounts)
    .where(and(eq(drawerCounts.branchId, branchId), isNull(drawerCounts.voidedAt), lte(drawerCounts.toAt, before)))
    .orderBy(desc(drawerCounts.toAt))
    .limit(1);
  return row ?? null;
}

export type CountSpan = { day: string; fromMinute: number; toMinute: number };

/**
 * The stretch a count covers, and what the drawer started it with. Without a
 * span it runs from the last count to now; with nothing carried over, from the
 * start of today.
 */
async function stretch(tx: Database, branchId: string, options: ClinicOptions["drawer"], span: CountSpan | null) {
  const zone = pharmacyTimezone();
  const now = new Date();
  if (span) {
    if (span.toMinute <= span.fromMinute) throw new ClinicError("invalid_time");
    const from = instantAt(span.day, span.fromMinute, zone);
    const end = instantAt(span.day, span.toMinute, zone);
    const to = end > now ? now : end;
    if (from >= to) throw new ClinicError("invalid_time");
    const before = options.carryOver ? await lastCount(tx, branchId, from) : null;
    return { from, to, starting: before?.counted ?? options.startAmount };
  }
  const start = instantAt(today(), 0, zone);
  const before = await lastCount(tx, branchId, now);
  if (options.carryOver && before) return { from: before.toAt, to: now, starting: before.counted };
  // A fixed start each morning: a second count the same day goes on from the first.
  if (before && before.toAt > start) return { from: before.toAt, to: now, starting: before.counted };
  return { from: start, to: now, starting: options.startAmount };
}

/** What the drawer should hold, for the person about to count it. */
export async function drawerNow(tx: Database, branchId: string, span: CountSpan | null = null) {
  const { drawer } = await loadOptions(tx, branchId);
  const { from, to, starting } = await stretch(tx, branchId, drawer, span);
  const money = await drawerMoney(tx, branchId, from, to, drawer);
  return { from, to, starting, money, expected: starting + total(money) };
}

export async function saveDrawerCount(
  tx: Database,
  input: { pieces: Record<string, number>; starting?: number | null; span?: CountSpan | null; comment?: string | null },
  actorId: string,
  branchId: string,
) {
  // One count at a time, or two people counting would both close the same stretch.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('clinic_drawer'))`);
  const pieces = Object.entries(input.pieces).filter(([, n]) => n !== 0);
  if (pieces.some(([value, n]) => !/^\d{1,7}$/u.test(value) || !Number.isInteger(n) || n < 0 || n > 1_000_000)) {
    throw new ClinicError("invalid_quantity");
  }
  const counted = pieces.reduce((sum, [value, n]) => sum + Number(value) * n, 0);
  const now = await drawerNow(tx, branchId, input.span ?? null);
  const starting = input.starting ?? now.starting;
  if (!Number.isInteger(starting) || starting < 0) throw new ClinicError("invalid_amount");
  const [row] = await tx
    .insert(drawerCounts)
    .values({
      branchId, day: dayOf(now.to), fromAt: now.from, toAt: now.to, starting, expected: starting + total(now.money), counted,
      pieces: Object.fromEntries(pieces), nonCash: now.money.nonCash, comment: input.comment?.trim() || null, createdBy: actorId,
    })
    .returning();
  return row;
}

/** Only the last count: a later one started from what this one said. */
export async function voidDrawerCount(tx: Database, id: string, actorId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('clinic_drawer'))`);
  const [row] = await tx.select().from(drawerCounts).where(and(eq(drawerCounts.id, id), isNull(drawerCounts.voidedAt)));
  if (!row) throw new ClinicError("not_found");
  const [later] = await tx
    .select({ id: drawerCounts.id })
    .from(drawerCounts)
    .where(and(eq(drawerCounts.branchId, row.branchId), isNull(drawerCounts.voidedAt), ne(drawerCounts.id, id), sql`${drawerCounts.toAt} > ${instant(row.toAt)}`))
    .limit(1);
  if (later) throw new ClinicError("drawer_not_last");
  await tx.update(drawerCounts).set({ voidedAt: new Date(), voidedBy: actorId }).where(eq(drawerCounts.id, id));
  return row;
}

export type DrawerEntryInput = { kind: "petty" | "drop"; out: boolean; amount: number; category?: string | null; comment?: string | null };

export async function addDrawerEntry(tx: Database, input: DrawerEntryInput, actorId: string, branchId: string) {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new ClinicError("invalid_amount");
  const category = input.category?.trim().slice(0, 80) || null;
  if (input.kind === "petty" && !category) throw new ClinicError("category_required");
  const [row] = await tx
    .insert(drawerEntries)
    .values({
      branchId, kind: input.kind, amount: input.kind === "drop" || input.out ? -input.amount : input.amount,
      category, comment: input.comment?.trim().slice(0, 300) || null, createdBy: actorId,
    })
    .returning();
  return row;
}

async function alreadyCounted(tx: Database, branchId: string, at: Date) {
  const [row] = await tx
    .select({ id: drawerCounts.id })
    .from(drawerCounts)
    .where(and(eq(drawerCounts.branchId, branchId), isNull(drawerCounts.voidedAt), sql`${drawerCounts.fromAt} < ${instant(at)} and ${drawerCounts.toAt} >= ${instant(at)}`))
    .limit(1);
  return row != null;
}

/**
 * Takes back an entry written by mistake. Once a count has included it, the
 * count already explained the cash, so the way to undo it is an entry the other
 * way.
 */
export async function voidDrawerEntry(tx: Database, id: string, actorId: string) {
  const [row] = await tx.select().from(drawerEntries).where(and(eq(drawerEntries.id, id), isNull(drawerEntries.voidedAt))).for("update");
  if (!row) throw new ClinicError("not_found");
  const [owner] = await tx.select({ id: expenses.id }).from(expenses).where(and(eq(expenses.drawerEntryId, id), isNull(expenses.voidedAt)));
  if (owner) throw new ClinicError("drawer_entry_expense");
  if (await alreadyCounted(tx, row.branchId, row.createdAt)) throw new ClinicError("drawer_entry_counted");
  await tx.update(drawerEntries).set({ voidedAt: new Date(), voidedBy: actorId }).where(eq(drawerEntries.id, id));
  return row;
}

/* ---------------------------------------------------------------- expenses */

export type ExpenseInput = {
  day: string;
  category: string;
  vendor?: string | null;
  description?: string | null;
  amount: number;
  paidBy?: string | null;
  /** Paid with cash from the drawer, so the drawer is short by it. */
  fromDrawer?: boolean;
};

export async function addExpense(tx: Database, input: ExpenseInput, actorId: string, branchId: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(input.day) || input.day > today()) throw new ClinicError("invalid_date");
  const category = input.category.trim().slice(0, 80);
  if (!category) throw new ClinicError("category_required");
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw new ClinicError("invalid_amount");
  const clean = (text: string | null | undefined, max: number) => text?.trim().slice(0, max) || null;
  const entry = input.fromDrawer
    ? await addDrawerEntry(tx, { kind: "petty", out: true, amount: input.amount, category, comment: clean(input.vendor, 120) ?? clean(input.description, 300) }, actorId, branchId)
    : null;
  const [row] = await tx
    .insert(expenses)
    .values({
      branchId, day: input.day, category, vendor: clean(input.vendor, 120), description: clean(input.description, 500),
      amount: input.amount, paidBy: input.fromDrawer ? "tunai" : clean(input.paidBy, 40), drawerEntryId: entry?.id ?? null, createdBy: actorId,
    })
    .returning();
  return row;
}

export async function voidExpense(tx: Database, input: { id: string; reason: string }, actorId: string) {
  const reason = input.reason.trim();
  if (!reason) throw new ClinicError("reason_required");
  const [row] = await tx
    .update(expenses)
    .set({ voidedAt: new Date(), voidedBy: actorId, voidReason: reason })
    .where(and(eq(expenses.id, input.id), isNull(expenses.voidedAt)))
    .returning();
  if (!row) throw new ClinicError("not_found");
  if (row.drawerEntryId) {
    const [entry] = await tx.select().from(drawerEntries).where(eq(drawerEntries.id, row.drawerEntryId));
    // Counted already: the cash comes back today, not then.
    if (await alreadyCounted(tx, entry.branchId, entry.createdAt)) {
      await addDrawerEntry(tx, { kind: "petty", out: false, amount: row.amount, category: row.category, comment: reason }, actorId, entry.branchId);
    } else {
      await tx.update(drawerEntries).set({ voidedAt: new Date(), voidedBy: actorId }).where(eq(drawerEntries.id, entry.id));
    }
  }
  return row;
}

/* -------------------------------------------------------------------- tips */

/** Hands withheld tips over. `drawerCategory` also takes the cash out of the drawer. */
export async function settleTips(tx: Database, input: { ids: string[]; drawerCategory?: string | null }, actorId: string, branchId: string) {
  const ids = [...new Set(input.ids)];
  if (ids.length === 0) throw new ClinicError("nothing_changed");
  const rows = await tx
    .select()
    .from(ticketTips)
    .where(and(inArray(ticketTips.id, ids), eq(ticketTips.kind, "withheld"), isNull(ticketTips.settledAt), isNull(ticketTips.removedAt)))
    .orderBy(asc(ticketTips.id))
    .for("update");
  // Somebody else settled one of them a moment ago; paying it twice is worse
  // than asking again.
  if (rows.length !== ids.length) throw new ClinicError("tip_settled");
  await tx.update(ticketTips).set({ settledAt: new Date(), settledBy: actorId }).where(inArray(ticketTips.id, ids));
  const amount = rows.reduce((sum, r) => sum + r.amount, 0);
  if (input.drawerCategory && amount > 0) {
    await addDrawerEntry(tx, { kind: "petty", out: true, amount, category: input.drawerCategory }, actorId, branchId);
  }
  return { count: rows.length, amount };
}

