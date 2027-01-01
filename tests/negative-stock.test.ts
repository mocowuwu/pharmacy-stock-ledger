import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "./helpers/db";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { batches, items, saleLines, settings, stockDebts, suppliers, users } from "@/db/schema";
import { commitSale, reverseSale } from "@/lib/stock/sale";
import { commitReturn } from "@/lib/stock/return";
import { owedByItem } from "@/lib/stock/debt";
import { findLedgerDrift, receiveStock, type Executor } from "@/lib/stock/ledger";
import { addDays, today } from "@/lib/format/date";

let db: TestDb;
let close: () => Promise<void>;
let cashierId: string;
let supplierId: string;
let n = 0;

const ex = () => db as unknown as Executor;

async function makeItem(drugClass: "bebas" | "narkotika" = "bebas") {
  n += 1;
  const [item] = await db
    .insert(items)
    .values({ code: `N-${n}`, genericName: `Obat ${n}`, form: "tablet", unit: "tablet", drugClass, defaultPrice: 1_000 })
    .returning({ id: items.id });
  return item.id;
}

async function deliver(itemId: string, qty: number, days = 200, cost = 400) {
  n += 1;
  const { batchId } = await receiveStock(ex(), {
    branchId: MAIN_BRANCH_ID, itemId, lotNumber: `L-${n}`, expiryDate: addDays(today(), days),
    supplierId, receivedDate: today(), qty, unitCost: cost, performedBy: cashierId,
  });
  return batchId;
}

const sell = (itemId: string, qty: number) =>
  commitSale(ex(), { branchId: MAIN_BRANCH_ID, actorId: cashierId, lines: [{ itemId, qty, unitPrice: 1_000 }], paymentMethod: "tunai" });

const owed = async (itemId: string) => (await owedByItem(ex(), MAIN_BRANCH_ID, [itemId])).get(itemId) ?? 0;

async function qtyOf(batchId: string) {
  const [row] = await db.select({ q: batches.qtyRemaining }).from(batches).where(eq(batches.id, batchId));
  return row.q;
}

const allow = (on: boolean) => db.update(settings).set({ allowNegativeStock: on }).where(eq(settings.id, 1));

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  await db.insert(settings).values({ id: 1 }).onConflictDoNothing();
  [{ id: cashierId }] = await db.insert(users).values({ username: "kasir", fullName: "Siti", passwordHash: "x" }).returning({ id: users.id });
  [{ id: supplierId }] = await db.insert(suppliers).values({ name: "PT Sumber" }).returning({ id: suppliers.id });
});
afterAll(() => close());
beforeEach(() => allow(true));

describe("selling below zero", () => {
  it("is refused while switched off", async () => {
    await allow(false);
    await expect(sell(await makeItem(), 1)).rejects.toMatchObject({ code: "insufficient_stock" });
  });

  it("takes what is there and owes the rest, which the next delivery pays", async () => {
    const item = await makeItem();
    const first = await deliver(item, 3);
    const sale = await sell(item, 10);
    expect(await qtyOf(first)).toBe(0);
    expect(await owed(item)).toBe(7);

    const partly = await deliver(item, 5);
    expect(await qtyOf(partly)).toBe(0);
    expect(await owed(item)).toBe(2);

    const rest = await deliver(item, 20);
    expect(await qtyOf(rest)).toBe(18);
    expect(await owed(item)).toBe(0);
    expect(await findLedgerDrift(ex())).toEqual([]);
    expect(sale.total).toBe(10_000);
  });

  it("fills the cost in from the first delivery when none was ever known", async () => {
    const item = await makeItem();
    const sale = await sell(item, 2);
    await deliver(item, 5, 200, 650);
    const [line] = await db.select().from(saleLines).where(eq(saleLines.saleId, sale.saleId));
    expect(line.unitCostSnapshot).toBe(650);
  });

  it("is paid by nothing that has expired or is set aside", async () => {
    const item = await makeItem();
    await sell(item, 2);
    await expect(deliver(item, 5, -1)).rejects.toMatchObject({ code: "batch_expired" });
    expect(await owed(item)).toBe(2);
  });

  it("is refused for narkotika", async () => {
    await expect(sell(await makeItem("narkotika"), 1)).rejects.toMatchObject({ code: "insufficient_stock" });
  });

  it("is refused while expired units are on the shelf", async () => {
    const item = await makeItem();
    const batch = await deliver(item, 4);
    await db.update(batches).set({ expiryDate: addDays(today(), -1) }).where(eq(batches.id, batch));
    await expect(sell(item, 1)).rejects.toMatchObject({ code: "insufficient_stock" });
  });

  it("cancels the debt on a void, and returns what had paid it", async () => {
    const item = await makeItem();
    const unpaid = await sell(item, 4);
    await reverseSale(ex(), { saleId: unpaid.saleId, actorId: cashierId, reason: "salah" });
    expect(await owed(item)).toBe(0);

    const paid = await sell(item, 4);
    const batch = await deliver(item, 10);
    expect(await qtyOf(batch)).toBe(6);
    await reverseSale(ex(), { saleId: paid.saleId, actorId: cashierId, reason: "salah" });
    expect(await qtyOf(batch)).toBe(10);
    expect(await findLedgerDrift(ex())).toEqual([]);
  });

  it("refuses a return until the debt is paid, then takes it into the lot that paid", async () => {
    const item = await makeItem();
    const sale = await sell(item, 3);
    const [line] = await db.select().from(saleLines).where(eq(saleLines.saleId, sale.saleId));
    const back = () =>
      commitReturn(ex(), { saleId: sale.saleId, actorId: cashierId, lines: [{ saleLineId: line.id, qty: 1 }], refundMethod: "tunai", reason: "lebih" });
    await expect(back()).rejects.toMatchObject({ code: "sale_still_owed" });
    const batch = await deliver(item, 3);
    await back();
    const [child] = await db.select().from(batches).where(eq(batches.parentBatchId, batch));
    expect(child).toMatchObject({ status: "quarantined", qtyRemaining: 1 });
  });

  it("guards the debt in the database", async () => {
    await expect(db.update(stockDebts).set({ settledQty: sql`${stockDebts.qty} + 1` })).rejects.toMatchObject({
      cause: { constraint: "stock_debts_settled_within" },
    });
  });
});
