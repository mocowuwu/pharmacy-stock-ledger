import { sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { atClinic, count, money, rows, say, text, total, type ReportParams, type ReportResult } from "./facts";

/**
 * What was brought over from the system before this one. These reports stand
 * on their own: nothing here is in `facts`, so no sales total, dashboard,
 * commission or payroll counts it a second time.
 */

const OF_TICKETS = (p: ReportParams) => sql`clinic.history_tickets t join clinic.history_lines l on l.ticket_id = t.id
  where t.day between ${p.from}::date and ${p.to}::date and ${atClinic(sql`t.branch_id`, p)}`;
const of = (...kinds: string[]) => total(sql`l.total`, sql`l.kind in (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)})`);

export async function historySales(tx: Database, p: ReportParams): Promise<ReportResult> {
  const months = await rows<{ month: string; tickets: number; services: number; products: number; reductions: number; credit: number; balance: number; other: number; net: number }>(tx, sql`
    select to_char(t.day, 'YYYY-MM') as month, count(distinct t.id)::int as tickets, ${of("service")} as services, ${of("product")} as products,
      ${of("discount", "returned")} as reductions, ${of("credit")} as credit, ${of("balance")} as balance, ${of("other")} as other, ${total(sql`l.total`)} as net
    from ${OF_TICKETS(p)} group by 1 order by 1`);
  const sum = (pick: (m: (typeof months)[number]) => number) => months.reduce((a, m) => a + pick(m), 0);
  return {
    figures: [
      { key: "historyServices", value: sum((m) => m.services), format: "money" }, { key: "historyProducts", value: sum((m) => m.products), format: "money" },
      { key: "tickets", value: sum((m) => m.tickets), format: "int" },
    ],
    tables: [{
      key: "historyMonths",
      columns: [text("month", 12), count("tickets"), money("services"), money("products"), money("reductions"), money("creditAdded"), money("balanceUsed"), money("otherLines"), money("total")],
      rows: months.map((m) => [m.month, m.tickets, m.services, m.products, m.reductions, m.credit, m.balance, m.other, m.net]),
    }],
    notes: ["history"],
  };
}

export async function historyItems(tx: Database, p: ReportParams): Promise<ReportResult> {
  const items = await rows<{ kind: string; name: string; qty: number; amount: number }>(tx, sql`
    select l.kind, max(l.name) as name, coalesce(sum(l.qty), 0)::float8 as qty, ${total(sql`l.total`)} as amount
    from ${OF_TICKETS(p)} and l.kind in ('service', 'product') group by l.kind, coalesce(nullif(l.code, ''), l.name) order by l.kind desc, 4 desc, 2`);
  return {
    figures: [],
    tables: [{
      key: "historyItems", columns: [text("type", 12), text("item", 34), count("qty"), money("amount")],
      rows: items.map((i) => [say(`line.${i.kind}`), i.name, i.qty, i.amount]),
    }],
    notes: ["history"],
  };
}

export async function historyStaff(tx: Database, p: ReportParams): Promise<ReportResult> {
  const [sold, hours] = await Promise.all([
    rows<{ name: string | null; services: number; products: number; count: number }>(tx, sql`
      select l.staff_name as name, ${of("service")} as services, ${of("product")} as products, count(distinct t.id)::int as count
      from ${OF_TICKETS(p)} and l.kind in ('service', 'product') group by 1 order by 2 desc, 1`),
    rows<{ name: string; entries: number; minutes: number; open: number }>(tx, sql`
      select h.staff_name as name, count(*)::int as entries, coalesce(sum(h.minutes), 0)::float8 as minutes, count(*) filter (where h.minutes is null)::int as open
      from clinic.history_hours h where h.day between ${p.from}::date and ${p.to}::date and ${atClinic(sql`h.branch_id`, p)}
      group by 1 order by 1`),
  ]);
  return {
    figures: [],
    tables: [
      {
        key: "historyStaff", columns: [text("employee", 26), count("tickets", false), money("services"), money("products")],
        rows: sold.map((s) => [s.name ?? say("report.unknown"), s.count, s.services, s.products]),
      },
      {
        key: "historyHours", columns: [text("employee", 26), count("entries"), { key: "hours", width: 11, sum: true }, count("noClockOut")],
        rows: hours.map((h) => [h.name, h.entries, Math.round(h.minutes / 6) / 10, h.open]),
      },
    ],
    notes: ["history"],
  };
}
