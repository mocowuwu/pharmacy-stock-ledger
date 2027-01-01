import { sql, type SQL } from "drizzle-orm";
import type { Database } from "@/db/client";
import type { Scope } from "@/lib/branches/branches";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { listedAs, nameAndClinic } from "@/lib/branches/separate";
import { pharmacyTimezone } from "@/lib/format/date";
import type { ColumnFormat } from "@/lib/reports/export-file";

/**
 * What every clinic report reads.
 *
 * `facts` is one row per line sold on a closed ticket and one per refund given,
 * with what each came to before any tax. A sale stands on the day its ticket
 * closed, a refund on the day the money went back, and a voided ticket nowhere.
 * Everything that breaks sales down -- by hour, by person, by postcode -- sums
 * these same rows, which is why the breakdowns add up to the total.
 *
 * PPN inside a price is a figure of the whole ticket. It is laid over the lines
 * by running total, so the parts add up to it to the rupiah.
 */

export type ReportParams = {
  from: string;
  to: string;
  employeeId?: string | null;
  /** A service category, or a product category where the report is about products. */
  categoryId?: string | null;
  /** Which clinics, and whose shelves. Left out, it is the whole business. */
  scope?: Scope;
};

export const tz = () => pharmacyTimezone();
export const dayOf = (column: SQL) => sql`(${column} at time zone ${tz()})::date`;
/** In these local days, written so an index on the column can still be used. */
export const within = (column: SQL, p: { from: string; to: string }) =>
  sql`(${column} >= (${p.from}::date::timestamp at time zone ${tz()}) and ${column} < ((${p.to}::date + 1)::timestamp at time zone ${tz()}))`;

export const REVENUE = sql`('service', 'package', 'membership', 'product')`;
const OWN = sql`('service', 'package', 'membership')`;

const among = (column: SQL, ids: readonly string[] | null | undefined): SQL =>
  !ids ? sql`true` : ids.length === 0 ? sql`false` : sql`${column} in (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})`;
/** Narrows a query by a column that says which clinic: where a thing happened, not where its people usually work. */
export const atClinic = (column: SQL, p: ReportParams): SQL => among(column, p.scope?.branches);
/** For a row on a list of clients, cards or campaigns: a clinic's own, once the clinics are kept separate. Until then these reports name no clinic. */
export const onList = (alias: string, p: ReportParams): SQL => (p.scope?.branches ? listedAs(alias, p.scope.branches) : sql`true`);
/** The same for stock, which lies on a shelf two clinics may share. */
export const onShelf = (column: SQL, p: ReportParams): SQL => among(column, p.scope?.shelves);
/** For a row that names a ticket. One that names none was written by hand and belongs to the business. */
export const ofTicket = (ticket: SQL, p: ReportParams): SQL =>
  p.scope?.branches ? sql`(${ticket} is null or exists (select 1 from clinic.tickets at where at.id = ${ticket} and ${atClinic(sql`at.branch_id`, p)}))` : sql`true`;
/** Ticket `t`'s number, with its clinic once several are on one page: separate clinics each count on their own. */
export const ticketNo = (p: ReportParams): SQL =>
  p.scope?.branches?.length === 1 ? sql`t.ticket_number` : nameAndClinic(sql`t.ticket_number`, sql`t.branch_id`);
/** For pay, which has no clinic of its own: the one the person belongs to. */
export const ofHome = (person: SQL, p: ReportParams): SQL =>
  p.scope?.branches ? sql`coalesce((select h.branch_id from clinic.employees h where h.user_id = ${person}), ${MAIN_BRANCH_ID}::uuid) in (select b.id from clinic.branches b where ${atClinic(sql`b.id`, p)})` : sql`true`;
/** A line of a payroll, in SQL that calls the run `q` and the line `l`: a clinic's own run is all its own, one that paid everybody is each person's. */
export const ofRun = (p: ReportParams): SQL => sql`(case when q.branch_id is null then ${ofHome(sql`l.user_id`, p)} else ${atClinic(sql`q.branch_id`, p)} end)`;

/** Narrows any query with a column naming an employee. */
export const byStaff = (column: SQL, p: ReportParams): SQL => (p.employeeId ? sql`${column} = ${p.employeeId}::uuid` : sql`true`);
/** A ticket of these clinics, with a line of that person's on it when one is named. */
export const ticketOfStaff = (ticket: SQL, p: ReportParams): SQL =>
  p.employeeId
    ? sql`(${ofTicket(ticket, p)} and exists (select 1 from clinic.ticket_lines sl where sl.ticket_id = ${ticket} and ${byStaff(sql`sl.employee_id`, p)}))`
    : ofTicket(ticket, p);

/** Every line of closed tickets and every refund. `held` keeps gift cards and credit, which are not sales. */
export function facts(p: ReportParams, options: { held?: boolean } = {}): SQL {
  const kinds = options.held ? sql`true` : sql`x.kind in ${REVENUE}`;
  return sql`(
    select x.*, (x.at at time zone ${tz()})::date as day, extract(hour from (x.at at time zone ${tz()}))::int as hour
    from (
      select 'sale' as event, s.line_id, s.ticket_id, s.ticket_number, s.at, s.client_id, s.source, s.type, s.employee_id, s.kind,
        s.service_id, s.package_id, s.item_id, s.plan_id, s.name, s.qty, s.list, s.discount, s.sale_id, s.covered, s.minutes,
        s.after - case when s.tax_mode = 'inclusive' then s.ppn else 0 end as net, s.ppn, null::text as reason
      from (
        select b.*, case when b.taxed_total > 0
            then div(b.tax * b.running, b.taxed_total) - div(b.tax * (b.running - b.taxed), b.taxed_total) else 0 end as ppn
        from (
          select a.*,
            sum(a.taxed) over (partition by a.ticket_id, a.part order by a.sort_order, a.line_id) as running,
            sum(a.taxed) over (partition by a.ticket_id, a.part) as taxed_total
          from (
            select l.id as line_id, l.ticket_id, l.sort_order, ${ticketNo(p)} as ticket_number, t.closed_at as at, t.client_id, t.source::text as source,
              t.appointment_type as type, l.employee_id, l.kind::text as kind, l.service_id, l.package_id, l.item_id,
              l.membership_plan_id as plan_id, l.name, l.qty::numeric as qty, (l.qty * l.unit_price)::numeric as list,
              l.discount::numeric as discount, (l.qty * l.unit_price - l.discount)::numeric as after, t.sale_id, t.tax_mode::text as tax_mode,
              (l.redeems_item_id is not null or (l.kind = 'service' and l.membership_id is not null)) as covered,
              coalesce(extract(epoch from (l.ends_at - l.starts_at)) / 60, 0)::numeric as minutes,
              case when l.kind in ${OWN} then 'own' when l.kind = 'product' then 'retail' else 'held' end as part,
              (case when l.kind in ${OWN} then t.services_tax when l.kind = 'product' then t.tax_amount - t.services_tax else 0 end)::numeric as tax,
              case when l.taxable and l.kind not in ('gift_card', 'credit') then (l.qty * l.unit_price - l.discount)::numeric else 0 end as taxed
            from clinic.ticket_lines l join clinic.tickets t on t.id = l.ticket_id
            where t.status = 'closed' and ${within(sql`t.closed_at`, p)} and ${atClinic(sql`t.branch_id`, p)}
          ) a
        ) b
      ) s
      union all
      select 'refund', r.line_id, r.ticket_id, ${ticketNo(p)}, r.created_at, t.client_id, t.source::text, t.appointment_type, r.employee_id, l.kind::text,
        l.service_id, l.package_id, l.item_id, l.membership_plan_id, l.name, -r.qty::numeric, -r.net::numeric, 0, t.sale_id, false, 0,
        -r.net::numeric, -r.tax::numeric, r.reason
      from clinic.refunds r join clinic.tickets t on t.id = r.ticket_id join clinic.ticket_lines l on l.id = r.line_id
      where t.status = 'closed' and ${within(sql`r.created_at`, p)} and ${atClinic(sql`t.branch_id`, p)}
    ) x
    where ${kinds} and ${byStaff(sql`x.employee_id`, p)}
  )`;
}

/** Rows of a written-out query, with bigints as numbers. */
export async function rows<T>(tx: Database, query: SQL): Promise<T[]> {
  const result = await tx.execute(query);
  return (result as unknown as { rows: T[] }).rows;
}
/** A sum as a number JavaScript can hold: rupiah stay far below 2^53. */
export const total = (expression: SQL, where?: SQL) =>
  where ? sql`coalesce(sum(${expression}) filter (where ${where}), 0)::float8` : sql`coalesce(sum(${expression}), 0)::float8`;
export const SOLD = sql`f.event = 'sale'`;
/** What ticket `t` came to in net sales: no PPN, and less what has been refunded since. */
export const NET_OF_TICKET = sql`(t.services_total + t.products_total - case when t.tax_mode = 'inclusive' then t.tax_amount else 0 end
  - coalesce((select sum(r.net) from clinic.refunds r where r.ticket_id = t.id), 0))`;
export const clientName = sql`trim(c.first_name || ' ' || c.last_name)`;

/* ------------------------------------------------- what a report hands back */

/** Text to translate, or a weekday to name, where the value is not the clinic's own words. */
export type Said = { t: string; v?: Record<string, string | number> } | { weekday: number };
export type Cell = string | number | null | Said;
export type Column = {
  /** A key under `clinic.report.col`. */
  key: string;
  format?: ColumnFormat;
  width?: number;
  /** Added up in the last row. Never a share or an average. */
  sum?: boolean;
};
export type ReportTable = { key: string; columns: Column[]; rows: Cell[][] };
export type Figure = { key: string; value: number; format: ColumnFormat };
export type ReportResult = { figures: Figure[]; tables: ReportTable[]; notes?: string[] };

export const text = (key: string, width = 20): Column => ({ key, width });
export const count = (key: string, sum = true): Column => ({ key, format: "int", width: 11, sum });
export const money = (key: string, sum = true): Column => ({ key, format: "money", width: 16, sum });
export const share = (key: string): Column => ({ key, format: "percent", width: 11 });

/** A share in basis points. Nothing out of nothing is not nought. */
export const bps = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 10_000) : null);
export const average = (sum: number, n: number) => (n > 0 ? Math.round(sum / n) : null);
export const add = <T>(list: readonly T[], pick: (row: T) => number) => list.reduce((sum, row) => sum + pick(row), 0);
export const say = (key: string, v?: Record<string, string | number>): Said => ({ t: `clinic.${key}`, v });
export const unknown = say("report.unknown");
