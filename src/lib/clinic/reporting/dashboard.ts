import { sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { addDay } from "@/lib/attendance/schedule";
import { whileSeparate } from "@/lib/branches/separate";
import { daysBetween } from "@/lib/format/date";
import type { ClinicGoals } from "../options";
import { add, atClinic, dayOf, rows, tz, within, type ReportParams } from "./facts";
import { AWAY_DAYS } from "./clients";
import { salesTotals, ticketReferrals } from "./sales";
import { clinicPerformance, performance, staffTime } from "./staff";

/** The dashboard: one window, the one before it, and how both stand against the goals. */

const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : null);

/** Counts that move while people work: bookings, new faces, requests waiting. */
async function liveCounts(tx: Database, p: ReportParams) {
  const here = atClinic(sql`t.branch_id`, p);
  // A client is new to the clinic they first came to, or to all of them until they have come at all.
  const first = p.scope?.branches
    ? whileSeparate(atClinic(sql`c.branch_id`, p), sql`coalesce((select ${atClinic(sql`o.branch_id`, p)} from clinic.tickets o where o.client_id = c.id order by o.created_at limit 1), true)`)
    : sql`true`;
  const [row] = await rows<{ appointments: number; added: number; online: number; waiting: number; noShows: number; cancelled: number }>(tx, sql`
    select (select count(*) from clinic.tickets t where t.status in ('scheduled', 'checked_in', 'closed') and t.starts_at is not null and ${within(sql`t.starts_at`, p)} and ${here})::int as appointments,
      (select count(*) from clinic.clients c where c.merged_into is null and ${within(sql`c.created_at`, p)} and ${first})::int as added,
      (select count(*) from clinic.tickets t where t.source = 'online' and ${within(sql`t.created_at`, p)} and ${here})::int as online,
      (select count(*) from clinic.tickets t where t.status = 'requested' and ${here})::int as waiting,
      (select count(*) from clinic.tickets t where t.status = 'no_show' and ${within(sql`t.starts_at`, p)} and ${here})::int as "noShows",
      (select count(*) from clinic.tickets t where t.status = 'cancelled' and ${within(sql`t.starts_at`, p)} and ${here})::int as cancelled`);
  return row;
}

/** Of everybody seen in the 90 days to the end of the window, who came more than once. */
async function retention(tx: Database, p: ReportParams) {
  const { to } = p;
  const window = { from: addDay(to, 1 - AWAY_DAYS), to };
  const [row] = await rows<{ all: number; back: number; fresh: number; freshBack: number }>(tx, sql`
    select count(*)::int as all, count(*) filter (where v.visits > 1)::int as back, count(*) filter (where v.fresh)::int as fresh,
      count(*) filter (where v.fresh and v.visits > 1)::int as "freshBack"
    from (select t.client_id, count(distinct ${dayOf(sql`t.closed_at`)}) as visits,
        not exists (select 1 from clinic.tickets o where o.client_id = t.client_id and o.status = 'closed' and o.closed_at < (${window.from}::date::timestamp at time zone ${tz()})) as fresh
      from clinic.tickets t where t.status = 'closed' and t.client_id is not null and ${within(sql`t.closed_at`, window)} and ${atClinic(sql`t.branch_id`, p)} group by t.client_id) v`);
  return row;
}

export async function dashboard(tx: Database, p: ReportParams) {
  const length = daysBetween(p.from, p.to) + 1;
  const before = { ...p, from: addDay(p.from, -length), to: addDay(p.from, -1) };
  const [totals, last, clinic, people, time, types, live, kept] = await Promise.all([
    salesTotals(tx, p), salesTotals(tx, before), clinicPerformance(tx, p), performance(tx, p), staffTime(tx, p), ticketReferrals(tx, p), liveCounts(tx, p), retention(tx, p),
  ]);
  const rostered = add(time, (x) => x.rostered);
  const booked = add(time, (x) => x.booked);
  const best = (value: (x: (typeof people)[number]) => number | null) =>
    people.flatMap((x) => { const v = value(x); return x.name && v ? [{ name: x.name, value: v }] : []; }).sort((a, b) => b.value - a.value).slice(0, 3);
  return {
    days: length, totals, last, live, booked, rostered,
    services: clinic.services, products: clinic.products,
    productivity: ratio(booked, rostered),
    types: types.map((x) => ({ type: x.type, tickets: x.tickets, net: x.net })),
    benchmarks: {
      prebooked: ratio(clinic.rebooked, clinic.clients),
      averageService: ratio(clinic.services, clinic.serviceTickets),
      retailPerTicket: ratio(clinic.products, clinic.tickets),
      retailPerServiceTicket: ratio(clinic.products, clinic.serviceTickets),
      retailPerRetailTicket: ratio(clinic.products, clinic.productTickets),
    },
    retention: { all: ratio(kept.back, kept.all), fresh: ratio(kept.freshBack, kept.fresh), clients: kept.all, newClients: kept.fresh },
    leaders: {
      productivity: time.flatMap((x) => { const v = ratio(x.booked, x.rostered); return v ? [{ name: x.name, value: v }] : []; }).sort((a, b) => b.value - a.value).slice(0, 3),
      averageSale: best((x) => ratio(x.services + x.products, x.tickets)),
      averageRetail: best((x) => ratio(x.products, x.productTickets)),
      averageService: best((x) => ratio(x.services, x.serviceTickets)),
    },
  };
}
export type Dashboard = Awaited<ReturnType<typeof dashboard>>;

/** A goal is for one day: what adds up over days is asked for as many times. */
const DAILY = ["sales", "services", "products", "tickets", "newClients"] as const satisfies ReadonlyArray<keyof ClinicGoals>;
export const goalFor = (goals: ClinicGoals, key: keyof ClinicGoals, days: number): number | null => {
  const goal = goals[key];
  return goal == null ? null : (DAILY as readonly string[]).includes(key) ? goal * days : goal;
};
