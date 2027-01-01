import "server-only";

import { and, asc, desc, eq, gte, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { clinicEmployees, drawerCounts, drawerEntries, expenses, tickets, ticketTips, users } from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import {
  addDrawerEntry, addExpense, drawerNow, saveDrawerCount, settleTips, voidDrawerCount, voidDrawerEntry, voidExpense,
  type CountSpan, type DrawerEntryInput, type ExpenseInput,
} from "@/lib/clinic/drawer";
import { loadOptions } from "@/lib/clinic/options";
import { happenedAt, staffListedAt } from "@/lib/branches/separate";
import { pharmacyTimezone } from "@/lib/format/date";
import { assertMine, clinicRead, clinicWrite } from "./write";

/** The cash drawer, tips held for staff, and what the clinic spends. */

/* ------------------------------------------------------------------ drawer */

export async function readDrawer() {
  const { db, session } = await clinicRead("clinic.drawer");
  const [now, counts, entries, options] = [
    await drawerNow(db, session.branch.id),
    await db
      .select({
        id: drawerCounts.id, toAt: drawerCounts.toAt, fromAt: drawerCounts.fromAt, starting: drawerCounts.starting, expected: drawerCounts.expected,
        counted: drawerCounts.counted, nonCash: drawerCounts.nonCash, pieces: drawerCounts.pieces, comment: drawerCounts.comment,
        voidedAt: drawerCounts.voidedAt, by: users.fullName,
      })
      .from(drawerCounts).innerJoin(users, eq(users.id, drawerCounts.createdBy)).where(eq(drawerCounts.branchId, session.branch.id)).orderBy(desc(drawerCounts.toAt)).limit(60),
    await db
      .select({
        id: drawerEntries.id, kind: drawerEntries.kind, amount: drawerEntries.amount, category: drawerEntries.category,
        comment: drawerEntries.comment, createdAt: drawerEntries.createdAt, voidedAt: drawerEntries.voidedAt, by: users.fullName,
      })
      .from(drawerEntries).innerJoin(users, eq(users.id, drawerEntries.createdBy)).where(eq(drawerEntries.branchId, session.branch.id)).orderBy(desc(drawerEntries.createdAt)).limit(200),
    await loadOptions(db, session.branch.id),
  ];
  const last = counts.find((c) => c.voidedAt == null)?.id ?? null;
  return {
    now, counts, entries, last, options: options.drawer, mayVoid: can(session.grant, "clinic.manage"),
    categories: [...new Set(entries.map((e) => e.category).filter((c) => c != null))].sort((a, b) => a.localeCompare(b)),
  };
}

/** The same figures for a stretch the person picks themself. */
export async function drawerFor(span: CountSpan | null) {
  const { db, session } = await clinicRead("clinic.drawer");
  return drawerNow(db, session.branch.id, span);
}

export async function countDrawer(input: Parameters<typeof saveDrawerCount>[1]) {
  return clinicWrite(
    "clinic.drawer",
    (tx, session) => saveDrawerCount(tx, input, session.user.id, session.branch.id),
    (row) => ({ action: "drawer_counted", entityType: "drawer_counts", entityId: row.id, after: { expected: row.expected, counted: row.counted, comment: row.comment } }),
  );
}

export async function undoDrawerCount(id: string) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => { await assertMine(tx, session, drawerCounts, id); return voidDrawerCount(tx, id, session.user.id); },
    (row) => ({ action: "drawer_count_voided", entityType: "drawer_counts", entityId: id, after: { counted: row.counted } }),
  );
}

export async function moveCash(input: DrawerEntryInput) {
  return clinicWrite(
    "clinic.drawer",
    (tx, session) => addDrawerEntry(tx, input, session.user.id, session.branch.id),
    (row) => ({ action: row.kind === "drop" ? "cash_dropped" : "petty_cash", entityType: "drawer_entries", entityId: row.id, after: { amount: row.amount, category: row.category, comment: row.comment } }),
  );
}

export async function undoCashMove(id: string) {
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => { await assertMine(tx, session, drawerEntries, id); return voidDrawerEntry(tx, id, session.user.id); },
    (row) => ({ action: "drawer_entry_voided", entityType: "drawer_entries", entityId: id, after: { amount: row.amount, category: row.category } }),
  );
}

/* -------------------------------------------------------------------- tips */

export type TipFilter = { from: string; to: string; kind?: "direct" | "withheld"; employeeId?: string; settled?: boolean };

export async function listTips(filter: TipFilter) {
  const { db, session } = await clinicRead("clinic.payroll");
  const here = session.branch.id;
  const local = sql`(${ticketTips.createdAt} at time zone ${pharmacyTimezone()})::date`;
  const rows = await db
    .select({
      id: ticketTips.id, amount: ticketTips.amount, kind: ticketTips.kind, createdAt: ticketTips.createdAt, settledAt: ticketTips.settledAt,
      payrollId: ticketTips.payrollId, employee: clinicEmployees.displayName, employeeId: ticketTips.employeeId,
      ticketId: tickets.id, ticket: tickets.ticketNumber,
    })
    .from(ticketTips)
    .innerJoin(tickets, eq(tickets.id, ticketTips.ticketId))
    .innerJoin(clinicEmployees, eq(clinicEmployees.userId, ticketTips.employeeId))
    .where(and(
      isNull(ticketTips.removedAt), eq(tickets.status, "closed"), happenedAt(tickets.branchId, here), sql`${local} between ${filter.from}::date and ${filter.to}::date`,
      filter.kind ? eq(ticketTips.kind, filter.kind) : undefined,
      filter.employeeId ? eq(ticketTips.employeeId, filter.employeeId) : undefined,
      filter.settled == null ? undefined : filter.settled ? isNotNull(ticketTips.settledAt) : and(isNull(ticketTips.settledAt), eq(ticketTips.kind, "withheld")),
    ))
    .orderBy(desc(ticketTips.createdAt))
    .limit(500);
  const people = await db.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName }).from(clinicEmployees).where(staffListedAt(here)).orderBy(asc(clinicEmployees.displayName));
  return { rows, people };
}

export async function payTips(input: Parameters<typeof settleTips>[1]) {
  return clinicWrite(
    "clinic.payroll",
    (tx, session) => settleTips(tx, input, session.user.id, session.branch.id),
    (done) => ({ action: "tips_settled", entityType: "ticket_tips", after: { count: done.count, amount: done.amount, fromDrawer: Boolean(input.drawerCategory) } }),
  );
}

/* ---------------------------------------------------------------- expenses */

export async function listExpenses(filter: { from: string; to: string; category?: string }) {
  const { db, session } = await clinicRead("clinic.expenses");
  const rows = await db
    .select({
      id: expenses.id, day: expenses.day, category: expenses.category, vendor: expenses.vendor, description: expenses.description, amount: expenses.amount,
      paidBy: expenses.paidBy, fromDrawer: sql<boolean>`${expenses.drawerEntryId} is not null`, voidedAt: expenses.voidedAt, voidReason: expenses.voidReason, by: users.fullName,
    })
    .from(expenses)
    .innerJoin(users, eq(users.id, expenses.createdBy))
    .where(and(eq(expenses.branchId, session.branch.id), gte(expenses.day, filter.from), lte(expenses.day, filter.to), filter.category ? eq(expenses.category, filter.category) : undefined))
    .orderBy(desc(expenses.day), desc(expenses.createdAt))
    .limit(500);
  const words = await db.selectDistinct({ category: expenses.category, vendor: expenses.vendor }).from(expenses).where(and(isNull(expenses.voidedAt), happenedAt(expenses.branchId, session.branch.id)));
  const unique = (list: Array<string | null>) => [...new Set(list.filter((w) => w != null))].sort((a, b) => a.localeCompare(b));
  return { rows, categories: unique(words.map((w) => w.category)), vendors: unique(words.map((w) => w.vendor)) };
}

export async function writeExpense(input: ExpenseInput) {
  return clinicWrite(
    "clinic.expenses",
    (tx, session) => addExpense(tx, input, session.user.id, session.branch.id),
    (row) => ({ action: "expense_added", entityType: "expenses", entityId: row.id, after: { day: row.day, category: row.category, amount: row.amount, fromDrawer: row.drawerEntryId != null } }),
  );
}

export async function undoExpense(input: { id: string; reason: string }) {
  return clinicWrite(
    "clinic.expenses",
    async (tx, session) => { await assertMine(tx, session, expenses, input.id); return voidExpense(tx, input, session.user.id); },
    (row) => ({ action: "expense_voided", entityType: "expenses", entityId: row.id, after: { amount: row.amount, reason: input.reason } }),
  );
}
