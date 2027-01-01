import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { batches, clinicShiftDays, purchaseOrders, stockMovements, ticketLines, tickets, timeBlocks, waitlist } from "@/db/schema";
import { runAlertJob } from "@/lib/alerts/job";
import { loadSettings, moveAppointment, previousPrices, removeTimeBlocks, saveAppointment, saveTimeBlock, type BookingInput } from "@/lib/clinic/book";
import { futureVisits, saveResource, saveShiftDay, saveWeek, setClosedDay } from "@/lib/clinic/catalogue";
import { closeTicket, openTransaction, saveCheckoutLines } from "@/lib/clinic/checkout";
import { ClinicError } from "@/lib/clinic/errors";
import { onlineSlots } from "@/lib/clinic/online";
import { saveOptions } from "@/lib/clinic/options";
import { cancelOrder, receiveOrder, saveItemOrdering, saveOrder, toOrder } from "@/lib/clinic/ordering";
import { saveWaitlist } from "@/lib/clinic/waitlist";
import { suppliers } from "@/db/schema";
import { isoWeekday } from "@/lib/attendance/schedule";
import { addDays, today } from "@/lib/format/date";
import type { Executor } from "@/lib/stock/ledger";

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
const ex = () => db as unknown as Executor;
const inTx = <T>(run: (tx: Executor) => Promise<T>) => db.transaction((tx) => run(tx as unknown as Executor));
/** A day of its own for each test, so bookings never meet. */
let next = 30;
const freshDay = () => addDays(today(), next++);

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  c = await seedClinic(ex());
  await loadSettings(ex(), MAIN_BRANCH_ID);
});
afterAll(async () => { await close(); });

async function refusal(run: Promise<unknown>): Promise<ClinicError> {
  try { await run; } catch (error) {
    if (error instanceof ClinicError) return error;
    throw error;
  }
  throw new Error("Expected a refusal.");
}
type Line = Partial<BookingInput["lines"][number]>;
async function book(day: string, line: Line & { serviceId: string }, over: Partial<BookingInput> = {}, mayPrice = true) {
  const clientId = over.clientId ?? (await c.client("Sari")).id;
  return inTx((tx) => saveAppointment(tx, { branchId: MAIN_BRANCH_ID, day, lines: [{ employeeId: c.dewi, startMinute: 600, durationMinutes: 60, ...line }], ...over, clientId }, { id: c.ownerId, mayPrice }));
}
const rules = (error: ClinicError) => error.issues?.map((i) => i.rule);
const lineOf = async (ticketId: string) => (await db.select().from(ticketLines).where(eq(ticketLines.ticketId, ticketId)))[0];

describe("working hours", () => {
  it("treats a break as not working, and the hours round it as working", async () => {
    const service = await c.service();
    const day = freshDay();
    await saveShiftDay(ex(), { userId: c.dewi, day, hours: { start: 540, end: 1020, breakStart: 720, breakEnd: 780 } }, c.ownerId);
    expect(rules(await refusal(book(day, { serviceId: service.id, startMinute: 690 })))).toEqual(["notWorking"]);
    await expect(book(day, { serviceId: service.id, startMinute: 660 })).resolves.toHaveLength(1);
    await expect(book(day, { serviceId: service.id, startMinute: 780 })).resolves.toHaveLength(1);
  });

  it("keeps a break of its own out of the online times", async () => {
    const service = await c.service({ employeeIds: [c.dewi] });
    const day = addDays(today(), 5);
    await inTx(async (tx) => {
      const { saveSettings } = await import("@/lib/clinic/catalogue");
      const now = await loadSettings(tx, MAIN_BRANCH_ID);
      await saveSettings(tx, { ...now, onlineEnabled: true, onlineMaxDays: 60 }, c.ownerId, MAIN_BRANCH_ID);
    });
    await saveShiftDay(ex(), { userId: c.dewi, day, hours: { start: 540, end: 840, breakStart: 660, breakEnd: 720 } }, c.ownerId);
    const starts = (await onlineSlots(ex(), MAIN_BRANCH_ID, day, [{ serviceId: service.id, employeeId: null }])).map((s) => s.minute);
    expect(starts).toContain(600);
    expect(starts).not.toContain(630);
    expect(starts).toContain(720);
  });

  it("closes the whole clinic for a day, and opens it again", async () => {
    const service = await c.service();
    const day = freshDay();
    await setClosedDay(ex(), { branchIds: [MAIN_BRANCH_ID], day, closed: true, reason: "Nyepi" }, c.ownerId);
    expect(rules(await refusal(book(day, { serviceId: service.id })))).toEqual(["notWorking"]);
    await setClosedDay(ex(), { branchIds: [MAIN_BRANCH_ID], day, closed: false }, c.ownerId);
    await expect(book(day, { serviceId: service.id })).resolves.toHaveLength(1);
  });

  it("repeats a changed day on the same weekday", async () => {
    const day = freshDay();
    await saveShiftDay(ex(), { userId: c.rani, day, hours: null, reason: "Kursus", recurrence: { frequency: "weekly", interval: 2, weekdays: [isoWeekday(day)], until: addDays(day, 28) } }, c.ownerId);
    const rows = await db.select().from(clinicShiftDays).where(and(eq(clinicShiftDays.userId, c.rani), eq(clinicShiftDays.reason, "Kursus")));
    expect(rows.map((r) => r.day).sort()).toEqual([day, addDays(day, 14), addDays(day, 28)]);
  });

  it("refuses a week whose break lies outside the shift", async () => {
    const bad = await refusal(saveWeek(ex(), c.rani, [{ weekday: 1, startMinute: 540, endMinute: 1020, breakStart: 500, breakEnd: 560 }]));
    expect(bad.code).toBe("invalid_break");
  });
});

describe("hands-free time", () => {
  it("lets the same person see somebody else while a mask sets, but not the room", async () => {
    const room = await c.room("Ruang masker");
    const mask = await c.service({ durationMinutes: 90, setupMinutes: 30, processingMinutes: 45, resourceIds: [room.id] });
    const quick = await c.service({ durationMinutes: 30 });
    const inRoom = await c.service({ durationMinutes: 30, resourceIds: [room.id] });
    const day = freshDay();
    await book(day, { serviceId: mask.id, durationMinutes: 90 });
    await expect(book(day, { serviceId: quick.id, startMinute: 630, durationMinutes: 30 })).resolves.toHaveLength(1);
    expect(rules(await refusal(book(day, { serviceId: quick.id, startMinute: 665, durationMinutes: 30 })))).toEqual(["overlap"]);
    expect(rules(await refusal(book(day, { serviceId: inRoom.id, employeeId: c.rani, startMinute: 630, durationMinutes: 30 })))).toEqual(["resource"]);
  });
});

describe("rooms", () => {
  it("does not use a room outside its own hours", async () => {
    const day = freshDay();
    const hours = { [String(isoWeekday(day))]: { start: 540, end: 720 } };
    const morning = await saveResource(ex(), { branchId: MAIN_BRANCH_ID, name: "Laser pagi", kind: "machine", category: "Laser", hours });
    const service = await c.service({ resourceIds: [morning.id] });
    const [ok] = await book(day, { serviceId: service.id, startMinute: 600 });
    expect((await lineOf(ok.id)).resourceId).toBe(morning.id);
    expect(rules(await refusal(book(day, { serviceId: service.id, employeeId: c.rani, startMinute: 780 })))).toEqual(["resource"]);
  });

  it("moves an appointment to the room it was dropped on", async () => {
    const [a, b] = [await c.room("Kiri"), await c.room("Kanan")];
    const service = await c.service({ resourceIds: [a.id, b.id] });
    const day = freshDay();
    const [visit] = await book(day, { serviceId: service.id });
    await inTx((tx) => moveAppointment(tx, { ticketId: visit.id, day, startMinute: 660, employeeId: null, resourceId: b.id }, { id: c.ownerId }));
    expect(await lineOf(visit.id)).toMatchObject({ resourceId: b.id, employeeId: c.dewi });
  });

  it("clears many blocks at once and passes over ones already gone", async () => {
    const day = freshDay();
    for (const start of [540, 600]) await inTx((tx) => saveTimeBlock(tx, { employeeId: c.rani, day, startMinute: start, endMinute: start + 30, description: "Rapat" }, c.ownerId));
    const ids = (await db.select({ id: timeBlocks.id }).from(timeBlocks).where(eq(timeBlocks.description, "Rapat"))).map((r) => r.id);
    expect(await removeTimeBlocks(ex(), ids, c.ownerId)).toBe(2);
    expect(await removeTimeBlocks(ex(), ids, c.ownerId)).toBe(0);
  });
});

describe("what a booking costs", () => {
  it("uses the price and time of the person doing it", async () => {
    const service = await c.service({ terms: [{ userId: c.rani, price: 450_000, durationMinutes: 45, backbar: null }] });
    const day = freshDay();
    const [cheap] = await book(day, { serviceId: service.id }, {}, false);
    const [dear] = await book(day, { serviceId: service.id, employeeId: c.rani }, {}, false);
    expect((await lineOf(cheap.id)).unitPrice).toBe(300_000);
    expect((await lineOf(dear.id)).unitPrice).toBe(450_000);
  });

  it("charges what they paid last time only when the owner says so", async () => {
    const service = await c.service();
    const client = await c.client("Lama");
    const paid = await inTx(async (tx) => {
      const ticket = await openTransaction(tx, { branchId: MAIN_BRANCH_ID, clientId: client.id }, c.ownerId);
      const totals = await saveCheckoutLines(tx, { ticketId: ticket.id, clientId: client.id, services: [], extras: [{ kind: "service", serviceId: service.id, employeeId: c.dewi, qty: 1, unitPrice: 250_000 }] }, { id: c.ownerId, mayPrice: true });
      await closeTicket(tx, { ticketId: ticket.id, payments: [{ tender: "tunai", amount: totals.total }] }, { id: c.ownerId, mayPrice: true });
      return totals.total;
    });
    expect(paid).toBe(250_000);
    expect((await previousPrices(ex(), client.id, [service.id])).get(service.id)).toBe(250_000);

    const day = freshDay();
    const [plain] = await book(day, { serviceId: service.id }, { clientId: client.id }, false);
    expect((await lineOf(plain.id)).unitPrice).toBe(300_000);
    await inTx((tx) => saveOptions(tx, "book", { previousPrice: "on" }, c.ownerId, MAIN_BRANCH_ID));
    const [kept] = await book(day, { serviceId: service.id, startMinute: 720 }, { clientId: client.id }, false);
    expect((await lineOf(kept.id)).unitPrice).toBe(250_000);
    await inTx((tx) => saveOptions(tx, "book", { previousPrice: "ask" }, c.ownerId, MAIN_BRANCH_ID));
    const [asked] = await book(day, { serviceId: service.id, startMinute: 840, unitPrice: 250_000 }, { clientId: client.id }, false);
    expect((await lineOf(asked.id)).unitPrice).toBe(250_000);
    const other = await refusal(book(day, { serviceId: service.id, startMinute: 900, unitPrice: 200_000 }, { clientId: client.id }, false));
    expect(other.code).toBe("price_not_allowed");
    await inTx((tx) => saveOptions(tx, "book", { previousPrice: "off" }, c.ownerId, MAIN_BRANCH_ID));
  });
});

describe("the visit's extras", () => {
  it("keeps who referred them, the address and a safe link", async () => {
    const service = await c.service();
    const friend = await c.client("Teman");
    const day = freshDay();
    const [visit] = await book(day, { serviceId: service.id }, { referredBy: friend.id, address: " Jl. Melati 3 ", meetingUrl: "https://meet.example.com/abc" });
    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, visit.id));
    expect(ticket).toMatchObject({ referredBy: friend.id, address: "Jl. Melati 3", meetingUrl: "https://meet.example.com/abc" });
    const bad = await refusal(book(day, { serviceId: service.id, startMinute: 720 }, { meetingUrl: "javascript:alert(1)" }));
    expect(bad.code).toBe("invalid_link");
  });

  it("lists the visits somebody leaving would drop", async () => {
    const service = await c.service();
    const day = freshDay();
    const [visit] = await book(day, { serviceId: service.id, employeeId: c.rani });
    const mine = await futureVisits(ex(), c.rani);
    expect(mine.find((v) => v.id === visit.id)).toMatchObject({ shared: false });
  });
});

describe("the waiting list", () => {
  it("keeps every day they can come, earliest first, and when they arrived", async () => {
    const client = await c.client("Tunggu");
    const [late, early] = [addDays(today(), 9), addDays(today(), 3)];
    const row = await saveWaitlist(ex(), { branchId: MAIN_BRANCH_ID, clientId: client.id, times: [{ day: late, from: 600, to: 720 }, { day: early, from: null, to: null }], here: true }, c.ownerId);
    expect(row).toMatchObject({ preferredDay: early, fromMinute: null, alternatives: [{ day: late, from: 600, to: 720 }] });
    expect(row.arrivedAt).toBeInstanceOf(Date);
    const edited = await saveWaitlist(ex(), { branchId: MAIN_BRANCH_ID, id: row.id, clientId: client.id, times: [], here: true, comment: "Kapan saja" }, c.ownerId);
    expect(edited.arrivedAt?.getTime()).toBe(row.arrivedAt!.getTime());
    expect(edited).toMatchObject({ preferredDay: null, alternatives: [], comment: "Kapan saja" });
    expect(await db.$count(waitlist, eq(waitlist.clientId, client.id))).toBe(1);
  });

  it("refuses a time that ends before it starts", async () => {
    const client = await c.client("Salah");
    expect((await refusal(saveWaitlist(ex(), { branchId: MAIN_BRANCH_ID, clientId: client.id, times: [{ day: today(), from: 720, to: 600 }] }, c.ownerId))).code).toBe("invalid_time");
  });
});

describe("ordering products", () => {
  const supplier = async () => (await db.select().from(suppliers).where(eq(suppliers.name, "PBF")))[0].id;

  it("suggests what the pharmacy's own alerts call low, until it is on hold or on its way", async () => {
    const { items } = await import("@/db/schema");
    const itemId = await c.item("Serum C");
    await db.update(items).set({ reorderPoint: 10 }).where(eq(items.id, itemId));
    await c.stock(itemId, 4);
    await runAlertJob(ex());
    const find = async () => (await toOrder(ex(), MAIN_BRANCH_ID)).find((r) => r.id === itemId);
    expect(await find()).toMatchObject({ onHand: 4, qty: 16, held: false, onOrder: 0, supplierName: "PBF", unitCost: 10_000 });
    await saveItemOrdering(ex(), { itemId, auto: true, holdUntil: addDays(today(), 7) }, c.ownerId);
    expect(await find()).toMatchObject({ held: true });
    const supplierId = await supplier();
    await inTx((tx) => saveOrder(tx, { supplierId, lines: [{ itemId, qty: 16, unitCost: 9_000 }] }, c.ownerId, MAIN_BRANCH_ID));
    expect(await find()).toMatchObject({ onOrder: 16 });
  });

  it("puts what arrives on the shelf through the ledger, and finishes when all of it has", async () => {
    const itemId = await c.item("Masker lembar");
    const supplierId = await supplier();
    const order = await inTx((tx) => saveOrder(tx, { supplierId, shipping: 20_000, lines: [{ itemId, qty: 10, unitCost: 5_000 }] }, c.ownerId, MAIN_BRANCH_ID));
    expect(order.orderNumber).toMatch(/^PO\d{6}-\d{3}$/u);
    const lineId = order.lines[0].id;
    const arrive = (qty: number, expiryDate: string) => inTx((tx) => receiveOrder(tx, { orderId: order.id, arrivals: [{ lineId, qty, lotNumber: "A1", expiryDate, unitCost: 5_500 }] }, c.ownerId));

    expect((await refusal(arrive(6, today()))).code).toBe("order_expired");
    expect(await db.$count(batches, eq(batches.itemId, itemId))).toBe(0);

    expect(await arrive(6, addDays(today(), 300))).toMatchObject({ closed: false });
    const [batch] = await db.select().from(batches).where(eq(batches.itemId, itemId));
    expect(batch).toMatchObject({ qtyRemaining: 6, unitCost: 5_500, supplierId, lotNumber: "A1" });
    const moves = await db.select().from(stockMovements).where(eq(stockMovements.batchId, batch.id));
    expect(moves.map((m) => [m.type, m.qtyDelta])).toEqual([["receive", 6]]);

    expect((await refusal(inTx((tx) => cancelOrder(tx, { orderId: order.id, reason: "Batal" })))).code).toBe("order_received");
    // The rest of the same lot joins the batch it belongs to, and only if the box agrees.
    expect((await refusal(arrive(4, addDays(today(), 301)))).code).toBe("order_lot_differs");
    expect(await arrive(4, addDays(today(), 300))).toMatchObject({ closed: true });
    expect(await db.select().from(batches).where(eq(batches.itemId, itemId))).toEqual([expect.objectContaining({ qtyRemaining: 10, qtyReceived: 10 })]);
    expect((await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, order.id)))[0].closedAt).toBeInstanceOf(Date);
    expect((await refusal(arrive(1, addDays(today(), 300)))).code).toBe("order_closed");
  });
});
