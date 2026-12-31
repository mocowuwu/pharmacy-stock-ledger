import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  attendanceOvertime, attendanceSessions, clientPackageItems, clientPackages, clinicEmployees, employeePay, items, membershipPlanServices, memberships,
  payExceptions, payProfiles, payrollLines, payrolls, refunds, saleLines, services, serviceStaffTerms, ticketLines, tickets, ticketTips, timeEntries, users,
} from "@/db/schema";
import { sweep } from "@/lib/attendance/service";
import { summariseSession } from "@/lib/attendance/summary";
import { addDays, daysBetween, pharmacyTimezone, today } from "@/lib/format/date";
import type { CommissionRule } from "./enums";
import { ClinicError } from "./errors";
import { addMonths } from "./memberships";
import { loadOptions, type ClinicOptions } from "./options";
import { payLines, wageFor, type PayLine } from "./pay";
import { entryMinutes } from "./timeclock";
import { lineShares } from "./totals";

/**
 * Payroll: wages from the time clock or attendance, commission from closed tickets, and the
 * tips the clinic is holding for each person.
 *
 * A run is a statement of what was owed on the day it was worked out, so it is
 * never edited. Working it out again voids it and writes another; only the
 * latest can be, since the ones before it have been paid.
 *
 * Somebody linked to a Confi-D account is paid for attendance alone -- never
 * both, or a day recorded twice would be paid twice.
 */

const NONE: CommissionRule = { mode: "none", bps: 0, tiers: [] };
const localDay = (column: unknown) => sql<string>`(${column} at time zone ${pharmacyTimezone()})::date`;
const between = (column: unknown, from: string, to: string) => sql`${localDay(column)} between ${from} and ${to}`;

export type PayrollPerson = Omit<typeof payrollLines.$inferSelect, "payrollId"> & { name: string };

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
        hourly: pay.hourly, fixed: pay.fixed, higherOf: pay.higherOf, attendanceUserId: pay.attendanceUserId,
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
  for (const pack of Map.groupBy(rows, (r) => r.pack).values()) {
    const full = pack.reduce((sum, r) => sum + r.qty * Number(r.listed), 0);
    const visits = pack.reduce((sum, r) => sum + r.qty, 0);
    for (const r of pack) out.set(r.id, Math.floor(full > 0 ? (r.price * Number(r.listed)) / full : r.price / visits));
  }
  return out;
}

/** Every line somebody is paid commission for in these days, by person. */
async function earnedLines(tx: Database, from: string, to: string, options: ClinicOptions["payroll"]): Promise<Map<string, PayLine[]>> {
  // Money taken back for a visit nobody was paid for takes nothing back.
  const paidBefore = sql`exists (select 1 from clinic.payrolls p where p.voided_at is null and ${localDay(tickets.closedAt)} between p.from_day and p.to_day)`;
  const inRange = between(tickets.closedAt, from, to);
  const undone = and(eq(tickets.status, "voided"), between(tickets.endedAt, from, to), sql`not (${inRange})`, paidBefore);

  const [closed, back] = await Promise.all([
    tx.select().from(tickets).where(and(isNotNull(tickets.closedAt), or(and(eq(tickets.status, "closed"), inRange), undone))),
    tx
      .select({ refund: refunds, day: sql<string>`${localDay(refunds.createdAt)}::text`, ticket: tickets })
      .from(refunds)
      .innerJoin(tickets, eq(tickets.id, refunds.ticketId))
      .where(and(between(refunds.createdAt, from, to), isNotNull(refunds.employeeId), or(inRange, paidBefore))),
  ]);
  const all = new Map<string, TicketRow>([...closed, ...back.map((b) => b.ticket)].map((t) => [t.id, t]));
  if (all.size === 0) return new Map();
  const ids = [...all.keys()];
  const saleIds = [...all.values()].flatMap((t) => (t.saleId ? [t.saleId] : []));

  const [lines, days, serviceRows, exceptions, terms, costs] = await Promise.all([
    tx.select().from(ticketLines).where(inArray(ticketLines.ticketId, ids)).orderBy(asc(ticketLines.sortOrder)),
    tx
      .select({ id: tickets.id, closed: sql<string>`${localDay(tickets.closedAt)}::text`, ended: sql<string | null>`${localDay(tickets.endedAt)}::text` })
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
  const byTicket = Map.groupBy(lines, (l) => l.ticketId);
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
      line: {
        ticket: ticket.ticketNumber, name: line.name,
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
  for (const ticket of closed) {
    const sign = ticket.status === "voided" ? -1 : 1;
    const day = sign === 1 ? dayOf.get(ticket.id)!.closed : dayOf.get(ticket.id)!.ended!;
    for (const line of byTicket.get(ticket.id) ?? []) {
      if (!line.employeeId || line.kind === "gift_card" || line.kind === "credit") continue;
      const { line: paid } = describe(ticket, line, line.employeeId);
      add(line.employeeId, { ...paid, day, base: sign * paid.base, units: sign * paid.units });
    }
  }
  for (const { refund, day, ticket } of back) {
    const line = byTicket.get(ticket.id)?.find((l) => l.id === refund.lineId);
    if (!line || line.kind === "gift_card" || line.kind === "credit") continue;
    const { line: paid, net } = describe(ticket, line, refund.employeeId!);
    const part = net > 0 ? Math.min(1, refund.net / net) : 0;
    add(refund.employeeId!, { ...paid, day, base: -Math.round(paid.base * part), units: -paid.units * part });
  }
  return out;
}

/**
 * Finished stretches of attendance in these days: the part inside the shift,
 * and the overtime somebody approved. Pending, rejected and unasked time is
 * not paid; someone still checked in is not counted yet.
 */
async function attendedTime(tx: Database, userIds: string[], from: string, to: string) {
  if (userIds.length === 0) return [];
  const sessions = await tx
    .select().from(attendanceSessions)
    .where(and(
      inArray(attendanceSessions.userId, userIds), isNotNull(attendanceSessions.checkOutAt),
      gte(attendanceSessions.workDate, from), lte(attendanceSessions.workDate, to),
    ));
  if (sessions.length === 0) return [];
  const claims = await tx.select().from(attendanceOvertime).where(inArray(attendanceOvertime.sessionId, sessions.map((s) => s.id)));
  const bySession = Map.groupBy(claims, (c) => c.sessionId);
  return sessions.map((s) => ({
    userId: s.userId,
    day: s.workDate,
    minutes: summariseSession(s, bySession.get(s.id) ?? [], s.checkOutAt!).workedMinutes,
  }));
}

export async function calculatePay(tx: Database, from: string, to: string): Promise<PayrollPerson[]> {
  const options = (await loadOptions(tx)).payroll;
  const [people, rates, earned, clock, tips] = [
    await tx.select().from(clinicEmployees).where(eq(clinicEmployees.contractor, false)).orderBy(asc(clinicEmployees.displayName)),
    await ratesOf(tx),
    await earnedLines(tx, from, to, options),
    await tx
      .select({ userId: timeEntries.userId, day: sql<string>`${localDay(timeEntries.inAt)}::text`, minutes: entryMinutes })
      .from(timeEntries)
      .where(and(isNull(timeEntries.voidedAt), isNotNull(timeEntries.outAt), between(timeEntries.inAt, from, to))),
    await tx
      .select({ userId: ticketTips.employeeId, amount: sql<string>`sum(${ticketTips.amount})` })
      .from(ticketTips)
      .innerJoin(tickets, eq(tickets.id, ticketTips.ticketId))
      .where(owedTips(from, to))
      .groupBy(ticketTips.employeeId),
  ];
  const attended = await attendedTime(tx, [...rates.values()].flatMap((r) => (r.attendanceUserId ? [r.attendanceUserId] : [])), from, to);
  return people
    .map((person): PayrollPerson => {
      const rate = rates.get(person.userId) ?? { hourly: null, fixed: 0, higherOf: false, service: NONE, product: NONE, packageSale: NONE, attendanceUserId: null };
      const source = rate.attendanceUserId ? attended : clock;
      const worked = source.filter((c) => c.userId === (rate.attendanceUserId ?? person.userId)).map((c) => ({ day: daysBetween(from, c.day), minutes: c.minutes }));
      const { regularMinutes, overtimeMinutes, wage } = wageFor(worked, rate.hourly, options.overtime);
      const detail = payLines(earned.get(person.userId) ?? [], rate);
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

const owedTips = (from: string, to: string) =>
  and(
    eq(ticketTips.kind, "withheld"), isNull(ticketTips.settledAt), isNull(ticketTips.removedAt),
    eq(tickets.status, "closed"), between(tickets.closedAt, from, to),
  );

export type PayrollInput = { from: string; to: string; payDay: string; comment?: string | null };
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/u.test(d) && !Number.isNaN(Date.parse(d));

const lockPayroll = (tx: Database) => tx.execute(sql`select pg_advisory_xact_lock(hashtext('clinic_payroll'))`);

export async function runPayroll(tx: Database, input: PayrollInput, actorId: string) {
  await lockPayroll(tx);
  return writeRun(tx, input, actorId);
}

async function writeRun(tx: Database, input: PayrollInput, actorId: string) {
  if (![input.from, input.to, input.payDay].every(isDay) || input.to < input.from || input.to > today()) throw new ClinicError("invalid_date");
  if (daysBetween(input.from, input.to) > 92) throw new ClinicError("payroll_too_long");
  const [clash] = await tx
    .select({ id: payrolls.id }).from(payrolls)
    .where(and(isNull(payrolls.voidedAt), lte(payrolls.fromDay, input.to), gte(payrolls.toDay, input.from))).limit(1);
  // The same visit would be paid for twice.
  if (clash) throw new ClinicError("payroll_overlap");
  // Close what nobody checked out of, or those hours would be left out.
  await sweep(tx);
  const people = await calculatePay(tx, input.from, input.to);
  if (people.length === 0) throw new ClinicError("payroll_empty");
  const [run] = await tx
    .insert(payrolls)
    .values({ fromDay: input.from, toDay: input.to, payDay: input.payDay, comment: input.comment?.trim().slice(0, 300) || null, createdBy: actorId })
    .returning();
  await tx.insert(payrollLines).values(
    people.map((p) => ({
      payrollId: run.id, userId: p.userId, regularMinutes: p.regularMinutes, overtimeMinutes: p.overtimeMinutes, wage: p.wage, fixed: p.fixed,
      serviceSales: p.serviceSales, productSales: p.productSales, commission: p.commission, bonus: p.bonus, tips: p.tips, total: p.total, detail: p.detail,
    })),
  );
  const due = tx.select({ id: ticketTips.id }).from(ticketTips).innerJoin(tickets, eq(tickets.id, ticketTips.ticketId))
    .where(and(owedTips(input.from, input.to), inArray(ticketTips.employeeId, people.map((p) => p.userId))));
  await tx.update(ticketTips).set({ settledAt: new Date(), settledBy: actorId, payrollId: run.id }).where(inArray(ticketTips.id, due));
  return { ...run, total: people.reduce((sum, p) => sum + p.total, 0) };
}

async function takeBack(tx: Database, id: string, actorId: string) {
  await lockPayroll(tx);
  const [run] = await tx.select().from(payrolls).where(eq(payrolls.id, id)).for("update");
  if (!run || run.voidedAt) throw new ClinicError("not_found");
  const [later] = await tx
    .select({ id: payrolls.id }).from(payrolls)
    .where(and(isNull(payrolls.voidedAt), ne(payrolls.id, id), sql`${payrolls.fromDay} > ${run.toDay}`)).limit(1);
  if (later) throw new ClinicError("payroll_not_last");
  await tx.update(payrolls).set({ voidedAt: new Date(), voidedBy: actorId }).where(eq(payrolls.id, id));
  await tx.update(ticketTips).set({ settledAt: null, settledBy: null, payrollId: null }).where(eq(ticketTips.payrollId, id));
  return run;
}

export const voidPayroll = takeBack;

/** Works the same period out again, with today's rates and corrections. */
export async function recalculatePayroll(tx: Database, id: string, actorId: string) {
  const old = await takeBack(tx, id, actorId);
  return writeRun(tx, { from: old.fromDay, to: old.toDay, payDay: old.payDay, comment: old.comment }, actorId);
}

/** The period to offer next: from the day after the last run, one cycle long. */
export async function nextPeriod(tx: Database): Promise<{ from: string; to: string }> {
  const { cycle } = (await loadOptions(tx)).payroll;
  const [last] = await tx.select({ to: payrolls.toDay }).from(payrolls).where(isNull(payrolls.voidedAt)).orderBy(desc(payrolls.toDay)).limit(1);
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
  const tiers = [...rule.tiers].sort((a, b) => a.from - b.from);
  if (tiers.length === 0 || tiers.length > 12) throw new ClinicError("invalid_scale");
  if (tiers[0].from !== 0 || new Set(tiers.map((t) => t.from)).size !== tiers.length) throw new ClinicError("invalid_scale");
  if (tiers.some((t) => !Number.isSafeInteger(t.from) || t.from < 0 || !share(t.bps))) throw new ClinicError("invalid_percent");
  return { mode: rule.mode, bps: 0, tiers: tiers.map(({ from, bps }) => ({ from, bps })) };
}

export type PayRules = { service: CommissionRule; product: CommissionRule; packageSale: CommissionRule };
const cleanRules = (r: PayRules) => ({ service: cleanRule(r.service), product: cleanRule(r.product), packageSale: cleanRule(r.packageSale) });

export async function savePayProfile(tx: Database, input: PayRules & { id?: string | null; name: string }) {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new ClinicError("name_required");
  const values = { name, ...cleanRules(input) };
  const [row] = input.id
    ? await tx.update(payProfiles).set(values).where(eq(payProfiles.id, input.id)).returning()
    : await tx.insert(payProfiles).values(values).returning();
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
  attendanceUserId: string | null;
};

export async function saveEmployeePay(tx: Database, input: EmployeePayInput, actorId: string) {
  const [person] = await tx.select({ id: clinicEmployees.userId }).from(clinicEmployees).where(eq(clinicEmployees.userId, input.userId)).for("update");
  if (!person) throw new ClinicError("employee_not_found");
  if (input.hourly != null && !(Number.isInteger(input.hourly) && input.hourly >= 0)) throw new ClinicError("invalid_amount");
  if (!Number.isSafeInteger(input.fixed)) throw new ClinicError("invalid_amount");
  if (input.profileId) {
    const [profile] = await tx.select().from(payProfiles).where(eq(payProfiles.id, input.profileId));
    if (!profile || profile.archivedAt) throw new ClinicError("not_found");
  }
  if (input.attendanceUserId) {
    const [attendee] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, input.attendanceUserId), eq(users.kind, "attendee")));
    if (!attendee) throw new ClinicError("not_found");
    const [taken] = await tx.select({ id: employeePay.userId }).from(employeePay)
      .where(and(eq(employeePay.attendanceUserId, input.attendanceUserId), ne(employeePay.userId, input.userId)));
    if (taken) throw new ClinicError("attendance_taken");
  }
  const values = {
    attendanceUserId: input.attendanceUserId, hourly: input.hourly, fixed: input.fixed, higherOf: input.higherOf && input.hourly != null, profileId: input.profileId,
    ...cleanRules(input), updatedBy: actorId, updatedAt: new Date(),
  };
  const [row] = await tx.insert(employeePay).values({ userId: input.userId, ...values })
    .onConflictDoUpdate({ target: employeePay.userId, set: values }).returning();
  await savePayExceptions(tx, input.userId, input.exceptions);
  return row;
}

/** Somebody's own rates for single services and products; null is everybody's. */
export async function savePayExceptions(tx: Database, userId: string | null, list: readonly ExceptionInput[]) {
  const keys = list.map((e) => e.serviceId ?? e.itemId ?? "");
  if (list.some((e) => !e.serviceId === !e.itemId) || new Set(keys).size !== keys.length) throw new ClinicError("service_twice");
  if (list.some((e) => !Number.isSafeInteger(e.value) || e.value < 0 || (e.percent && e.value > 10_000))) throw new ClinicError("invalid_percent");
  await tx.delete(payExceptions).where(userId ? eq(payExceptions.userId, userId) : isNull(payExceptions.userId));
  if (list.length > 0) {
    await tx.insert(payExceptions).values(list.map((e) => ({
      userId, serviceId: e.serviceId ?? null, itemId: e.serviceId ? null : e.itemId, percent: e.percent, value: e.value,
    })));
  }
}
