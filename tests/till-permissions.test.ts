import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "./helpers/db";
import { batches, items, saleLines, sales, settings, suppliers, userPermissions, users } from "@/db/schema";
import { receiveStock, type Executor } from "@/lib/stock/ledger";
import { createSession } from "@/lib/auth/session";
import type { Permission } from "@/lib/auth/permissions";
import { addDays, today } from "@/lib/format/date";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { checkout } from "@/app/(app)/sell/actions";

/**
 * What the web till's server refuses, whatever the screen sent.
 *
 * Hiding the price box and the batch list is a courtesy; these tests post the
 * basket a changed browser would post. The session, the grant and the database
 * are real -- only the cookie jar and Next's cache are stood in for, because
 * neither exists outside a request.
 */

const jar = vi.hoisted(() => ({ token: "", db: null as unknown }));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (jar.token ? { value: jar.token } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/db", async (original) => ({
  ...(await original<typeof import("@/db")>()),
  getDb: async () => jar.db,
}));

let db: TestDb;
let close: () => Promise<void>;
let supplierId: string;
let clerkId: string;
let counter = 0;

/** Signs in a new account holding exactly these permissions. */
async function signInWith(permissions: Permission[], opts: { isOwner?: boolean } = {}) {
  counter += 1;
  const [user] = await db
    .insert(users)
    .values({
      username: `akun${counter}`,
      fullName: `Akun ${counter}`,
      passwordHash: "not-a-real-hash",
      isOwner: opts.isOwner ?? false,
      mustChangePassword: false,
    })
    .returning({ id: users.id });
  if (permissions.length > 0) {
    await db.insert(userPermissions).values(permissions.map((permission) => ({ userId: user.id, permission })));
  }
  jar.token = (await createSession(user.id)).token;
  return user.id;
}

/** An item with one batch expiring soon and one expiring late. */
async function stockedItem(price: number) {
  counter += 1;
  const [item] = await db
    .insert(items)
    .values({
      code: `TP${counter}`,
      genericName: `Obat ${counter}`,
      form: "tablet",
      unit: "tablet",
      drugClass: "bebas",
      defaultPrice: price,
    })
    .returning({ id: items.id, name: items.genericName });

  const receive = async (lot: string, days: number) =>
    (
      await receiveStock(db as unknown as Executor, {
        branchId: MAIN_BRANCH_ID,
        itemId: item.id,
        lotNumber: lot,
        expiryDate: addDays(today(), days),
        supplierId,
        receivedDate: today(),
        qty: 20,
        unitCost: 500,
        performedBy: clerkId,
      })
    ).batchId;

  return { itemId: item.id, name: item.name, soon: await receive("SOON", 60), late: await receive("LATE", 400) };
}

type Lines = Parameters<typeof checkout>[0]["lines"];
const ring = (lines: Lines) => checkout({ lines, paymentMethod: "tunai", discount: 0, tendered: null });

async function qtyOf(batchId: string) {
  const [row] = await db.select({ q: batches.qtyRemaining }).from(batches).where(eq(batches.id, batchId));
  return row.q;
}

async function linesSold(itemId: string) {
  return db
    .select({ batchId: saleLines.batchId, unitPrice: saleLines.unitPrice, reason: saleLines.fefoOverrideReason })
    .from(saleLines)
    .innerJoin(sales, eq(sales.id, saleLines.saleId))
    .where(and(eq(saleLines.itemId, itemId), eq(sales.status, "completed")));
}

async function expectNothingSold(item: { itemId: string; soon: string; late: string }) {
  expect(await linesSold(item.itemId)).toEqual([]);
  expect(await qtyOf(item.soon)).toBe(20);
  expect(await qtyOf(item.late)).toBe(20);
}

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  jar.db = db;
  [{ id: clerkId }] = await db
    .insert(users)
    .values({ username: "gudang", fullName: "Gudang", passwordHash: "not-a-real-hash" })
    .returning({ id: users.id });
  [{ id: supplierId }] = await db
    .insert(suppliers)
    .values({ name: "PT Sumber Sehat" })
    .returning({ id: suppliers.id });
  await db.insert(settings).values({ id: 1 }).onConflictDoNothing();
});

beforeEach(() => {
  jar.token = "";
});

afterAll(async () => {
  await close();
});

describe("a price other than the item's own", () => {
  it("is refused without sales.price_override, and names the price now in force", async () => {
    await signInWith(["sales.create", "sales.batch_override"]);
    const item = await stockedItem(10_000);

    expect(await ring([{ itemId: item.itemId, qty: 2, unitPrice: 1 }])).toEqual({
      error: "price_changed",
      detail: { items: [{ itemId: item.itemId, name: item.name, price: 10_000 }] },
    });
    await expectNothingSold(item);
  });

  it("is refused when it is higher, too", async () => {
    await signInWith(["sales.create"]);
    const item = await stockedItem(10_000);

    expect(await ring([{ itemId: item.itemId, qty: 1, unitPrice: 12_000 }])).toMatchObject({ error: "price_changed" });
    await expectNothingSold(item);
  });

  it("tells a cashier with an old screen that the price moved, and sells at the new one", async () => {
    await signInWith(["sales.create"]);
    const item = await stockedItem(10_000);
    // The basket was filled at 10.000; the owner raised it before checkout.
    await db.update(items).set({ defaultPrice: 11_500 }).where(eq(items.id, item.itemId));

    const refused = await ring([{ itemId: item.itemId, qty: 1, unitPrice: 10_000 }]);
    expect(refused).toEqual({
      error: "price_changed",
      detail: { items: [{ itemId: item.itemId, name: item.name, price: 11_500 }] },
    });
    await expectNothingSold(item);

    expect(await ring([{ itemId: item.itemId, qty: 1, unitPrice: 11_500 }])).toMatchObject({ done: { total: 11_500 } });
  });

  it("stops the whole basket, and lists only the lines whose price is wrong", async () => {
    await signInWith(["sales.create"]);
    const right = await stockedItem(3_000);
    const wrong = await stockedItem(7_000);

    expect(
      await ring([
        { itemId: right.itemId, qty: 1, unitPrice: 3_000 },
        { itemId: wrong.itemId, qty: 1, unitPrice: 6_000 },
      ]),
    ).toEqual({
      error: "price_changed",
      detail: { items: [{ itemId: wrong.itemId, name: wrong.name, price: 7_000 }] },
    });
    await expectNothingSold(right);
    await expectNothingSold(wrong);
  });

  it("cannot be hidden behind another spelling of the item's id", async () => {
    await signInWith(["sales.create"]);
    const item = await stockedItem(10_000);

    // Postgres reads this as the same uuid; a string comparison would not.
    expect(await ring([{ itemId: item.itemId.toUpperCase(), qty: 1, unitPrice: 1 }])).toMatchObject({
      error: "price_changed",
    });
    await expectNothingSold(item);
  });

  it("is booked with sales.price_override", async () => {
    await signInWith(["sales.create", "sales.price_override"]);
    const item = await stockedItem(10_000);

    expect(await ring([{ itemId: item.itemId, qty: 2, unitPrice: 9_000 }])).toMatchObject({ done: { total: 18_000 } });
    expect(await linesSold(item.itemId)).toEqual([{ batchId: item.soon, unitPrice: 9_000, reason: null }]);
  });

  it("is booked for the owner, who holds every permission", async () => {
    await signInWith([], { isOwner: true });
    const item = await stockedItem(10_000);

    expect(await ring([{ itemId: item.itemId, qty: 1, unitPrice: 9_000 }])).toMatchObject({ done: { total: 9_000 } });
  });

  it("needs nothing extra when the price is the item's own", async () => {
    await signInWith(["sales.create"]);
    const item = await stockedItem(10_000);

    expect(await ring([{ itemId: item.itemId, qty: 1, unitPrice: 10_000 }])).toMatchObject({ done: { total: 10_000 } });
  });

  it("still says an unknown item is not found", async () => {
    await signInWith(["sales.create"]);
    expect(await ring([{ itemId: "00000000-0000-4000-8000-000000000000", qty: 1, unitPrice: 1 }])).toMatchObject({
      error: "item_not_found",
    });
  });
});

describe("a batch other than the first to expire", () => {
  it("is refused without sales.batch_override, reason or no reason", async () => {
    await signInWith(["sales.create", "sales.price_override"]);
    const item = await stockedItem(5_000);
    const line = { itemId: item.itemId, qty: 1, unitPrice: 5_000, preferBatchId: item.late };

    const refusal = { error: "batch_override_not_allowed", detail: { item: item.name } };
    expect(await ring([{ ...line, overrideReason: "Pasien bepergian" }])).toEqual(refusal);
    // Asking for a reason would invite the cashier to type one and be refused again.
    expect(await ring([line])).toEqual(refusal);
    await expectNothingSold(item);
  });

  it("is booked with sales.batch_override and a reason", async () => {
    await signInWith(["sales.create", "sales.batch_override"]);
    const item = await stockedItem(5_000);
    const line = { itemId: item.itemId, qty: 1, unitPrice: 5_000, preferBatchId: item.late };

    expect(await ring([line])).toMatchObject({ error: "override_reason_required" });
    expect(await ring([{ ...line, overrideReason: "Pasien bepergian" }])).toMatchObject({ done: { total: 5_000 } });
    expect(await linesSold(item.itemId)).toEqual([
      { batchId: item.late, unitPrice: 5_000, reason: "Pasien bepergian" },
    ]);
  });

  it("is not what naming the first-to-expire batch is, so that needs no permission", async () => {
    await signInWith(["sales.create"]);
    const item = await stockedItem(5_000);

    expect(
      await ring([{ itemId: item.itemId, qty: 1, unitPrice: 5_000, preferBatchId: item.soon }]),
    ).toMatchObject({ done: { total: 5_000 } });
    expect(await linesSold(item.itemId)).toEqual([{ batchId: item.soon, unitPrice: 5_000, reason: null }]);
  });

  it("is not what running over into the next batch is, either", async () => {
    await signInWith(["sales.create"]);
    const item = await stockedItem(5_000);

    expect(
      await ring([{ itemId: item.itemId, qty: 25, unitPrice: 5_000, preferBatchId: item.soon }]),
    ).toMatchObject({ done: { total: 125_000 } });
    expect(await qtyOf(item.soon)).toBe(0);
    expect(await qtyOf(item.late)).toBe(15);
  });
});
