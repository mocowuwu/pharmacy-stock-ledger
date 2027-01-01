import { sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import {
  add, atClinic, average, bps, byStaff, clientName, count, dayOf, facts, money, rows, say, share, SOLD, text, ofTicket, onList, ticketNo, ticketOfStaff, total, unknown, within,
  type Cell, type ReportParams, type ReportResult, type ReportTable,
} from "./facts";

/** Sales: what was billed, when, by whom, to whom, and what became of the rest. */

export type Totals = Record<
  "services" | "packages" | "memberships" | "products" | "serviceReturns" | "productReturns" | "net" | "ppn" | "otherTax" | "discount"
  | "giftCards" | "credit" | "withheldTips" | "directTips" | "depositsTaken" | "depositsKept" | "tickets" | "clients" | "refunded", number
>;

/** Everything the end-of-day report states. The dashboard and profit and loss read it too. */
export async function salesTotals(tx: Database, p: ReportParams): Promise<Totals> {
  const [lines, [counts], [tickets], [tips], [deposits]] = await Promise.all([
    rows<{ kind: string; event: string; net: number; ppn: number; discount: number }>(tx, sql`
      select f.kind, f.event, ${total(sql`f.net`)} as net, ${total(sql`f.ppn`)} as ppn, ${total(sql`f.discount`)} as discount
      from ${facts(p, { held: true })} f group by 1, 2`),
    rows<{ tickets: number; clients: number }>(tx, sql`
      select count(distinct f.ticket_id)::int as tickets, count(distinct f.client_id)::int as clients
      from ${facts(p, { held: true })} f where ${SOLD}`),
    // Taxes of the clinic's own belong to a ticket, not a person, so they are
    // only stated for everybody.
    rows<{ extra: number; back: number }>(tx, sql`
      select (select ${total(sql`t.extra_tax`)} from clinic.tickets t where t.status = 'closed' and ${within(sql`t.closed_at`, p)} and ${atClinic(sql`t.branch_id`, p)})
           - (select ${total(sql`r.extra_tax`)} from clinic.refunds r join clinic.tickets t on t.id = r.ticket_id where t.status = 'closed' and ${within(sql`r.created_at`, p)} and ${atClinic(sql`t.branch_id`, p)}) as extra,
        (select ${total(sql`r.amount`)} from clinic.refunds r where ${within(sql`r.created_at`, p)} and ${ofTicket(sql`r.ticket_id`, p)} and ${byStaff(sql`r.employee_id`, p)}) as back`),
    rows<{ withheld: number; direct: number }>(tx, sql`
      select ${total(sql`x.amount`, sql`x.kind = 'withheld'`)} as withheld, ${total(sql`x.amount`, sql`x.kind = 'direct'`)} as direct
      from clinic.ticket_tips x join clinic.tickets t on t.id = x.ticket_id
      where t.status = 'closed' and x.removed_at is null and ${within(sql`t.closed_at`, p)} and ${atClinic(sql`t.branch_id`, p)} and ${byStaff(sql`x.employee_id`, p)}`),
    rows<{ taken: number; kept: number }>(tx, sql`
      select (select ${total(sql`y.amount`)} from clinic.ticket_payments y where y.kind = 'deposit' and ${within(sql`y.created_at`, p)} and ${ticketOfStaff(sql`y.ticket_id`, p)}) as taken,
        (select ${total(sql`y.amount`)} from clinic.ticket_payments y join clinic.tickets t on t.id = y.ticket_id
          where t.status in ('cancelled', 'no_show', 'rejected') and ${within(sql`t.ended_at`, p)} and ${ticketOfStaff(sql`t.id`, p)}) as kept`),
  ]);
  const net = (event: string, ...kinds: string[]) => add(lines.filter((l) => l.event === event && kinds.includes(l.kind)), (l) => l.net);
  const revenue = ["service", "package", "membership", "product"];
  const everybody = !p.employeeId;
  return {
    services: net("sale", "service"), packages: net("sale", "package"), memberships: net("sale", "membership"), products: net("sale", "product"),
    serviceReturns: -net("refund", "service", "package", "membership"), productReturns: -net("refund", "product"),
    net: net("sale", ...revenue) + net("refund", ...revenue),
    ppn: add(lines.filter((l) => revenue.includes(l.kind)), (l) => l.ppn), otherTax: everybody ? tickets.extra : 0,
    discount: add(lines, (l) => l.discount), refunded: tickets.back,
    giftCards: net("sale", "gift_card") + net("refund", "gift_card"), credit: net("sale", "credit") + net("refund", "credit"),
    withheldTips: tips.withheld, directTips: tips.direct, depositsTaken: deposits.taken, depositsKept: deposits.kept,
    tickets: counts.tickets, clients: counts.clients,
  };
}

/** Money by how it was paid, on the day it moved: what the drawer and the bank saw. */
export async function payments(tx: Database, p: ReportParams) {
  return rows<{ tender: string; name: string | null; taken: number; refunded: number; count: number }>(tx, sql`
    select y.tender::text as tender, y.tender_name as name, ${total(sql`y.amount`, sql`y.amount > 0`)} as taken,
      ${total(sql`-y.amount`, sql`y.amount < 0`)} as refunded, count(*)::int as count
    from clinic.ticket_payments y where ${within(sql`y.created_at`, p)} and ${ticketOfStaff(sql`y.ticket_id`, p)}
    group by 1, 2 order by 3 desc, 1`);
}

const tenderCell = (tender: string, name: string | null): Cell => name ?? say(`tender.${tender}`);

export async function salesTotalsReport(tx: Database, p: ReportParams): Promise<ReportResult> {
  const [t, paid, tickets, people] = await Promise.all([
    salesTotals(tx, p),
    payments(tx, p),
    rows<{ day: string; number: string; client: string | null; services: number; products: number; discount: number; ppn: number; net: number; back: boolean }>(tx, sql`
      select f.day::text as day, f.ticket_number as number, max(${clientName}) as client, ${total(sql`f.net`, sql`f.kind <> 'product'`)} as services,
        ${total(sql`f.net`, sql`f.kind = 'product'`)} as products, ${total(sql`f.discount`)} as discount, ${total(sql`f.ppn`)} as ppn, ${total(sql`f.net`)} as net, f.event = 'refund' as back
      from ${facts(p)} f left join clinic.clients c on c.id = f.client_id group by f.event, f.day, f.ticket_id, f.ticket_number order by 1, 2, 9`),
    rows<{ name: string | null; services: number; products: number; net: number }>(tx, sql`
      select e.display_name as name, ${total(sql`f.net`, sql`f.kind <> 'product'`)} as services, ${total(sql`f.net`, sql`f.kind = 'product'`)} as products, ${total(sql`f.net`)} as net
      from ${facts(p)} f left join clinic.employees e on e.user_id = f.employee_id group by e.user_id, e.display_name order by 4 desc, 1`),
  ]);
  const line = (key: string, amount: number): Cell[] => [say(`report.line.${key}`), amount];
  return {
    figures: [
      { key: "net", value: t.net, format: "money" }, { key: "tax", value: t.ppn + t.otherTax, format: "money" },
      { key: "tickets", value: t.tickets, format: "int" }, { key: "tipsAll", value: t.withheldTips + t.directTips, format: "money" },
    ],
    tables: [
      {
        key: "summary", columns: [text("item", 34), money("amount", false)],
        rows: [
          line("services", t.services), line("packages", t.packages), line("memberships", t.memberships), line("products", t.products),
          line("serviceReturns", -t.serviceReturns), line("productReturns", -t.productReturns), line("net", t.net),
          line("discount", t.discount), line("ppn", t.ppn), line("otherTax", t.otherTax), line("giftCards", t.giftCards), line("credit", t.credit),
          line("withheldTips", t.withheldTips), line("directTips", t.directTips), line("depositsTaken", t.depositsTaken), line("depositsKept", t.depositsKept),
        ],
      },
      {
        key: "payments", columns: [text("tender"), count("count"), money("taken"), money("refunded"), money("net")],
        rows: paid.map((x) => [tenderCell(x.tender, x.name), x.count, x.taken, x.refunded, x.taken - x.refunded]),
      },
      { key: "byEmployee", columns: [text("employee", 26), money("services"), money("products"), money("net")], rows: people.map((x) => [x.name ?? unknown, x.services, x.products, x.net]) },
      {
        key: "tickets", columns: [text("day", 12), text("ticket", 16), text("client", 26), text("what", 14), money("services"), money("products"), money("discount"), money("tax"), money("net")],
        rows: tickets.map((x) => [x.day, x.number, x.client ?? unknown, say(x.back ? "report.refund" : "report.sale"), x.services, x.products, x.discount, x.ppn, x.net]),
      },
    ],
    notes: ["sales", "tenders", ...(p.employeeId ? ["staffTender"] : [])],
  };
}

/** One table for day, weekday, hour, week and month: only the bucket differs. */
const BUCKETS = {
  day: sql`f.day::text`, weekday: sql`extract(isodow from f.day)::int`, hour: sql`f.hour`,
  week: sql`date_trunc('week', f.day)::date::text`, month: sql`to_char(f.day, 'YYYY-MM')`,
} as const;
export type Bucket = keyof typeof BUCKETS;

export async function salesBy(tx: Database, p: ReportParams, bucket: Bucket) {
  return rows<{ at: string | number; tickets: number; services: number; products: number; net: number; ppn: number }>(tx, sql`
    select ${BUCKETS[bucket]} as at, count(distinct f.ticket_id) filter (where ${SOLD})::int as tickets, ${total(sql`f.net`, sql`f.kind <> 'product'`)} as services,
      ${total(sql`f.net`, sql`f.kind = 'product'`)} as products, ${total(sql`f.net`)} as net, ${total(sql`f.ppn`)} as ppn
    from ${facts(p)} f group by 1 order by 1`);
}

const hourLabel = (hour: number) => `${String(hour).padStart(2, "0")}.00–${String(hour).padStart(2, "0")}.59`;

export async function salesByReport(tx: Database, p: ReportParams, bucket: Bucket): Promise<ReportResult> {
  const list = await salesBy(tx, p, bucket);
  const net = add(list, (x) => x.net);
  const tickets = add(list, (x) => x.tickets);
  const best = [...list].sort((a, b) => b.net - a.net)[0];
  const label = (at: string | number): Cell => (bucket === "weekday" ? { weekday: Number(at) } : bucket === "hour" ? hourLabel(Number(at)) : at);
  return {
    figures: [
      { key: "net", value: net, format: "money" }, { key: "tickets", value: tickets, format: "int" },
      { key: "averageTicket", value: average(net, tickets) ?? 0, format: "money" }, { key: "best", value: best?.net ?? 0, format: "money" },
    ],
    tables: [{
      key: `by_${bucket}`, columns: [text(bucket, 18), count("tickets"), money("services"), money("products"), money("net"), money("tax"), money("averageTicket", false), share("share")],
      rows: list.map((x) => [label(x.at), x.tickets, x.services, x.products, x.net, x.ppn, average(x.net, x.tickets), bps(x.net, net)]),
    }],
    notes: ["sales"],
  };
}

const CATEGORY = sql`coalesce(sc.name, ic.name)`;
const categories = sql`left join clinic.services s on s.id = f.service_id left join clinic.service_categories sc on sc.id = s.category_id
  left join public.items i on i.id = f.item_id left join public.categories ic on ic.id = i.category_id`;
export const kindName = (kind: string, name: string | null): Cell => name ?? (kind === "package" || kind === "membership" ? say(`report.kind.${kind}`) : unknown);

export async function byEmployeeCategory(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ person: string | null; kind: string; category: string | null; qty: number; net: number }>(tx, sql`
    select e.display_name as person, f.kind, ${CATEGORY} as category, ${total(sql`f.qty`)} as qty, ${total(sql`f.net`)} as net
    from ${facts(p)} f ${categories} left join clinic.employees e on e.user_id = f.employee_id
    group by e.user_id, e.display_name, f.kind, 3 order by 1 nulls last, 5 desc`);
  return {
    figures: [{ key: "net", value: add(list, (x) => x.net), format: "money" }],
    tables: [{
      key: "main", columns: [text("employee", 26), text("kind", 14), text("category", 24), count("qty"), money("net")],
      rows: list.map((x) => [x.person ?? unknown, say(`report.kind.${x.kind}`), kindName(x.kind, x.category), x.qty, x.net]),
    }],
    notes: ["sales"],
  };
}

const AGE = (p: ReportParams) => sql`extract(year from age(${p.to}::date, c.birthday))`;

export async function byPlace(tx: Database, p: ReportParams, place: "city" | "postcode"): Promise<ReportResult> {
  const column = place === "city" ? sql`nullif(trim(c.city), '')` : sql`nullif(trim(c.postal_code), '')`;
  const split = (group: SQL, order: SQL) => rows<{ at: string | null; clients: number; tickets: number; net: number }>(tx, sql`
    select ${group} as at, count(distinct f.client_id)::int as clients, count(distinct f.ticket_id) filter (where ${SOLD})::int as tickets, ${total(sql`f.net`)} as net
    from ${facts(p)} f left join clinic.clients c on c.id = f.client_id group by 1 order by ${order}`);
  const [places, genders, ages] = await Promise.all([
    split(column, sql`4 desc, 1`),
    split(sql`c.gender`, sql`4 desc, 1`),
    split(sql`case when c.birthday is null then null when ${AGE(p)} < 18 then '0–17' when ${AGE(p)} < 26 then '18–25' when ${AGE(p)} < 36 then '26–35'
      when ${AGE(p)} < 46 then '36–45' when ${AGE(p)} < 56 then '46–55' else '56+' end`, sql`1 nulls last`),
  ]);
  const net = add(places, (x) => x.net);
  const as = (key: string, name: string, list: typeof places, label: (at: string) => Cell): ReportTable => ({
    key, columns: [text(name, 24), count("clients", false), count("tickets"), money("net"), money("averageClient", false), share("share")],
    rows: list.map((x) => [x.at == null ? unknown : label(x.at), x.clients, x.tickets, x.net, average(x.net, x.clients), bps(x.net, net)]),
  });
  return {
    figures: [{ key: "net", value: net, format: "money" }, { key: "places", value: places.filter((x) => x.at != null).length, format: "int" }],
    tables: [as("main", place, places, (at) => at), as("gender", "gender", genders, (at) => say(`client.genders.${at}`)), as("age", "age", ages, (at) => at)],
    notes: ["sales"],
  };
}

/** What an open ticket would come to, and what has been paid on it. */
const openOnes = (p: ReportParams) => sql`(select t.id, ${ticketNo(p)} as ticket_number, t.status::text as status, t.starts_at, t.created_at, t.client_id,
    coalesce((select sum(l.qty * l.unit_price - l.discount) from clinic.ticket_lines l where l.ticket_id = t.id), 0) as estimate,
    coalesce((select sum(y.amount) from clinic.ticket_payments y where y.ticket_id = t.id), 0) as paid,
    (select string_agg(l.name, ', ' order by l.sort_order) from clinic.ticket_lines l where l.ticket_id = t.id and l.kind <> 'credit') as names,
    (select string_agg(distinct e.display_name, ', ') from clinic.ticket_lines l join clinic.employees e on e.user_id = l.employee_id where l.ticket_id = t.id) as staff
  from clinic.tickets t where t.status in ('requested', 'scheduled', 'checked_in'))`;

export async function openTickets(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ day: string; number: string; status: string; client: string | null; staff: string | null; names: string | null; estimate: number; paid: number }>(tx, sql`
    select ${dayOf(sql`coalesce(o.starts_at, o.created_at)`)}::text as day, o.ticket_number as number, o.status, ${clientName} as client, o.staff, o.names,
      o.estimate::float8 as estimate, o.paid::float8 as paid
    from ${openOnes(p)} o left join clinic.clients c on c.id = o.client_id where ${ticketOfStaff(sql`o.id`, p)} order by coalesce(o.starts_at, o.created_at), 2`);
  return {
    figures: [
      { key: "tickets", value: list.length, format: "int" }, { key: "estimate", value: add(list, (x) => x.estimate), format: "money" },
      { key: "paidAhead", value: add(list, (x) => x.paid), format: "money" },
    ],
    tables: [{
      key: "main", columns: [text("day", 12), text("ticket", 16), text("status", 14), text("client", 26), text("employee", 22), text("what", 34), money("estimate"), money("paidAhead")],
      rows: list.map((x) => [x.day, x.number, say(`status.${x.status}`), x.client ?? unknown, x.staff, x.names, x.estimate, x.paid]),
    }],
    notes: ["estimate"],
  };
}

export async function forecast(tx: Database, p: ReportParams): Promise<ReportResult> {
  const [closed, open] = await Promise.all([
    salesBy(tx, p, "day"),
    rows<{ day: string; tickets: number; estimate: number }>(tx, sql`
      select ${dayOf(sql`o.starts_at`)}::text as day, count(*)::int as tickets, sum(o.estimate)::float8 as estimate
      from ${openOnes(p)} o where ${within(sql`o.starts_at`, p)} and ${ticketOfStaff(sql`o.id`, p)} group by 1`),
  ]);
  const days = [...new Set([...closed.map((x) => String(x.at)), ...open.map((x) => x.day)])].sort();
  const list = days.map((day) => {
    const c = closed.find((x) => x.at === day);
    const o = open.find((x) => x.day === day);
    return { day, closed: c?.tickets ?? 0, net: c?.net ?? 0, open: o?.tickets ?? 0, estimate: o?.estimate ?? 0 };
  });
  return {
    figures: [
      { key: "expected", value: add(list, (x) => x.net + x.estimate), format: "money" }, { key: "net", value: add(list, (x) => x.net), format: "money" },
      { key: "estimate", value: add(list, (x) => x.estimate), format: "money" }, { key: "booked", value: add(list, (x) => x.open), format: "int" },
    ],
    tables: [{
      key: "main", columns: [text("day", 12), count("tickets"), money("net"), count("booked"), money("estimate"), money("expected")],
      rows: list.map((x) => [x.day, x.closed, x.net, x.open, x.estimate, x.net + x.estimate]),
    }],
    notes: ["estimate"],
  };
}

/** One person's own figures. Always theirs: the DAL fills in who. */
export async function myTotals(tx: Database, p: ReportParams): Promise<ReportResult> {
  const [t, days, names] = await Promise.all([
    salesTotals(tx, p), salesBy(tx, p, "day"),
    rows<{ name: string; kind: string; qty: number; net: number }>(tx, sql`
      select f.name, f.kind, ${total(sql`f.qty`)} as qty, ${total(sql`f.net`)} as net from ${facts(p)} f group by 1, 2 order by 4 desc, 1`),
  ]);
  return {
    figures: [
      { key: "services", value: t.net - t.products + t.productReturns, format: "money" }, { key: "products", value: t.products - t.productReturns, format: "money" },
      { key: "tickets", value: t.tickets, format: "int" }, { key: "tipsAll", value: t.withheldTips + t.directTips, format: "money" },
    ],
    tables: [
      { key: "by_day", columns: [text("day", 12), count("tickets"), money("services"), money("products"), money("net")], rows: days.map((x) => [x.at, x.tickets, x.services, x.products, x.net]) },
      { key: "sold", columns: [text("what", 34), text("kind", 14), count("qty"), money("net")], rows: names.map((x) => [x.name, say(`report.kind.${x.kind}`), x.qty, x.net]) },
    ],
    notes: ["sales"],
  };
}

export async function productShare(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ name: string | null; tickets: number; withProduct: number; services: number; products: number }>(tx, sql`
    select e.display_name as name, count(distinct f.ticket_id) filter (where ${SOLD})::int as tickets,
      count(distinct f.ticket_id) filter (where ${SOLD} and f.kind = 'product')::int as "withProduct",
      ${total(sql`f.net`, sql`f.kind <> 'product'`)} as services, ${total(sql`f.net`, sql`f.kind = 'product'`)} as products
    from ${facts(p)} f left join clinic.employees e on e.user_id = f.employee_id group by e.user_id, e.display_name order by 5 desc, 1`);
  const services = add(list, (x) => x.services);
  const products = add(list, (x) => x.products);
  return {
    figures: [{ key: "productShare", value: bps(products, services + products) ?? 0, format: "percent" }, { key: "products", value: products, format: "money" }, { key: "services", value: services, format: "money" }],
    tables: [{
      key: "main", columns: [text("employee", 26), count("tickets", false), money("services"), money("products"), share("productShare"), share("withProduct"), money("averageProduct", false)],
      rows: list.map((x) => [x.name ?? unknown, x.tickets, x.services, x.products, bps(x.products, x.services + x.products), bps(x.withProduct, x.tickets), average(x.products, x.tickets)]),
    }],
    notes: ["sales"],
  };
}

export async function promotionSummary(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ kind: string; name: string | null; tickets: number; amount: number; net: number }>(tx, sql`
    with sold as (select f.ticket_id, sum(f.net) as net from ${facts(p)} f where ${SOLD} group by 1),
    given as (
      select d.ticket_id, d.kind, case when d.kind in ('promotion', 'loyalty', 'membership') then d.name end as name, sum(d.amount) as amount
        from clinic.ticket_discounts d join sold s on s.ticket_id = d.ticket_id group by 1, 2, 3
      union all
      select l.ticket_id, 'manual', null, sum(l.manual_discount) from clinic.ticket_lines l join sold s on s.ticket_id = l.ticket_id
        where l.manual_discount > 0 group by 1
    )
    select g.kind, g.name, count(*)::int as tickets, sum(g.amount)::float8 as amount, sum(s.net)::float8 as net
    from given g join sold s on s.ticket_id = g.ticket_id group by 1, 2 order by 4 desc, 1`);
  return {
    figures: [{ key: "discount", value: add(list, (x) => x.amount), format: "money" }],
    tables: [{
      key: "main", columns: [text("kind", 20), text("what", 30), count("tickets", false), money("discount"), money("ticketsWorth", false), money("averageDiscount", false)],
      rows: list.map((x) => [say(`discountKind.${x.kind}`), x.name, x.tickets, x.amount, x.net, average(x.amount, x.tickets)]),
    }],
    notes: ["promotions"],
  };
}

export async function ticketReferrals(tx: Database, p: ReportParams) {
  return rows<{ type: string | null; tickets: number; clients: number; net: number }>(tx, sql`
    select f.type, count(distinct f.ticket_id) filter (where ${SOLD})::int as tickets, count(distinct f.client_id)::int as clients, ${total(sql`f.net`)} as net
    from ${facts(p)} f group by 1 order by 4 desc, 1`);
}

export async function ticketReferralsReport(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await ticketReferrals(tx, p);
  const net = add(list, (x) => x.net);
  return {
    figures: [{ key: "net", value: net, format: "money" }, { key: "tickets", value: add(list, (x) => x.tickets), format: "int" }],
    tables: [{
      key: "main", columns: [text("type", 28), count("tickets"), count("clients", false), money("net"), money("averageTicket", false), share("share")],
      rows: list.map((x) => [x.type ?? unknown, x.tickets, x.clients, x.net, average(x.net, x.tickets), bps(x.net, net)]),
    }],
    notes: ["sales"],
  };
}

export async function deposits(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ day: string; number: string; client: string | null; visit: string | null; status: string; tender: string; name: string | null; amount: number }>(tx, sql`
    select ${dayOf(sql`y.created_at`)}::text as day, ${ticketNo(p)} as number, ${clientName} as client, ${dayOf(sql`t.starts_at`)}::text as visit, t.status::text as status,
      y.tender::text as tender, y.tender_name as name, y.amount::float8 as amount
    from clinic.ticket_payments y join clinic.tickets t on t.id = y.ticket_id left join clinic.clients c on c.id = t.client_id
    where y.kind = 'deposit' and ${within(sql`y.created_at`, p)} and ${atClinic(sql`t.branch_id`, p)} order by y.created_at`);
  const held = add(list.filter((x) => ["requested", "scheduled", "checked_in"].includes(x.status)), (x) => x.amount);
  return {
    figures: [{ key: "depositsTaken", value: add(list, (x) => x.amount), format: "money" }, { key: "depositsHeld", value: held, format: "money" }, { key: "count", value: list.length, format: "int" }],
    tables: [{
      key: "main", columns: [text("day", 12), text("ticket", 16), text("client", 26), text("visit", 12), text("status", 14), text("tender", 18), money("amount")],
      rows: list.map((x) => [x.day, x.number, x.client ?? unknown, x.visit, say(`status.${x.status}`), tenderCell(x.tender, x.name), x.amount]),
    }],
  };
}

/** What each membership brought in against what its member had for it. */
export async function membershipValue(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ client: string; name: string; since: string; ended: string | null; paid: number; visits: number; worth: number; discount: number }>(tx, sql`
    select ${clientName} as client, m.name, m.started_on::text as since, m.ended_on::text as ended,
      coalesce((select sum(l.qty * l.unit_price - l.discount) from clinic.membership_periods q join clinic.tickets t on t.id = q.ticket_id
        join clinic.ticket_lines l on l.ticket_id = t.id and l.kind = 'membership' and (l.membership_id = m.id or l.membership_plan_id = m.plan_id)
        where q.membership_id = m.id and q.voided_at is null and t.status = 'closed' and ${atClinic(sql`t.branch_id`, p)} and ${within(sql`t.closed_at`, p)}), 0)::float8 as paid,
      coalesce(u.visits, 0)::int as visits, coalesce(u.worth, 0)::float8 as worth,
      coalesce((select sum(d.amount) from clinic.ticket_discounts d join clinic.tickets t on t.id = d.ticket_id
        where d.kind = 'membership' and t.client_id = m.client_id and t.status = 'closed' and ${atClinic(sql`t.branch_id`, p)} and ${within(sql`t.closed_at`, p)}), 0)::float8 as discount
    from clinic.memberships m join clinic.clients c on c.id = m.client_id
    left join lateral (select sum(x.qty) as visits, sum(x.qty * s.price) as worth from clinic.membership_uses x
      join clinic.membership_periods q on q.id = x.period_id join clinic.services s on s.id = x.service_id
      where q.membership_id = m.id and ${within(sql`x.created_at`, p)}) u on true
    where ${onList("c", p)} and m.started_on <= ${p.to}::date and (m.ended_on is null or m.ended_on >= ${p.from}::date) order by 2, 1`);
  const paid = add(list, (x) => x.paid);
  const used = add(list, (x) => x.worth + x.discount);
  return {
    figures: [{ key: "members", value: list.length, format: "int" }, { key: "paid", value: paid, format: "money" }, { key: "given", value: used, format: "money" }, { key: "difference", value: paid - used, format: "money" }],
    tables: [{
      key: "main", columns: [text("client", 26), text("plan", 24), text("since", 12), text("until", 12), money("paid"), count("visits"), money("worth"), money("discount"), money("difference")],
      rows: list.map((x) => [x.client, x.name, x.since, x.ended, x.paid, x.visits, x.worth, x.discount, x.paid - x.worth - x.discount]),
    }],
    notes: ["memberships"],
  };
}

export async function packageSales(tx: Database, p: ReportParams): Promise<ReportResult> {
  const [list, sold] = await Promise.all([
    rows<{ name: string; qty: number; returned: number; discount: number; net: number }>(tx, sql`
      select f.name, ${total(sql`f.qty`, SOLD)} as qty, count(*) filter (where f.event = 'refund')::int as returned, ${total(sql`f.discount`)} as discount, ${total(sql`f.net`)} as net
      from ${facts(p)} f where f.kind = 'package' group by 1 order by 5 desc, 1`),
    rows<{ day: string; number: string; client: string | null; staff: string | null; name: string; net: number }>(tx, sql`
      select f.day::text as day, f.ticket_number as number, ${clientName} as client, e.display_name as staff, f.name, f.net::float8 as net
      from ${facts(p)} f left join clinic.clients c on c.id = f.client_id left join clinic.employees e on e.user_id = f.employee_id
      where f.kind = 'package' order by f.at`),
  ]);
  return {
    figures: [{ key: "net", value: add(list, (x) => x.net), format: "money" }, { key: "qty", value: add(list, (x) => x.qty), format: "int" }],
    tables: [
      { key: "main", columns: [text("package", 30), count("qty"), count("returned"), money("discount"), money("net")], rows: list.map((x) => [x.name, x.qty, x.returned, x.discount, x.net]) },
      { key: "tickets", columns: [text("day", 12), text("ticket", 16), text("client", 26), text("employee", 22), text("package", 30), money("net")], rows: sold.map((x) => [x.day, x.number, x.client, x.staff, x.name, x.net]) },
    ],
    notes: ["packages"],
  };
}

export async function endedTickets(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ day: string; number: string; status: string; visit: string | null; client: string | null; names: string | null; amount: number; reason: string | null; by: string | null }>(tx, sql`
    select ${dayOf(sql`t.ended_at`)}::text as day, ${ticketNo(p)} as number, t.status::text as status, ${dayOf(sql`t.starts_at`)}::text as visit, ${clientName} as client,
      (select string_agg(l.name, ', ' order by l.sort_order) from clinic.ticket_lines l where l.ticket_id = t.id and l.kind <> 'credit') as names,
      coalesce(t.total, (select sum(l.qty * l.unit_price - l.discount) from clinic.ticket_lines l where l.ticket_id = t.id), 0)::float8 as amount, t.end_reason as reason, u.full_name as by
    from clinic.tickets t left join clinic.clients c on c.id = t.client_id left join public.users u on u.id = t.ended_by
    where t.status in ('voided', 'cancelled', 'no_show', 'rejected') and ${within(sql`t.ended_at`, p)} and ${ticketOfStaff(sql`t.id`, p)} order by t.ended_at`);
  const by = ["cancelled", "no_show", "voided", "rejected"].map((status) => ({ status, list: list.filter((x) => x.status === status) }));
  return {
    figures: by.slice(0, 3).map((x) => ({ key: x.status, value: x.list.length, format: "int" as const })),
    tables: [
      { key: "summary", columns: [text("status"), count("count"), money("estimate")], rows: by.map((x) => [say(`status.${x.status}`), x.list.length, add(x.list, (y) => y.amount)]) },
      {
        key: "tickets", columns: [text("day", 12), text("status", 14), text("ticket", 16), text("visit", 12), text("client", 26), text("what", 34), money("estimate"), text("reason", 30), text("by", 20)],
        rows: list.map((x) => [x.day, say(`status.${x.status}`), x.number, x.visit, x.client ?? unknown, x.names, x.amount, x.reason, x.by ?? say("report.byClient")]),
      },
    ],
  };
}
