import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { assertListed, listedAt } from "@/lib/branches/separate";
import {
  attendanceOvertime, attendanceProfiles, attendanceSessions, clientPackageItems, clientPackages, clinicEmployees, employeePay, items, membershipPlanServices, memberships,
  payExceptions, payProfiles, payrollLines, payrolls, refunds, saleLines, services, serviceStaffTerms, ticketLines, tickets, ticketTips, timeEntries,
} from "@/db/schema";
import { attendedMinutes } from "@/lib/attendance/link";
import { addDays, daysBetween, pharmacyTimezone, today } from "@/lib/format/date";
import type { CommissionRule } from "./enums";
import { ClinicError } from "./errors";
import { paidDays, type PaidDay } from "./hours";
import { addMonths } from "./memberships";
import { loadOptions, type ClinicOptions } from "./options";
import { isCut, payLines, wageFor, type PaidLine, type PayLine } from "./pay";
import { applyRateBps } from "@/lib/format/money";
import { entryMinutes } from "./timeclock";
import { lineShares } from "./totals";
import { groupBy } from "@/lib/format/group";

/**
 * Payroll: wages from the time clock, commission from closed tickets, and the
 * tips the clinic is holding for each person.
 *
 * A run is a statement of what was owed on the day it was worked out, so it is
 * never edited. Working it out again voids it and writes another; only the
 * latest can be, since the ones before it have been paid.
 *
 * A run pays everybody, or, while the clinics are kept separate, one clinic:
 * commission and tips for what was done there, whoever did it, and hours and
 * fixed pay for the people whose own clinic it is. It remembers which, so a
 * visit is paid for once however the switch stood at the time.
 */

const NONE: CommissionRule = { mode: "none", bps: 0, tiers: [] };
const localDay = (column: unknown) => sql<string>`(${column} at time zone ${pharmacyTimezone()})::date`;
const between = (column: unknown, from: string, to: string) => sql`${localDay(column)} between ${from} and ${to}`;

export type PayrollPerson = Omit<typeof payrollLines.$inferSelect, "payrollId"> & { name: string };

/** The clinic a run pays for, or null for all of them together. */
export type PayScope = string | null;
/** Runs that could pay for the same thing as one of this scope: either pays everybody, or both the same clinic. */
export const sameRuns = (scope: PayScope) => (scope ? or(isNull(payrolls.branchId), eq(payrolls.branchId, scope)) : undefined);
/** Whether somebody's hours are for this clinic to pay. */
const homeIs = (scope: PayScope, home: string | null) => !scope || (home ?? MAIN_BRANCH_ID) === scope;

/** The rates that apply to somebody: their shared profile's, or their own. */
async function ratesOf(tx: Database) {
  const rows = await tx
    .select({ pay: employeePay, profile: payProfiles })
    .from(employeePay)
    .leftJoin(payProfiles, eq(payProfiles.id, employeePay.profileId));
  return new Map(
    rows.map(({ pay, profile }) => [
      pay.userId,
      {
        hourly: pay.hourly, fixed: pay.fixed, higherOf: pay.higherOf,
        // Their own, whatever profile the other rates come from.
        cutServiceBps: pay.cutServiceBps, cutProductBps: pay.cutProductBps,
        service: (profile ?? pay).service, product: (profile ?? pay).product, packageSale: (profile ?? pay).packageSale,
      },
    ]),
  );
}

type LineRow = typeof ticketLines.$inferSelect;
type TicketRow = typeof tickets.$inferSelect;

/** What one visit out of a package is worth: its share of what the package cost. */
async function visitValues(tx: Database, itemIds: string[]): Promise<Map<string, number>> {
  if (itemIds.length === 0) return new Map();
  const wanted = tx.select({ id: clientPackageItems.clientPackageId }).from(clientPackageItems).where(inArray(clientPackageItems.id, itemIds));
  const rows = await tx
    .select({
      id: clientPackageItems.id, pack: clientPackages.id, price: clientPackages.price, qty: clientPackageItems.qty,
      listed: sql<string>`coalesce(${services.price}, ${items.defaultPrice}, 0)`,
    })
    .from(clientPackageItems)
    .innerJoin(clientPackages, eq(clientPackages.id, clientPackageItems.clientPackageId))
    .leftJoin(services, eq(services.id, clientPackageItems.serviceId))
    .leftJoin(items, eq(items.id, clientPackageItems.itemId))
    .where(inArray(clientPackages.id, wanted));
  const out = new Map<string, number>();
  for (const pack of groupBy(rows, (r) => r.pack).values()) {
    const full = pack.reduce((sum, r) => sum + r.qty * Number(r.listed), 0);
    const visits = pack.reduce((sum, r) => sum + r.qty, 0);
    for (const r of pack) out.set(r.id, Math.floor(full > 0 ? (r.price * Number(r.listed)) / full : r.price / visits));
  }
  return out;
}

type CutHolder = { userId: string; cutServiceBps: number; cutProductBps: number };
const cutKey = (userId: string, line: Pick<PaidLine, "ticket" | "kind" | "name">) => `${userId}|${line.ticket}|${line.kind}|${line.name}`;

/** The cuts earlier runs paid: only these can be taken back. */
async function paidCuts(tx: Database, holders: readonly CutHolder[]): Promise<Set<string>> {
  if (holders.length === 0) return new Set();
  const rows = await tx
    .select({ userId: payrollLines.userId, detail: payrollLines.detail })
    .from(payrollLines)
    .innerJoin(payrolls, eq(payrolls.id, payrollLines.payrollId))
    .where(and(isNull(payrolls.voidedAt), inArray(payrollLines.userId, holders.map((h) => h.userId))));
  return new Set(rows.flatMap((r) => (r.detail as PaidLine[]).filter((d) => isCut(d.kind)).map((d) => cutKey(r.userId, d))));
}

/**
 * Every line somebody is paid commission for in these days, by person, and the
 * cuts of those who earn one on every sale.
 */
async function earnedLines(
  tx: Database, from: string, to: string, options: ClinicOptions["payroll"], scope: PayScope, holders: readonly CutHolder[],
): Promise<{ earned: Map<string, PayLine[]>; cuts: Map<string, PaidLine[]> }> {
  // Money taken back for a visit nobody was paid for takes nothing back.
  const paidBefore = sql`exists (select 1 from clinic.payrolls p where p.voided_at is null and (p.branch_id is null or p.branch_id = "clinic"."tickets"."branch_id") and ${localDay(tickets.closedAt)} between p.from_day and p.to_day)`;
  const here = scope ? eq(tickets.branchId, scope) : undefined;
  const inRange = between(tickets.closedAt, from, to);
  const undone = and(eq(tickets.status, "voided"), between(tickets.endedAt, from, to), sql`not (${inRange})`, paidBefore);

  const [closed, back] = await Promise.all([
    tx.select().from(tickets).where(and(isNotNull(tickets.closedAt), here, or(and(eq(tickets.status, "closed"), inRange), undone))),
    tx
      .select({ refund: refunds, day: sql<string>`${localDay(refunds.createdAt)}::text`, ticket: tickets })
      .from(refunds)
      .innerJoin(tickets, eq(tickets.id, refunds.ticketId))
      .where(and(between(refunds.createdAt, from, to), here, or(inRange, paidBefore))),
  ]);
  const all = new Map<string, TicketRow>([...closed, ...back.map((b) => b.ticket)].map((t) => [t.id, t]));
  if (all.size === 0) return { earned: new Map(), cuts: new Map() };
  const ids = [...all.keys()];
  const saleIds = [...all.values()].flatMap((t) => (t.saleId ? [t.saleId] : []));

  const [lines, days, serviceRows, exceptions, terms, costs] = await Promise.all([
    tx.select().from(ticketLines).where(inArray(ticketLines.ticketId, ids)).orderBy(asc(ticketLines.sortOrder)),
    tx
      .select({ id: tickets.id, number: tickets.ticketNumber, closed: sql<string>`${localDay(tickets.closedAt)}::text`, ended: sql<string | null>`${localDay(tickets.endedAt)}::text` })
      .from(tickets).where(inArray(tickets.id, ids)),
    tx.select().from(services),
    tx.select().from(payExceptions),
    tx.select().from(serviceStaffTerms),
    saleIds.length
      ? tx
          .select({
            saleId: saleLines.saleId, itemId: saleLines.itemId,
            cost: sql<number>`(sum(${saleLines.unitCostSnapshot} * ${saleLines.qty}) / sum(${saleLines.qty}))::float8`,
          })
          .from(saleLines).where(inArray(saleLines.saleId, saleIds)).groupBy(saleLines.saleId, saleLines.itemId)
      : Promise.resolve([]),
  ]);
  const visits = await visitValues(tx, lines.flatMap((l) => (l.redeemsItemId ? [l.redeemsItemId] : [])));
  const memberIds = lines.flatMap((l) => (l.kind === "service" && l.membershipId ? [l.membershipId] : []));
  const memberPay = memberIds.length
    ? await tx
        .select({ membershipId: memberships.id, serviceId: membershipPlanServices.serviceId, commission: membershipPlanServices.commission })
        .from(memberships)
        .innerJoin(membershipPlanServices, eq(membershipPlanServices.planId, memberships.planId))
        .where(inArray(memberships.id, memberIds))
    : [];
  const byTicket = groupBy(lines, (l) => l.ticketId);
  const service = new Map(serviceRows.map((s) => [s.id, s]));
  const dayOf = new Map(days.map((d) => [d.id, d]));

  const describe = (ticket: TicketRow, line: LineRow, employeeId: string) => {
    const shares = lineShares(byTicket.get(ticket.id)!, {
      servicesTax: ticket.servicesTax ?? 0,
      productsTax: (ticket.taxAmount ?? 0) - (ticket.servicesTax ?? 0),
      taxMode: ticket.taxMode,
      extraTaxes: ticket.extraTaxes,
    });
    const net = shares.get(line.id)!.net;
    const gross = line.qty * line.unitPrice;
    const after = gross - line.discount;
    const own = exceptions.filter((e) => (line.serviceId ? e.serviceId === line.serviceId : line.itemId != null && e.itemId === line.itemId));
    const listed = line.serviceId ? service.get(line.serviceId) : undefined;
    const visit = line.kind === "service" && line.redeemsItemId ? (visits.get(line.redeemsItemId) ?? 0) * line.qty : null;
    let base = visit ?? (options.originalPrice ? (after > 0 ? Math.round((net * gross) / after) : gross) : net);
    if (line.kind === "product" && options.productOn === "profit") {
      const cost = costs.find((c) => c.saleId === ticket.saleId && c.itemId === line.itemId)?.cost ?? 0;
      base = Math.max(0, base - Math.round(cost * line.qty));
    }
    const member = line.kind === "service" && line.membershipId
      ? (memberPay.find((m) => m.membershipId === line.membershipId && m.serviceId === line.serviceId)?.commission ?? 0)
      : null;
    return {
      net,
      /** What a cut is a share of: after discounts and without tax. */
      sale: visit ?? net,
      line: {
        ticket: dayOf.get(ticket.id)!.number, name: line.name,
        kind: line.kind === "service" ? ("service" as const) : line.kind === "product" ? ("product" as const) : ("package" as const),
        base, units: line.qty,
        exception: own.find((e) => e.userId === employeeId) ?? own.find((e) => e.userId == null) ?? null,
        flat: member,
        backbar: member == null
          ? (terms.find((x) => x.serviceId === line.serviceId && x.userId === employeeId)?.backbar ?? listed?.backbar)
          : 0, backbarAfter: listed?.backbarAfter, bonus: listed?.bonus,
      },
    };
  };

  const out = new Map<string, PayLine[]>();
  const add = (employeeId: string, line: PayLine) => out.set(employeeId, [...(out.get(employeeId) ?? []), line]);
  const paid = await paidCuts(tx, holders);
  const cuts = new Map<string, PaidLine[]>();
  /** `earlier`: from before these days, so there is only something to take back if it was paid. */
  const cut = (line: LineRow, ticket: TicketRow, day: string, sale: (holder: string) => number, earlier: boolean) => {
    if (line.kind !== "service" && line.kind !== "product") return;
    for (const holder of holders) {
      const bps = line.kind === "service" ? holder.cutServiceBps : holder.cutProductBps;
      if (bps === 0) continue;
      const base = sale(holder.userId);
      const entry: PaidLine = {
        day, ticket: dayOf.get(ticket.id)!.number, name: line.name,
        kind: line.kind === "service" ? "cutService" : "cutProduct", base, commission: applyRateBps(base, bps), bonus: 0,
      };
      if (base === 0 || (earlier && !paid.has(cutKey(holder.userId, entry)))) continue;
      cuts.set(holder.userId, [...(cuts.get(holder.userId) ?? []), entry]);
    }
  };
  for (const ticket of closed) {
    const sign = ticket.status === "voided" ? -1 : 1;
    const day = sign === 1 ? dayOf.get(ticket.id)!.closed : dayOf.get(ticket.id)!.ended!;
    for (const line of byTicket.get(ticket.id) ?? []) {
      if (line.kind === "gift_card" || line.kind === "credit") continue;
      cut(line, ticket, day, (holder) => sign * describe(ticket, line, holder).sale, sign === -1);
      if (!line.employeeId) continue;
      const { line: own } = describe(ticket, line, line.employeeId);
      add(line.employeeId, { ...own, day, base: sign * own.base, units: sign * own.units });
    }
  }
  for (const { refund, day, ticket } of back) {
    const line = byTicket.get(ticket.id)?.find((l) => l.id === refund.lineId);
    if (!line || line.kind === "gift_card" || line.kind === "credit") continue;
    const part = (net: number) => (net > 0 ? Math.min(1, refund.net / net) : 0);
    const closedOn = dayOf.get(ticket.id)!.closed;
    cut(line, ticket, day, (holder) => {
      const of = describe(ticket, line, holder);
      return -Math.round(of.sale * part(of.net));
    }, closedOn < from || closedOn > to);
    if (!refund.employeeId) continue;
    const { line: own, net } = describe(ticket, line, refund.employeeId);
    add(refund.employeeId, { ...own, day, base: -Math.round(own.base * part(net)), units: -own.units * part(net) });
  }
  return { earned: out, cuts };
}

/**
 * Each person's paid minutes on each day between two, from the time clock and
 * from attendance together; `paidDays` says which of the two counts.
 */
export async function workedDays(tx: Database, from: string, to: string, userId?: string): Promise<Map<string, PaidDay[]>> {
  const [clock, attended] = [
    await tx
      .select({
        userId: timeEntries.userId, day: sql<string>`${localDay(timeEntries.inAt)}::text`, minutes: entryMinutes,
        byManager: sql<boolean>`${timeEntries.createdBy} <> ${timeEntries.userId}`,
      })
      .from(timeEntries)
      .where(and(isNull(timeEntries.voidedAt), isNotNull(timeEntries.outAt), between(timeEntries.inAt, from, to), userId ? eq(timeEntries.userId, userId) : undefined)),
    await attendedMinutes(tx, from, to, userId ? [userId] : undefined),
  ];
  const out = new Map<string, PaidDay[]>();
  for (const id of new Set([...clock, ...attended].map((row) => row.userId))) {
    out.set(id, paidDays(clock.filter((c) => c.userId === id), attended.filter((a) => a.userId === id)));
  }
  return out;
}

/** What a run over these days would leave out or get wrong, unless it is seen to first. */
export async function payrollWarnings(tx: Database, from: string, to: string, scope: PayScope = null) {
  const all = await tx
    .select({ userId: attendanceProfiles.userId, employeeId: attendanceProfiles.employeeId, home: clinicEmployees.branchId })
    .from(attendanceProfiles)
    .leftJoin(clinicEmployees, eq(clinicEmployees.userId, attendanceProfiles.employeeId));
  // Somebody on no staff list could be anybody's, so every clinic hears of them.
  const linked = all.filter((l) => !l.employeeId || homeIs(scope, l.home));
  const ours = new Set(linked.map((l) => l.userId));
  const stretches = (await tx
    .select({ userId: attendanceSessions.userId, open: sql<boolean>`${attendanceSessions.checkOutAt} is null` })
    .from(attendanceSessions)
    .where(and(gte(attendanceSessions.workDate, from), lte(attendanceSessions.workDate, to)))).filter((s) => !scope || ours.has(s.userId));
  const claims = (await tx
    .select({ userId: attendanceOvertime.userId })
    .from(attendanceOvertime)
    .where(and(eq(attendanceOvertime.status, "pending"), gte(attendanceOvertime.workDate, from), lte(attendanceOvertime.workDate, to)))).filter((c) => !scope || ours.has(c.userId));
  const unlinked = new Set(linked.filter((l) => !l.employeeId).map((l) => l.userId));
  return {
    pendingOvertime: claims.length,
    openStretches: stretches.filter((s) => s.open).length,
    /** People who checked in but are nobody on the staff list, so are paid for none of it. */
    unlinked: new Set(stretches.filter((s) => unlinked.has(s.userId)).map((s) => s.userId)).size,
  };
}

export async function calculatePay(tx: Database, from: string, to: string, scope: PayScope = null): Promise<PayrollPerson[]> {
  const options = (await loadOptions(tx, scope ?? MAIN_BRANCH_ID)).payroll;
  const rates = await ratesOf(tx);
  const people = await tx.select().from(clinicEmployees).where(eq(clinicEmployees.contractor, false)).orderBy(asc(clinicEmployees.displayName));
  // Their own clinic's sales only, while the clinics are kept separate.
  const holders = people.flatMap((person) => {
    const r = rates.get(person.userId);
    return r && homeIs(scope, person.branchId) && (r.cutServiceBps > 0 || r.cutProductBps > 0)
      ? [{ userId: person.userId, cutServiceBps: r.cutServiceBps, cutProductBps: r.cutProductBps }]
      : [];
  });
  const [{ earned, cuts }, hours, tips] = [
    await earnedLines(tx, from, to, options, scope, holders),
    await workedDays(tx, from, to),
    await tx
      .select({ userId: ticketTips.employeeId, amount: sql<string>`sum(${ticketTips.amount})` })
      .from(ticketTips)
      .innerJoin(tickets, eq(tickets.id, ticketTips.ticketId))
      .where(owedTips(from, to, scope))
      .groupBy(ticketTips.employeeId),
  ];
  return people
    .map((person): PayrollPerson => {
      const own = homeIs(scope, person.branchId);
      const agreed = rates.get(person.userId) ?? { hourly: null, fixed: 0, higherOf: false, service: NONE, product: NONE, packageSale: NONE };
      // Somebody else's clinic pays their hours; here they earn what they did here.
      const rate = own ? agreed : { ...agreed, hourly: null, fixed: 0, higherOf: false };
      const worked = (own ? (hours.get(person.userId) ?? []) : []).map((d) => ({ day: daysBetween(from, d.day), minutes: d.minutes }));
      const { regularMinutes, overtimeMinutes, wage } = wageFor(worked, rate.hourly, options.overtime);
      const detail = [...payLines(earned.get(person.userId) ?? [], rate), ...(cuts.get(person.userId) ?? [])];
      const sum = (kind: string | null, pick: "base" | "commission" | "bonus") =>
        detail.filter((d) => !kind || d.kind === kind).reduce((total, d) => total + d[pick], 0);
      const commission = sum(null, "commission");
      const bonus = sum(null, "bonus");
      const tip = Number(tips.find((x) => x.userId === person.userId)?.amount ?? 0);
      // Whichever is higher, in place of both.
      const wageWins = rate.higherOf && wage >= commission + bonus;
      const paid = {
        wage: rate.higherOf && !wageWins ? 0 : wage,
        commission: wageWins ? 0 : commission,
        bonus: wageWins ? 0 : bonus,
      };
      return {
        userId: person.userId, name: person.displayName, regularMinutes, overtimeMinutes, ...paid, fixed: rate.fixed,
        serviceSales: sum("service", "base"), productSales: sum("product", "base"), tips: tip,
        total: paid.wage + rate.fixed + paid.commission + paid.bonus + tip, detail,
      };
    })
    .filter((p) => p.total !== 0 || p.regularMinutes + p.overtimeMinutes > 0 || p.detail.length > 0);
}

const owedTips = (from: string, to: string, scope: PayScope) =>
  and(
    eq(ticketTips.kind, "withheld"), isNull(ticketTips.settledAt), isNull(ticketTips.removedAt),
    eq(tickets.status, "closed"), between(tickets.closedAt, from, to), scope ? eq(tickets.branchId, scope) : undefined,
  );

export type PayrollInput = { from: string; to: string; payDay: string; comment?: string | null };
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/u.test(d) && !Number.isNaN(Date.parse(d));

const lockPayroll = (tx: Database) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('clinic_payroll'))`);

export async function runPayroll(tx: Database, input: PayrollInput, actorId: string, scope: PayScope = null) {
  await lockPayroll(tx);
  return writeRun(tx, input, actorId, scope);
}

async function writeRun(tx: Database, input: PayrollInput, actorId: string, scope: PayScope) {
  if (![input.from, input.to, input.payDay].every(isDay) || input.to < input.from || input.to > today()) throw new ClinicError("invalid_date");
  if (daysBetween(input.from, input.to) > 92) throw new ClinicError("payroll_too_long");
  const [clash] = await tx
    .select({ id: payrolls.id }).from(payrolls)
    .where(and(isNull(payrolls.voidedAt), sameRuns(scope), lte(payrolls.fromDay, input.to), gte(payrolls.toDay, input.from))).limit(1);
  // The same visit would be paid for twice.
  if (clash) throw new ClinicError("payroll_overlap");
  const people = await calculatePay(tx, input.from, input.to, scope);
  if (people.length === 0) throw new ClinicError("payroll_empty");
  const [run] = await tx
    .insert(payrolls)
    .values({ branchId: scope, fromDay: input.from, toDay: input.to, payDay: input.payDay, comment: input.comment?.trim().slice(0, 300) || null, createdBy: actorId })
    .returning();
  await tx.insert(payrollLines).values(
    people.map((p) => ({
      payrollId: run.id, userId: p.userId, regularMinutes: p.regularMinutes, overtimeMinutes: p.overtimeMinutes, wage: p.wage, fixed: p.fixed,
      serviceSales: p.serviceSales, productSales: p.productSales, commission: p.commission, bonus: p.bonus, tips: p.tips, total: p.total, detail: p.detail,
    })),
  );
  const due = tx.select({ id: ticketTips.id }).from(ticketTips).innerJoin(tickets, eq(tickets.id, ticketTips.ticketId))
    .where(and(owedTips(input.from, input.to, scope), inArray(ticketTips.employeeId, people.map((p) => p.userId))));
  await tx.update(ticketTips).set({ settledAt: new Date(), settledBy: actorId, payrollId: run.id }).where(inArray(ticketTips.id, due));
  return { ...run, total: people.reduce((sum, p) => sum + p.total, 0) };
}

async function takeBack(tx: Database, id: string, actorId: string) {
  await lockPayroll(tx);
  const [run] = await tx.select().from(payrolls).where(eq(payrolls.id, id)).for("update");
  if (!run || run.voidedAt) throw new ClinicError("not_found");
  const [later] = await tx
    .select({ id: payrolls.id }).from(payrolls)
    .where(and(isNull(payrolls.voidedAt), ne(payrolls.id, id), sameRuns(run.branchId), sql`${payrolls.fromDay} > ${run.toDay}`)).limit(1);
  if (later) throw new ClinicError("payroll_not_last");
  await tx.update(payrolls).set({ voidedAt: new Date(), voidedBy: actorId }).where(eq(payrolls.id, id));
  await tx.update(ticketTips).set({ settledAt: null, settledBy: null, payrollId: null }).where(eq(ticketTips.payrollId, id));
  return run;
}

export const voidPayroll = takeBack;

/** Works the same period out again, with today's rates and corrections. */
export async function recalculatePayroll(tx: Database, id: string, actorId: string) {
  const old = await takeBack(tx, id, actorId);
  return writeRun(tx, { from: old.fromDay, to: old.toDay, payDay: old.payDay, comment: old.comment }, actorId, old.branchId);
}

/** The period to offer next: from the day after the last run, one cycle long. */
export async function nextPeriod(tx: Database, scope: PayScope = null): Promise<{ from: string; to: string }> {
  const { cycle } = (await loadOptions(tx, scope ?? MAIN_BRANCH_ID)).payroll;
  const [last] = await tx.select({ to: payrolls.toDay }).from(payrolls).where(and(isNull(payrolls.voidedAt), sameRuns(scope))).orderBy(desc(payrolls.toDay)).limit(1);
  const day = today();
  if (cycle === "month") {
    const from = last ? addDays(last.to, 1) : `${day.slice(0, 8)}01`;
    const to = addDays(addMonths(from, 1), -1);
    return { from: from > day ? day : from, to: to > day ? day : to };
  }
  const length = Number(cycle) * 7;
  const from = last ? addDays(last.to, 1) : addDays(day, 1 - length);
  const to = addDays(from, length - 1);
  return { from: from > day ? day : from, to: to > day ? day : to };
}

/* ------------------------------------------------------------------- rates */

const share = (n: number) => Number.isInteger(n) && n >= 0 && n <= 10_000;

/** A rule as it will be stored; brackets sorted, and starting from zero. */
export function cleanRule(rule: CommissionRule): CommissionRule {
  if (rule.mode === "none") return NONE;
  if (rule.mode === "fixed") {
    if (!share(rule.bps)) throw new ClinicError("invalid_percent");
    return { mode: "fixed", bps: rule.bps, tiers: [] };
  }
  if (rule.mode === "amount") {
    const amount = rule.amount ?? 0;
    if (!Number.isSafeInteger(amount) || amount < 0) throw new ClinicError("invalid_amount");
    return { mode: "amount", bps: 0, amount, tiers: [] };
  }
  const tiers = [...rule.tiers].sort((a, b) => a.from - b.from);
  if (tiers.length === 0 || tiers.length > 12) throw new ClinicError("invalid_scale");
  if (tiers[0].from !== 0 || new Set(tiers.map((t) => t.from)).size !== tiers.length) throw new ClinicError("invalid_scale");
  if (tiers.some((t) => !Number.isSafeInteger(t.from) || t.from < 0 || !share(t.bps))) throw new ClinicError("invalid_percent");
  return { mode: rule.mode, bps: 0, tiers: tiers.map(({ from, bps }) => ({ from, bps })) };
}

export type PayRules = { service: CommissionRule; product: CommissionRule; packageSale: CommissionRule };
const cleanRules = (r: PayRules) => ({ service: cleanRule(r.service), product: cleanRule(r.product), packageSale: cleanRule(r.packageSale) });

export async function savePayProfile(tx: Database, input: PayRules & { id?: string | null; name: string }, branchId: string) {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new ClinicError("name_required");
  const values = { name, ...cleanRules(input) };
  const [row] = input.id
    ? await tx.update(payProfiles).set(values).where(eq(payProfiles.id, input.id)).returning()
    : await tx.insert(payProfiles).values({ ...values, branchId }).returning();
  if (!row) throw new ClinicError("not_found");
  return row;
}

export async function archivePayProfile(tx: Database, id: string) {
  const [row] = await tx.update(payProfiles).set({ archivedAt: new Date() }).where(and(eq(payProfiles.id, id), isNull(payProfiles.archivedAt))).returning();
  if (!row) throw new ClinicError("not_found");
  // Whoever is on it still has to be paid something: it must not be in use.
  if ((await tx.$count(employeePay, eq(employeePay.profileId, id))) > 0) throw new ClinicError("profile_in_use");
  return row;
}

export type ExceptionInput = { serviceId?: string | null; itemId?: string | null; percent: boolean; value: number };
export type EmployeePayInput = PayRules & {
  userId: string; hourly: number | null; fixed: number; higherOf: boolean; profileId: string | null; exceptions: ExceptionInput[];
  /** A share of every sale, in basis points. Left out is none. */
  cutServiceBps?: number; cutProductBps?: number;
};

export async function saveEmployeePay(tx: Database, input: EmployeePayInput, actorId: string, branchId: string) {
  const [person] = await tx.select({ id: clinicEmployees.userId }).from(clinicEmployees).where(eq(clinicEmployees.userId, input.userId)).for("update");
  if (!person) throw new ClinicError("employee_not_found");
  if (input.hourly != null && !(Number.isInteger(input.hourly) && input.hourly >= 0)) throw new ClinicError("invalid_amount");
  if (!Number.isSafeInteger(input.fixed)) throw new ClinicError("invalid_amount");
  if (input.profileId) {
    const [profile] = await tx.select().from(payProfiles).where(eq(payProfiles.id, input.profileId));
    if (!profile || profile.archivedAt) throw new ClinicError("not_found");
    const [had] = await tx.select({ id: employeePay.profileId }).from(employeePay).where(eq(employeePay.userId, input.userId));
    if (had?.id !== profile.id) await assertListed(tx, payProfiles, [profile.id], branchId, "not_found");
  }
  const { cutServiceBps = 0, cutProductBps = 0 } = input;
  if (!share(cutServiceBps) || !share(cutProductBps)) throw new ClinicError("invalid_percent");
  const values = {
    cutServiceBps, cutProductBps,
    hourly: input.hourly, fixed: input.fixed, higherOf: input.higherOf && input.hourly != null, profileId: input.profileId,
    ...cleanRules(input), updatedBy: actorId, updatedAt: new Date(),
  };
  const [row] = await tx.insert(employeePay).values({ userId: input.userId, ...values })
    .onConflictDoUpdate({ target: employeePay.userId, set: values }).returning();
  await savePayExceptions(tx, input.userId, input.exceptions, branchId);
  return row;
}

/** Rates for a service or product on this clinic's lists. */
export const exceptionsAt = (tx: Database, branchId: string) =>
  or(
    inArray(payExceptions.serviceId, tx.select({ id: services.id }).from(services).where(listedAt(services, branchId))),
    inArray(payExceptions.itemId, tx.select({ id: items.id }).from(items).where(listedAt(items, branchId))),
  );

/**
 * Somebody's own rates for single services and products; null is everybody's.
 * Replaces the ones for what this clinic does and sells, which is all its screen
 * shows: what somebody is paid for another, separate clinic's services stays.
 */
export async function savePayExceptions(tx: Database, userId: string | null, list: readonly ExceptionInput[], branchId: string) {
  const keys = list.map((e) => e.serviceId ?? e.itemId ?? "");
  if (list.some((e) => !e.serviceId === !e.itemId) || new Set(keys).size !== keys.length) throw new ClinicError("service_twice");
  if (list.some((e) => !Number.isSafeInteger(e.value) || e.value < 0 || (e.percent && e.value > 10_000))) throw new ClinicError("invalid_percent");
  await assertListed(tx, services, list.map((e) => e.serviceId), branchId, "service_not_found");
  await assertListed(tx, items, list.filter((e) => !e.serviceId).map((e) => e.itemId), branchId, "item_not_found");
  await tx.delete(payExceptions).where(and(userId ? eq(payExceptions.userId, userId) : isNull(payExceptions.userId), exceptionsAt(tx, branchId)));
  if (list.length > 0) {
    await tx.insert(payExceptions).values(list.map((e) => ({
      userId, serviceId: e.serviceId ?? null, itemId: e.serviceId ? null : e.itemId, percent: e.percent, value: e.value,
    })));
  }
}
