import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import { eq, sql } from "drizzle-orm";
import en from "@/i18n/messages/en.json";
import id from "@/i18n/messages/id.json";
import { branches, clinicEmployees, clients, settings, taxRates, ticketLines, tickets } from "@/db/schema";
import { saveAppointment } from "@/lib/clinic/book";
import {
  closeTicket, collectDeposit, endAppointment, openTransaction, readTotals, saveCheckoutLines, voidTicket, type ExtraLine, type PaymentInput,
} from "@/lib/clinic/checkout";
import { addExpense, settleTips } from "@/lib/clinic/drawer";
import { savePlan } from "@/lib/clinic/memberships";
import { optionsSchema } from "@/lib/clinic/options";
import { runPayroll, saveEmployeePay } from "@/lib/clinic/payroll";
import { refundLine } from "@/lib/clinic/refunds";
import { CLINIC_REPORTS, mayOpen, REPORT_CATEGORIES, reportEntry, resolvePeriod } from "@/lib/clinic/reporting/catalogue";
import { dashboard, goalFor } from "@/lib/clinic/reporting/dashboard";
import { add, rows, type ReportResult } from "@/lib/clinic/reporting/facts";
import { postings } from "@/lib/clinic/reporting/money";
import { reportModel, RUN } from "@/lib/clinic/reporting/run";
import { salesBy, salesTotals } from "@/lib/clinic/reporting/sales";
import { staffTime } from "@/lib/clinic/reporting/staff";
import { clockIn, saveTimeEntry } from "@/lib/clinic/timeclock";
import { addDays, today } from "@/lib/format/date";
import type { Executor } from "@/lib/stock/ledger";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";

/**
 * Every report run on a clinic where everything has happened: sold, taxed both
 * ways, discounted, refunded, voided, tipped, deposited, missed and paid out.
 */

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
const ex = () => db as unknown as Executor;
const inTx = <T>(run: (tx: Executor) => Promise<T>) => db.transaction((tx) => run(tx as unknown as Executor));
const actor = () => ({ id: c.ownerId, mayPrice: true });
const now = today();
const range = { from: addDays(now, -6), to: now };

async function sell(clientId: string | null, extras: ExtraLine[], tender: PaymentInput["tender"] = "tunai", tips: NonNullable<Parameters<typeof closeTicket>[1]["tips"]> = [], more: Partial<PaymentInput> = {}) {
  return inTx(async (tx) => {
    const ticket = await openTransaction(tx, { clientId }, c.ownerId);
    await saveCheckoutLines(tx, { ticketId: ticket.id, services: [], extras }, actor());
    const { total } = await readTotals(tx, ticket.id);
    const due = total + add(tips.filter((t) => t.kind === "withheld"), (t) => t.amount);
    await closeTicket(tx, { ticketId: ticket.id, payments: due > 0 ? [{ tender, amount: due, ...more }] : [], tips }, actor());
    return ticket.id;
  });
}
const visit = async (clientId: string, serviceId: string, day: string, startMinute: number, employeeId = c.dewi) =>
  (await inTx((tx) => saveAppointment(tx, { clientId, day, lines: [{ serviceId, employeeId, startMinute, durationMinutes: 60 }] }, actor())))[0].id;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  c = await seedClinic(ex());
  await db.insert(settings).values({ id: 1, taxEnabled: true, taxMode: "inclusive" }).onConflictDoUpdate({ target: settings.id, set: { taxEnabled: true, taxMode: "inclusive" } });
  await db.insert(taxRates).values({ name: "PPN", rateBps: 1_100, effectiveFrom: "2020-01-01" });
  const [branch] = await db.insert(branches).values({ name: "Seminyak" }).returning({ id: branches.id });
  await db.update(clinicEmployees).set({ branchId: branch.id }).where(eq(clinicEmployees.userId, c.rani));

  const ayu = (await c.client("Ayu", "0812 1111 2222")).id;
  const budi = (await c.client("Budi")).id;
  await db.update(clients).set({ city: "Denpasar", postalCode: "80227", birthday: "1990-05-05", gender: "female", heardFrom: "Instagram" }).where(eq(clients.id, ayu));
  await db.update(clients).set({ referredBy: ayu }).where(eq(clients.id, budi));
  const supply = await c.item("Kapas", 1_000);
  const toner = await c.item("Toner", 55_000);
  const serum = await c.item("Serum", 99_999);
  for (const item of [supply, toner, serum]) await c.stock(item, 50);
  const facial = (await c.service({ name: "Facial", price: 333_333, taxable: true, consumables: [{ itemId: supply, qty: 2 }] })).id;
  const laser = (await c.service({ name: "Laser", price: 500_000 })).id;
  const paket = (await c.pack(laser, 3, 1_200_000)).id;
  const plan = (await inTx((tx) => savePlan(tx, {
    name: "Gold", price: 300_000, everyMonths: 1, taxable: false, serviceDiscountBps: 1000, productDiscountBps: 0, services: [{ serviceId: laser, qty: 1, commission: 0 }],
  }, c.ownerId)));
  const planId = typeof plan === "string" ? plan : (plan as { id: string }).id;
  const service = (serviceId: string, more: object = {}, employeeId = c.dewi): ExtraLine => ({ kind: "service", serviceId, employeeId, qty: 1, ...more });

  const first = await sell(ayu, [service(facial, { discount: 33_333 }), service(laser, {}, c.rani), { kind: "product", itemId: toner, qty: 2, employeeId: c.dewi }], "tunai", [
    { employeeId: c.dewi, amount: 20_000, kind: "withheld" }, { employeeId: c.rani, amount: 15_000, kind: "direct" },
  ]);
  await sell(budi, [service(facial), { kind: "product", itemId: serum, qty: 1, employeeId: c.rani }], "qris", [{ employeeId: c.dewi, amount: 5_000, kind: "withheld" }]);
  await sell(null, [{ kind: "gift_card", code: "HADIAH2026", amount: 700_000 }]);
  await sell(ayu, [service(facial)], "gift_card", [], { giftCardCode: "HADIAH2026" });
  await sell(ayu, [{ kind: "package", packageId: paket, qty: 1, employeeId: c.rani }], "transfer");
  await sell(budi, [{ kind: "membership", planId, employeeId: c.dewi }, { kind: "credit", amount: 100_000 }], "kartu_debit");
  await sell(budi, [service(laser)], "pay_later");
  // Refunded in part, in cash and to credit.
  const lines = await db.select().from(ticketLines).where(eq(ticketLines.ticketId, first)).orderBy(ticketLines.sortOrder);
  await inTx((tx) => refundLine(tx, { ticketId: first, lineId: lines[0].id, qty: 1, amount: 100_000, tender: "tunai", reason: "Kurang puas" }, { id: c.ownerId }));
  await inTx((tx) => refundLine(tx, { ticketId: first, lineId: lines.find((l) => l.kind === "product")!.id, qty: 1, amount: 55_000, tender: "client_credit", reason: "Salah beli" }, { id: c.ownerId }));
  // Voided: counts nowhere.
  const wrong = await sell(budi, [service(laser)]);
  await inTx((tx) => voidTicket(tx, { ticketId: wrong, reason: "Salah", refund: "original", returnSupplies: true }, c.ownerId));
  // Booked ahead: one with a deposit still waiting, one missed with its deposit kept, one cancelled.
  const ahead = await visit(ayu, laser, addDays(now, 3), 600);
  await inTx((tx) => collectDeposit(tx, { ticketId: ahead, payment: { tender: "tunai", amount: 50_000 } }, c.ownerId));
  const missed = await visit(budi, laser, addDays(now, 1), 600);
  await inTx((tx) => collectDeposit(tx, { ticketId: missed, payment: { tender: "qris", amount: 75_000 } }, c.ownerId));
  await inTx((tx) => endAppointment(tx, { ticketId: missed, as: "no_show", reason: "Tidak datang", refund: "keep" }, c.ownerId));
  const off = await visit(budi, laser, addDays(now, 2), 660, c.rani);
  await inTx((tx) => endAppointment(tx, { ticketId: off, as: "cancelled", reason: "Sakit", refund: "original" }, c.ownerId));
  await db.update(tickets).set({ source: "online" }).where(eq(tickets.id, first));

  await inTx((tx) => addExpense(tx, { day: now, category: "Sewa", vendor: "Pemilik", amount: 200_000, paidBy: "Transfer" }, c.ownerId));
  await inTx((tx) => addExpense(tx, { day: now, category: "Laundry", amount: 30_000, fromDrawer: true }, c.ownerId));
  const tips = await rows<{ id: string }>(ex(), sql`select id from clinic.ticket_tips where kind = 'withheld' and amount = 5000`);
  await inTx((tx) => settleTips(tx, { ids: tips.map((t) => t.id) }, c.ownerId));
  const rule = { mode: "fixed" as const, bps: 1000, tiers: [] };
  await inTx((tx) => saveEmployeePay(tx, { userId: c.dewi, hourly: 20_000, fixed: 100_000, higherOf: false, profileId: null, exceptions: [], service: rule, product: rule, packageSale: rule }, c.ownerId));
  await inTx((tx) => saveTimeEntry(tx, { userId: c.dewi, inAt: new Date(Date.now() - 9 * 3_600_000), outAt: new Date(Date.now() - 3_600_000) }, c.ownerId));
  await inTx((tx) => clockIn(tx, c.rani));
  await inTx((tx) => runPayroll(tx, { from: addDays(now, -2), to: now, payDay: now }, c.ownerId));
}, 60_000);
afterAll(async () => { await close(); });

const translator = (locale: "en" | "id") =>
  createTranslator({ locale, messages: locale === "en" ? en : id, onError: (error) => { throw error; } }) as unknown as Parameters<typeof reportModel>[0];

describe("the report library", () => {
  it.each(CLINIC_REPORTS)("%s runs, and says everything in both languages", async (key) => {
    const { period, filters } = reportEntry(key);
    const { from, to } = period === "ahead" ? { from: now, to: addDays(now, 30) } : range;
    const result = await RUN[key](ex(), { from, to }, { cost: true });
    for (const table of result.tables) for (const row of table.rows) expect(row, table.key).toHaveLength(table.columns.length);
    for (const locale of ["en", "id"] as const) {
      const t = translator(locale);
      const model = reportModel(t, locale, key, result);
      expect(model.tables).toHaveLength(result.tables.length);
      expect(t(`clinic.report.names.${key}.title`)).toBeTruthy();
      expect(t(`clinic.report.names.${key}.hint`)).toBeTruthy();
    }
    // Every filter it claims to take is one it can run with.
    const [{ id: branchId }] = await db.select({ id: branches.id }).from(branches);
    const [{ id: categoryId }] = await rows<{ id: string }>(ex(), sql`select id from clinic.service_categories`);
    const narrowed = await RUN[key](ex(), {
      from, to, employeeId: filters.includes("employee") ? c.dewi : null, branchId: filters.includes("branch") ? branchId : null, categoryId: filters.includes("category") ? categoryId : null,
    }, { cost: false });
    expect(JSON.stringify(narrowed.tables.map((x) => x.columns.map((y) => y.key)))).not.toMatch(/"(cost|profit|margin)"/u);
  });

  it("names every category, and keeps cost behind the pharmacy's own permission", () => {
    for (const category of REPORT_CATEGORIES) expect(CLINIC_REPORTS.some((k) => reportEntry(k).category === category)).toBe(true);
    const reports = (p: string) => p === "clinic.reports" || p === "clinic.view";
    expect(mayOpen("sales_totals", reports, null)).toBe(true);
    for (const key of ["profit_loss", "ledger", "commission", "expenses"] as const) expect(mayOpen(key, reports, null)).toBe(false);
    // A person's own list takes away, and never gives.
    expect(mayOpen("sales_totals", reports, ["sales_by_day"])).toBe(false);
    expect(mayOpen("profit_loss", reports, ["profit_loss"])).toBe(false);
    expect(mayOpen("my_totals", (p) => p === "clinic.view", [])).toBe(true);
    expect(mayOpen("my_totals", () => false, null)).toBe(false);
  });

  it("reads its days from the address, and falls back when they make no sense", () => {
    expect(resolvePeriod("now", { from: "2020-01-01", to: "2020-02-01" })).toEqual({ from: now, to: now, preset: "now" });
    expect(resolvePeriod("ahead", {})).toEqual({ from: now, to: addDays(now, 29), preset: "30a" });
    expect(resolvePeriod("ahead", { preset: "7a" }).to).toBe(addDays(now, 6));
    expect(resolvePeriod("ahead", { from: "x", to: "y" }).preset).toBe("30a");
  });
});

const sum = (result: ReportResult, table: string, column: string) => {
  const found = result.tables.find((t) => t.key === table)!;
  const at = found.columns.findIndex((x) => x.key === column);
  return add(found.rows, (row) => Number(row[at] ?? 0));
};

describe("the figures", () => {
  it("adds up to the same net sales however it is split", async () => {
    const t = await salesTotals(ex(), range);
    expect(t.net).toBeGreaterThan(0);
    expect(t.services + t.packages + t.memberships + t.products - t.serviceReturns - t.productReturns).toBe(t.net);
    for (const bucket of ["day", "weekday", "hour", "week", "month"] as const) expect(add(await salesBy(ex(), range, bucket), (x) => x.net), bucket).toBe(t.net);
    const run = (key: keyof typeof RUN) => RUN[key](ex(), range, { cost: true });
    for (const key of ["sales_by_city", "sales_by_postcode", "sales_by_employee_category", "client_spending", "items_sold", "ticket_referrals", "performance"] as const) {
      expect(sum(await run(key), "main", "net"), key).toBe(t.net);
    }
    for (const table of ["gender", "age"]) expect(sum(await run("sales_by_city"), table, "net")).toBe(t.net);
    expect(sum(await run("sales_totals"), "byEmployee", "net")).toBe(t.net);
    expect(sum(await run("sales_totals"), "tickets", "net")).toBe(t.net);
    expect(sum(await run("service_statistics"), "main", "net") + sum(await run("product_statistics"), "main", "net") + t.packages + t.memberships).toBe(t.net);
    // The two people and the lines nobody is named on make up the whole.
    const [dewi, rani] = await Promise.all([c.dewi, c.rani].map((employeeId) => salesTotals(ex(), { ...range, employeeId })));
    expect(dewi.net + rani.net).toBe(t.net);
  });

  it("agrees with what the tickets themselves say they came to", async () => {
    const t = await salesTotals(ex(), range);
    const [closed] = await rows<{ net: number; tax: number }>(ex(), sql`select sum(services_total + products_total - tax_amount)::float8 as net, sum(tax_amount)::float8 as tax from clinic.tickets where status = 'closed'`);
    const [back] = await rows<{ net: number; tax: number }>(ex(), sql`select sum(net)::float8 as net, sum(tax)::float8 as tax from clinic.refunds`);
    expect(t.ppn).toBe(closed.tax - back.tax);
    expect(t.net).toBe(closed.net - back.net);
    // Per client, over their whole time here, it is the same money.
    const heard = await RUN.heard_from(ex(), range, { cost: true });
    expect(heard.figures.find((f) => f.key === "spent")!.value).toBe(t.net);
    // Money held is not a sale; neither is a voided ticket.
    expect([t.giftCards, t.credit]).toEqual([700_000, 100_000]);
    expect([t.depositsTaken, t.depositsKept]).toEqual([125_000, 75_000]);
    expect([t.withheldTips, t.directTips]).toEqual([25_000, 15_000]);
  });

  it("keeps the ledger in balance, day by day and as a whole", async () => {
    const list = await postings(ex(), range);
    expect(add(list, (x) => x.debit)).toBeGreaterThan(0);
    for (const [day, group] of Map.groupBy(list, (x) => x.day)) expect(add(group, (x) => x.debit), day).toBe(add(group, (x) => x.credit));
    // What is left "paid ahead" is the one deposit still waiting for its visit.
    const ahead = list.filter((x) => x.id === "ahead");
    expect(add(ahead, (x) => x.credit - x.debit)).toBe(50_000);
    const held = await RUN.gift_outstanding(ex(), range, { cost: true });
    expect(add(list.filter((x) => x.id === "giftCards"), (x) => x.credit - x.debit)).toBe(held.figures[0].value);
    const [owed] = await rows<{ sum: number }>(ex(), sql`select sum(delta)::float8 as sum from clinic.balance_entries`);
    expect(add(list.filter((x) => x.id === "clients"), (x) => x.credit - x.debit)).toBe(owed.sum);
  });

  it("takes the shelf's cost, pay and expenses off the income", async () => {
    const t = await salesTotals(ex(), range);
    const pl = await RUN.profit_loss(ex(), range, { cost: true });
    const [income, gross, spent, net] = pl.figures.map((f) => f.value);
    expect(income).toBe(t.net + 75_000);
    // Two products left the shop, one of them came back; three facials used two each.
    const supplies = 3 * 2 * 10_000;
    expect(income - gross).toBe(2 * 10_000 + supplies);
    expect(net).toBe(gross - spent);
    expect(spent).toBeGreaterThan(230_000);
  });
});

describe("the dashboard", () => {
  it("counts working hours without the time nobody could be booked", async () => {
    const day = addDays(now, 3);
    const [dewi] = (await staffTime(ex(), { from: day, to: day })).filter((x) => x.id === c.dewi);
    expect(dewi).toMatchObject({ rostered: 480, booked: 60 });
    await inTx((tx) => tx.execute(sql`insert into clinic.time_blocks (employee_id, starts_at, ends_at, created_by) values
      (${c.dewi}, ((${day}::date + time '12:00') at time zone 'Asia/Jakarta'), ((${day}::date + time '13:00') at time zone 'Asia/Jakarta'), ${c.ownerId}),
      (${c.dewi}, ((${day}::date + time '12:30') at time zone 'Asia/Jakarta'), ((${day}::date + time '14:00') at time zone 'Asia/Jakarta'), ${c.ownerId})`));
    const [after] = (await staffTime(ex(), { from: day, to: day })).filter((x) => x.id === c.dewi);
    expect(after.rostered).toBe(480 - 120);
  });

  it("states the same sales as the report, and measures them against the goals", async () => {
    const d = await dashboard(ex(), range);
    expect(d.services + d.products).toBe(d.totals.net);
    expect(d.days).toBe(7);
    expect(d.live).toMatchObject({ added: 2, noShows: 0 });
    expect(d.retention.all).not.toBeNull();
    expect(d.leaders.averageSale.length).toBe(2);
    const { goals } = optionsSchema.parse({ goals: { sales: 1_000_000, productivity: 60 } });
    // Sales build up over days; a share does not.
    expect(goalFor(goals, "sales", 7)).toBe(7_000_000);
    expect(goalFor(goals, "productivity", 7)).toBe(60);
    expect(goalFor(goals, "tickets", 7)).toBeNull();
  });
});
