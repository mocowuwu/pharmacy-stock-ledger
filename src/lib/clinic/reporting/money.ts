import { sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import { today } from "@/lib/format/date";
import {
  add, atClinic, bps, clientName, count, dayOf, facts, money, NET_OF_TICKET, ofRun, ofTicket, onList, rows, say, share, text, ticketNo, total, tz, unknown, within,
  type Cell, type ReportParams, type ReportResult,
} from "./facts";
import { productCost, suppliesCost } from "./goods";
import { salesTotals } from "./sales";
import { groupBy } from "@/lib/format/group";

/* -------------------------------------------------------------- gift cards */

/** Never the whole code: whoever reads a report should not be able to spend from it. */
const CODE = sql`'…' || right(g.code, 4)`;
/** What a card was sold for stands on the ticket that sold it; everything else is it being used. */
const ISSUED = sql`e.ticket_id is not distinct from g.ticket_id`;

const giftEntries = (tx: Database, p: ReportParams, issued: boolean) =>
  rows<{ day: string; code: string; ticket: string | null; client: string | null; expires: string | null; amount: number }>(tx, sql`
    select ${dayOf(sql`e.created_at`)}::text as day, ${CODE} as code, ${ticketNo(p)} as ticket, ${clientName} as client, g.expires_on::text as expires, (e.delta * ${issued ? sql`1` : sql`-1`})::float8 as amount
    from clinic.gift_card_entries e join clinic.gift_cards g on g.id = e.gift_card_id left join clinic.tickets t on t.id = e.ticket_id left join clinic.clients c on c.id = t.client_id
    where ${issued ? ISSUED : sql`not (${ISSUED})`} and ${within(sql`e.created_at`, p)} and ${ofTicket(sql`e.ticket_id`, p)} order by e.created_at`);

export async function giftCardMoves(tx: Database, p: ReportParams, issued: boolean): Promise<ReportResult> {
  const list = await giftEntries(tx, p, issued);
  return {
    figures: [{ key: issued ? "giftSold" : "giftUsed", value: add(list, (x) => x.amount), format: "money" }, { key: "count", value: list.filter((x) => x.amount > 0).length, format: "int" }],
    tables: [{
      key: "main", columns: [text("day", 12), text("code", 12), text("ticket", 16), text("client", 26), ...(issued ? [text("expires", 12)] : []), money("amount")],
      rows: list.map((x) => [x.day, x.code, x.ticket, x.client, ...(issued ? [x.expires] : []), x.amount]),
    }],
    notes: [issued ? "giftSold" : "giftUsed"],
  };
}

export async function giftCardMonths(tx: Database, p: ReportParams, issued: boolean): Promise<ReportResult> {
  const list = await giftEntries(tx, p, issued);
  const months = [...groupBy(list, (x) => x.day.slice(0, 7))];
  return {
    figures: [{ key: issued ? "giftSold" : "giftUsed", value: add(list, (x) => x.amount), format: "money" }],
    tables: [{ key: "main", columns: [text("month", 14), count("count"), money("amount")], rows: months.map(([month, g]) => [month, g.filter((x) => x.amount > 0).length, add(g, (x) => x.amount)]) }],
    notes: [issued ? "giftSold" : "giftUsed"],
  };
}

/** What every card still held at the end of a day. */
const held = (tx: Database, p: ReportParams, on: string) =>
  rows<{ code: string; sold: string; expires: string | null; state: string; worth: number; left: number }>(tx, sql`
    select ${CODE} as code, ${dayOf(sql`g.created_at`)}::text as sold, g.expires_on::text as expires,
      case when g.disabled_at is not null then 'disabled' when g.expires_on < ${on}::date then 'expired' else 'usable' end as state,
      ${total(sql`e.delta`, ISSUED)} as worth, sum(e.delta)::float8 as left
    from clinic.gift_cards g join clinic.gift_card_entries e on e.gift_card_id = g.id
    where ${onList("g", p)} and e.created_at < ((${on}::date + 1)::timestamp at time zone ${tz()}) group by g.id having sum(e.delta) <> 0 order by g.created_at`);

export async function giftCardsUnused(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await held(tx, p, p.to);
  return {
    figures: [{ key: "giftHeld", value: add(list, (x) => x.left), format: "money" }, { key: "cards", value: list.length, format: "int" }],
    tables: [{ key: "main", columns: [text("sold", 12), text("code", 12), text("expires", 12), text("status", 14), money("worth"), money("balance")], rows: list.map((x) => [x.sold, x.code, x.expires, say(`report.card.${x.state}`), x.worth, x.left]) }],
    notes: ["giftAsOf"],
  };
}

export async function giftCardsOutstanding(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await held(tx, p, today());
  const by = ["usable", "expired", "disabled"].map((state) => ({ state, list: list.filter((x) => x.state === state) }));
  return {
    figures: [{ key: "giftHeld", value: add(by[0].list, (x) => x.left), format: "money" }, { key: "cards", value: by[0].list.length, format: "int" }],
    tables: [{ key: "main", columns: [text("status", 20), count("cards"), money("worth"), money("balance")], rows: by.map((x) => [say(`report.card.${x.state}`), x.list.length, add(x.list, (y) => y.worth), add(x.list, (y) => y.left)]) }],
  };
}

/* -------------------------------------------------------------- accounting */

export async function expenseDetails(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ day: string; category: string; vendor: string | null; description: string | null; paid: string | null; by: string; amount: number }>(tx, sql`
    select e.day::text as day, e.category, e.vendor, e.description, case when e.drawer_entry_id is not null then '@drawer' else e.paid_by end as paid, u.full_name as by, e.amount::float8 as amount
    from clinic.expenses e join public.users u on u.id = e.created_by where e.voided_at is null and ${atClinic(sql`e.branch_id`, p)} and e.day between ${p.from}::date and ${p.to}::date order by e.category, e.day, e.created_at`);
  const all = add(list, (x) => x.amount);
  const groups = [...groupBy(list, (x) => x.category)].map(([name, g]) => ({ name, n: g.length, amount: add(g, (x) => x.amount) })).sort((a, b) => b.amount - a.amount);
  return {
    figures: [{ key: "expenses", value: all, format: "money" }, { key: "count", value: list.length, format: "int" }],
    tables: [
      {
        key: "each", columns: [text("category", 22), text("day", 12), text("vendor", 24), text("description", 34), text("paidBy", 18), text("by", 20), money("amount")],
        rows: list.map((x) => [x.category, x.day, x.vendor, x.description, x.paid === "@drawer" ? say("expense.drawer") : x.paid, x.by, x.amount]),
      },
      { key: "byCategory", columns: [text("category", 26), count("count"), money("amount"), share("share")], rows: groups.map((x) => [x.name, x.n, x.amount, bps(x.amount, all)]) },
    ],
  };
}

const payrolls = (tx: Database, p: ReportParams) =>
  rows<{ day: string; pay: number; tips: number }>(tx, sql`
    select q.pay_day::text as day, sum(l.total - l.tips)::float8 as pay, sum(l.tips)::float8 as tips from clinic.payroll_lines l join clinic.payrolls q on q.id = l.payroll_id
    where q.voided_at is null and q.pay_day between ${p.from}::date and ${p.to}::date and ${ofRun(p)} group by 1 order by 1`);

export async function profitAndLoss(tx: Database, p: ReportParams): Promise<ReportResult> {
  const [t, goods, supplies, spent, paid] = await Promise.all([
    salesTotals(tx, p), productCost(tx, p), suppliesCost(tx, p),
    rows<{ category: string; amount: number }>(tx, sql`select e.category, sum(e.amount)::float8 as amount from clinic.expenses e where e.voided_at is null and ${atClinic(sql`e.branch_id`, p)} and e.day between ${p.from}::date and ${p.to}::date group by 1 order by 2 desc, 1`),
    payrolls(tx, p),
  ]);
  const income = t.net + t.depositsKept;
  const gross = income - goods - supplies;
  const wages = add(paid, (x) => x.pay);
  const expenses = add(spent, (x) => x.amount);
  const net = gross - wages - expenses;
  const line = (key: string, amount: number): Cell[] => [say(`report.line.${key}`), amount];
  return {
    figures: [
      { key: "income", value: income, format: "money" }, { key: "grossProfit", value: gross, format: "money" },
      { key: "expenses", value: wages + expenses, format: "money" }, { key: "netProfit", value: net, format: "money" },
    ],
    tables: [{
      key: "statement", columns: [text("item", 36), money("amount", false)],
      rows: [
        line("services", t.services), line("packages", t.packages), line("memberships", t.memberships), line("products", t.products),
        line("serviceReturns", -t.serviceReturns), line("productReturns", -t.productReturns), line("depositsKept", t.depositsKept), line("income", income),
        line("goods", -goods), line("supplies", -supplies), line("gross", gross), line("wages", -wages),
        ...spent.map((x): Cell[] => [x.category, -x.amount]), line("profit", net),
      ],
    }],
    notes: ["profit", "clinicProducts", ...(p.scope?.branches ? ["wagesHome"] : [])],
  };
}

export type Posting = { day: string; account: Cell; id: string; debit: number; credit: number };

/**
 * Every movement of the clinic's money as two equal sides.
 *
 * Money paid on a ticket first stands as "paid ahead", and closing the ticket
 * turns it into sales, tax, tips held and what is owed on gift cards. So a
 * deposit waits there until its visit, and a ticket closed as it was paid
 * passes straight through.
 */
export async function postings(tx: Database, p: ReportParams): Promise<Posting[]> {
  type Row = { day: string; key: string; name: string | null; amount: number };
  const on = (query: SQL) => rows<Row>(tx, query);
  const [paid, sold, extra, tips, kept, handed, spent, wages] = await Promise.all([
    on(sql`select ${dayOf(sql`y.created_at`)}::text as day, y.tender::text as key, y.tender_name as name, sum(y.amount)::float8 as amount from clinic.ticket_payments y where ${within(sql`y.created_at`, p)} and ${ofTicket(sql`y.ticket_id`, p)} group by 1, 2, 3`),
    rows<Row & { event: string; ppn: number }>(tx, sql`select f.day::text as day, f.kind as key, f.event, null as name, ${total(sql`f.net`)} as amount, ${total(sql`f.ppn`)} as ppn from ${facts(p, { held: true })} f group by 1, 2, 3`),
    on(sql`select ${dayOf(sql`t.closed_at`)}::text as day, 'extra' as key, null as name, sum(t.extra_tax)::float8 as amount from clinic.tickets t where t.status = 'closed' and ${within(sql`t.closed_at`, p)} and ${atClinic(sql`t.branch_id`, p)} group by 1
      union all select ${dayOf(sql`r.created_at`)}::text, 'extra', null, -sum(r.extra_tax)::float8 from clinic.refunds r join clinic.tickets t on t.id = r.ticket_id where t.status = 'closed' and ${within(sql`r.created_at`, p)} and ${atClinic(sql`t.branch_id`, p)} group by 1`),
    on(sql`select ${dayOf(sql`t.closed_at`)}::text as day, 'tips' as key, null as name, sum(x.amount)::float8 as amount from clinic.ticket_tips x join clinic.tickets t on t.id = x.ticket_id
      where t.status = 'closed' and x.kind = 'withheld' and x.removed_at is null and ${within(sql`t.closed_at`, p)} and ${atClinic(sql`t.branch_id`, p)} group by 1`),
    on(sql`select ${dayOf(sql`t.ended_at`)}::text as day, 'kept' as key, null as name, sum(y.amount)::float8 as amount from clinic.ticket_payments y join clinic.tickets t on t.id = y.ticket_id
      where t.status in ('cancelled', 'no_show', 'rejected') and ${within(sql`t.ended_at`, p)} and ${atClinic(sql`t.branch_id`, p)} group by 1`),
    on(sql`select ${dayOf(sql`x.settled_at`)}::text as day, 'tips' as key, null as name, sum(x.amount)::float8 as amount from clinic.ticket_tips x
      where x.kind = 'withheld' and x.removed_at is null and x.payroll_id is null and x.settled_at is not null and ${within(sql`x.settled_at`, p)} and ${ofTicket(sql`x.ticket_id`, p)} group by 1`),
    on(sql`select e.day::text as day, e.category as key, case when e.drawer_entry_id is not null then 'tunai' else e.paid_by end as name, sum(e.amount)::float8 as amount
      from clinic.expenses e where e.voided_at is null and ${atClinic(sql`e.branch_id`, p)} and e.day between ${p.from}::date and ${p.to}::date group by 1, 2, 3`),
    payrolls(tx, p),
  ]);
  const book = new Map<string, Posting>();
  /** Above nought is a debit, below is a credit. */
  const post = (day: string, id: string, account: Cell, amount: number) => {
    if (amount === 0) return;
    const entry = book.get(`${day}|${id}`) ?? { day, id, account, debit: 0, credit: 0 };
    if (amount > 0) entry.debit += amount;
    else entry.credit -= amount;
    book.set(`${day}|${id}`, entry);
  };
  const own = (day: string, id: string, amount: number) => post(day, id, say(`report.account.${id}`), amount);
  const tender = (day: string, key: string, name: string | null, amount: number) => {
    if (key === "gift_card") own(day, "giftCards", amount);
    else if (key === "client_credit" || key === "pay_later") own(day, "clients", amount);
    else post(day, `tender:${key}:${name ?? ""}`, name ?? say(`tender.${key}`), amount);
  };
  for (const x of paid) {
    tender(x.day, x.key, x.name, x.amount);
    own(x.day, "ahead", -x.amount);
  }
  const into: Record<string, string> = { gift_card: "giftCards", credit: "clients", service: "services", package: "packages", membership: "memberships", product: "products" };
  for (const x of sold) {
    own(x.day, x.event === "refund" && !["gift_card", "credit"].includes(x.key) ? "returns" : into[x.key], -x.amount);
    own(x.day, "ppn", -x.ppn);
    own(x.day, "ahead", x.amount + x.ppn);
  }
  for (const [list, account] of [[extra, "otherTax"], [tips, "tips"], [kept, "kept"]] as const) {
    for (const x of list) {
      own(x.day, account, -x.amount);
      own(x.day, "ahead", x.amount);
    }
  }
  for (const x of handed) {
    own(x.day, "tips", x.amount);
    tender(x.day, "tunai", null, -x.amount);
  }
  for (const x of spent) {
    post(x.day, `expense:${x.key}`, say("report.account.expense", { name: x.key }), x.amount);
    if (x.name === "tunai") tender(x.day, "tunai", null, -x.amount);
    else post(x.day, `paid:${x.name ?? ""}`, x.name ?? say("report.account.unsaid"), -x.amount);
  }
  for (const x of wages) {
    own(x.day, "wages", x.pay);
    own(x.day, "tips", x.tips);
    own(x.day, "payroll", -(x.pay + x.tips));
  }
  return [...book.values()].filter((x) => x.debit > 0 || x.credit > 0).sort((a, b) => a.day.localeCompare(b.day));
}

export async function generalLedger(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await postings(tx, p);
  const accounts = [...groupBy(list, (x) => x.id).values()].map((g) => ({ account: g[0].account, debit: add(g, (x) => x.debit), credit: add(g, (x) => x.credit) }))
    .sort((a, b) => b.debit - b.credit - (a.debit - a.credit));
  return {
    figures: [{ key: "debit", value: add(list, (x) => x.debit), format: "money" }, { key: "credit", value: add(list, (x) => x.credit), format: "money" }],
    tables: [
      { key: "each", columns: [text("day", 12), text("account", 34), money("debit"), money("credit")], rows: list.map((x) => [x.day, x.account, x.debit || null, x.credit || null]) },
      { key: "accounts", columns: [text("account", 34), money("debit"), money("credit"), money("difference")], rows: accounts.map((x) => [x.account, x.debit, x.credit, x.debit - x.credit]) },
    ],
    notes: ["ledger", "clinicProducts", ...(p.scope?.branches ? ["wagesHome"] : [])],
  };
}

/* --------------------------------------------------------------- marketing */

/** How long after a message a booking still counts as its doing. */
export const CREDIT_DAYS = 14;

export async function campaignResults(tx: Database, p: ReportParams): Promise<ReportResult> {
  const list = await rows<{ name: string; channel: string; kind: string; sent: number; failed: number; waiting: number; left: number; booked: number; net: number }>(tx, sql`
    select k.name, k.channel, k.kind, count(*) filter (where m.status = 'sent')::int as sent, count(*) filter (where m.status = 'failed')::int as failed, count(*) filter (where m.status = 'queued')::int as waiting,
      count(distinct m.client_id) filter (where c.unsubscribed_at > m.sent_at and c.unsubscribed_at < m.sent_at + interval '${sql.raw(String(CREDIT_DAYS))} days')::int as left,
      count(distinct m.client_id) filter (where b.n > 0)::int as booked, ${total(sql`b.net`)} as net
    from clinic.messages m join clinic.campaigns k on k.id = m.campaign_id left join clinic.clients c on c.id = m.client_id
    left join lateral (select count(*) as n, sum(case when t.status = 'closed' then ${NET_OF_TICKET} else 0 end) as net from clinic.tickets t
      where m.status = 'sent' and t.client_id = m.client_id and ${atClinic(sql`t.branch_id`, p)} and t.status not in ('cancelled', 'rejected', 'voided') and t.created_at > m.sent_at and t.created_at < m.sent_at + interval '${sql.raw(String(CREDIT_DAYS))} days'
        and not exists (select 1 from clinic.messages later where later.campaign_id is not null and later.client_id = m.client_id and later.status = 'sent' and later.sent_at > m.sent_at and later.sent_at < t.created_at)) b on true
    where ${onList("k", p)} and ${within(sql`coalesce(m.sent_at, m.due_at)`, p)} group by k.id order by 4 desc, 1`);
  return {
    figures: [{ key: "sent", value: add(list, (x) => x.sent), format: "int" }, { key: "booked", value: add(list, (x) => x.booked), format: "int" }, { key: "spent", value: add(list, (x) => x.net), format: "money" }],
    tables: [{
      key: "main", columns: [text("campaign", 30), text("channel", 14), count("sent"), count("failed"), count("waiting"), count("unsubscribed"), count("booked"), share("bookedShare"), money("spent")],
      rows: list.map((x) => [x.name || unknown, say(`channel.${x.channel}`), x.sent, x.failed, x.waiting, x.left, x.booked, bps(x.booked, x.sent), x.net]),
    }],
    notes: ["campaigns"],
  };
}
