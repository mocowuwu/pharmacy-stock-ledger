import { eq, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clinicEmployees } from "@/db/schema";
import { addDay } from "@/lib/attendance/schedule";
import { daysBetween } from "@/lib/format/date";
import { loadShifts } from "../book";
import { workedDays } from "../payroll";
import type { PaidLine } from "../pay";
import {
  add, atClinic, average, bps, byStaff, clientName, count, dayOf, facts, money, ofHome, ofRun, rows, say, share, SOLD, text, ticketNo, total, tz, unknown, within,
  type ReportParams, type ReportResult,
} from "./facts";
import { groupBy } from "@/lib/format/group";

/** Employees: what they brought in, how full their days are, their hours and tips. */

const inDays = (p: ReportParams) => Array.from({ length: daysBetween(p.from, p.to) + 1 }, (_, i) => addDay(p.from, i));
/** Minutes as hours with one decimal: what a person reads off a timesheet. */
export const hours = (minutes: number) => Math.round(minutes / 6) / 10;

export type StaffTime = { id: string; name: string; rostered: number; booked: number };

/**
 * Minutes each person could have been booked, and were. Closed days, days off,
 * breaks and blocked time are not time they could have been booked; the later
 * days of a treatment over several are booked time like the first. Somebody who
 * divides their week counts at each clinic for the days they are there.
 */
export async function staffTime(tx: Database, p: ReportParams): Promise<StaffTime[]> {
  const days = inDays(p);
  const [people, anywhere, blocks, booked] = await Promise.all([
    tx.select({ id: clinicEmployees.userId, name: clinicEmployees.displayName, onBook: clinicEmployees.onBook })
      .from(clinicEmployees).where(eq(clinicEmployees.active, true)).orderBy(clinicEmployees.sortOrder, clinicEmployees.displayName),
    loadShifts(tx, days),
    rows<{ id: string; day: string; start: number; end: number }>(tx, sql`
      select x.id, x.day::text as day, greatest(0, extract(epoch from (x.a - x.day)) / 60)::int as start, least(1440, extract(epoch from (x.b - x.day)) / 60)::int as "end"
      from (select k.employee_id as id, d::date as day, k.starts_at at time zone ${tz()} as a, k.ends_at at time zone ${tz()} as b
        from clinic.time_blocks k, generate_series(date_trunc('day', k.starts_at at time zone ${tz()}), k.ends_at at time zone ${tz()}, interval '1 day') d
        where k.removed_at is null and k.ticket_id is null and k.employee_id is not null and k.starts_at < ((${p.to}::date + 1)::timestamp at time zone ${tz()}) and k.ends_at > (${p.from}::date::timestamp at time zone ${tz()})) x
      where x.day between ${p.from}::date and ${p.to}::date`),
    rows<{ id: string; minutes: number }>(tx, sql`
      select l.employee_id as id, sum(extract(epoch from (l.ends_at - l.starts_at)) / 60)::int as minutes
      from (select ticket_id, employee_id, starts_at, ends_at from clinic.ticket_lines
        union all select ticket_id, employee_id, starts_at, ends_at from clinic.time_blocks where ticket_id is not null and removed_at is null) l
        join clinic.tickets t on t.id = l.ticket_id
      where l.employee_id is not null and l.starts_at is not null and t.status in ('scheduled', 'checked_in', 'closed') and ${within(sql`l.starts_at`, p)} and ${atClinic(sql`t.branch_id`, p)} group by 1`),
  ]);
  const clinics = p.scope?.branches;
  const shiftOf = (id: string, day: string) => {
    const shift = anywhere(id, day);
    return shift && (!clinics || clinics.includes(shift.branchId)) ? shift : null;
  };
  const blocked = groupBy(blocks, (b) => `${b.id}|${b.day}`);
  return people
    .filter((x) => x.onBook && (!p.employeeId || x.id === p.employeeId))
    .map((person) => {
      let rostered = 0;
      for (const day of days) {
        const shift = shiftOf(person.id, day);
        if (!shift) continue;
        // Overlapping blocks are one absence, so the minutes are marked, not summed.
        const off = [...(blocked.get(`${person.id}|${day}`) ?? []), ...(shift.breakStart != null ? [{ start: shift.breakStart, end: shift.breakEnd! }] : [])]
          .map((b) => ({ start: Math.max(b.start, shift.start), end: Math.min(b.end, shift.end) })).filter((b) => b.end > b.start).sort((a, b) => a.start - b.start);
        let lost = 0;
        let upTo = shift.start;
        for (const b of off) {
          lost += Math.max(0, b.end - Math.max(b.start, upTo));
          upTo = Math.max(upTo, b.end);
        }
        rostered += shift.end - shift.start - lost;
      }
      return { id: person.id, name: person.name, rostered, booked: booked.find((b) => b.id === person.id)?.minutes ?? 0 };
    })
    // Asked about one clinic, it lists the people who were there.
    .filter((x) => !clinics || x.rostered > 0 || x.booked > 0);
}

/** Clients who left with their next visit already in the book. */
const nextBooked = () => sql`exists (select 1 from clinic.tickets n where n.client_id = f.client_id and n.id <> f.ticket_id and n.starts_at > f.at
  and n.created_at < ((f.day + 1)::timestamp at time zone ${tz()}) and n.status not in ('cancelled', 'rejected', 'voided'))`;

export type Performance = {
  id: string | null; name: string | null; tickets: number; clients: number; rebooked: number; sessions: number; minutes: number;
  services: number; products: number; serviceTickets: number; productTickets: number;
};

export async function performance(tx: Database, p: ReportParams): Promise<Performance[]> {
  return rows<Performance>(tx, sql`
    select e.user_id as id, e.display_name as name, count(distinct f.ticket_id) filter (where ${SOLD})::int as tickets, count(distinct f.client_id) filter (where ${SOLD})::int as clients,
      count(distinct f.client_id) filter (where ${SOLD} and ${nextBooked()})::int as rebooked,
      ${total(sql`f.qty`, sql`${SOLD} and f.kind = 'service'`)} as sessions, ${total(sql`f.minutes`)} as minutes,
      ${total(sql`f.net`, sql`f.kind <> 'product'`)} as services, ${total(sql`f.net`, sql`f.kind = 'product'`)} as products,
      count(distinct f.ticket_id) filter (where ${SOLD} and f.kind = 'service')::int as "serviceTickets", count(distinct f.ticket_id) filter (where ${SOLD} and f.kind = 'product')::int as "productTickets"
    from ${facts(p)} f left join clinic.employees e on e.user_id = f.employee_id group by e.user_id, e.display_name order by ${total(sql`f.net`)} desc, 2`);
}

/** The same for the clinic as a whole: two people on one ticket are still one ticket. */
export async function clinicPerformance(tx: Database, p: ReportParams): Promise<Omit<Performance, "id" | "name">> {
  const [row] = await rows<Omit<Performance, "id" | "name">>(tx, sql`
    select count(distinct f.ticket_id) filter (where ${SOLD})::int as tickets, count(distinct f.client_id) filter (where ${SOLD})::int as clients,
      count(distinct f.client_id) filter (where ${SOLD} and ${nextBooked()})::int as rebooked,
      ${total(sql`f.qty`, sql`${SOLD} and f.kind = 'service'`)} as sessions, ${total(sql`f.minutes`)} as minutes,
      ${total(sql`f.net`, sql`f.kind <> 'product'`)} as services, ${total(sql`f.net`, sql`f.kind = 'product'`)} as products,
      count(distinct f.ticket_id) filter (where ${SOLD} and f.kind = 'service')::int as "serviceTickets", count(distinct f.ticket_id) filter (where ${SOLD} and f.kind = 'product')::int as "productTickets"
    from ${facts(p)} f`);
  return row;
}

export async function performanceReport(tx: Database, p: ReportParams): Promise<ReportResult> {
  const [list, time, tips] = await Promise.all([performance(tx, p), staffTime(tx, p), tipRows(tx, p)]);
  const net = add(list, (x) => x.services + x.products);
  return {
    figures: [{ key: "net", value: net, format: "money" }, { key: "sessions", value: add(list, (x) => x.sessions), format: "int" }],
    tables: [{
      key: "main",
      columns: [text("employee", 24), count("tickets", false), count("clients", false), count("sessions"), share("booked"), share("rebooked"), money("services"), money("products"), money("net"), money("averageTicket", false), money("tips"), share("share")],
      rows: list.map((x) => {
        const mine = time.find((t) => t.id === x.id);
        return [
          x.name ?? unknown, x.tickets, x.clients, x.sessions, mine ? bps(mine.booked, mine.rostered) : null, bps(x.rebooked, x.clients), x.services, x.products, x.services + x.products,
          average(x.services + x.products, x.tickets), add(tips.filter((t) => t.id === x.id), (t) => t.amount), bps(x.services + x.products, net),
        ];
      }),
    }],
    notes: ["sales", "rebooked", "productivity"],
  };
}

const hour = (key: string) => ({ ...count(key), format: "int" as const });

export async function percentageBooked(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await staffTime(tx, p);
  const rostered = add(list, (x) => x.rostered);
  const booked = add(list, (x) => x.booked);
  return {
    figures: [{ key: "booked", value: bps(booked, rostered) ?? 0, format: "percent" }, { key: "hoursBooked", value: Math.round(booked / 60), format: "int" }, { key: "hoursOpen", value: Math.round(rostered / 60), format: "int" }],
    tables: [{
      key: "main", columns: [text("employee", 26), hour("minutesOpen"), hour("minutesBooked"), hour("minutesFree"), share("booked")],
      rows: list.map((x) => [x.name, x.rostered, x.booked, Math.max(0, x.rostered - x.booked), bps(x.booked, x.rostered)]),
    }],
    notes: ["productivity"],
  };
}

export async function hoursByCategory(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ staff: string | null; category: string; sessions: number; minutes: number }>(tx, sql`
    select e.display_name as staff, sc.name as category, ${total(sql`l.qty`)} as sessions, ${total(sql`extract(epoch from (l.ends_at - l.starts_at)) / 60`)} as minutes
    from clinic.ticket_lines l join clinic.tickets t on t.id = l.ticket_id join clinic.services s on s.id = l.service_id join clinic.service_categories sc on sc.id = s.category_id
      left join clinic.employees e on e.user_id = l.employee_id
    where l.kind = 'service' and l.starts_at is not null and t.status in ('scheduled', 'checked_in', 'closed') and ${within(sql`l.starts_at`, p)} and ${atClinic(sql`t.branch_id`, p)} and ${byStaff(sql`l.employee_id`, p)}
    group by e.user_id, e.display_name, sc.id, sc.name order by 1 nulls last, 4 desc`);
  return {
    figures: [{ key: "hoursBooked", value: Math.round(add(list, (x) => x.minutes) / 60), format: "int" }, { key: "sessions", value: add(list, (x) => x.sessions), format: "int" }],
    tables: [{ key: "main", columns: [text("employee", 26), text("category", 26), count("sessions"), hour("minutesBooked")], rows: list.map((x) => [x.staff ?? unknown, x.category, x.sessions, x.minutes]) }],
  };
}

export async function employeeClients(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ staff: string | null; client: string | null; phone: string | null; email: string | null; visits: number; net: number; last: string }>(tx, sql`
    select e.display_name as staff, max(${clientName}) as client, max(c.phone) as phone, max(c.email) as email, count(distinct f.ticket_id) filter (where ${SOLD})::int as visits, ${total(sql`f.net`)} as net, max(f.day)::text as last
    from ${facts(p)} f join clinic.employees e on e.user_id = f.employee_id join clinic.clients c on c.id = f.client_id group by e.user_id, e.display_name, f.client_id order by 1, 5 desc, 2`);
  return {
    figures: [{ key: "clients", value: new Set(list.map((x) => `${x.client}|${x.phone}`)).size, format: "int" }],
    tables: [{ key: "main", columns: [text("employee", 24), text("client", 26), text("phone", 18), text("email", 28), count("visits"), money("net"), text("lastVisit", 12)], rows: list.map((x) => [x.staff, x.client, x.phone, x.email, x.visits, x.net, x.last]) }],
    notes: ["sales"],
  };
}

export async function hoursWorked(tx: Database, p: ReportParams): Promise<ReportResult> {
  const paid = await workedDays(tx, p.from, p.to, p.employeeId ?? undefined);
  // When the clock was punched, for the days that came from it.
  const punched = await rows<{ id: string; day: string; first: string; last: string }>(tx, sql`
    select x.user_id as id, ${dayOf(sql`x.in_at`)}::text as day,
      to_char(min(x.in_at at time zone ${tz()}), 'HH24.MI') as first, to_char(max(x.out_at at time zone ${tz()}), 'HH24.MI') as last
    from clinic.time_entries x
    where x.voided_at is null and x.out_at is not null and ${within(sql`x.in_at`, p)} and ${byStaff(sql`x.user_id`, p)} group by 1, 2`);
  const times = new Map(punched.map((x) => [`${x.id} ${x.day}`, x]));
  const names = await rows<{ id: string; staff: string }>(tx, sql`select u.id, u.full_name as staff from public.users u where ${ofHome(sql`u.id`, p)}`);
  const nameOf = new Map(names.map((x) => [x.id, x.staff]));
  const list = [...paid].filter(([id]) => nameOf.has(id))
    .flatMap(([id, days]) => days.map((d) => {
      const at = d.source === "attendance" ? undefined : times.get(`${id} ${d.day}`);
      return { id, staff: nameOf.get(id) ?? "", day: d.day, minutes: d.minutes, source: d.source, first: at?.first ?? null, last: at?.last ?? null };
    }))
    .sort((a, b) => a.staff.localeCompare(b.staff) || a.day.localeCompare(b.day));
  const people = [...groupBy(list, (x) => x.id).values()];
  return {
    figures: [{ key: "hoursWorked", value: Math.round(add(list, (x) => x.minutes) / 60), format: "int" }, { key: "people", value: people.length, format: "int" }],
    tables: [
      { key: "people", columns: [text("employee", 26), count("days"), hour("minutes"), text("hours", 12)], rows: people.map((g) => [g[0].staff, g.length, add(g, (x) => x.minutes), clockHours(add(g, (x) => x.minutes))]) },
      { key: "days", columns: [text("employee", 26), text("day", 12), text("source", 18), text("in", 8), text("out", 8), hour("minutes"), text("hours", 12)], rows: list.map((x) => [x.staff, x.day, say(`report.source.${x.source}`), x.first, x.last, x.minutes, clockHours(x.minutes)]) },
    ],
    notes: ["openEntries", "attendanceHours"],
  };
}
const clockHours = (minutes: number) => `${Math.floor(minutes / 60)}.${String(minutes % 60).padStart(2, "0")}`;

const tipRows = (tx: Database, p: ReportParams) =>
  rows<{ id: string; staff: string; day: string; number: string; client: string | null; kind: string; amount: number; settled: string | null }>(tx, sql`
    select e.user_id as id, e.display_name as staff, ${dayOf(sql`t.closed_at`)}::text as day, ${ticketNo(p)} as number, ${clientName} as client, x.kind::text as kind, x.amount::float8 as amount,
      ${dayOf(sql`x.settled_at`)}::text as settled
    from clinic.ticket_tips x join clinic.tickets t on t.id = x.ticket_id join clinic.employees e on e.user_id = x.employee_id left join clinic.clients c on c.id = t.client_id
    where t.status = 'closed' and x.removed_at is null and ${within(sql`t.closed_at`, p)} and ${atClinic(sql`t.branch_id`, p)} and ${byStaff(sql`x.employee_id`, p)} order by 2, t.closed_at`);

export async function tipsClaimed(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await tipRows(tx, p);
  const sum = (g: typeof list, kind: string) => add(g.filter((x) => x.kind === kind), (x) => x.amount);
  const open = add(list.filter((x) => x.kind === "withheld" && !x.settled), (x) => x.amount);
  return {
    figures: [{ key: "tipsAll", value: add(list, (x) => x.amount), format: "money" }, { key: "tipsOpen", value: open, format: "money" }],
    tables: [
      { key: "people", columns: [text("employee", 26), count("count"), money("directTips"), money("withheldTips"), money("total")], rows: [...groupBy(list, (x) => x.id).values()].map((g) => [g[0].staff, g.length, sum(g, "direct"), sum(g, "withheld"), add(g, (x) => x.amount)]) },
      { key: "each", columns: [text("employee", 26), text("day", 12), text("ticket", 16), text("client", 26), text("kind", 18), money("amount"), text("settled", 12)], rows: list.map((x) => [x.staff, x.day, x.number, x.client, say(`report.tip.${x.kind}`), x.amount, x.settled]) },
    ],
  };
}

export async function returnsByEmployee(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ staff: string | null; day: string; number: string; ticket: string; client: string | null; kind: string; name: string; qty: number; amount: number; tender: string; tenderName: string | null; reason: string; by: string }>(tx, sql`
    select e.display_name as staff, ${dayOf(sql`r.created_at`)}::text as day, r.refund_number as number, ${ticketNo(p)} as ticket, ${clientName} as client, l.kind::text as kind, l.name, r.qty::float8 as qty,
      r.amount::float8 as amount, r.tender::text as tender, r.tender_name as "tenderName", r.reason, u.full_name as by
    from clinic.refunds r join clinic.tickets t on t.id = r.ticket_id join clinic.ticket_lines l on l.id = r.line_id left join clinic.employees e on e.user_id = r.employee_id
      left join clinic.clients c on c.id = t.client_id join public.users u on u.id = r.created_by
    where ${within(sql`r.created_at`, p)} and ${atClinic(sql`t.branch_id`, p)} and ${byStaff(sql`r.employee_id`, p)} order by 1 nulls last, r.created_at`);
  return {
    figures: [{ key: "refunded", value: add(list, (x) => x.amount), format: "money" }, { key: "count", value: list.length, format: "int" }],
    tables: [
      { key: "people", columns: [text("employee", 26), count("count"), money("refunded")], rows: [...groupBy(list, (x) => x.staff)].map(([name, g]) => [name ?? unknown, g.length, add(g, (x) => x.amount)]) },
      {
        key: "each", columns: [text("employee", 24), text("day", 12), text("refund", 16), text("ticket", 16), text("client", 26), text("what", 30), count("qty", false), money("refunded"), text("tender", 18), text("reason", 30), text("by", 20)],
        rows: list.map((x) => [x.staff ?? unknown, x.day, x.number, x.ticket, x.client, x.name, x.qty, x.amount, x.tenderName ?? say(`tender.${x.tender}`), x.reason, x.by]),
      },
    ],
  };
}

export async function commissionDetails(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ from: string; to: string; pay: string; staff: string; wage: number; fixed: number; service: number; product: number; commission: number; bonus: number; tips: number; total: number; detail: PaidLine[] }>(tx, sql`
    select q.from_day::text as "from", q.to_day::text as "to", q.pay_day::text as pay, u.full_name as staff, l.wage::float8 as wage, l.fixed::float8 as fixed, l.service_sales::float8 as service, l.product_sales::float8 as product,
      l.commission::float8 as commission, l.bonus::float8 as bonus, l.tips::float8 as tips, l.total::float8 as total, l.detail
    from clinic.payroll_lines l join clinic.payrolls q on q.id = l.payroll_id join public.users u on u.id = l.user_id
    where q.voided_at is null and q.pay_day between ${p.from}::date and ${p.to}::date and ${byStaff(sql`l.user_id`, p)} and ${ofRun(p)} order by q.pay_day, 4`);
  return {
    figures: [{ key: "commission", value: add(list, (x) => x.commission + x.bonus), format: "money" }, { key: "paidOut", value: add(list, (x) => x.total), format: "money" }],
    tables: [
      {
        key: "people", columns: [text("payDay", 12), text("from", 12), text("to", 12), text("employee", 24), money("wage"), money("fixed"), money("services"), money("products"), money("commission"), money("bonus"), money("tips"), money("total")],
        rows: list.map((x) => [x.pay, x.from, x.to, x.staff, x.wage, x.fixed, x.service, x.product, x.commission, x.bonus, x.tips, x.total]),
      },
      {
        key: "each", columns: [text("employee", 24), text("day", 12), text("ticket", 16), text("what", 32), text("kind", 14), money("base"), money("commission"), money("bonus")],
        rows: list.flatMap((x) => x.detail.map((d) => [x.staff, d.day, d.ticket, d.name, say(`report.kind.${d.kind}`), d.base, d.commission, d.bonus])),
      },
    ],
    notes: ["payDay"],
  };
}
