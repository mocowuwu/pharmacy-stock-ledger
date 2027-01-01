import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { createTestDb, violatedConstraint, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import {
  batches, clientPackageItems, clientPackages, giftCards, saleLines, sales, settings, stockMovements,
  ticketLines, ticketLog, ticketPayments, tickets, balanceEntries,
} from "@/db/schema";
import { saveAppointment } from "@/lib/clinic/book";
import {
  adjustBalance, clientBalance, closeTicket, collectDeposit, endAppointment, giftCardBalance, openTransaction,
  readTotals, redeemable, saveCheckoutLines, sessionsLeft, voidTicket, type ExtraLine, type PaymentInput,
} from "@/lib/clinic/checkout";
import { ClinicError } from "@/lib/clinic/errors";
import { addDays, today } from "@/lib/format/date";
import { findLedgerDrift, type Executor } from "@/lib/stock/ledger";

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
const ex = () => db as unknown as Executor;
const inTx = <T>(run: (tx: Executor) => Promise<T>) => db.transaction((tx) => run(tx as unknown as Executor));
const cash = (amount: number): PaymentInput => ({ tender: "tunai", amount });

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  c = await seedClinic(ex());
  await db.insert(settings).values({ id: 1 }).onConflictDoNothing();
});
afterAll(async () => { await close(); });

async function refusal(run: Promise<unknown>): Promise<ClinicError> {
  try { await run; } catch (error) {
    if (error instanceof ClinicError) return error;
    throw error;
  }
  throw new Error("Expected a refusal.");
}

const actor = () => ({ id: c.ownerId, mayPrice: true });
/** A ticket holding exactly these lines, with no time on the book. */
async function desk(clientId: string | null, extras: ExtraLine[]) {
  return inTx(async (tx) => {
    const ticket = await openTransaction(tx, { branchId: MAIN_BRANCH_ID, clientId }, c.ownerId);
    await saveCheckoutLines(tx, { ticketId: ticket.id, services: [], extras }, actor());
    return ticket.id;
  });
}
const pay = (ticketId: string, payments: PaymentInput[], more: Partial<Parameters<typeof closeTicket>[1]> = {}) =>
  inTx((tx) => closeTicket(tx, { ticketId, payments, ...more }, actor()));
const undo = (ticketId: string, refund: "original" | "credit" = "original", returnSupplies = false) =>
  inTx((tx) => voidTicket(tx, { ticketId, reason: "Salah input", refund, returnSupplies }, c.ownerId));
const did = (serviceId: string, qty = 1, redeemsItemId?: string): ExtraLine =>
  ({ kind: "service", serviceId, employeeId: c.dewi, qty, redeemsItemId });
const row = async (id: string) => (await db.select().from(tickets).where(eq(tickets.id, id)))[0];

describe("closing a ticket", () => {
  it("takes exactly what is owed, split across tenders", async () => {
    const service = await c.service({ price: 300_000 });
    const id = await desk(null, [did(service.id)]);
    expect((await refusal(pay(id, [cash(299_000)]))).code).toBe("payment_mismatch");
    expect((await refusal(pay(id, [cash(301_000)]))).code).toBe("payment_mismatch");
    await pay(id, [cash(100_000), { tender: "gopay", amount: 200_000 }]);
    expect(await row(id)).toMatchObject({ status: "closed", total: 300_000, servicesTotal: 300_000, saleId: null });
    expect((await refusal(pay(id, []))).code).toBe("ticket_not_open");
  });

  it("counts a deposit toward the bill, and turns an excess into credit", async () => {
    const service = await c.service({ price: 100_000 });
    const client = await c.client("Dina");
    const [visit] = await inTx((tx) =>
      saveAppointment(tx, {
        branchId: MAIN_BRANCH_ID,
        clientId: client.id, day: addDays(today(), 5),
        lines: [{ serviceId: service.id, employeeId: c.dewi, startMinute: 600, durationMinutes: 60 }],
      }, { id: c.ownerId }));
    await inTx((tx) => collectDeposit(tx, { ticketId: visit.id, payment: { tender: "qris", amount: 150_000 } }, c.ownerId));
    expect(await readTotals(ex(), visit.id)).toMatchObject({ total: 100_000, paid: 150_000, due: -50_000 });
    await pay(visit.id, []);
    expect(await clientBalance(ex(), client.id)).toBe(50_000);
    await undo(visit.id);
    // The 100.000 it cost goes back to QRIS, and the 50.000 stays as credit:
    // refunding the whole deposit as well would pay them twice.
    expect(await clientBalance(ex(), client.id)).toBe(50_000);
    const money = await db.select().from(ticketPayments).where(eq(ticketPayments.ticketId, visit.id));
    expect(money.filter((m) => m.tender === "qris").map((m) => m.amount).sort((a, b) => a - b)).toEqual([-100_000, 150_000]);
    expect(money.reduce((sum, m) => sum + m.amount, 0)).toBe(0);
  });

  it("collects a tip held by the clinic but not one handed over directly", async () => {
    const service = await c.service({ price: 100_000 });
    const id = await desk(null, [did(service.id)]);
    await pay(id, [cash(120_000)], {
      tips: [{ employeeId: c.dewi, amount: 20_000, kind: "withheld" }, { employeeId: c.rani, amount: 5_000, kind: "direct" }],
    });
    expect((await row(id)).total).toBe(100_000);
  });

  it("refuses a discount from someone who may not price", async () => {
    const service = await c.service();
    const lines: ExtraLine[] = [{ ...did(service.id), discount: 50_000 } as ExtraLine];
    const refused = await refusal(inTx(async (tx) => {
      const ticket = await openTransaction(tx, { branchId: MAIN_BRANCH_ID, clientId: null }, c.ownerId);
      return saveCheckoutLines(tx, { ticketId: ticket.id, services: [], extras: lines }, { id: c.dewi });
    }));
    expect(refused.code).toBe("price_not_allowed");
  });
});

describe("pharmacy stock", () => {
  it("sells a product through the pharmacy's own sale, and undoes both", async () => {
    const itemId = await c.item("Sunscreen", 80_000);
    const batchId = await c.stock(itemId, 10);
    const id = await desk(null, [{ kind: "product", itemId, qty: 2, discount: 10_000 }]);
    await pay(id, [{ tender: "ovo", amount: 150_000 }]);
    const ticket = await row(id);
    const [sale] = await db.select().from(sales).where(eq(sales.id, ticket.saleId!));
    expect(sale).toMatchObject({ total: 150_000, paymentMethod: "lainnya", status: "completed" });
    expect(await c.left(batchId)).toBe(8);

    await undo(id);
    const [after] = await db.select().from(sales).where(eq(sales.id, ticket.saleId!));
    expect([after.status, await c.left(batchId)]).toEqual(["voided", 10]);
    expect((await row(id)).status).toBe("voided");
  });

  it("uses up a treatment's supplies, first expired first, never expired stock", async () => {
    const itemId = await c.item("Serum");
    const later = await c.stock(itemId, 5, 300);
    const sooner = await c.stock(itemId, 3, 30);
    const expired = await c.stock(itemId, 9, 60);
    await db.update(batches).set({ expiryDate: addDays(today(), -1) }).where(eq(batches.id, expired));
    const service = await c.service({ consumables: [{ itemId, qty: 2 }], price: 100_000 });
    const id = await desk(null, [did(service.id, 2)]);
    await pay(id, [cash(200_000)]);
    expect([await c.left(sooner), await c.left(later), await c.left(expired)]).toEqual([0, 4, 9]);
    const moved = await db.select().from(stockMovements).where(eq(stockMovements.refId, id));
    expect(moved.every((m) => m.type === "treatment" && m.performedBy === c.ownerId)).toBe(true);
  });

  it("puts supplies back only when told the treatment never happened", async () => {
    const itemId = await c.item("Masker");
    const batchId = await c.stock(itemId, 10);
    const service = await c.service({ consumables: [{ itemId, qty: 1 }], price: 100_000 });
    const used = await desk(null, [did(service.id)]);
    await pay(used, [cash(100_000)]);
    await undo(used, "original", false);
    expect(await c.left(batchId)).toBe(9);
    const never = await desk(null, [did(service.id)]);
    await pay(never, [cash(100_000)]);
    await undo(never, "original", true);
    expect(await c.left(batchId)).toBe(9);
  });

  it("sells the batch somebody chose, with their reason, and only while it may be sold", async () => {
    const itemId = await c.item("Krim", 40_000);
    const [first, second, old] = [await c.stock(itemId, 5, 30), await c.stock(itemId, 5, 200), await c.stock(itemId, 5, 60)];
    await db.update(batches).set({ expiryDate: addDays(today(), -1) }).where(eq(batches.id, old));
    const may = { ...actor(), mayBatch: true };
    const put = (ticketId: string, batchId: string, batchReason: string | null, who: Parameters<typeof saveCheckoutLines>[2] = may) =>
      inTx((tx) => saveCheckoutLines(tx, { ticketId, services: [], extras: [{ kind: "product", itemId, qty: 2, batchId, batchReason }] }, who));
    const line = async (id: string) => (await db.select({ batchId: ticketLines.batchId, reason: ticketLines.batchReason }).from(ticketLines).where(eq(ticketLines.ticketId, id)))[0];

    const id = await desk(null, []);
    expect((await refusal(put(id, old, "Diminta"))).code).toBe("batch_gone");
    expect((await refusal(put(id, second, "  "))).code).toBe("batch_reason_required");
    expect((await refusal(put(id, second, "Diminta", actor()))).code).toBe("batch_not_allowed");
    // The one that goes first anyway is not a choice, and needs neither a reason nor the right.
    await put(id, first, null, actor());
    expect(await line(id)).toEqual({ batchId: null, reason: null });

    await put(id, second, " Diminta pasien ");
    expect(await line(id)).toEqual({ batchId: second, reason: "Diminta pasien" });
    // Somebody without the right may still work on the rest of the ticket.
    await put(id, second, "Diminta pasien", actor());
    await pay(id, [cash(80_000)]);
    expect([await c.left(first), await c.left(second), await c.left(old)]).toEqual([5, 3, 5]);
    const { saleId } = await row(id);
    expect(await db.select({ batchId: saleLines.batchId, reason: saleLines.fefoOverrideReason }).from(saleLines).where(eq(saleLines.saleId, saleId!)))
      .toEqual([{ batchId: second, reason: "Diminta pasien" }]);
  });

  it("refuses a short shelf, leaving nothing half done, unless told to go ahead", async () => {
    const itemId = await c.item("Filler");
    const batchId = await c.stock(itemId, 1);
    const service = await c.service({ consumables: [{ itemId, qty: 3 }], price: 100_000 });
    const id = await desk(null, [did(service.id)]);
    const refused = await refusal(pay(id, [cash(100_000)]));
    expect([refused.code, refused.detail]).toEqual(["consumables_short", { items: "Filler (2)" }]);
    expect([await c.left(batchId), (await row(id)).status]).toEqual([1, "scheduled"]);
    expect(await db.$count(ticketPayments, eq(ticketPayments.ticketId, id))).toBe(0);

    await pay(id, [cash(100_000)], { allowShortConsumables: true });
    expect(await c.left(batchId)).toBe(0);
    const log = await db.select().from(ticketLog)
      .where(and(eq(ticketLog.ticketId, id), eq(ticketLog.action, "consumables_short")));
    expect(log).toHaveLength(1);
  });

  it("leaves the ledger explaining every unit", async () => {
    const drift = await findLedgerDrift(ex());
    expect(drift.filter((d) => d.stored !== d.ledger)).toEqual([]);
  });
});

describe("packages", () => {
  it("sells sessions, spends them, and refuses one more than there are", async () => {
    const service = await c.service({ price: 300_000 });
    const pack = await c.pack(service.id, 2, 500_000);
    const client = await c.client("Gita");
    const bought = await desk(client.id, [{ kind: "package", packageId: pack.id, qty: 1 }]);
    await pay(bought, [cash(500_000)]);
    const [session] = await redeemable(ex(), client.id);
    expect(session.left).toBe(2);

    const visit = await desk(client.id, [did(service.id, 2, session.itemId)]);
    await pay(visit, []);
    expect(await sessionsLeft(ex(), session.itemId)).toBe(0);
    const extra = await desk(client.id, [did(service.id, 1, session.itemId)]);
    expect((await refusal(pay(extra, []))).code).toBe("package_used_up");

    // Undoing the sale now would leave two treatments paid for by nobody.
    expect((await refusal(undo(bought))).code).toBe("package_used");
    await undo(visit);
    expect(await sessionsLeft(ex(), session.itemId)).toBe(2);
    await undo(bought);
    expect(await redeemable(ex(), client.id)).toEqual([]);
  });

  it("does not let one client spend another's sessions", async () => {
    const service = await c.service();
    const pack = await c.pack(service.id, 1, 100_000);
    const owner = await c.client("Hana");
    const other = await c.client("Joko");
    await pay(await desk(owner.id, [{ kind: "package", packageId: pack.id, qty: 1 }]), [cash(100_000)]);
    const [session] = await redeemable(ex(), owner.id);
    const visit = await desk(other.id, [did(service.id, 1, session.itemId)]);
    expect((await refusal(pay(visit, []))).code).toBe("package_not_theirs");
  });

  it("keeps what was sold when the package is changed later", async () => {
    const service = await c.service();
    const pack = await c.pack(service.id, 5, 100_000);
    const client = await c.client("Kiki");
    await pay(await desk(client.id, [{ kind: "package", packageId: pack.id, qty: 1 }]), [cash(100_000)]);
    await db.execute(sql`update clinic.package_items set qty = 1 where package_id = ${pack.id}`);
    expect((await redeemable(ex(), client.id))[0].left).toBe(5);
    expect(await db.$count(clientPackages, eq(clientPackages.clientId, client.id))).toBe(1);
    expect(await db.$count(clientPackageItems)).toBeGreaterThan(0);
  });
});

describe("gift cards and balances", () => {
  it("sells a card, spends it, refuses to overspend, and refills it on a void", async () => {
    const service = await c.service({ price: 80_000 });
    const sold = await desk(null, [{ kind: "gift_card", code: "abcd-1234", amount: 100_000 }]);
    await pay(sold, [cash(100_000)]);
    const [card] = await db.select().from(giftCards).where(eq(giftCards.code, "ABCD1234"));
    const spend = (amount: number): PaymentInput => ({ tender: "gift_card", amount, giftCardCode: "ABCD 1234" });

    const first = await desk(null, [did(service.id)]);
    await pay(first, [spend(80_000)]);
    expect(await giftCardBalance(ex(), card.id)).toBe(20_000);
    const second = await desk(null, [did(service.id)]);
    expect((await refusal(pay(second, [spend(80_000)]))).code).toBe("gift_card_short");
    await pay(second, [spend(20_000), cash(60_000)]);

    expect((await refusal(undo(sold))).code).toBe("gift_card_used");
    await undo(second);
    expect(await giftCardBalance(ex(), card.id)).toBe(20_000);
  });

  it("refuses an expired card and a code already used", async () => {
    const service = await c.service({ price: 10_000 });
    await pay(await desk(null, [{ kind: "gift_card", code: "OLD12345", amount: 50_000 }]), [cash(50_000)]);
    await db.update(giftCards).set({ expiresOn: addDays(today(), -1) }).where(eq(giftCards.code, "OLD12345"));
    const id = await desk(null, [did(service.id)]);
    expect((await refusal(pay(id, [{ tender: "gift_card", amount: 10_000, giftCardCode: "OLD12345" }]))).code).toBe("gift_card_expired");
    expect((await refusal(desk(null, [{ kind: "gift_card", code: "old12345", amount: 1_000 }]))).code).toBe("gift_card_code_taken");
  });

  it("lets a client owe, pay it off, and never spend credit they lack", async () => {
    const service = await c.service({ price: 200_000 });
    const client = await c.client("Lina");
    const visit = await desk(client.id, [did(service.id)]);
    await pay(visit, [cash(50_000), { tender: "pay_later", amount: 150_000 }]);
    expect(await clientBalance(ex(), client.id)).toBe(-150_000);
    await pay(await desk(client.id, [{ kind: "credit", amount: 170_000 }]), [cash(170_000)]);
    expect(await clientBalance(ex(), client.id)).toBe(20_000);
    const next = await desk(client.id, [did(service.id)]);
    expect((await refusal(pay(next, [{ tender: "client_credit", amount: 200_000 }]))).code).toBe("credit_short");
  });

  it("refunds a void onto the client's credit when asked", async () => {
    const service = await c.service({ price: 90_000 });
    const client = await c.client("Mira");
    const visit = await desk(client.id, [did(service.id)]);
    await pay(visit, [cash(90_000)]);
    await undo(visit, "credit");
    expect(await clientBalance(ex(), client.id)).toBe(90_000);
  });

  it("gives a cancelled booking's deposit back, or keeps it", async () => {
    const service = await c.service();
    for (const [refund, left] of [["credit", 100_000], ["keep", 0]] as const) {
      const client = await c.client("Nina");
      const id = await desk(client.id, [did(service.id)]);
      await inTx((tx) => collectDeposit(tx, { ticketId: id, payment: cash(100_000) }, c.ownerId));
      await inTx((tx) => endAppointment(tx, { ticketId: id, as: "no_show", refund }, c.ownerId));
      expect(await clientBalance(ex(), client.id), refund).toBe(left);
      expect((await row(id)).status).toBe("no_show");
    }
  });

  it("wants a reason for a balance moved by hand", async () => {
    const client = await c.client("Omar");
    expect((await refusal(inTx((tx) => adjustBalance(tx, { clientId: client.id, delta: 5_000, comment: " " }, c.ownerId)))).code)
      .toBe("reason_required");
    const name = await violatedConstraint(
      db.insert(balanceEntries).values({ clientId: client.id, delta: 5_000, kind: "manual", createdBy: c.ownerId }),
    );
    expect(name).toBe("clinic_balance_entries_manual_explained");
  });
});

describe("what the schema refuses", () => {
  it("does not close a ticket without its total and who closed it", async () => {
    const id = await desk(null, []);
    expect(await violatedConstraint(db.update(tickets).set({ status: "closed" }).where(eq(tickets.id, id))))
      .toBe("clinic_tickets_closed_whole");
  });
  it("does not take a refund with a plus sign or charge for a redeemed session", async () => {
    const id = await desk(null, []);
    expect(await violatedConstraint(
      db.insert(ticketPayments).values({ ticketId: id, kind: "refund", tender: "tunai", amount: 5, createdBy: c.ownerId }),
    )).toBe("clinic_ticket_payments_sign");
    const service = await c.service();
    const [any] = await db.select().from(clientPackageItems).limit(1);
    expect(await violatedConstraint(
      db.insert(ticketLines).values({ ticketId: id, kind: "service", name: "x", serviceId: service.id, unitPrice: 5, redeemsItemId: any.id }),
    )).toBe("clinic_ticket_lines_redeemed_free");
  });
});
