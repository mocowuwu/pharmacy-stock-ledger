import { readFileSync } from "node:fs";
import { zipSync, strToU8 } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { adjustBalance, clientBalance, redeemable } from "@/lib/clinic/checkout";
import { batches, clientNotes, clientPackages, clients, historySaleLines, items, sales, services, tickets, users } from "@/db/schema";
import { BakError } from "@/lib/clinic/orchid/bak";
import { ORCHID_PARTS, owed, runOrchid } from "@/lib/clinic/orchid/import";
import { readOrchid, type OrchidClient, type OrchidData } from "@/lib/clinic/orchid/read";
import type { Executor } from "@/lib/stock/ledger";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";

/** A real backup holds patients, so none is in the repository. Point this at one to test the reading. */
const BACKUP = process.env.ORCHID_BACKUP;

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  c = await seedClinic(db as unknown as Executor);
});
afterAll(() => close());

const run = (data: OrchidData, parts = ORCHID_PARTS as readonly (typeof ORCHID_PARTS)[number][]) =>
  db.transaction((tx) =>
    runOrchid(tx as unknown as Executor, data, parts, {
      actorId: c.ownerId,
      branchId: MAIN_BRANCH_ID,
      account: async (inner, { username, fullName }) => {
        const [u] = await inner.insert(users).values({ username, fullName, passwordHash: "x" }).returning({ id: users.id });
        return { userId: u.id, password: "temporary" };
      },
    }),
  );

const person = (over: Partial<OrchidClient>): OrchidClient => ({
  id: 1, firstName: "Ani", lastName: "", phones: [], email: "", address: "", city: "", province: "", postalCode: "",
  birthday: null, gender: "", comment: "", popup: "", serviceDiscount: 0, productDiscount: 0, balance: 0, ...over,
});

const data: OrchidData = {
  clients: [
    // A family shares a phone: both are people.
    person({ id: 1, firstName: "Ani", phones: ["081234567890"], birthday: "1896-01-05", balance: 50_000 }),
    person({ id: 2, firstName: "Budi", phones: ["99", "081234567890"], comment: "Alergi", balance: -20_000, serviceDiscount: 5 }),
  ],
  items: [
    { code: "NCR", name: "Night Cream", product: true, category: "Face Product", price: 70_000, minutes: 0, pack: "TUBE" },
    { code: "FA", name: "Facial Acne", product: false, category: "Therapist Treatment", price: 150_000, minutes: 30, pack: "" },
  ],
  employees: [{ firstName: "Sari", lastName: "Dewi", title: "Therapist", phone: "" }],
  sales: [
    { day: "2021-03-02", ticket: 7, code: "NCR", name: "Night Cream", qty: 2, price: 70_000, total: 140_000, cost: 40_000, payment: "Cash", cashier: "Sari" },
    { day: "2021-03-03", ticket: 8, code: "GONE", name: "Old Lotion", qty: 1, price: 10_000, total: 10_000, cost: 0, payment: "Visa", cashier: "" },
  ],
  prepaid: [
    { clientId: 1, code: "FA", name: "Facial Acne", left: 3, price: 100_000 },
    // Orchid keeps visits of a service since deleted from its list.
    { clientId: 2, code: "BTX", name: "Botox /unit", left: 10, price: 90_000 },
  ],
};

describe("an Orchid backup", () => {
  it("brings everything in, keeps both of a family, and makes no stock", async () => {
    const done = await run(data);
    expect(done.left).toEqual([]);
    expect(done.parts.map((p) => [p.part, p.added])).toEqual([["clients", 2], ["services", 1], ["products", 1], ["employees", 1], ["balances", 2], ["prepaid", 2], ["sales", 2]]);

    const people = await db.select().from(clients).orderBy(clients.clientNumber);
    expect(people.map((p) => [p.clientNumber, p.birthday, p.serviceDiscountBps])).toEqual([["ORC-1", null, 0], ["ORC-2", null, 500]]);
    expect((await db.select().from(clientNotes)).map((n) => n.body).sort()).toEqual(["Alergi", "Orchid: 99"]);
    const [cream] = await db.select().from(items).where(eq(items.code, "NCR"));
    expect([cream.drugClass, cream.form, cream.defaultPrice]).toEqual(["consumable", "cream", 70_000]);
    expect(await db.$count(batches)).toBe(0);
    const lines = await db.select().from(historySaleLines).orderBy(historySaleLines.soldOn);
    expect(lines.map((l) => [l.itemId, l.lineTotal, l.unitCost, l.paymentMethod])).toEqual([[cream.id, 140_000, 40_000, "tunai"], [null, 10_000, null, "kartu_kredit"]]);
    expect(await db.$count(services, eq(services.code, "FA"))).toBe(1);
  });

  it("adds nothing the second time", async () => {
    const again = await run(data);
    expect(again.parts.map((p) => [p.added, p.skipped, p.left])).toEqual([[0, 2, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 2, 0], [0, 2, 0], [0, 2, 0]]);
    expect(again.accounts).toEqual([]);
  });

  it("puts what is owed and what is left on each client, and sells nothing", async () => {
    const [ani, budi] = await db.select().from(clients).orderBy(clients.clientNumber);
    const q = db as unknown as Database;
    // Ani owed the clinic; Budi held credit.
    expect([await clientBalance(q, ani.id), await clientBalance(q, budi.id)]).toEqual([-50_000, 20_000]);
    expect((await redeemable(q, ani.id)).map((r) => [r.serviceName, r.left])).toEqual([["Facial Acne", 3]]);
    expect((await redeemable(q, budi.id)).map((r) => [r.serviceName, r.left, Boolean(r.serviceId)])).toEqual([["Botox /unit", 10, true]]);
    const [botox] = await db.select().from(services).where(eq(services.code, "BTX"));
    expect(botox.price).toBe(90_000);
    expect((await db.select().from(clientPackages)).map((p) => [p.ticketId, p.price]).sort((a, b) => Number(a[1]) - Number(b[1]))).toEqual([[null, 300_000], [null, 900_000]]);
    expect(await db.$count(tickets)).toBe(0);
    expect(await db.$count(sales)).toBe(0);
  });

  it("leaves a balance somebody already typed in, rather than count it twice", async () => {
    const [cici] = (await run({ ...data, clients: [person({ id: 3, firstName: "Cici" })], sales: [], prepaid: [] }, ["clients"])).parts;
    expect(cici.added).toBe(1);
    const [row] = await db.select().from(clients).where(eq(clients.clientNumber, "ORC-3"));
    await adjustBalance(db as unknown as Database, { clientId: row.id, delta: -75_000, comment: "typed at the desk" }, c.ownerId);
    const done = await run({ ...data, clients: [person({ id: 3, firstName: "Cici", balance: 75_000 })] }, ["balances"]);
    expect(done.left.map((l) => l.code)).toEqual(["orchid_balance_by_hand"]);
    expect(await clientBalance(db as unknown as Database, row.id)).toBe(-75_000);
  });

  it("lists who is owed without writing it anywhere", () => {
    expect(owed(data).map((o) => [o.clientNumber, o.owes, o.credit, o.prepaid])).toEqual([["ORC-1", 50_000, 0, "3 x Facial Acne"], ["ORC-2", 0, 20_000, "10 x Botox /unit"]]);
  });

  it("refuses a file that is something else", () => {
    expect(() => readOrchid(strToU8("name,phone"))).toThrow(BakError);
    expect(() => readOrchid(zipSync({ "Database.bak": new Uint8Array(20_000) }))).toThrow(BakError);
  });

  it.skipIf(!BACKUP)("reads a real backup whose sales add up and go in whole", { timeout: 300_000 }, async () => {
    const real = readOrchid(readFileSync(BACKUP!));
    const done = await run(real);
    console.log(done.parts, Object.entries(done.left.reduce<Record<string, number>>((a, l) => ({ ...a, [`${l.part} ${l.code}`]: (a[`${l.part} ${l.code}`] ?? 0) + 1 }), {})), { owed: owed(real).length });
    expect(done.parts[0].added).toBe(real.clients.length);
    const again = await run(real);
    expect(again.parts.every((p) => p.added === 0)).toBe(true);
  });
});
