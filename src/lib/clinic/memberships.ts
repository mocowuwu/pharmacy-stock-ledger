import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  membershipPeriods,
  membershipPlans,
  membershipPlanServices,
  memberships,
  membershipUses,
  services,
} from "@/db/schema";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { assertListed } from "@/lib/branches/separate";
import { addDays, daysBetween, today } from "@/lib/format/date";
import type { MembershipState } from "./enums";
import { ClinicError } from "./errors";

/**
 * Memberships: a plan paid every so many months, with a standing discount and
 * a number of visits in each paid period.
 *
 * Nothing here charges anybody. A period exists because a ticket paid for it,
 * so "overdue" means only that nobody has paid for today yet, and its benefits
 * wait until somebody does.
 */

/** The same day of the month, `months` later, or that month's last day. */
export function addMonths(day: string, months: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(date, last))).toISOString().slice(0, 10);
}

const EXPIRING_DAYS = 7;

export function membershipState(
  m: {
    endedOn: string | null;
    pausedOn: string | null;
    resumesOn: string | null;
    endsAtPeriod: boolean;
    /** The last day paid for. */
    paidUntil: string | null;
  },
  day: string,
): MembershipState {
  if (m.endedOn && m.endedOn <= day) return "ended";
  if (m.pausedOn && m.pausedOn <= day && (!m.resumesOn || m.resumesOn > day)) return "paused";
  const paid = m.paidUntil != null && m.paidUntil >= day;
  if (m.endsAtPeriod) return paid ? "ending" : "ended";
  if (!paid) return "overdue";
  return daysBetween(day, m.paidUntil!) < EXPIRING_DAYS ? "expiring" : "active";
}

/** The states in which its discount and visits may be used. */
export const membershipWorks = (state: MembershipState) =>
  state === "active" || state === "expiring" || state === "ending";

/* ------------------------------------------------------------------- plans */

export type PlanInput = {
  id?: string | null;
  code?: string | null;
  name: string;
  price: number;
  everyMonths: number;
  taxable: boolean;
  serviceDiscountBps: number;
  productDiscountBps: number;
  comment?: string | null;
  services: Array<{ serviceId: string; qty: number; commission: number }>;
};

export async function savePlan(tx: Database, input: PlanInput, actorId: string, branchId: string = MAIN_BRANCH_ID) {
  const name = input.name.trim();
  if (!name) throw new ClinicError("name_required");
  const inRange = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
  if (!inRange(input.price, 0, Number.MAX_SAFE_INTEGER)) throw new ClinicError("invalid_price");
  if (!inRange(input.everyMonths, 1, 60)) throw new ClinicError("invalid_setting");
  if (!inRange(input.serviceDiscountBps, 0, 10_000) || !inRange(input.productDiscountBps, 0, 10_000)) {
    throw new ClinicError("invalid_discount");
  }
  if (input.services.some((s) => !inRange(s.qty, 0, 1000) || !inRange(s.commission, 0, Number.MAX_SAFE_INTEGER))) {
    throw new ClinicError("invalid_quantity");
  }
  if (new Set(input.services.map((s) => s.serviceId)).size !== input.services.length) {
    throw new ClinicError("service_twice");
  }
  const values = {
    name,
    code: input.code?.trim() || null,
    price: input.price,
    everyMonths: input.everyMonths,
    taxable: input.taxable,
    serviceDiscountBps: input.serviceDiscountBps,
    productDiscountBps: input.productDiscountBps,
    comment: input.comment?.trim() || null,
  };
  const [plan] = input.id
    ? await tx.update(membershipPlans).set(values).where(eq(membershipPlans.id, input.id)).returning()
    : await tx.insert(membershipPlans).values({ ...values, branchId, createdBy: actorId }).returning();
  if (!plan) throw new ClinicError("plan_not_found");
  await assertListed(tx, services, input.services.map((s) => s.serviceId), plan.branchId, "service_not_found");
  // Members already on it keep the visits their paid period was sold with.
  await tx.delete(membershipPlanServices).where(eq(membershipPlanServices.planId, plan.id));
  if (input.services.length > 0) {
    await tx.insert(membershipPlanServices).values(input.services.map((s) => ({ planId: plan.id, ...s })));
  }
  return plan;
}

const UNLIMITED = 999;

/* -------------------------------------------------------- what a client has */

const paidUntil = sql<string | null>`(select max(p.ends_on)::text from clinic.membership_periods p where p.membership_id = "clinic"."memberships"."id" and p.voided_at is null)`;

export type MembershipRow = typeof memberships.$inferSelect & { paidUntil: string | null; state: MembershipState };

export async function membershipsOf(tx: Database, clientId: string, day = today()): Promise<MembershipRow[]> {
  const rows = await tx
    .select({ m: memberships, paidUntil })
    .from(memberships)
    .where(eq(memberships.clientId, clientId))
    .orderBy(desc(memberships.createdAt));
  return rows.map(({ m, paidUntil: until }) => ({
    ...m, paidUntil: until, state: membershipState({ ...m, paidUntil: until }, day),
  }));
}

/** The one a client is on now, whatever state it is in short of ended. */
export async function runningMembership(tx: Database, clientId: string, day = today()) {
  const all = await membershipsOf(tx, clientId, day);
  return all.find((m) => m.state !== "ended") ?? null;
}

/** What is left of the visits in the period covering a day. */
export async function membershipVisits(tx: Database, membershipId: string, day = today()) {
  const [period] = await tx
    .select()
    .from(membershipPeriods)
    .where(
      and(
        eq(membershipPeriods.membershipId, membershipId),
        isNull(membershipPeriods.voidedAt),
        sql`${membershipPeriods.startsOn} <= ${day} and ${membershipPeriods.endsOn} >= ${day}`,
      ),
    )
    .orderBy(asc(membershipPeriods.startsOn))
    .limit(1);
  if (!period) return null;
  const used = await tx
    .select({ serviceId: membershipUses.serviceId, qty: sql<number>`sum(${membershipUses.qty})::int` })
    .from(membershipUses)
    .where(eq(membershipUses.periodId, period.id))
    .groupBy(membershipUses.serviceId);
  return {
    period,
    services: period.services.map((s) => ({
      ...s,
      /** A plan that names no number of visits has no limit on them. */
      unlimited: s.qty === 0,
      left: s.qty === 0 ? UNLIMITED : s.qty - (used.find((u) => u.serviceId === s.serviceId)?.qty ?? 0),
    })),
  };
}

/* ---------------------------------------------------------- at the checkout */

/** Checks a membership line before it is put on a ticket, and names it. */
export async function membershipLine(tx: Database, input: { planId: string; membershipId?: string | null }, clientId: string | null) {
  if (!clientId) throw new ClinicError("client_required");
  const [plan] = await tx.select().from(membershipPlans).where(eq(membershipPlans.id, input.planId));
  if (!plan) throw new ClinicError("plan_not_found");
  const running = await runningMembership(tx, clientId);
  if (input.membershipId) {
    if (!running || running.id !== input.membershipId || running.planId !== plan.id) {
      throw new ClinicError("membership_not_found");
    }
    if (running.state === "ending") throw new ClinicError("membership_ending");
    return { plan, name: running.name, price: running.price, membershipId: running.id };
  }
  if (plan.archivedAt) throw new ClinicError("plan_not_found");
  if (running) throw new ClinicError("membership_running", { name: running.name });
  return { plan, name: plan.name, price: plan.price, membershipId: null };
}

/** Starts or extends a membership when the ticket that pays for it closes. */
export async function sellMembership(
  tx: Database,
  input: {
    clientId: string; ticketId: string; planId: string; membershipId: string | null; name: string; price: number;
  },
  actorId: string,
) {
  const day = today();
  const { plan } = await membershipLine(tx, input, input.clientId);
  const included = await tx
    .select({ serviceId: membershipPlanServices.serviceId, name: services.name, qty: membershipPlanServices.qty })
    .from(membershipPlanServices)
    .innerJoin(services, eq(services.id, membershipPlanServices.serviceId))
    .where(eq(membershipPlanServices.planId, plan.id));

  let membershipId = input.membershipId;
  let startsOn = day;
  let everyMonths = plan.everyMonths;
  if (membershipId) {
    const [m] = await tx.select().from(memberships).where(eq(memberships.id, membershipId)).for("update");
    const [last] = await tx
      .select({ endsOn: membershipPeriods.endsOn })
      .from(membershipPeriods)
      .where(and(eq(membershipPeriods.membershipId, membershipId), isNull(membershipPeriods.voidedAt)))
      .orderBy(desc(membershipPeriods.endsOn))
      .limit(1);
    // Paid early, it follows on; paid late, it starts today. Charging for the
    // days nobody could use it is not a renewal.
    if (last && last.endsOn >= day) startsOn = addDays(last.endsOn, 1);
    everyMonths = m.everyMonths;
  } else {
    // One that lapsed at the end of its last period is finished off here, so
    // the index that allows a client one running membership lets this in.
    for (const old of await membershipsOf(tx, input.clientId, day)) {
      if (old.state === "ended" && !old.endedOn) {
        await tx.update(memberships).set({ endedOn: addDays(old.paidUntil ?? day, 1) }).where(eq(memberships.id, old.id));
      }
    }
    const [created] = await tx
      .insert(memberships)
      .values({
        clientId: input.clientId, planId: plan.id, name: input.name, price: input.price, everyMonths,
        serviceDiscountBps: plan.serviceDiscountBps, productDiscountBps: plan.productDiscountBps,
        startedOn: day, createdBy: actorId,
      })
      .onConflictDoNothing()
      .returning({ id: memberships.id });
    if (!created) throw new ClinicError("membership_running", { name: input.name });
    membershipId = created.id;
  }
  await tx.insert(membershipPeriods).values({
    membershipId, startsOn, endsOn: addDays(addMonths(startsOn, everyMonths), -1), ticketId: input.ticketId, services: included,
  });
  return membershipId;
}

/** Uses a visit the membership includes. The membership row is the lock. */
export async function spendMembership(
  tx: Database,
  input: { membershipId: string; clientId: string; ticketId: string; serviceId: string; name: string; qty: number },
  actorId: string,
) {
  const [locked] = await tx.select().from(memberships).where(eq(memberships.id, input.membershipId)).for("update");
  if (!locked || locked.clientId !== input.clientId) throw new ClinicError("membership_not_found");
  const running = await runningMembership(tx, input.clientId);
  if (running?.id !== locked.id || !membershipWorks(running.state)) {
    throw new ClinicError("membership_not_active", { name: locked.name });
  }
  const visits = await membershipVisits(tx, locked.id);
  const left = visits?.services.find((s) => s.serviceId === input.serviceId)?.left ?? 0;
  if (!visits || left < input.qty) throw new ClinicError("membership_used_up", { service: input.name });
  await tx.insert(membershipUses).values({
    periodId: visits.period.id, serviceId: input.serviceId, ticketId: input.ticketId, qty: input.qty, createdBy: actorId,
  });
}

/** Takes back what a voided ticket did to memberships, or refuses to. */
export async function unwindMembership(tx: Database, ticketId: string, actorId: string) {
  const uses = await tx.select().from(membershipUses).where(eq(membershipUses.ticketId, ticketId));
  if (uses.length > 0) {
    await tx.insert(membershipUses).values(
      uses.map((u) => ({ periodId: u.periodId, serviceId: u.serviceId, ticketId, qty: -u.qty, createdBy: actorId })),
    );
  }
  const sold = await tx
    .select()
    .from(membershipPeriods)
    .where(and(eq(membershipPeriods.ticketId, ticketId), isNull(membershipPeriods.voidedAt)));
  if (sold.length === 0) return;
  await tx.select({ id: memberships.id }).from(memberships)
    .where(inArray(memberships.id, sold.map((s) => s.membershipId))).orderBy(asc(memberships.id)).for("update");
  for (const period of sold) {
    const [used] = await tx
      .select({ n: sql<number>`coalesce(sum(${membershipUses.qty}), 0)::int` })
      .from(membershipUses)
      .where(eq(membershipUses.periodId, period.id));
    if (used.n > 0) throw new ClinicError("membership_used");
    await tx.update(membershipPeriods).set({ voidedAt: new Date() }).where(eq(membershipPeriods.id, period.id));
    const [others] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(membershipPeriods)
      .where(and(eq(membershipPeriods.membershipId, period.membershipId), isNull(membershipPeriods.voidedAt)));
    if (others.n === 0) {
      await tx
        .update(memberships)
        .set({ endedOn: today(), endedBy: actorId, endReason: "void" })
        .where(and(eq(memberships.id, period.membershipId), isNull(memberships.endedOn)));
    }
  }
}

/* --------------------------------------------------- pausing and finishing */

async function lockRunning(tx: Database, membershipId: string) {
  const [row] = await tx.select().from(memberships).where(eq(memberships.id, membershipId)).for("update");
  if (!row) throw new ClinicError("membership_not_found");
  const running = await runningMembership(tx, row.clientId);
  if (running?.id !== row.id) throw new ClinicError("membership_ended");
  return running;
}

/** Moves the end of the period being paused by so many days, either way. */
async function shiftPeriods(tx: Database, membershipId: string, from: string, days: number) {
  if (days === 0) return;
  await tx
    .update(membershipPeriods)
    .set({
      endsOn: sql`${membershipPeriods.endsOn} + ${days}::int`,
      startsOn: sql`case when ${membershipPeriods.startsOn} > ${from}::date then ${membershipPeriods.startsOn} + ${days}::int else ${membershipPeriods.startsOn} end`,
    })
    .where(
      and(
        eq(membershipPeriods.membershipId, membershipId),
        isNull(membershipPeriods.voidedAt),
        sql`${membershipPeriods.endsOn} >= ${from}::date`,
      ),
    );
}

/** Puts it on hold. The days it is held are added to the end of what was paid. */
export async function pauseMembership(tx: Database, input: { membershipId: string; resumesOn?: string | null }) {
  const m = await lockRunning(tx, input.membershipId);
  const day = today();
  if (m.state === "paused") throw new ClinicError("membership_paused");
  if (!membershipWorks(m.state)) throw new ClinicError("membership_not_active", { name: m.name });
  const resumesOn = input.resumesOn || null;
  if (resumesOn && resumesOn <= day) throw new ClinicError("invalid_date");
  await tx.update(memberships).set({ pausedOn: day, resumesOn }).where(eq(memberships.id, m.id));
  if (resumesOn) await shiftPeriods(tx, m.id, day, daysBetween(day, resumesOn));
  return m;
}

export async function resumeMembership(tx: Database, input: { membershipId: string }) {
  const m = await lockRunning(tx, input.membershipId);
  if (m.state !== "paused") throw new ClinicError("membership_not_paused");
  const day = today();
  const held = daysBetween(m.pausedOn!, day);
  const planned = m.resumesOn ? daysBetween(m.pausedOn!, m.resumesOn) : 0;
  await shiftPeriods(tx, m.id, m.pausedOn!, held - planned);
  await tx.update(memberships).set({ pausedOn: null, resumesOn: null }).where(eq(memberships.id, m.id));
  return m;
}

/** Stops it today, or lets it run out. Changing one's mind before then is allowed. */
export async function endMembership(
  tx: Database,
  input: { membershipId: string; when: "now" | "period_end" | "keep"; reason?: string | null },
  actorId: string,
) {
  const m = await lockRunning(tx, input.membershipId);
  const reason = input.reason?.trim() || null;
  await tx
    .update(memberships)
    .set(
      input.when === "now"
        ? { endedOn: today(), endedBy: actorId, endReason: reason }
        : { endsAtPeriod: input.when === "period_end", endReason: input.when === "keep" ? null : reason },
    )
    .where(eq(memberships.id, m.id));
  return m;
}
