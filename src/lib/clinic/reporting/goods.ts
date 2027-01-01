import { sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { today } from "@/lib/format/date";
import {
  add, atClinic, average, bps, byStaff, clientName, count, dayOf, facts, money, NET_OF_TICKET, ofTicket, onList, onShelf, rows, share, SOLD, text, total, unknown, within,
  type Column, type ReportParams, type ReportResult,
} from "./facts";
import { groupBy } from "@/lib/format/group";

/** Services and products: what each one sold, used up and has left. */

const SERVICE = sql`join clinic.services s on s.id = f.service_id join clinic.service_categories sc on sc.id = s.category_id`;
const inCategory = (p: ReportParams) => (p.categoryId ? sql`s.category_id = ${p.categoryId}::uuid` : sql`true`);

export async function serviceStatistics(tx: Database, p: ReportParams): Promise<ReportResult> {
  // Supplies come off per treatment at what the service's own page says they
  // cost, or what that employee's terms say.
  const list = await rows<{ name: string; category: string; sessions: number; covered: number; list: number; discount: number; net: number; supplies: number }>(tx, sql`
    select s.name, sc.name as category, ${total(sql`f.qty`, SOLD)} as sessions, ${total(sql`f.qty`, sql`${SOLD} and f.covered`)} as covered, ${total(sql`f.list`, SOLD)} as list,
      ${total(sql`f.discount`)} as discount, ${total(sql`f.net`)} as net, ${total(sql`f.qty * coalesce(x.backbar, s.backbar, 0)`, SOLD)} as supplies
    from ${facts(p)} f ${SERVICE} left join clinic.service_staff_terms x on x.service_id = s.id and x.user_id = f.employee_id
    where f.kind = 'service' and ${inCategory(p)} group by s.id, sc.name order by 7 desc, 1`);
  const net = add(list, (x) => x.net);
  const supplies = add(list, (x) => x.supplies);
  return {
    figures: [
      { key: "services", value: net, format: "money" }, { key: "sessions", value: add(list, (x) => x.sessions), format: "int" },
      { key: "supplies", value: supplies, format: "money" }, { key: "afterSupplies", value: net - supplies, format: "money" },
    ],
    tables: [{
      key: "main",
      columns: [text("service", 32), text("category", 20), count("sessions"), count("prepaid"), money("list"), money("discount"), money("net"), money("supplies"), money("afterSupplies"), money("averagePrice", false), share("share")],
      rows: list.map((x) => [x.name, x.category, x.sessions, x.covered, x.list, x.discount, x.net, x.supplies, x.net - x.supplies, average(x.net, x.sessions - x.covered), bps(x.net, net)]),
    }],
    notes: ["sales", "prepaid", "supplies"],
  };
}

export async function servicesByCategory(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ category: string; name: string; sessions: number; net: number }>(tx, sql`
    select sc.name as category, s.name, ${total(sql`f.qty`, SOLD)} as sessions, ${total(sql`f.net`)} as net
    from ${facts(p)} f ${SERVICE} where f.kind = 'service' group by sc.id, sc.name, s.id order by sc.sort_order, sc.name, 4 desc`);
  const net = add(list, (x) => x.net);
  const groups = [...groupBy(list, (x) => x.category)];
  return {
    figures: [{ key: "services", value: net, format: "money" }, { key: "sessions", value: add(list, (x) => x.sessions), format: "int" }],
    tables: [
      { key: "main", columns: [text("category", 26), count("services_n"), count("sessions"), money("net"), share("share")], rows: groups.map(([name, g]) => [name, g.length, add(g, (x) => x.sessions), add(g, (x) => x.net), bps(add(g, (x) => x.net), net)]) },
      { key: "each", columns: [text("category", 26), text("service", 32), count("sessions"), money("net")], rows: list.map((x) => [x.category, x.name, x.sessions, x.net]) },
    ],
    notes: ["sales", "prepaid"],
  };
}

export async function servicesByCategoryDay(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ day: string; category: string; sessions: number; net: number }>(tx, sql`
    select f.day::text as day, sc.name as category, ${total(sql`f.qty`, SOLD)} as sessions, ${total(sql`f.net`)} as net
    from ${facts(p)} f ${SERVICE} where f.kind = 'service' and ${inCategory(p)} group by 1, sc.id, sc.name order by 1, sc.sort_order, sc.name`);
  return {
    figures: [{ key: "services", value: add(list, (x) => x.net), format: "money" }, { key: "sessions", value: add(list, (x) => x.sessions), format: "int" }],
    tables: [{ key: "main", columns: [text("day", 12), text("category", 28), count("sessions"), money("net")], rows: list.map((x) => [x.day, x.category, x.sessions, x.net]) }],
    notes: ["sales"],
  };
}

export async function prepaidBalances(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ client: string; phone: string | null; package: string; name: string; since: string; bought: number; used: number; last: string | null }>(tx, sql`
    select ${clientName} as client, c.phone, k.name as package, i.service_name as name, ${dayOf(sql`k.created_at`)}::text as since, i.qty::int as bought,
      coalesce(u.used, 0)::int as used, u.last::text as last
    from clinic.client_package_items i join clinic.client_packages k on k.id = i.client_package_id join clinic.clients c on c.id = k.client_id
    left join lateral (select sum(x.qty) as used, max(${dayOf(sql`x.created_at`)}) as last from clinic.package_uses x where x.item_id = i.id) u on true
    where k.voided_at is null and ${onList("c", p)} and i.qty > coalesce(u.used, 0) order by 1, k.created_at, 4`);
  return {
    figures: [{ key: "left", value: add(list, (x) => x.bought - x.used), format: "int" }, { key: "clients", value: new Set(list.map((x) => `${x.client}|${x.phone}`)).size, format: "int" }],
    tables: [{
      key: "main", columns: [text("client", 26), text("phone", 18), text("package", 26), text("what", 30), text("since", 12), count("bought"), count("used"), count("left"), text("lastUsed", 12)],
      rows: list.map((x) => [x.client, x.phone, x.package, x.name, x.since, x.bought, x.used, x.bought - x.used, x.last]),
    }],
  };
}

/** What each unit cost, from the sale it went out on -- never from a batch. */
const COST = sql`left join lateral (select sum(z.unit_cost_snapshot * z.qty)::numeric / sum(z.qty) as each from public.sale_lines z where z.sale_id = f.sale_id and z.item_id = f.item_id) k on true`;

export async function productCost(tx: Database, p: ReportParams): Promise<number> {
  const [row] = await rows<{ cost: number }>(tx, sql`select ${total(sql`round(f.qty * k.each)`)} as cost from ${facts(p)} f ${COST} where f.kind = 'product'`);
  return row.cost;
}

export async function productStatistics(tx: Database, p: ReportParams, showCost: boolean): Promise<ReportResult> {
  const list = await rows<{ code: string; name: string; category: string | null; sold: number; returned: number; list: number; discount: number; net: number; cost: number; stock: number }>(tx, sql`
    select i.code, i.generic_name as name, ic.name as category, ${total(sql`f.qty`, SOLD)} as sold, ${total(sql`-f.qty`, sql`f.event = 'refund'`)} as returned,
      ${total(sql`f.list`, SOLD)} as list, ${total(sql`f.discount`)} as discount, ${total(sql`f.net`)} as net, ${total(sql`round(f.qty * k.each)`)} as cost,
      coalesce((select sum(b.qty_remaining) from public.batches b where b.item_id = i.id and ${onShelf(sql`b.branch_id`, p)} and b.status = 'active' and b.expiry_date >= ${today()}::date), 0)::float8 as stock
    from ${facts(p)} f join public.items i on i.id = f.item_id left join public.categories ic on ic.id = i.category_id ${COST}
    where f.kind = 'product' and ${p.categoryId ? sql`i.category_id = ${p.categoryId}::uuid` : sql`true`} group by i.id, ic.name order by 8 desc, 2`);
  const net = add(list, (x) => x.net);
  const cost = add(list, (x) => x.cost);
  const own: Column[] = showCost ? [money("cost"), money("profit"), share("margin")] : [];
  return {
    figures: [
      { key: "products", value: net, format: "money" }, { key: "qty", value: add(list, (x) => x.sold - x.returned), format: "int" },
      ...(showCost ? [{ key: "cost", value: cost, format: "money" as const }, { key: "profit", value: net - cost, format: "money" as const }] : []),
    ],
    tables: [{
      key: "main",
      columns: [text("code", 14), text("product", 32), text("category", 20), count("sold"), count("returned"), money("list"), money("discount"), money("net"), ...own, count("stock", false)],
      rows: list.map((x) => [x.code, x.name, x.category, x.sold, x.returned, x.list, x.discount, x.net, ...(showCost ? [x.cost, x.net - x.cost, bps(x.net - x.cost, x.net)] : []), x.stock]),
    }],
    notes: ["clinicProducts"],
  };
}

export async function productsByCategory(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ category: string | null; items: number; qty: number; net: number }>(tx, sql`
    select ic.name as category, count(distinct i.id)::int as items, ${total(sql`f.qty`)} as qty, ${total(sql`f.net`)} as net
    from ${facts(p)} f join public.items i on i.id = f.item_id left join public.categories ic on ic.id = i.category_id where f.kind = 'product' group by ic.id, ic.name order by 4 desc, 1`);
  const net = add(list, (x) => x.net);
  return {
    figures: [{ key: "products", value: net, format: "money" }, { key: "qty", value: add(list, (x) => x.qty), format: "int" }],
    tables: [{ key: "main", columns: [text("category", 28), count("products_n"), count("qty"), money("net"), share("share")], rows: list.map((x) => [x.category ?? unknown, x.items, x.qty, x.net, bps(x.net, net)]) }],
    notes: ["clinicProducts"],
  };
}

export async function shelfBySupplier(tx: Database, p: ReportParams, showCost: boolean): Promise<ReportResult> {
  const list = await rows<{ supplier: string; items: number; units: number; worth: number; cost: number }>(tx, sql`
    select s.name as supplier, count(distinct b.item_id)::int as items, ${total(sql`b.qty_remaining`)} as units, ${total(sql`b.qty_remaining * i.default_price`)} as worth,
      ${total(sql`b.qty_remaining * b.unit_cost`)} as cost
    from public.batches b join public.suppliers s on s.id = b.supplier_id join public.items i on i.id = b.item_id
    where b.qty_remaining > 0 and ${onShelf(sql`b.branch_id`, p)} and b.status = 'active' and b.expiry_date >= ${today()}::date group by s.id order by 4 desc, 1`);
  return {
    figures: [
      { key: "worth", value: add(list, (x) => x.worth), format: "money" }, { key: "units", value: add(list, (x) => x.units), format: "int" },
      ...(showCost ? [{ key: "cost", value: add(list, (x) => x.cost), format: "money" as const }] : []),
    ],
    tables: [{
      key: "main", columns: [text("supplier", 30), count("products_n", false), count("units"), money("shelfPrice"), ...(showCost ? [money("cost")] : [])],
      rows: list.map((x) => [x.supplier, x.items, x.units, x.worth, ...(showCost ? [x.cost] : [])]),
    }],
    notes: ["shelf"],
  };
}

/** Taken off the shelf by treatments. A voided ticket puts it back, on the day it was voided. */
const USED = (p: ReportParams) => sql`public.stock_movements m join public.batches b on b.id = m.batch_id where m.ref_type = 'clinic_tickets' and ${within(sql`m.created_at`, p)} and ${ofTicket(sql`m.ref_id`, p)}`;

export async function suppliesCost(tx: Database, p: ReportParams): Promise<number> {
  const [row] = await rows<{ cost: number }>(tx, sql`select ${total(sql`-m.qty_delta * b.unit_cost`)} as cost from ${USED(p)}`);
  return row.cost;
}

export async function suppliesUsed(tx: Database, p: ReportParams, showCost: boolean): Promise<ReportResult> {
  const list = await rows<{ code: string; name: string; unit: string; qty: number; tickets: number; cost: number; stock: number }>(tx, sql`
    select i.code, i.generic_name as name, i.unit, u.qty::float8 as qty, u.tickets::int as tickets, u.cost::float8 as cost,
      coalesce((select sum(b.qty_remaining) from public.batches b where b.item_id = i.id and ${onShelf(sql`b.branch_id`, p)} and b.status = 'active' and b.expiry_date >= ${today()}::date), 0)::float8 as stock
    from (select m.item_id, sum(-m.qty_delta) as qty, count(distinct m.ref_id) as tickets, sum(-m.qty_delta * b.unit_cost) as cost from ${USED(p)} group by 1) u
    join public.items i on i.id = u.item_id where u.qty <> 0 order by 4 desc, 2`);
  return {
    figures: [{ key: "units", value: add(list, (x) => x.qty), format: "int" }, ...(showCost ? [{ key: "cost", value: add(list, (x) => x.cost), format: "money" as const }] : [])],
    tables: [{
      key: "main", columns: [text("code", 14), text("product", 32), text("unit", 12), count("used"), count("tickets", false), ...(showCost ? [money("cost")] : []), count("stock", false)],
      rows: list.map((x) => [x.code, x.name, x.unit, x.qty, x.tickets, ...(showCost ? [x.cost] : []), x.stock]),
    }],
  };
}

/* ----------------------------------------------------------- booked online */

export async function onlineIncome(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ day: string; number: string; client: string | null; services: number; products: number; net: number }>(tx, sql`
    select f.day::text as day, f.ticket_number as number, max(${clientName}) as client, ${total(sql`f.net`, sql`f.kind <> 'product'`)} as services, ${total(sql`f.net`, sql`f.kind = 'product'`)} as products, ${total(sql`f.net`)} as net
    from ${facts(p)} f left join clinic.clients c on c.id = f.client_id where f.source = 'online' group by f.event, 1, 2, f.ticket_id order by 1, 2`);
  const [all] = await rows<{ net: number }>(tx, sql`select ${total(sql`f.net`)} as net from ${facts(p)} f`);
  const net = add(list, (x) => x.net);
  return {
    figures: [{ key: "net", value: net, format: "money" }, { key: "tickets", value: list.length, format: "int" }, { key: "shareOfSales", value: bps(net, all.net) ?? 0, format: "percent" }],
    tables: [{ key: "main", columns: [text("day", 12), text("ticket", 16), text("client", 26), money("services"), money("products"), money("net")], rows: list.map((x) => [x.day, x.number, x.client ?? unknown, x.services, x.products, x.net]) }],
    notes: ["sales"],
  };
}

export async function onlineByEmployee(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ staff: string | null; name: string; booked: number; done: number; worth: number }>(tx, sql`
    select e.display_name as staff, l.name, ${total(sql`l.qty`)} as booked, ${total(sql`l.qty`, sql`t.status = 'closed'`)} as done, ${total(sql`l.qty * l.unit_price - l.discount`)} as worth
    from clinic.ticket_lines l join clinic.tickets t on t.id = l.ticket_id left join clinic.employees e on e.user_id = l.employee_id
    where t.source = 'online' and l.kind = 'service' and ${within(sql`t.created_at`, p)}
      and ${byStaff(sql`l.employee_id`, p)} and ${atClinic(sql`t.branch_id`, p)}
    group by e.user_id, e.display_name, l.name order by 1 nulls last, 3 desc, 2`);
  return {
    figures: [{ key: "booked", value: add(list, (x) => x.booked), format: "int" }, { key: "worth", value: add(list, (x) => x.worth), format: "money" }],
    tables: [{ key: "main", columns: [text("employee", 24), text("service", 32), count("booked"), count("done"), money("worth")], rows: list.map((x) => [x.staff ?? unknown, x.name, x.booked, x.done, x.worth]) }],
    notes: ["bookedOn"],
  };
}

export async function onlineClients(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ client: string | null; phone: string | null; booked: number; done: number; lost: number; worth: number }>(tx, sql`
    select ${clientName} as client, c.phone, count(*)::int as booked, count(*) filter (where t.status = 'closed')::int as done,
      count(*) filter (where t.status in ('cancelled', 'no_show', 'rejected'))::int as lost, ${total(NET_OF_TICKET, sql`t.status = 'closed'`)} as worth
    from clinic.tickets t left join clinic.clients c on c.id = t.client_id where t.source = 'online' and ${within(sql`t.created_at`, p)} and ${atClinic(sql`t.branch_id`, p)} group by c.id order by 3 desc, 6 desc`);
  return {
    figures: [{ key: "booked", value: add(list, (x) => x.booked), format: "int" }, { key: "clients", value: list.length, format: "int" }],
    tables: [{ key: "main", columns: [text("client", 26), text("phone", 18), count("booked"), count("done"), count("lost"), money("spent")], rows: list.map((x) => [x.client ?? unknown, x.phone, x.booked, x.done, x.lost, x.worth]) }],
    notes: ["bookedOn"],
  };
}

