import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { clinicEmployees, drawerCounts, drawerEntries, settings, ticketLines, tickets, ticketTips } from "@/db/schema";
import { closeTicket, openTransaction, saveCheckoutLines, type ExtraLine, type PaymentInput } from "@/lib/clinic/checkout";
import {
  addDrawerEntry, addExpense, drawerNow, saveDrawerCount, settleTips, voidDrawerCount, voidDrawerEntry, voidExpense,
} from "@/lib/clinic/drawer";
import { refundLine } from "@/lib/clinic/refunds";
import { saveOptions } from "@/lib/clinic/options";
import { ClinicError } from "@/lib/clinic/errors";
import { addDays, today } from "@/lib/format/date";
import { commitSale, reverseSale } from "@/lib/stock/sale";
import type { Executor } from "@/lib/stock/ledger";

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
const ex = () => db as unknown as Executor;
const inTx = <T>(run: (tx: Executor) => Promise<T>) => db.transaction((tx) => run(tx as unknown as Executor));

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  c = await seedClinic(ex());
  await db.insert(settings).values({ id: 1 }).onConflictDoNothing();
});
afterAll(async () => { await close(); });

async function refusal(run: Promise<unknown>): Promise<string> {
  try { await run; } catch (error) {
    if (error instanceof ClinicError) return error.code;
    throw error;
  }
  throw new Error("Expected a refusal.");
}
async function ticket(extras: ExtraLine[], payments: PaymentInput[], tips?: Parameters<typeof closeTicket>[1]["tips"]) {
  return inTx(async (tx) => {
    const t = await openTransaction(tx, { branchId: MAIN_BRANCH_ID, clientId: null }, c.ownerId);
    await saveCheckoutLines(tx, { ticketId: t.id, services: [], extras }, { id: c.ownerId, mayPrice: true });
    await closeTicket(tx, { ticketId: t.id, payments, tips }, { id: c.ownerId });
    return t.id;
  });
}
const count = (pieces: Record<string, number>, more: object = {}) => inTx((tx) => saveDrawerCount(tx, { pieces, ...more }, c.ownerId, MAIN_BRANCH_ID));
const expected = async () => (await drawerNow(ex(), MAIN_BRANCH_ID)).expected;

describe("the cash drawer", () => {
  it("expects the cash that came in, once, from both desks", async () => {
    const service = await c.service({ price: 100_000 });
    const itemId = await c.item("Krim", 50_000);
    await c.stock(itemId, 20);
    // The product on this ticket is a pharmacy sale too; its cash counts once.
    await ticket([{ kind: "service", serviceId: service.id, employeeId: c.dewi, qty: 1 }, { kind: "product", itemId, qty: 1 }], [{ tender: "tunai", amount: 120_000 }, { tender: "qris", amount: 30_000 }]);
    const sale = await inTx((tx) => commitSale(tx, { branchId: MAIN_BRANCH_ID, lines: [{ itemId, qty: 2, unitPrice: 50_000 }], discount: 0, paymentMethod: "tunai", tendered: 100_000, actorId: c.ownerId }));
    const now = await drawerNow(ex(), MAIN_BRANCH_ID);
    expect(now).toMatchObject({ starting: 0, expected: 220_000, money: { tickets: 120_000, pharmacy: 100_000, nonCash: [{ tender: "qris", amount: 30_000 }] } });
    await inTx((tx) => reverseSale(tx, { saleId: sale.saleId, reason: "Salah", actorId: c.ownerId }));
    expect(await expected()).toBe(120_000);
    await inTx((tx) => saveOptions(tx, "drawer", { includePharmacy: false }, c.ownerId, MAIN_BRANCH_ID));
    expect((await drawerNow(ex(), MAIN_BRANCH_ID)).money.pharmacy).toBe(0);
    await inTx((tx) => saveOptions(tx, "drawer", {}, c.ownerId, MAIN_BRANCH_ID));
  });

  it("keeps a count as it was, and starts the next from what was found", async () => {
    const service = await c.service({ price: 80_000 });
    const first = await count({ 100000: 1, 10000: 1 });
    expect(first).toMatchObject({ expected: 120_000, counted: 110_000 });
    expect(await expected()).toBe(110_000);
    const id = await ticket([{ kind: "service", serviceId: service.id, employeeId: c.dewi, qty: 1 }], [{ tender: "tunai", amount: 80_000 }]);
    const second = await count({ 100000: 1, 50000: 1, 20000: 2 });
    expect(second).toMatchObject({ starting: 110_000, expected: 190_000, counted: 190_000 });
    // A refund tomorrow comes out of tomorrow's drawer.
    const [line] = await db.select().from(ticketLines).where(eq(ticketLines.ticketId, id));
    await inTx((tx) => refundLine(tx, { ticketId: id, lineId: line.id, qty: 1, amount: 80_000, tender: "tunai", reason: "Batal" }, { id: c.ownerId }));
    expect(await expected()).toBe(110_000);
    expect((await db.select().from(drawerCounts).where(eq(drawerCounts.id, second.id)))[0].expected).toBe(190_000);
    expect(await refusal(inTx((tx) => voidDrawerCount(tx, first.id, c.ownerId)))).toBe("drawer_not_last");
    await inTx((tx) => voidDrawerCount(tx, second.id, c.ownerId));
    expect(await expected()).toBe(110_000);
  });

  it("follows petty cash and bank drops, and will not rewrite what was counted", async () => {
    const before = await expected();
    const out = await inTx((tx) => addDrawerEntry(tx, { kind: "petty", out: true, amount: 20_000, category: "Parkir" }, c.ownerId, MAIN_BRANCH_ID));
    await inTx((tx) => addDrawerEntry(tx, { kind: "petty", out: false, amount: 5_000, category: "Kembalian" }, c.ownerId, MAIN_BRANCH_ID));
    await inTx((tx) => addDrawerEntry(tx, { kind: "drop", out: false, amount: 50_000 }, c.ownerId, MAIN_BRANCH_ID));
    expect(await expected()).toBe(before - 65_000);
    expect(await refusal(inTx((tx) => addDrawerEntry(tx, { kind: "petty", out: true, amount: 1_000 }, c.ownerId, MAIN_BRANCH_ID)))).toBe("category_required");
    await inTx((tx) => voidDrawerEntry(tx, out.id, c.ownerId));
    expect(await expected()).toBe(before - 45_000);
    const kept = await inTx((tx) => addDrawerEntry(tx, { kind: "petty", out: true, amount: 1_000, category: "Air" }, c.ownerId, MAIN_BRANCH_ID));
    await count({ 1000: 64 });
    expect(await refusal(inTx((tx) => voidDrawerEntry(tx, kept.id, c.ownerId)))).toBe("drawer_entry_counted");
  });

  it("is short by an expense paid out of it, and gets it back either way", async () => {
    const spend = () => inTx((tx) => addExpense(tx, { day: today(), category: "ATK", amount: 15_000, fromDrawer: true }, c.ownerId, MAIN_BRANCH_ID));
    const before = await expected();
    const one = await spend();
    expect(await expected()).toBe(before - 15_000);
    expect(await refusal(inTx((tx) => voidDrawerEntry(tx, one.drawerEntryId!, c.ownerId)))).toBe("drawer_entry_expense");
    await inTx((tx) => voidExpense(tx, { id: one.id, reason: "Dobel" }, c.ownerId));
    expect(await expected()).toBe(before);
    const two = await spend();
    const counted = await count({ 1000: 40 });
    await inTx((tx) => voidExpense(tx, { id: two.id, reason: "Dobel" }, c.ownerId));
    expect(await expected()).toBe(counted.counted + 15_000);
    expect(await refusal(inTx((tx) => addExpense(tx, { day: addDays(today(), 1), category: "x", amount: 1 }, c.ownerId, MAIN_BRANCH_ID)))).toBe("invalid_date");
  });

  it("can leave out what an independent worker took for themself", async () => {
    const service = await c.service({ price: 70_000 });
    await db.update(clinicEmployees).set({ contractor: true }).where(eq(clinicEmployees.userId, c.rani));
    const before = await expected();
    await ticket([{ kind: "service", serviceId: service.id, employeeId: c.rani, qty: 1 }], [{ tender: "tunai", amount: 70_000 }]);
    await ticket([{ kind: "service", serviceId: service.id, employeeId: c.rani, qty: 1 }, { kind: "service", serviceId: service.id, employeeId: c.dewi, qty: 1 }], [{ tender: "tunai", amount: 140_000 }]);
    expect(await expected()).toBe(before + 210_000);
    await inTx((tx) => saveOptions(tx, "drawer", { includeContractors: false }, c.ownerId, MAIN_BRANCH_ID));
    expect(await expected()).toBe(before + 140_000);
    await inTx((tx) => saveOptions(tx, "drawer", {}, c.ownerId, MAIN_BRANCH_ID));
  });
});

describe("tips", () => {
  it("are paid out once, and leave the drawer with the person", async () => {
    const service = await c.service({ price: 100_000 });
    const id = await ticket([{ kind: "service", serviceId: service.id, employeeId: c.dewi, qty: 1 }], [{ tender: "tunai", amount: 125_000 }], [
      { employeeId: c.dewi, amount: 25_000, kind: "withheld" }, { employeeId: c.dewi, amount: 10_000, kind: "direct" },
    ]);
    const tips = await db.select().from(ticketTips).where(eq(ticketTips.ticketId, id));
    const [held, direct] = [tips.find((t) => t.kind === "withheld")!, tips.find((t) => t.kind === "direct")!];
    const before = await expected();
    const settle = (ids: string[]) => inTx((tx) => settleTips(tx, { ids, drawerCategory: "Tip" }, c.ownerId, MAIN_BRANCH_ID));
    expect(await refusal(settle([held.id, direct.id]))).toBe("tip_settled");
    expect(await settle([held.id])).toEqual({ count: 1, amount: 25_000 });
    expect(await expected()).toBe(before - 25_000);
    expect(await refusal(settle([held.id]))).toBe("tip_settled");
    expect((await db.select().from(drawerEntries).where(eq(drawerEntries.category, "Tip"))).length).toBe(1);
    expect((await db.select().from(tickets).where(eq(tickets.id, id)))[0].status).toBe("closed");
  });
});
