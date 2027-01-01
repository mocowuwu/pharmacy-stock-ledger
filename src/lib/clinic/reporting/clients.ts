import { sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { today } from "@/lib/format/date";
import { normalisePhone } from "../phone";
import {
  add, atClinic, average, bps, clientName, count, dayOf, facts, money, NET_OF_TICKET, onList, rows, say, share, SOLD, text, ticketNo, ticketOfStaff, total, unknown, within,
  type ReportParams, type ReportResult,
} from "./facts";
import { groupBy } from "@/lib/format/group";

/** Clients: who is new, who comes back, who spends, who owes, who cannot be reached. */

/** After this many days without a visit somebody counts as not coming back. */
export const AWAY_DAYS = 90;
const LIVE = sql`c.merged_into is null and c.archived_at is null`;
/** A closed ticket, at the clinics the report is about. */
const visit = (p: ReportParams) => sql`t.status = 'closed' and ${atClinic(sql`t.branch_id`, p)}`;
const source = (heard: string | null, online: boolean) => heard ?? (online ? say("dash.onlineSource") : unknown);

export async function newClients(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ day: string; name: string; phone: string | null; email: string | null; heard: string | null; online: boolean; visits: number; net: number }>(tx, sql`
    select ${dayOf(sql`c.created_at`)}::text as day, ${clientName} as name, c.phone, c.email, c.heard_from as heard, c.source = 'online' as online,
      (select count(*) from clinic.tickets t where t.client_id = c.id and ${visit(p)})::int as visits,
      coalesce((select sum(${NET_OF_TICKET}) from clinic.tickets t where t.client_id = c.id and ${visit(p)}), 0)::float8 as net
    from clinic.clients c where c.merged_into is null and ${onList("c", p)} and ${within(sql`c.created_at`, p)} order by c.created_at`);
  return {
    figures: [{ key: "clients", value: list.length, format: "int" }, { key: "cameIn", value: list.filter((x) => x.visits > 0).length, format: "int" }],
    tables: [{
      key: "main", columns: [text("day", 12), text("client", 26), text("phone", 18), text("email", 28), text("heardFrom", 22), count("visits"), money("spent")],
      rows: list.map((x) => [x.day, x.name, x.phone, x.email, source(x.heard, x.online), x.visits, x.net]),
    }],
  };
}

/** First visits, with what is needed to ring them and ask how it went. */
export async function newClientSurvey(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ day: string; name: string; phone: string | null; email: string | null; staff: string | null; names: string | null; stars: number | null; comment: string | null; next: string | null }>(tx, sql`
    with first as (select distinct on (t.client_id) t.id, t.client_id, t.closed_at from clinic.tickets t where t.status = 'closed' and t.client_id is not null order by t.client_id, t.closed_at)
    select ${dayOf(sql`f.closed_at`)}::text as day, ${clientName} as name, c.phone, c.email,
      (select string_agg(distinct e.display_name, ', ') from clinic.ticket_lines l join clinic.employees e on e.user_id = l.employee_id where l.ticket_id = f.id) as staff,
      (select string_agg(l.name, ', ' order by l.sort_order) from clinic.ticket_lines l where l.ticket_id = f.id and l.kind <> 'credit') as names,
      r.stars::int as stars, r.comment,
      (select min(${dayOf(sql`n.starts_at`)})::text from clinic.tickets n where n.client_id = f.client_id and n.starts_at > f.closed_at and n.status in ('requested', 'scheduled', 'checked_in', 'closed')) as next
    from first f join clinic.clients c on c.id = f.client_id left join lateral (select v.stars, v.comment from clinic.reviews v where v.ticket_id = f.id order by v.created_at desc limit 1) r on true
    where ${within(sql`f.closed_at`, p)} and ${ticketOfStaff(sql`f.id`, p)} order by f.closed_at`);
  const rated = list.filter((x) => x.stars != null);
  return {
    figures: [
      { key: "clients", value: list.length, format: "int" }, { key: "cameBack", value: list.filter((x) => x.next).length, format: "int" },
      { key: "answered", value: rated.length, format: "int" },
    ],
    tables: [{
      key: "main", columns: [text("firstVisit", 12), text("client", 26), text("phone", 18), text("email", 28), text("employee", 22), text("what", 34), { ...count("stars", false) }, text("comment", 34), text("nextVisit", 12)],
      rows: list.map((x) => [x.day, x.name, x.phone, x.email, x.staff, x.names, x.stars, x.comment, x.next]),
    }],
  };
}

export async function clientSpending(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ name: string | null; phone: string | null; visits: number; services: number; products: number; net: number; last: string }>(tx, sql`
    select max(${clientName}) as name, max(c.phone) as phone, count(distinct f.ticket_id) filter (where ${SOLD})::int as visits, ${total(sql`f.net`, sql`f.kind <> 'product'`)} as services,
      ${total(sql`f.net`, sql`f.kind = 'product'`)} as products, ${total(sql`f.net`)} as net, max(f.day)::text as last
    from ${facts(p)} f left join clinic.clients c on c.id = f.client_id group by f.client_id order by 6 desc, 1`);
  const net = add(list, (x) => x.net);
  return {
    figures: [{ key: "net", value: net, format: "money" }, { key: "clients", value: list.filter((x) => x.name).length, format: "int" }, { key: "averageClient", value: average(net, list.length) ?? 0, format: "money" }],
    tables: [{
      key: "main", columns: [text("client", 26), text("phone", 18), count("visits"), money("services"), money("products"), money("net"), money("averageTicket", false), share("share"), text("lastVisit", 12)],
      rows: list.map((x) => [x.name ?? unknown, x.phone, x.visits, x.services, x.products, x.net, average(x.net, x.visits), bps(x.net, net), x.last]),
    }],
    notes: ["sales"],
  };
}

export async function itemsSold(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ day: string; number: string; client: string | null; kind: string; name: string; staff: string | null; qty: number; net: number }>(tx, sql`
    select f.day::text as day, f.ticket_number as number, ${clientName} as client, f.kind, f.name, e.display_name as staff, f.qty::float8 as qty, f.net::float8 as net
    from ${facts(p)} f left join clinic.clients c on c.id = f.client_id left join clinic.employees e on e.user_id = f.employee_id order by f.at, f.name`);
  return {
    figures: [{ key: "net", value: add(list, (x) => x.net), format: "money" }, { key: "qty", value: add(list, (x) => x.qty), format: "int" }],
    tables: [{
      key: "main", columns: [text("day", 12), text("ticket", 16), text("client", 26), text("kind", 14), text("what", 34), text("employee", 22), count("qty"), money("net")],
      rows: list.map((x) => [x.day, x.number, x.client ?? unknown, say(`report.kind.${x.kind}`), x.name, x.staff, x.qty, x.net]),
    }],
    notes: ["sales"],
  };
}

export async function notReturning(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ name: string; phone: string | null; email: string | null; last: string; away: number; visits: number; net: number }>(tx, sql`
    select ${clientName} as name, c.phone, c.email, v.last::text as last, (${today()}::date - v.last)::int as away, v.visits::int as visits, v.net::float8 as net
    from clinic.clients c join (
      select t.client_id, max(${dayOf(sql`t.closed_at`)}) as last, count(*) as visits, sum(${NET_OF_TICKET}) as net
      from clinic.tickets t where ${visit(p)} group by 1
    ) v on v.client_id = c.id
    where ${LIVE} and ${onList("c", p)} and v.last < ${today()}::date - ${AWAY_DAYS}::int
      and not exists (select 1 from clinic.tickets n where n.client_id = c.id and n.status in ('requested', 'scheduled', 'checked_in') and ${atClinic(sql`n.branch_id`, p)}) order by v.net desc, 1`);
  return {
    figures: [{ key: "clients", value: list.length, format: "int" }],
    tables: [{
      key: "main", columns: [text("client", 26), text("phone", 18), text("email", 28), text("lastVisit", 12), count("daysAway", false), count("visits"), money("spent")],
      rows: list.map((x) => [x.name, x.phone, x.email, x.last, x.away, x.visits, x.net]),
    }],
    notes: ["away"],
  };
}

export async function noShows(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ day: string; client: string | null; id: string | null; phone: string | null; number: string; staff: string | null; names: string | null; amount: number }>(tx, sql`
    select ${dayOf(sql`coalesce(t.starts_at, t.ended_at)`)}::text as day, ${clientName} as client, t.client_id as id, c.phone, ${ticketNo(p)} as number,
      (select string_agg(distinct e.display_name, ', ') from clinic.ticket_lines l join clinic.employees e on e.user_id = l.employee_id where l.ticket_id = t.id) as staff,
      (select string_agg(l.name, ', ' order by l.sort_order) from clinic.ticket_lines l where l.ticket_id = t.id and l.kind <> 'credit') as names,
      coalesce((select sum(l.qty * l.unit_price - l.discount) from clinic.ticket_lines l where l.ticket_id = t.id), 0)::float8 as amount
    from clinic.tickets t left join clinic.clients c on c.id = t.client_id
    where t.status = 'no_show' and ${within(sql`coalesce(t.starts_at, t.ended_at)`, p)} and ${ticketOfStaff(sql`t.id`, p)} order by 1`);
  const people = [...groupBy(list, (x) => x.id).values()].sort((a, b) => b.length - a.length);
  return {
    figures: [{ key: "no_show", value: list.length, format: "int" }, { key: "clients", value: people.length, format: "int" }, { key: "missed", value: add(list, (x) => x.amount), format: "money" }],
    tables: [
      { key: "people", columns: [text("client", 26), text("phone", 18), count("count"), money("estimate"), text("last", 12)], rows: people.map((x) => [x[0].client ?? unknown, x[0].phone, x.length, add(x, (y) => y.amount), x.at(-1)!.day]) },
      { key: "tickets", columns: [text("day", 12), text("ticket", 16), text("client", 26), text("employee", 22), text("what", 34), money("estimate")], rows: list.map((x) => [x.day, x.number, x.client ?? unknown, x.staff, x.names, x.amount]) },
    ],
  };
}

export async function clientBalances(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ name: string; phone: string | null; balance: number; last: string }>(tx, sql`
    select ${clientName} as name, c.phone, sum(b.delta)::float8 as balance, ${dayOf(sql`max(b.created_at)`)}::text as last
    from clinic.balance_entries b join clinic.clients c on c.id = b.client_id where ${onList("c", p)} group by c.id having sum(b.delta) <> 0 order by 3, 1`);
  const owed = add(list.filter((x) => x.balance < 0), (x) => -x.balance);
  return {
    figures: [{ key: "owed", value: owed, format: "money" }, { key: "creditHeld", value: add(list.filter((x) => x.balance > 0), (x) => x.balance), format: "money" }],
    tables: [{ key: "main", columns: [text("client", 26), text("phone", 18), money("balance"), text("changed", 12)], rows: list.map((x) => [x.name, x.phone, x.balance, x.last]) }],
    notes: ["balances"],
  };
}

export async function pointsBalances(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ name: string; phone: string | null; earned: number; spent: number; points: number; last: string }>(tx, sql`
    select ${clientName} as name, c.phone, ${total(sql`e.delta`, sql`e.delta > 0`)} as earned, ${total(sql`-e.delta`, sql`e.delta < 0`)} as spent, sum(e.delta)::float8 as points,
      ${dayOf(sql`max(e.created_at)`)}::text as last
    from clinic.loyalty_entries e join clinic.clients c on c.id = e.client_id where ${onList("c", p)} group by c.id having sum(e.delta) <> 0 order by 5 desc, 1`);
  return {
    figures: [{ key: "points", value: add(list, (x) => x.points), format: "int" }, { key: "clients", value: list.length, format: "int" }],
    tables: [{ key: "main", columns: [text("client", 26), text("phone", 18), count("earned"), count("spentPoints"), count("points"), text("changed", 12)], rows: list.map((x) => [x.name, x.phone, x.earned, x.spent, x.points, x.last]) }],
  };
}

export async function heardFrom(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ heard: string | null; online: boolean; clients: number; came: number; net: number }>(tx, sql`
    select c.heard_from as heard, (c.heard_from is null and c.source = 'online') as online, count(*)::int as clients, count(*) filter (where v.visits > 0)::int as came, ${total(sql`v.net`)} as net
    from clinic.clients c left join lateral (select count(*) as visits, sum(${NET_OF_TICKET}) as net from clinic.tickets t where t.client_id = c.id and ${visit(p)}) v on true
    where c.merged_into is null and ${onList("c", p)} and ${within(sql`c.created_at`, p)} group by 1, 2 order by 3 desc, 1`);
  const clients = add(list, (x) => x.clients);
  return {
    figures: [{ key: "clients", value: clients, format: "int" }, { key: "spent", value: add(list, (x) => x.net), format: "money" }],
    tables: [{
      key: "main", columns: [text("heardFrom", 28), count("clients"), share("share"), count("cameIn"), money("spent"), money("averageClient", false)],
      rows: list.map((x) => [source(x.heard, x.online), x.clients, bps(x.clients, clients), x.came, x.net, average(x.net, x.clients)]),
    }],
    notes: ["since"],
  };
}

/** Clients who sent others here, and what those others have been worth. */
export async function clientReferrals(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ name: string; phone: string | null; clients: number; came: number; net: number; points: number; names: string }>(tx, sql`
    select ${clientName} as name, c.phone, count(*)::int as clients, count(*) filter (where v.visits > 0)::int as came, ${total(sql`v.net`)} as net,
      coalesce((select sum(e.delta) from clinic.loyalty_entries e where e.client_id = c.id and e.kind = 'referral' and ${within(sql`e.created_at`, p)}), 0)::float8 as points,
      string_agg(trim(n.first_name || ' ' || n.last_name), ', ' order by n.created_at) as names
    from clinic.clients n join clinic.clients c on c.id = n.referred_by
    left join lateral (select count(*) as visits, sum(${NET_OF_TICKET}) as net from clinic.tickets t where t.client_id = n.id and ${visit(p)}) v on true
    where n.merged_into is null and ${onList("n", p)} and ${within(sql`n.created_at`, p)} group by c.id order by 3 desc, 5 desc`);
  return {
    figures: [{ key: "clients", value: add(list, (x) => x.clients), format: "int" }, { key: "spent", value: add(list, (x) => x.net), format: "money" }],
    tables: [{
      key: "main", columns: [text("referrer", 26), text("phone", 18), count("clients"), count("cameIn"), money("spent"), count("points"), text("whoCame", 40)],
      rows: list.map((x) => [x.name, x.phone, x.clients, x.came, x.net, x.points, x.names]),
    }],
    notes: ["since"],
  };
}

/** Whose reminders are going nowhere: nothing to write to, not a real address, or it came back. */
export async function badContacts(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ name: string; phone: string | null; email: string | null; via: string; failed: string | null }>(tx, sql`
    select ${clientName} as name, c.phone, c.email, c.remind_by::text as via,
      (select m.error from clinic.messages m where m.client_id = c.id and m.status = 'failed' and m.recipient in (c.email, c.phone) order by m.due_at desc limit 1) as failed
    from clinic.clients c where ${LIVE} and ${onList("c", p)} order by 1`);
  const wrong = list.flatMap((x) => {
    const badPhone = x.phone != null && normalisePhone(x.phone) == null;
    const badMail = x.email != null && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u.test(x.email);
    const why = badPhone ? "phone" : badMail ? "email" : x.failed ? "failed" : !x.phone && !x.email ? "none"
      : x.via === "email" && !x.email ? "noEmail" : x.via === "whatsapp" && !x.phone ? "noPhone" : null;
    return why ? [{ ...x, why }] : [];
  });
  return {
    figures: [{ key: "clients", value: wrong.length, format: "int" }],
    tables: [{ key: "main", columns: [text("client", 26), text("phone", 18), text("email", 30), text("problem", 34), text("detail", 34)], rows: wrong.map((x) => [x.name, x.phone, x.email, say(`report.contact.${x.why}`), x.failed]) }],
  };
}

export async function cancelledOnline(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ day: string; visit: string | null; client: string | null; phone: string | null; staff: string | null; names: string | null; reason: string | null; amount: number }>(tx, sql`
    select ${dayOf(sql`g.at`)}::text as day, ${dayOf(sql`t.starts_at`)}::text as visit, ${clientName} as client, c.phone,
      (select string_agg(distinct e.display_name, ', ') from clinic.ticket_lines l join clinic.employees e on e.user_id = l.employee_id where l.ticket_id = t.id) as staff,
      (select string_agg(l.name, ', ' order by l.sort_order) from clinic.ticket_lines l where l.ticket_id = t.id and l.kind <> 'credit') as names, t.end_reason as reason,
      coalesce((select sum(l.qty * l.unit_price - l.discount) from clinic.ticket_lines l where l.ticket_id = t.id), 0)::float8 as amount
    from clinic.ticket_log g join clinic.tickets t on t.id = g.ticket_id left join clinic.clients c on c.id = t.client_id
    where g.action = 'cancelled_online' and ${within(sql`g.at`, p)} and ${ticketOfStaff(sql`t.id`, p)} order by g.at`);
  return {
    figures: [{ key: "cancelled", value: list.length, format: "int" }, { key: "missed", value: add(list, (x) => x.amount), format: "money" }],
    tables: [{
      key: "main", columns: [text("day", 12), text("visit", 12), text("client", 26), text("phone", 18), text("employee", 22), text("what", 34), text("reason", 30), money("estimate")],
      rows: list.map((x) => [x.day, x.visit, x.client ?? unknown, x.phone, x.staff, x.names, x.reason, x.amount]),
    }],
  };
}
