import { readFileSync, writeFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { openBackup } from "@/lib/clinic/orchid/bak";
import { runOrchid } from "@/lib/clinic/orchid/import";
import { readOrchid } from "@/lib/clinic/orchid/read";
import { historyItems, historySales, historyStaff } from "@/lib/clinic/reporting/history";
import type { Executor } from "@/lib/stock/ledger";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";

/** Yearly totals against Orchid's own. A real backup holds patients, so none is in the repository. */
const BACKUP = process.env.ORCHID_BACKUP;

describe.skipIf(!BACKUP)("the history of a real Orchid backup", () => {
  let db: TestDb;
  let close: () => Promise<void>;
  let owner: string;
  beforeAll(async () => {
    ({ db, close } = await createTestDb());
    owner = (await seedClinic(db as unknown as Executor)).ownerId;
  });
  afterAll(() => close());

  const query = async <T>(q: ReturnType<typeof sql>) => (await db.execute(q) as unknown as { rows: T[] }).rows;
  const run = (data: ReturnType<typeof readOrchid>) =>
    db.transaction((tx) => runOrchid(tx as unknown as Executor, data, ["clients", "visits", "hours"], { actorId: owner, branchId: MAIN_BRANCH_ID, account: async () => { throw new Error("no accounts here"); } }));

  it("comes over whole, once, and touches no money or stock", { timeout: 600_000 }, async () => {
    const bytes = readFileSync(BACKUP!);
    const data = readOrchid(bytes);
    const done = await run(data);
    expect(done.left).toEqual([]);
    expect(done.parts.map((p) => p.added)).toEqual([data.clients.length, data.visits.length, data.hours.length]);
    expect((await run(data)).parts.map((p) => p.added)).toEqual([0, 0, 0]);

    // Orchid's own, straight from its ticket table: what each closed ticket says it came to.
    const raw = openBackup(unzipSync(bytes, { filter: (f) => f.name === "Database.bak" })["Database.bak"]);
    const orchid = new Map<string, { tickets: number; total: number }>();
    for (const t of raw.read("tblTicketsSummary", ["fldTicketStatus", "fldDateClosed", "fldSubtotal"])) {
      if (t.fldTicketStatus !== "Closed" || !(t.fldDateClosed instanceof Date)) continue;
      const year = t.fldDateClosed.toISOString().slice(0, 4);
      const y = orchid.get(year) ?? { tickets: 0, total: 0 };
      orchid.set(year, { tickets: y.tickets + 1, total: y.total + Math.round(Number(t.fldSubtotal)) });
    }
    const ours = await query<{ year: string; tickets: number; total: number; linked: number; walkin: number }>(sql`
      select to_char(day, 'YYYY') as year, count(*)::int as tickets, sum(total)::float8 as total, count(client_id)::int as linked, (count(*) - count(client_id))::int as walkin
      from clinic.history_tickets group by 1 order by 1`);
    expect(ours.map((y) => [y.year, y.tickets, y.total])).toEqual([...orchid].sort().map(([year, y]) => [year, y.tickets, y.total]));

    const all = { from: "2000-01-01", to: "2099-12-31" };
    const months = (await historySales(db as unknown as Executor, all)).tables[0].rows;
    const staff = await historyStaff(db as unknown as Executor, all);
    expect((await historyItems(db as unknown as Executor, all)).tables[0].rows.length).toBeGreaterThan(0);
    const byYear = (year: string, i: number) => months.filter((m) => String(m[0]).startsWith(year)).reduce((a, m) => a + Number(m[i]), 0);
    const hours = new Map((await query<{ year: string; n: number; minutes: number; open: number }>(sql`
      select to_char(day, 'YYYY') as year, count(*)::int as n, coalesce(sum(minutes), 0)::float8 as minutes, count(*) filter (where minutes is null)::int as open from clinic.history_hours group by 1`)).map((h) => [h.year, h]));
    const clock = new Map<string, number>();
    for (const h of raw.read("tblTimeClock", ["fldDate", "fldRowTotal"])) if (h.fldDate instanceof Date) { const y = h.fldDate.toISOString().slice(0, 4); clock.set(y, (clock.get(y) ?? 0) + Number(h.fldRowTotal)); }

    const rp = (n: number) => n.toLocaleString("id-ID");
    const table = [
      "| Year | Tickets | Total here = Orchid ticket totals | Lines added up | Difference | Services | Products | Discounts and returns | Credit added | Balance used | Without client |",
      "|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|",
      ...ours.map((y) => `| ${y.year} | ${y.tickets} | ${rp(y.total)} | ${rp(byYear(y.year, 8))} | ${rp(byYear(y.year, 8) - y.total)} | ${rp(byYear(y.year, 2))} | ${rp(byYear(y.year, 3))} | ${rp(byYear(y.year, 4))} | ${rp(byYear(y.year, 5))} | ${rp(byYear(y.year, 6))} | ${y.walkin} |`),
      "",
      "| Year | Time clock entries | Hours here | Without a usable clock-out | Orchid's stored hours column |",
      "|---|--:|--:|--:|--:|",
      ...[...hours.values()].sort((a, b) => a.year.localeCompare(b.year)).map((h) => `| ${h.year} | ${h.n} | ${(h.minutes / 60).toFixed(1)} | ${h.open} | ${(clock.get(h.year) ?? 0).toFixed(1)} |`),
    ].join("\n");
    console.log(table, "\nstaff rows:", staff.tables[0].rows.length, "line sum of all:", months.reduce((a, m) => a + Number(m[8]), 0));
    if (process.env.HISTORY_REPORT) writeFileSync(process.env.HISTORY_REPORT, `${table}\n`);

    for (const [name, n] of [["tickets", 0], ["ticket_payments", 0], ["time_entries", 0]] as const) {
      expect((await query<{ n: number }>(sql.raw(`select count(*)::int as n from clinic.${name}`)))[0].n).toBe(n);
    }
    expect((await query<{ n: number }>(sql`select (select count(*) from sales)::int + (select count(*) from stock_movements)::int as n`))[0].n).toBe(0);
  });
});
