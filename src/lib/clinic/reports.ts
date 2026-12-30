import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  balanceEntries,
  clients,
  clinicEmployees,
  giftCardEntries,
  giftCards,
  serviceCategories,
  services,
  ticketLines,
  ticketPayments,
  tickets,
  ticketTips,
} from "@/db/schema";
import { pharmacyTimezone, today } from "@/lib/format/date";

/**
 * The clinic's figures, aggregated in SQL.
 *
 * Revenue is a closed ticket's services and packages after discount and PPN,
 * plus the products on it. Gift cards and credit sold are money held for later
 * and never count -- they become revenue when a treatment is paid with them.
 * A ticket counts on the day it closed, and a voided one not at all.
 *
 * Products also stand in the pharmacy's own reports, because they are pharmacy
 * sales; services stand only here. The two are not to be added together.
 */

export type ClinicRange = { from: string; to: string };

const dayOf = (column: unknown) => sql`(${column} at time zone ${pharmacyTimezone()})::date`;
const closedIn = (range: ClinicRange) =>
  and(eq(tickets.status, "closed"), sql`${dayOf(tickets.closedAt)} between ${range.from} and ${range.to}`);
const bookedIn = (range: ClinicRange) =>
  sql`${dayOf(tickets.startsAt)} between ${range.from} and ${range.to}`;

/** Net of any PPN found inside the price. `servicesTotal` already is when it is on top. */
const serviceNet = sql`(${tickets.servicesTotal} - case when ${tickets.taxMode} = 'inclusive' then ${tickets.servicesTax} else 0 end)`;
const productNet = sql`(${tickets.productsTotal} - (${tickets.taxAmount} - ${tickets.servicesTax}))`;
const whole = (value: unknown) => Number(value ?? 0);

export type SalesFigures = {
  tickets: number; clients: number; services: number; products: number; tax: number; discount: number; tips: number;
};

export async function salesFigures(tx: Database, range: ClinicRange): Promise<SalesFigures> {
  const [row] = await tx
    .select({
      tickets: sql<number>`count(*)::int`,
      clients: sql<number>`count(distinct ${tickets.clientId})::int`,
      services: sql<string>`coalesce(sum(${serviceNet}), 0)`,
      products: sql<string>`coalesce(sum(${productNet}), 0)`,
      tax: sql<string>`coalesce(sum(${tickets.taxAmount}), 0)`,
      discount: sql<string>`coalesce(sum(${tickets.discount}), 0)`,
    })
    .from(tickets)
    .where(closedIn(range));
  const [tip] = await tx
    .select({ tips: sql<string>`coalesce(sum(${ticketTips.amount}), 0)` })
    .from(ticketTips)
    .innerJoin(tickets, eq(tickets.id, ticketTips.ticketId))
    .where(closedIn(range));
  return {
    tickets: row.tickets,
    clients: row.clients,
    services: whole(row.services),
    products: whole(row.products),
    tax: whole(row.tax),
    discount: whole(row.discount),
    tips: whole(tip.tips),
  };
}

export async function salesByDay(tx: Database, range: ClinicRange) {
  const rows = await tx
    .select({
      day: sql<string>`${dayOf(tickets.closedAt)}::text`,
      tickets: sql<number>`count(*)::int`,
      services: sql<string>`sum(${serviceNet})`,
      products: sql<string>`sum(${productNet})`,
      tax: sql<string>`sum(${tickets.taxAmount})`,
    })
    .from(tickets)
    .where(closedIn(range))
    .groupBy(sql`1`)
    .orderBy(sql`1`);
  return rows.map((r) => ({ ...r, services: whole(r.services), products: whole(r.products), tax: whole(r.tax) }));
}

/**
 * Money by how it was paid, on the day it was taken. Deposits count when they
 * were paid and refunds when they were given, so this is what the drawer saw;
 * it includes gift cards and credit sold, and it includes tickets voided since.
 */
export async function paymentsByTender(tx: Database, range: ClinicRange) {
  const rows = await tx
    .select({
      tender: ticketPayments.tender,
      taken: sql<string>`coalesce(sum(${ticketPayments.amount}) filter (where ${ticketPayments.amount} > 0), 0)`,
      refunded: sql<string>`coalesce(-sum(${ticketPayments.amount}) filter (where ${ticketPayments.amount} < 0), 0)`,
      count: sql<number>`count(*)::int`,
    })
    .from(ticketPayments)
    .where(sql`${dayOf(ticketPayments.createdAt)} between ${range.from} and ${range.to}`)
    .groupBy(ticketPayments.tender)
    .orderBy(sql`2 desc`);
  return rows.map((r) => ({ ...r, taken: whole(r.taken), refunded: whole(r.refunded) }));
}

/** Per person: what they were paid for, their time with clients, their tips. */
export async function byEmployee(tx: Database, range: ClinicRange) {
  const [people, lines, tips] = await Promise.all([
    tx.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName }).from(clinicEmployees),
    tx
      .select({
        id: ticketLines.employeeId,
        tickets: sql<number>`count(distinct ${ticketLines.ticketId})::int`,
        services: sql<number>`sum(${ticketLines.qty})::int`,
        sales: sql<string>`sum(${ticketLines.qty} * ${ticketLines.unitPrice} - ${ticketLines.discount})`,
        minutes: sql<number>`coalesce(sum(extract(epoch from (${ticketLines.endsAt} - ${ticketLines.startsAt})) / 60), 0)::int`,
      })
      .from(ticketLines)
      .innerJoin(tickets, eq(tickets.id, ticketLines.ticketId))
      .where(and(closedIn(range), eq(ticketLines.kind, "service")))
      .groupBy(ticketLines.employeeId),
    tx
      .select({ id: ticketTips.employeeId, tips: sql<string>`sum(${ticketTips.amount})` })
      .from(ticketTips)
      .innerJoin(tickets, eq(tickets.id, ticketTips.ticketId))
      .where(closedIn(range))
      .groupBy(ticketTips.employeeId),
  ]);
  return people
    .map((p) => {
      const line = lines.find((l) => l.id === p.id);
      return {
        ...p,
        tickets: line?.tickets ?? 0,
        services: line?.services ?? 0,
        sales: whole(line?.sales),
        minutes: line?.minutes ?? 0,
        tips: whole(tips.find((t) => t.id === p.id)?.tips),
      };
    })
    .filter((p) => p.tickets > 0 || p.tips > 0)
    .sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name));
}

export async function byService(tx: Database, range: ClinicRange) {
  const rows = await tx
    .select({
      name: services.name,
      category: serviceCategories.name,
      sessions: sql<number>`sum(${ticketLines.qty})::int`,
      redeemed: sql<number>`coalesce(sum(${ticketLines.qty}) filter (where ${ticketLines.redeemsItemId} is not null), 0)::int`,
      sales: sql<string>`sum(${ticketLines.qty} * ${ticketLines.unitPrice} - ${ticketLines.discount})`,
    })
    .from(ticketLines)
    .innerJoin(tickets, eq(tickets.id, ticketLines.ticketId))
    .innerJoin(services, eq(services.id, ticketLines.serviceId))
    .innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId))
    .where(closedIn(range))
    .groupBy(services.id, serviceCategories.name)
    .orderBy(sql`5 desc`, services.name);
  return rows.map((r) => ({ ...r, sales: whole(r.sales) }));
}

/** How the appointments booked for these days turned out. */
export async function appointmentOutcomes(tx: Database, range: ClinicRange) {
  const rows = await tx
    .select({ status: tickets.status, source: tickets.source, count: sql<number>`count(*)::int` })
    .from(tickets)
    .where(bookedIn(range))
    .groupBy(tickets.status, tickets.source);
  return rows;
}

/** Clients seen in the window, split by whether they had been before it. */
export async function retention(tx: Database, range: ClinicRange) {
  const [row] = await tx
    .select({
      fresh: sql<number>`count(*) filter (where first_day >= ${range.from}::date)::int`,
      returning: sql<number>`count(*) filter (where first_day < ${range.from}::date)::int`,
    })
    .from(
      sql`(select t.client_id,
              (select min((f.closed_at at time zone ${pharmacyTimezone()})::date) from clinic.tickets f
                where f.client_id = t.client_id and f.status = 'closed') as first_day
             from clinic.tickets t
            where t.status = 'closed' and t.client_id is not null
              and (t.closed_at at time zone ${pharmacyTimezone()})::date between ${range.from} and ${range.to}
            group by t.client_id) seen`,
    );
  return row;
}

export async function clientsAdded(tx: Database, range: ClinicRange): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(clients)
    .where(sql`${clients.mergedInto} is null and ${dayOf(clients.createdAt)} between ${range.from} and ${range.to}`);
  return row.n;
}

/** Where new clients say they heard of the clinic. */
export async function referralSources(tx: Database, range: ClinicRange) {
  return tx
    .select({
      source: clients.heardFrom,
      /** Nobody asked them, but they came in through the booking page. */
      online: sql<boolean>`${clients.heardFrom} is null and ${clients.source} = 'online'`,
      count: sql<number>`count(*)::int`,
    })
    .from(clients)
    .where(sql`${clients.mergedInto} is null and ${dayOf(clients.createdAt)} between ${range.from} and ${range.to}`)
    .groupBy(sql`1`, sql`2`)
    .orderBy(sql`3 desc`);
}

/** Clients who owe, or are owed, right now. */
export async function openBalances(tx: Database) {
  const rows = await tx
    .select({
      id: clients.id,
      name: sql<string>`trim(${clients.firstName} || ' ' || ${clients.lastName})`,
      phone: clients.phone,
      balance: sql<string>`sum(${balanceEntries.delta})`,
    })
    .from(balanceEntries)
    .innerJoin(clients, eq(clients.id, balanceEntries.clientId))
    .groupBy(clients.id)
    .having(sql`sum(${balanceEntries.delta}) <> 0`)
    .orderBy(sql`4`);
  return rows.map((r) => ({ ...r, balance: whole(r.balance) }));
}

/** Money taken for gift cards and not yet spent. */
export async function giftCardLiability(tx: Database): Promise<number> {
  const [row] = await tx
    .select({ sum: sql<string>`coalesce(sum(${giftCardEntries.delta}), 0)` })
    .from(giftCardEntries)
    .innerJoin(giftCards, eq(giftCards.id, giftCardEntries.giftCardId))
    .where(sql`${giftCards.disabledAt} is null and (${giftCards.expiresOn} is null or ${giftCards.expiresOn} >= ${today()})`);
  return whole(row.sum);
}

/**
 * Booked minutes against working minutes. `null` when nobody was rostered: a
 * share of nothing is not zero.
 */
export async function bookedMinutes(tx: Database, range: ClinicRange): Promise<number> {
  const [row] = await tx
    .select({
      minutes: sql<number>`coalesce(sum(extract(epoch from (${ticketLines.endsAt} - ${ticketLines.startsAt})) / 60), 0)::int`,
    })
    .from(ticketLines)
    .innerJoin(tickets, eq(tickets.id, ticketLines.ticketId))
    .where(and(inArray(tickets.status, ["scheduled", "checked_in", "closed"]), bookedIn(range)));
  return row.minutes;
}
