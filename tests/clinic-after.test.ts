import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import {
  batches, clientPackageItems, clientPackages, clients, giftCards, memberships, refunds, returns, settings, taxRates,
  ticketLines, ticketPayments, tickets, ticketTips,
} from "@/db/schema";
import {
  clientBalance, closeTicket, closeTickets, giftCardBalance, openTransaction, saveCheckoutLines, sessionsLeft, voidTicket,
  type ExtraLine, type PaymentInput,
} from "@/lib/clinic/checkout";
import { editClosedTicket } from "@/lib/clinic/closed";
import { createClient, mergeClients, updateClient } from "@/lib/clinic/clients";
import { savePlan } from "@/lib/clinic/memberships";
import { refundable, refundLine, type RefundInput } from "@/lib/clinic/refunds";
import { pointsBalance } from "@/lib/clinic/loyalty";
import { saveOptions } from "@/lib/clinic/options";
import { ClinicError } from "@/lib/clinic/errors";
import { today } from "@/lib/format/date";
import { findLedgerDrift, type Executor } from "@/lib/stock/ledger";

/** What happens to a ticket after it is closed, and to the people on it. */

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
const ex = () => db as unknown as Executor;
const inTx = <T>(run: (tx: Executor) => Promise<T>) => db.transaction((tx) => run(tx as unknown as Executor));
const actor = () => ({ id: c.ownerId, mayPrice: true });
const cash = (amount: number): PaymentInput => ({ tender: "tunai", amount });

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
const did = (serviceId: string, more: object = {}): ExtraLine => ({ kind: "service", serviceId, employeeId: c.dewi, qty: 1, ...more });
const desk = (clientId: string | null, extras: ExtraLine[]) =>
  inTx(async (tx) => {
    const ticket = await openTransaction(tx, { branchId: MAIN_BRANCH_ID, clientId }, c.ownerId);
    await saveCheckoutLines(tx, { ticketId: ticket.id, services: [], extras }, actor());
    return ticket.id;
  });
const pay = (ticketId: string, payments: PaymentInput[], more: Partial<Parameters<typeof closeTicket>[1]> = {}) =>
  inTx((tx) => closeTicket(tx, { ticketId, payments, ...more }, actor()));
const giveBack = (input: Partial<RefundInput> & { ticketId: string; lineId: string }) =>
  inTx((tx) => refundLine(tx, { qty: 1, amount: 1, tender: "tunai", reason: "Batal", ...input }, { id: c.ownerId }));
const row = async (id: string) => (await db.select().from(tickets).where(eq(tickets.id, id)))[0];
const linesOf = (id: string) => db.select().from(ticketLines).where(eq(ticketLines.ticketId, id)).orderBy(ticketLines.sortOrder);
const paid = async (id: string) => (await db.select().from(ticketPayments).where(eq(ticketPayments.ticketId, id))).reduce((sum, p) => sum + p.amount, 0);

describe("a refund", () => {
  it("leaves the ticket alone, and gives back no more than was paid", async () => {
    const service = await c.service({ price: 300_000 });
    const id = await desk(null, [did(service.id, { discount: 50_000 })]);
    await pay(id, [cash(250_000)]);
    const [line] = await linesOf(id);
    expect(await refundable(ex(), id)).toMatchObject([{ lineId: line.id, amount: 250_000, suggested: 250_000 }]);
    expect(await refusal(giveBack({ ticketId: id, lineId: line.id, amount: 250_001 }))).toBe("refund_too_much");
    expect(await refusal(giveBack({ ticketId: id, lineId: line.id, amount: 1, reason: " " }))).toBe("reason_required");
    expect(await refusal(giveBack({ ticketId: id, lineId: line.id, amount: 1, tender: "gift_card" }))).toBe("refund_tender");
    expect(await refusal(giveBack({ ticketId: id, lineId: line.id, amount: 1, tender: "client_credit" }))).toBe("client_required");
    await giveBack({ ticketId: id, lineId: line.id, amount: 250_000 });
    expect(await row(id)).toMatchObject({ status: "closed", total: 250_000 });
    expect(await paid(id)).toBe(0);
    expect(await refusal(giveBack({ ticketId: id, lineId: line.id, amount: 1 }))).toBe("refund_nothing");
  });

  it("refuses to be followed by a void, which would give it back twice", async () => {
    const service = await c.service({ price: 100_000 });
    const id = await desk(null, [did(service.id), did(service.id)]);
    await pay(id, [cash(200_000)]);
    const [line] = await linesOf(id);
    await giveBack({ ticketId: id, lineId: line.id, amount: 100_000 });
    expect(await refusal(inTx((tx) => voidTicket(tx, { ticketId: id, reason: "x", refund: "original" }, c.ownerId)))).toBe("ticket_has_refunds");
  });

  it("splits its PPN out exactly, part by part", async () => {
    await db.insert(taxRates).values({ name: "PPN", rateBps: 1_100, effectiveFrom: "2020-01-01" });
    await db.update(settings).set({ taxEnabled: true, taxMode: "inclusive" });
    const service = await c.service({ price: 333_333, taxable: true });
    const id = await desk(null, [did(service.id, { qty: 3 })]);
    await pay(id, [cash(999_999)]);
    const [line] = await linesOf(id);
    for (let i = 0; i < 3; i++) await giveBack({ ticketId: id, lineId: line.id, amount: 333_333 });
    const given = await db.select().from(refunds).where(eq(refunds.ticketId, id));
    const ticket = await row(id);
    expect(given.reduce((s, r) => s + r.tax, 0)).toBe(ticket.taxAmount);
    expect(given.reduce((s, r) => s + r.net + r.tax, 0)).toBe(999_999);
    expect(new Set(given.map((r) => r.refundNumber)).size).toBe(3);
    await db.update(settings).set({ taxEnabled: false });
  });

  it("quarantines a product through the pharmacy's own return", async () => {
    const itemId = await c.item("Serum", 80_000);
    const batchId = await c.stock(itemId, 10);
    const id = await desk(null, [{ kind: "product", itemId, qty: 3 }]);
    await pay(id, [cash(240_000)]);
    const [line] = await linesOf(id);
    expect(await refusal(giveBack({ ticketId: id, lineId: line.id, qty: 1, amount: 80_001 }))).toBe("refund_too_much");
    await giveBack({ ticketId: id, lineId: line.id, qty: 2, amount: 150_000 });
    expect(await c.left(batchId)).toBe(7);
    const [back] = await db.select().from(batches).where(eq(batches.parentBatchId, batchId));
    expect(back).toMatchObject({ status: "quarantined", qtyRemaining: 2 });
    expect(await db.select().from(returns).where(eq(returns.saleId, (await row(id)).saleId!))).toMatchObject([{ refundTotal: 150_000 }]);
    expect(await refundable(ex(), id)).toMatchObject([{ qty: 1, amount: 90_000 }]);
    expect(await findLedgerDrift(ex())).toEqual([]);
  });

  it("takes back what a package, a card or credit still held", async () => {
    const service = await c.service({ price: 100_000 });
    const pack = await c.pack(service.id, 5, 400_000);
    const client = await c.client("Lia");
    const id = await desk(client.id, [
      { kind: "package", packageId: pack.id, qty: 1 }, { kind: "gift_card", code: "KADO1", amount: 200_000 }, { kind: "credit", amount: 100_000 },
    ]);
    await pay(id, [cash(700_000)]);
    const [item] = await db.select({ id: clientPackageItems.id }).from(clientPackageItems)
      .innerJoin(clientPackages, eq(clientPackages.id, clientPackageItems.clientPackageId)).where(eq(clientPackages.ticketId, id));
    const used = await desk(client.id, [did(service.id, { redeemsItemId: item.id })]);
    await pay(used, []);
    const [packLine, cardLine, creditLine] = await linesOf(id);
    expect((await refundable(ex(), id)).map((l) => l.suggested)).toEqual([320_000, 200_000, 100_000]);
    await giveBack({ ticketId: id, lineId: packLine.id, amount: 320_000 });
    expect(await sessionsLeft(ex(), item.id)).toBe(0);
    await giveBack({ ticketId: id, lineId: cardLine.id, amount: 200_000 });
    const [card] = await db.select().from(giftCards).where(eq(giftCards.code, "KADO1"));
    expect(await giftCardBalance(ex(), card.id)).toBe(0);
    await giveBack({ ticketId: id, lineId: creditLine.id, amount: 100_000 });
    expect(await clientBalance(ex(), client.id)).toBe(0);
    // The visit already used was worth something: only that much stayed paid.
    expect(await paid(id)).toBe(80_000);
  });

  it("never turns credit into cash", async () => {
    const service = await c.service({ price: 100_000 });
    const client = await c.client("Nita");
    await pay(await desk(client.id, [{ kind: "credit", amount: 60_000 }]), [cash(60_000)]);
    const id = await desk(client.id, [did(service.id)]);
    await pay(id, [cash(40_000), { tender: "client_credit", amount: 60_000 }]);
    const [line] = await linesOf(id);
    expect(await refusal(giveBack({ ticketId: id, lineId: line.id, amount: 50_000 }))).toBe("refund_not_cash");
    await giveBack({ ticketId: id, lineId: line.id, amount: 40_000 });
    expect(await refusal(giveBack({ ticketId: id, lineId: line.id, amount: 10_000 }))).toBe("refund_not_cash");
    await giveBack({ ticketId: id, lineId: line.id, amount: 60_000, tender: "client_credit" });
    expect(await clientBalance(ex(), client.id)).toBe(60_000);
  });

  it("ends the membership it was for, and takes its points back", async () => {
    await inTx((tx) => saveOptions(tx, "loyalty", { enabled: true, servicePoints: 1, servicePer: 10_000, productPoints: 0, productPer: 10_000, referralPoints: 0 }, c.ownerId, MAIN_BRANCH_ID));
    const service = await c.service({ price: 200_000 });
    const plan = await inTx((tx) => savePlan(tx, { name: "Gold", price: 500_000, everyMonths: 1, serviceDiscountBps: 1_000, productDiscountBps: 0, taxable: false, services: [] }, c.ownerId));
    const client = await c.client("Mira");
    const sold = await desk(client.id, [{ kind: "membership", planId: plan.id }]);
    await pay(sold, [cash(500_000)]);
    const [line] = await linesOf(sold);
    await giveBack({ ticketId: sold, lineId: line.id, amount: 500_000 });
    expect((await db.select().from(memberships).where(eq(memberships.clientId, client.id)))[0].endedOn).toBe(today());
    const visit = await desk(client.id, [did(service.id)]);
    await pay(visit, [cash(200_000)]);
    expect(await pointsBalance(ex(), client.id)).toBe(20);
    const [s] = await linesOf(visit);
    await giveBack({ ticketId: visit, lineId: s.id, amount: 100_000 });
    expect(await pointsBalance(ex(), client.id)).toBe(10);
    await inTx((tx) => saveOptions(tx, "loyalty", { enabled: false, servicePoints: 1, servicePer: 10_000, productPoints: 0, productPer: 10_000, referralPoints: 0 }, c.ownerId, MAIN_BRANCH_ID));
  });
});

describe("paying for several tickets at once", () => {
  const together = (ticketIds: string[], payments: PaymentInput[], payerClientId: string | null = null, tips?: Parameters<typeof closeTickets>[1]["tips"]) =>
    inTx((tx) => closeTickets(tx, { ticketIds, payments, payerClientId, tips }, actor()));

  it("pays each in full, and keeps them apart", async () => {
    const service = await c.service({ price: 150_000 });
    const itemId = await c.item("Krim", 70_000);
    await c.stock(itemId, 5);
    const [mother, daughter] = [await c.client("Ibu"), await c.client("Anak")];
    const a = await desk(mother.id, [did(service.id)]);
    const b = await desk(daughter.id, [did(service.id), { kind: "product", itemId, qty: 1 }]);
    expect(await refusal(together([a, b], [cash(300_000)]))).toBe("payment_mismatch");
    expect(await row(a)).toMatchObject({ closedAt: null, total: null });
    await together([a, b], [cash(200_000), { tender: "qris", amount: 170_000 }], mother.id);
    expect([await paid(a), await paid(b)]).toEqual([150_000, 220_000]);
    const [ra, rb] = [await row(a), await row(b)];
    expect(ra.groupId).toBeTruthy();
    expect(rb).toMatchObject({ groupId: ra.groupId, status: "closed", total: 220_000, payerClientId: mother.id });
    expect(ra.saleId).toBeNull();
    expect(rb.saleId).toBeTruthy();
  });

  it("puts what is owed on whoever pays, and nobody else", async () => {
    const service = await c.service({ price: 100_000 });
    const [payer, guest, stranger] = [await c.client("Payer"), await c.client("Guest"), await c.client("Stranger")];
    const make = async () => [await desk(payer.id, [did(service.id)]), await desk(guest.id, [did(service.id)])];
    const ids = await make();
    expect(await refusal(together(ids, [cash(200_000)], stranger.id))).toBe("payer_not_in_group");
    await together(ids, [{ tender: "pay_later", amount: 200_000 }], payer.id);
    expect([await clientBalance(ex(), payer.id), await clientBalance(ex(), guest.id)]).toEqual([-200_000, 0]);
  });

  it("will not spend one client's package on another", async () => {
    const service = await c.service({ price: 100_000 });
    const pack = await c.pack(service.id, 1, 90_000);
    const [owner, other] = [await c.client("Owner"), await c.client("Other")];
    await pay(await desk(owner.id, [{ kind: "package", packageId: pack.id, qty: 1 }]), [cash(90_000)]);
    const [item] = await db.select({ id: clientPackageItems.id }).from(clientPackageItems)
      .innerJoin(clientPackages, eq(clientPackages.id, clientPackageItems.clientPackageId)).where(eq(clientPackages.clientId, owner.id));
    expect(await refusal((async () => pay(await desk(other.id, [did(service.id, { redeemsItemId: item.id })]), []))())).toBe("package_not_theirs");
  });
});

describe("correcting a closed ticket", () => {
  it("moves the work, the tip and the payment type, but never the money", async () => {
    const service = await c.service({ price: 100_000 });
    const id = await desk(null, [did(service.id)]);
    await pay(id, [cash(120_000)], { tips: [{ employeeId: c.dewi, amount: 20_000, kind: "withheld" }] });
    const [line] = await linesOf(id);
    const fix = (edit: object) => inTx((tx) => editClosedTicket(tx, { ticketId: id, ...edit }, c.ownerId));
    await fix({ employees: [{ lineId: line.id, employeeId: c.rani }] });
    expect((await linesOf(id))[0].employeeId).toBe(c.rani);
    expect(await refusal(fix({ tips: [{ employeeId: c.rani, amount: 10_000, kind: "withheld" }] }))).toBe("tip_total");
    await fix({ tips: [{ employeeId: c.rani, amount: 15_000, kind: "withheld" }, { employeeId: c.dewi, amount: 5_000, kind: "withheld" }] });
    const standing = await db.select().from(ticketTips).where(and(eq(ticketTips.ticketId, id), isNull(ticketTips.removedAt)));
    expect(standing.map((t) => t.amount).sort()).toEqual([15_000, 5_000].sort());
    const to = { tender: "qris" as const, tenderName: null };
    expect(await refusal(fix({ swap: { from: { tender: "tunai", tenderName: null }, to: { tender: "client_credit", tenderName: null }, amount: 1 } }))).toBe("swap_tender");
    expect(await refusal(fix({ swap: { from: { tender: "tunai", tenderName: null }, to, amount: 120_001 } }))).toBe("invalid_amount");
    await fix({ swap: { from: { tender: "tunai", tenderName: null }, to, amount: 50_000 } });
    expect(await paid(id)).toBe(120_000);
    const money = await db.select().from(ticketPayments).where(eq(ticketPayments.ticketId, id));
    expect(money.filter((p) => p.tender === "qris").reduce((s, p) => s + p.amount, 0)).toBe(50_000);
    expect(await refusal(fix({}))).toBe("nothing_changed");
  });

  it("leaves a tip that was already paid out", async () => {
    const service = await c.service({ price: 100_000 });
    const id = await desk(null, [did(service.id)]);
    await pay(id, [cash(110_000)], { tips: [{ employeeId: c.dewi, amount: 10_000, kind: "withheld" }] });
    await db.update(ticketTips).set({ settledAt: new Date(), settledBy: c.ownerId }).where(eq(ticketTips.ticketId, id));
    expect(await refusal(inTx((tx) => editClosedTicket(tx, { ticketId: id, tips: [{ employeeId: c.rani, amount: 10_000, kind: "withheld" }] }, c.ownerId)))).toBe("tip_settled");
  });
});

describe("a client's details", () => {
  it("may carry the clinic's own number, once", async () => {
    const add = (firstName: string, clientNumber?: string) => inTx((tx) => createClient(tx, { firstName, clientNumber }, { actorId: c.ownerId }));
    const own = await add("Kartu", "RM-0042");
    expect(own.clientNumber).toBe("RM-0042");
    expect(await refusal(add("Lain", "rm-0042"))).toBe("client_number_taken");
    expect(await refusal(add("Lain", "a b!"))).toBe("client_number_invalid");
    // Numbers of their own never disturb the clinic's own series.
    expect((await add("Biasa")).clientNumber).toMatch(/^P\d{6}$/);
    await inTx((tx) => updateClient(tx, own.id, { firstName: "Kartu", clientNumber: "RM-0043" }, c.ownerId));
    expect((await db.select().from(clients).where(eq(clients.id, own.id)))[0].clientNumber).toBe("RM-0043");
  });

  it("are chosen one by one in a merge, and gaps are filled", async () => {
    const make = (input: Parameters<typeof createClient>[1]) => inTx((tx) => createClient(tx, input, { actorId: c.ownerId }));
    const keep = await make({ firstName: "Sari", phone: "0811110001", category: "VIP", keyDates: [{ label: "Nikah", day: "2020-05-05" }] });
    const gone = await make({ firstName: "Sari", lastName: "Dewi", phone: "0811110002", email: "sari@example.com", category: "Reguler", serviceDiscountBps: 1_500 });
    await inTx((tx) => mergeClients(tx, { keepId: keep.id, mergeId: gone.id, take: ["phone"] }));
    const [after] = await db.select().from(clients).where(eq(clients.id, keep.id));
    expect(after).toMatchObject({ lastName: "Dewi", phone: gone.phone, email: "sari@example.com", category: "VIP", serviceDiscountBps: 1_500 });
    expect(after.keyDates).toHaveLength(1);
    const [a, b] = [await make({ firstName: "Ayu" }), await make({ firstName: "Siti", lastName: "Rahma" })];
    await inTx((tx) => mergeClients(tx, { keepId: a.id, mergeId: b.id }));
    expect((await db.select().from(clients).where(eq(clients.id, a.id)))[0].lastName).toBe("");
  });
});
