import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, inArray, ne } from "drizzle-orm";
import { createTestDb, violatedConstraint, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import {
  alerts, batches, branches, branchUsers, clinicEmployees, clinicSettings, closedDays, devicePasses, devices, items, sales, sessions, settings, stockTransfers, suppliers, ticketPayments, tickets,
} from "@/db/schema";
import { runAlertJob } from "@/lib/alerts/job";
import type { Permission } from "@/lib/auth/permissions";
import type { ActiveSession } from "@/lib/auth/session";
import { setUserBranches } from "@/lib/branches/access";
import { branchCard, branchesFor, clinicTitle, shelfOf } from "@/lib/branches/branches";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { loadSettings, saveAppointment, saveTimeBlock, type BookingInput } from "@/lib/clinic/book";
import { archiveBranch, restoreBranch, saveBranch, saveWeek } from "@/lib/clinic/catalogue";
import { bookOnline, onlineSlots } from "@/lib/clinic/online";
import { ALL_CLINICS, clinicChoices, paperOf, reportPlace, switchBranch } from "@/lib/dal/branches";
import { newestRequest, readBook, readTicket } from "@/lib/dal/clinic/book";
import { clinicDashboard } from "@/lib/dal/clinic/reports";
import { RESET_CONFIRMATION, resetDemoData } from "@/lib/dal/maintenance";
import { moveDevice } from "@/lib/dal/offline";
import { salesReport, valuationReport } from "@/lib/dal/reports";
import { getSale, listSales } from "@/lib/dal/sales";
import { batchesForItem, onHandElsewhere } from "@/lib/dal/stock";
import { acceptTransfer, callBackTransfer, createTransfer, findToSend, getTransfer, listTransfers } from "@/lib/dal/transfers";
import { writeBranch, writeUserBranches } from "@/lib/dal/clinic/catalogue";
import { isoWeekday } from "@/lib/attendance/schedule";
import { addDays, today } from "@/lib/format/date";
import { deviceForToken, registerDevice } from "@/lib/offline/devices";
import { replayOfflineSale } from "@/lib/offline/replay";
import { findLedgerDrift, receiveStock, type Executor } from "@/lib/stock/ledger";
import { commitReturn } from "@/lib/stock/return";
import { commitSale } from "@/lib/stock/sale";
import { cancelTransfer, receiveTransfer, sendTransfer } from "@/lib/stock/transfer";

/**
 * Two clinics of one business: what they share, what they keep apart, and who
 * may see which. Everything here is about the line between them.
 */
const here = vi.hoisted(() => ({ db: null as unknown, who: null as unknown }));
vi.mock("@/db", async (original) => ({ ...(await original<typeof import("@/db")>()), getDb: async () => here.db }));
vi.mock("@/lib/auth/session", async (original) => ({
  ...(await original<typeof import("@/lib/auth/session")>()),
  readSessionCookie: async () => "token",
  resolveSession: async () => here.who,
}));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: () => {} }));

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
let supplierId: string;
let patient: string;
/** The second clinic, with a shelf of its own. */
let north: string;
const ex = () => db as unknown as Executor;
const code = (error: unknown) => (error as { code?: string }).code;
const refused = (run: Promise<unknown>) => run.then(() => "went through", code);

/** Signed in as this account really is: the clinics are read from the database, not made up. */
async function signIn(id: string, permissions: readonly Permission[] | "owner", at = MAIN_BRANCH_ID) {
  const isOwner = permissions === "owner";
  const { branches: open } = await branchesFor(ex(), { id, isOwner });
  here.who = {
    branch: open.find((b) => b.id === at) ?? open[0], branches: open, sessionId: "s", grant: { isOwner, permissions: new Set(isOwner ? [] : permissions) },
    user: { id, username: "x", fullName: "X", isOwner, kind: "staff", isPharmacist: false, mustChangePassword: false, locale: "id", tutorialSeenAt: new Date() },
  } as unknown as ActiveSession;
}

async function put(itemId: string, qty: number, branchId = MAIN_BRANCH_ID, days = 200, cost = 10_000) {
  const { batchId } = await receiveStock(ex(), {
    branchId, itemId, lotNumber: `L-${randomUUID().slice(0, 6)}`, expiryDate: addDays(today(), days), supplierId, receivedDate: today(), qty, unitCost: cost, performedBy: c.ownerId,
  });
  return batchId;
}
const sell = (itemId: string, qty: number, branchId: string, unitPrice = 50_000) =>
  commitSale(ex(), { branchId, actorId: c.ownerId, lines: [{ itemId, qty, unitPrice }], paymentMethod: "tunai" });
const send = (batchId: string, qty: number, over: Partial<Parameters<typeof sendTransfer>[1]> = {}) =>
  sendTransfer(ex(), { fromBranchId: MAIN_BRANCH_ID, toBranchId: north, lines: [{ batchId, qty }], actorId: c.ownerId, ...over });
const onShelf = async (itemId: string, branchId: string) =>
  (await db.select({ q: batches.qtyRemaining, status: batches.status }).from(batches).where(and(eq(batches.itemId, itemId), eq(batches.branchId, branchId)))).filter((b) => b.q > 0);
const book = (over: Partial<BookingInput> & Pick<BookingInput, "branchId" | "day" | "lines">) =>
  saveAppointment(ex(), { clientId: patient, ...over }, { id: c.ownerId, mayPrice: true });

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  here.db = db;
  c = await seedClinic(ex());
  [{ id: supplierId }] = await db.select({ id: suppliers.id }).from(suppliers);
  patient = (await c.client("Ayu")).id;
  await db.insert(settings).values({ id: 1, clinicEnabled: true, businessName: "Orchid", businessAddress: "Jl. Pusat 1", businessPhone: "0361 111" })
    .onConflictDoUpdate({ target: settings.id, set: { clinicEnabled: true, businessName: "Orchid", businessAddress: "Jl. Pusat 1", businessPhone: "0361 111" } });
  await loadSettings(ex(), MAIN_BRANCH_ID);
  await db.update(clinicSettings).set({ onlineEnabled: true });
  north = (await saveBranch(ex(), { name: "Utara", address: "Jl. Utara 9", online: true })).id;
});
afterAll(async () => { await close(); });
beforeEach(() => signIn(c.ownerId, "owner"));

describe("a shelf for each clinic", () => {
  it("sells only what stands on its own", async () => {
    const item = await c.item("Serum");
    await put(item, 10);
    expect(await refused(sell(item, 1, north))).toBe("insufficient_stock");
    await put(item, 3, north);
    await sell(item, 2, north);
    expect((await onShelf(item, MAIN_BRANCH_ID)).map((b) => b.q)).toEqual([10]);
    expect((await onShelf(item, north)).map((b) => b.q)).toEqual([1]);
  });

  it("follows a shared shelf to the clinic that keeps it, one step and no further", async () => {
    const room = (await saveBranch(ex(), { name: "Ruang Dua", stockBranchId: north })).id;
    expect(await shelfOf(ex(), room)).toBe(north);
    const item = await c.item("Toner");
    await put(item, 5, room);
    await sell(item, 2, room);
    expect((await onShelf(item, north)).map((b) => b.q)).toEqual([3]);
    // A borrowed shelf is not lent on, and a lender does not start borrowing.
    expect(await refused(saveBranch(ex(), { name: "Ruang Tiga", stockBranchId: room }))).toBe("shelf_is_shared");
    expect(await refused(saveBranch(ex(), { id: north, name: "Utara", stockBranchId: MAIN_BRANCH_ID }))).toBe("shelf_in_use");
    expect(await refused(saveBranch(ex(), { id: MAIN_BRANCH_ID, name: "", stockBranchId: north }))).toBe("main_own_shelf");
    expect(await refused(send(await put(item, 1, room), 1, { fromBranchId: room, toBranchId: north }))).toBe("transfer_same_shelf");
    await archiveBranch(ex(), room);
  });

  it("puts what a customer brings back on the shelf it was sold from", async () => {
    const item = await c.item("Krim");
    await put(item, 4, north);
    const { saleId } = await sell(item, 2, north);
    const sale = (await getSale(saleId))!;
    await commitReturn(ex(), { saleId, actorId: c.ownerId, reason: "Salah beli", lines: [{ saleLineId: sale.lines[0].id, qty: 1 }], refundMethod: "tunai" } as never);
    const back = await db.select().from(batches).where(and(eq(batches.itemId, item), ne(batches.status, "active")));
    expect(back.map((b) => [b.branchId, b.qtyRemaining, b.status])).toEqual([[north, 1, "quarantined"]]);
  });
});

describe("stock on its way", () => {
  it("leaves one shelf at once and joins the other when it is received, as the same lot", async () => {
    const item = await c.item("Masker");
    const batch = await put(item, 10);
    const transfer = await send(batch, 4);
    expect(transfer.transferNumber).toMatch(/^P\d{6}-\d{4}$/u);
    expect((await onShelf(item, MAIN_BRANCH_ID)).map((b) => b.q)).toEqual([6]);
    expect(await onShelf(item, north)).toEqual([]);
    expect(await refused(sell(item, 1, north))).toBe("insufficient_stock");

    await receiveTransfer(ex(), { transferId: transfer.id, actorId: c.ownerId });
    const [from] = await db.select().from(batches).where(eq(batches.id, batch));
    const [to] = await db.select().from(batches).where(eq(batches.parentBatchId, batch));
    expect([to.branchId, to.qtyRemaining, to.lotNumber, to.expiryDate, to.unitCost]).toEqual([north, 4, from.lotNumber, from.expiryDate, from.unitCost]);
    expect(await refused(receiveTransfer(ex(), { transferId: transfer.id, actorId: c.ownerId }))).toBe("transfer_decided");
    expect(await refused(cancelTransfer(ex(), { transferId: transfer.id, reason: "Terlambat", actorId: c.ownerId }))).toBe("transfer_decided");
    expect(await findLedgerDrift(ex())).toEqual([]);
  });

  it("comes back whole when it is called back, with a reason", async () => {
    const item = await c.item("Sabun");
    const batch = await put(item, 5);
    const transfer = await send(batch, 5);
    expect((await db.select().from(batches).where(eq(batches.id, batch)))[0].status).toBe("depleted");
    expect(await refused(cancelTransfer(ex(), { transferId: transfer.id, reason: " ", actorId: c.ownerId }))).toBe("reason_required");
    await cancelTransfer(ex(), { transferId: transfer.id, reason: "Salah kirim", actorId: c.ownerId });
    expect(await onShelf(item, MAIN_BRANCH_ID)).toEqual([{ q: 5, status: "active" }]);
    expect(await findLedgerDrift(ex())).toEqual([]);
  });

  it("refuses what may not go: narcotics, expired stock, somebody else's shelf, more than there is", async () => {
    const item = await c.item("Kodein");
    await db.update(items).set({ drugClass: "narkotika" }).where(eq(items.id, item));
    expect(await refused(send(await put(item, 5), 1))).toBe("transfer_restricted");
    const plain = await c.item("Kapas");
    const gone = await put(plain, 5, MAIN_BRANCH_ID, 1);
    await db.update(batches).set({ expiryDate: addDays(today(), -1) }).where(eq(batches.id, gone));
    expect(await refused(send(gone, 1))).toBe("batch_expired");
    const theirs = await put(plain, 5, north);
    expect(await refused(send(theirs, 1))).toBe("transfer_not_here");
    const ours = await put(plain, 5);
    expect(await refused(send(ours, 6))).toBe("insufficient_stock");
    expect(await refused(send(ours, 0))).toBe("invalid_quantity");
    expect(await refused(send(ours, 1, { lines: [] }))).toBe("transfer_empty");
    expect((await onShelf(plain, north)).map((b) => b.q)).toEqual([5]);
  });

  it("arrives quarantined when the lot was, and expired when it ran out on the way", async () => {
    const item = await c.item("Salep");
    const [held, old] = [await put(item, 5), await put(item, 5)];
    const [a, b] = [await send(held, 2), await send(old, 2)];
    await db.update(batches).set({ status: "quarantined" }).where(eq(batches.id, held));
    await db.update(batches).set({ expiryDate: addDays(today(), -1) }).where(eq(batches.id, old));
    for (const transfer of [a, b]) await receiveTransfer(ex(), { transferId: transfer.id, actorId: c.ownerId });
    expect((await onShelf(item, north)).map((x) => x.status).sort()).toEqual(["expired", "quarantined"]);
    expect(await refused(sell(item, 1, north))).not.toBe("went through");
  });

  it("is received by somebody at the far end, called back by somebody at the near one, and unseen by anybody else", async () => {
    const item = await c.item("Plester");
    const rights: Permission[] = ["stock.transfer", "items.view"];
    await setUserBranches(ex(), { userId: c.dewi, branchIds: [MAIN_BRANCH_ID] }, { id: c.ownerId, isOwner: true, branches: [] });
    await setUserBranches(ex(), { userId: c.rani, branchIds: [north] }, { id: c.ownerId, isOwner: true, branches: [] });
    await put(item, 9);
    await signIn(c.dewi, rights);
    const [found] = await findToSend("Plester");
    const { id } = await createTransfer({ toBranchId: north, lines: [{ batchId: found.batches[0].id, qty: 3 }], notes: null });
    expect(await getTransfer(id)).toMatchObject({ mayReceive: false, mayCancel: true, lines: [{ value: null }] });
    expect(await refused(acceptTransfer(id))).toBe("transfer_not_found");

    await signIn(c.rani, rights);
    expect(await findToSend("Plester")).toEqual([]);
    expect((await listTransfers()).find((r) => r.id === id)).toMatchObject({ incoming: true });
    expect(await getTransfer(id)).toMatchObject({ mayReceive: true, mayCancel: false });
    expect(await refused(callBackTransfer(id, "Tidak perlu"))).toBe("transfer_not_found");
    await acceptTransfer(id);

    const east = (await saveBranch(ex(), { name: "Timur" })).id;
    await setUserBranches(ex(), { userId: c.rani, branchIds: [east] }, { id: c.ownerId, isOwner: true, branches: [] });
    await signIn(c.rani, rights);
    expect(await getTransfer(id)).toBeNull();
    expect((await listTransfers()).some((r) => r.id === id)).toBe(false);
    await setUserBranches(ex(), { userId: c.rani, branchIds: [MAIN_BRANCH_ID] }, { id: c.ownerId, isOwner: true, branches: [] });
    await archiveBranch(ex(), east);
  });
});

describe("alerts", () => {
  const live = async (itemId: string) =>
    (await db.select({ type: alerts.type, at: alerts.branchId }).from(alerts).where(and(eq(alerts.itemId, itemId), ne(alerts.status, "resolved")))).map((a) => `${a.type}@${a.at === north ? "north" : "main"}`).sort();

  it("say a shelf is empty only where the product has ever stood, and at the main one always", async () => {
    const item = await c.item("Obat Tetes");
    await db.update(items).set({ reorderPoint: 2 }).where(eq(items.id, item));
    await runAlertJob(ex());
    expect(await live(item)).toEqual(["out_of_stock@main"]);
    await put(item, 5);
    await put(item, 1, north);
    await runAlertJob(ex());
    // Plenty at one clinic does not hide that the other is nearly out.
    expect(await live(item)).toEqual(["low_stock@north"]);
    await sell(item, 1, north);
    await runAlertJob(ex());
    expect(await live(item)).toEqual(["out_of_stock@north"]);
  });
});

describe("who may open which clinic", () => {
  const giver = (over: { id?: string; branches?: string[]; isOwner?: boolean } = {}) => ({ id: c.dewi, isOwner: false, branches: [MAIN_BRANCH_ID], ...over });

  it("is the main one until somebody says otherwise, and every one for the owner", async () => {
    await db.delete(branchUsers).where(inArray(branchUsers.userId, [c.dewi, c.rani]));
    expect((await branchesFor(ex(), { id: c.rani, isOwner: false })).branches.map((b) => b.id)).toEqual([MAIN_BRANCH_ID]);
    expect((await branchesFor(ex(), { id: c.ownerId, isOwner: true })).branches.length).toBeGreaterThan(1);
  });

  it("is not theirs to widen, nor to give away beyond their own reach", async () => {
    expect(await refused(setUserBranches(ex(), { userId: c.dewi, branchIds: [north] }, giver({ branches: [MAIN_BRANCH_ID, north] })))).toBe("own_clinics");
    expect(await refused(setUserBranches(ex(), { userId: c.rani, branchIds: [north] }, giver()))).toBe("branch_not_found");
    expect(await refused(setUserBranches(ex(), { userId: c.ownerId, branchIds: [north] }, giver({ id: c.rani, isOwner: true })))).toBe("owner_everywhere");
    expect(await refused(setUserBranches(ex(), { userId: c.rani, branchIds: [] }, giver({ id: c.ownerId, isOwner: true })))).toBe("clinic_needed");
    // What the giver cannot see stays as it was.
    await setUserBranches(ex(), { userId: c.rani, branchIds: [MAIN_BRANCH_ID, north] }, giver({ id: c.ownerId, isOwner: true }));
    expect(await refused(setUserBranches(ex(), { userId: c.rani, branchIds: [] }, giver()))).toBe("went through");
    expect((await branchesFor(ex(), { id: c.rani, isOwner: false })).branches.map((b) => b.id)).toEqual([north]);
  });

  it("needs the right to manage accounts, and is asked again at the door", async () => {
    await signIn(c.dewi, ["clinic.view", "clinic.manage"]);
    await expect(writeUserBranches(c.rani, [MAIN_BRANCH_ID])).rejects.toThrow();
    await expect(writeBranch({ id: north, name: "Utara", userIds: [c.rani] })).rejects.toThrow();
    expect(await clinicChoices()).toEqual({ open: MAIN_BRANCH_ID, clinics: [] });
    expect(await refused(switchBranch(north))).toBe("branch_not_yours");
  });

  it("is remembered by the sign-in, and falls back when it is taken away", async () => {
    const real = await vi.importActual<typeof import("@/lib/auth/session")>("@/lib/auth/session");
    await setUserBranches(ex(), { userId: c.rani, branchIds: [MAIN_BRANCH_ID, north] }, giver({ id: c.ownerId, isOwner: true }));
    const { token } = await real.createSession(c.rani);
    const first = (await real.resolveSession(token))!;
    expect(first.branch.id).toBe(MAIN_BRANCH_ID);
    await real.openBranch(first.sessionId, north);
    expect((await real.resolveSession(token))!.branch.id).toBe(north);
    // And by the next sign-in, until a phone says which clinic it stands in.
    const again = await real.createSession(c.rani);
    expect((await real.resolveSession(again.token))!.branch.id).toBe(north);
    const phone = await real.createSession(c.rani, { branchId: MAIN_BRANCH_ID });
    expect((await real.resolveSession(phone.token))!.branch.id).toBe(MAIN_BRANCH_ID);
    await setUserBranches(ex(), { userId: c.rani, branchIds: [MAIN_BRANCH_ID] }, giver({ id: c.ownerId, isOwner: true }));
    expect((await real.resolveSession(token))!.branch.id).toBe(MAIN_BRANCH_ID);
    await db.delete(sessions).where(eq(sessions.id, first.sessionId));
  });

  it("decides what a list shows and which single record opens", async () => {
    const item = await c.item("Vitamin");
    await put(item, 5);
    await put(item, 7, north);
    const theirs = await sell(item, 1, north);
    await signIn(c.dewi, ["sales.create", "sales.view_all", "items.view"]);
    expect(await getSale(theirs.saleId)).toBeNull();
    expect((await batchesForItem(item)).map((b) => b.qtyRemaining)).toEqual([5]);
    expect(await onHandElsewhere(item)).toEqual([]);

    await setUserBranches(ex(), { userId: c.dewi, branchIds: [MAIN_BRANCH_ID, north] }, giver({ id: c.ownerId, isOwner: true }));
    await signIn(c.dewi, ["sales.create", "sales.view_all", "items.view"]);
    // Working at the main clinic: not in its list, but openable by its address.
    expect((await listSales()).some((s) => s.id === theirs.saleId)).toBe(false);
    expect((await getSale(theirs.saleId))?.branchId).toBe(north);
    expect(await onHandElsewhere(item)).toEqual([{ clinic: "Utara", qty: 6 }]);
    await signIn(c.dewi, ["sales.create", "sales.view_all", "items.view"], north);
    expect((await listSales()).some((s) => s.id === theirs.saleId)).toBe(true);
    await setUserBranches(ex(), { userId: c.dewi, branchIds: [MAIN_BRANCH_ID] }, giver({ id: c.ownerId, isOwner: true }));
  });
});

describe("the appointment books", () => {
  const day = addDays(today(), 12);

  it("have a person at one clinic a day, and say where they are", async () => {
    const service = await c.service();
    const odd = isoWeekday(day);
    await saveWeek(ex(), c.rani, [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020, branchId: weekday === odd ? north : null })));
    const line = (at: number, employeeId = c.rani) => [{ serviceId: service.id, employeeId, startMinute: at, durationMinutes: 60 }];
    const wrong = await book({ branchId: MAIN_BRANCH_ID, day, lines: line(600) }).catch((e) => e);
    expect(wrong.issues).toEqual([expect.objectContaining({ rule: "notWorking", elsewhere: "Utara" })]);
    const [visit] = await book({ branchId: north, day, lines: line(600) });
    // The same hour clashes wherever the other visit is.
    const clash = await book({ branchId: MAIN_BRANCH_ID, day, lines: line(600), acceptWarnings: false }).catch((e) => e);
    expect(clash.issues.map((i: { rule: string }) => i.rule)).toContain("overlap");

    expect((await readBook({ from: day, days: 1 })).tiles.map((t) => t.ticketId)).not.toContain(visit.id);
    // Their lunch that day is in the book where they are, in the week too.
    await saveTimeBlock(ex(), { employeeId: c.rani, day, startMinute: 720, endMinute: 750, description: "Istirahat" }, c.ownerId);
    expect((await readBook({ from: addDays(day, -1), days: 3 })).blocks).toEqual([]);
    await signIn(c.ownerId, "owner", north);
    expect((await readBook({ from: addDays(day, -1), days: 3 })).blocks).toHaveLength(1);
    expect((await readBook({ from: day, days: 1 })).tiles.map((t) => t.ticketId)).toContain(visit.id);
    await signIn(c.dewi, ["clinic.view", "clinic.view_all"]);
    expect(await refused(readTicket(visit.id))).toBe("ticket_not_found");
  });

  it("move a visit to the other clinic until money has been taken for it", async () => {
    const service = await c.service();
    const lines = [{ serviceId: service.id, employeeId: c.dewi, startMinute: 780, durationMinutes: 60 }];
    const [visit] = await book({ branchId: MAIN_BRANCH_ID, day, lines });
    await book({ ticketId: visit.id, branchId: north, day, lines, acceptWarnings: true });
    expect((await db.select().from(tickets).where(eq(tickets.id, visit.id)))[0].branchId).toBe(north);
    await db.insert(ticketPayments).values({ ticketId: visit.id, tender: "tunai", amount: 10_000, createdBy: c.ownerId });
    expect(await refused(book({ ticketId: visit.id, branchId: MAIN_BRANCH_ID, day, lines, acceptWarnings: true }))).toBe("move_has_payment");
  });

  it("close on their own days", async () => {
    const service = await c.service({ employeeIds: [c.dewi] });
    const free = addDays(today(), 20);
    const choice = [{ serviceId: service.id, employeeId: null }];
    expect((await onlineSlots(ex(), MAIN_BRANCH_ID, free, choice)).length).toBeGreaterThan(0);
    await db.insert(closedDays).values({ day: free, branchId: north, createdBy: c.ownerId });
    expect((await onlineSlots(ex(), MAIN_BRANCH_ID, free, choice)).length).toBeGreaterThan(0);
    await db.insert(closedDays).values({ day: free, branchId: MAIN_BRANCH_ID, createdBy: c.ownerId });
    expect(await onlineSlots(ex(), MAIN_BRANCH_ID, free, choice)).toEqual([]);
  });

  it("ask somebody booking online which clinic they mean", async () => {
    const service = await c.service({ employeeIds: [c.dewi] });
    const asked = { day: addDays(today(), 8), minute: 600, choices: [{ serviceId: service.id, employeeId: null }], client: { firstName: "Tamu", phone: "081234567890" }, acceptPolicy: true };
    expect(await refused(bookOnline(ex(), asked))).toBe("clinic_required");
    await bookOnline(ex(), { ...asked, clinic: MAIN_BRANCH_ID });
    // The request is counted where it was made, not at the other one.
    await signIn(c.ownerId, "owner", MAIN_BRANCH_ID);
    const waiting = (await newestRequest()).count;
    await signIn(c.ownerId, "owner", north);
    expect([waiting > 0, (await newestRequest()).count]).toEqual([true, 0]);
    // Nobody works there that day, so there is no hour to give.
    expect(await refused(bookOnline(ex(), { ...asked, minute: 700, clinic: north }))).not.toBe("went through");
  });
});

describe("reports and papers", () => {
  const range = { from: today(), to: today() };

  it("add up one clinic, or every one the person may open", async () => {
    const item = await c.item("Laporan");
    await put(item, 10, MAIN_BRANCH_ID, 300, 1_000);
    await put(item, 10, north, 300, 1_000);
    const total = async (clinic?: string) => (await salesReport(range, clinic)).summary.net;
    const [main, up, all] = [await total(), await total(north), await total(ALL_CLINICS)];
    await sell(item, 1, MAIN_BRANCH_ID, 7_000);
    await sell(item, 2, north, 7_000);
    expect([(await total()) - main, (await total(north)) - up, (await total(ALL_CLINICS)) - all]).toEqual([7_000, 14_000, 21_000]);

    // An address with a clinic they may not open falls back to their own.
    await signIn(c.dewi, ["reports.sales", "reports.financial"]);
    expect(await total(north)).toBe(main + 7_000);
    expect(await total(ALL_CLINICS)).toBe(main + 7_000);
    expect((await reportPlace(north)).clinics).toEqual([]);
    const theirs = JSON.stringify(await valuationReport(north));
    await signIn(c.ownerId, "owner");
    expect(theirs).toBe(JSON.stringify(await valuationReport(MAIN_BRANCH_ID)));
    expect(await clinicDashboard(range as never, north)).toBeTruthy();
  });

  it("carry the name and address of the clinic they come from", async () => {
    expect(await paperOf(MAIN_BRANCH_ID)).toEqual({ business: "Orchid", address: "Jl. Pusat 1", phone: "0361 111" });
    expect(await paperOf(north)).toEqual({ business: clinicTitle("Orchid", "Utara"), address: "Jl. Utara 9", phone: "0361 111" });
    // Another clinic never borrows the main one's address.
    const bare = (await saveBranch(ex(), { name: "Barat" })).id;
    expect((await branchCard(ex(), bare)).address).toBeNull();
    await archiveBranch(ex(), bare);
    expect(await reportPlace(ALL_CLINICS)).toMatchObject({ all: true, business: "Orchid", clinic: "all" });
  });
});

describe("a phone at one clinic", () => {
  it("keeps what it sold offline with the shelf it was sold from, even after it moves", async () => {
    const item = await c.item("Offline");
    await put(item, 5);
    await put(item, 5, north);
    const { token } = (await registerDevice(ex(), {
      branchId: MAIN_BRANCH_ID, deviceId: randomUUID(), name: "HP", role: "till", appVersion: "1.0.0", presentedToken: null, userId: c.ownerId,
    } as never)) as unknown as { token: string };
    const found = await deviceForToken(ex(), token);
    if (!found.ok) throw new Error("not registered");
    const phone = found.device;
    const [pass] = await db.insert(devicePasses).values({ deviceId: phone.id, branchId: MAIN_BRANCH_ID, issuedAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() + 3_600_000), maxSales: 10, maxTotal: 1_000_000 }).returning();
    await moveDevice(phone.id, north);
    const [moved] = await db.select().from(devices).where(eq(devices.id, phone.id));
    expect(moved.branchId).toBe(north);
    const result = await replayOfflineSale(ex(), moved as never, {
      clientId: randomUUID(), offlineNumber: `OFF-${phone.code}-0001`, passId: pass.id, elapsedMs: 1_000, deviceTime: new Date().toISOString(), cashierId: c.ownerId,
      lines: [{ itemId: item, qty: 2, unitPrice: 50_000 }], discount: 0, paymentMethod: "tunai", tendered: null, notes: null, total: 100_000,
    } as never);
    expect(result.flags).toEqual([]);
    expect((await db.select().from(sales).where(eq(sales.id, result.saleId!)))[0].branchId).toBe(MAIN_BRANCH_ID);
    expect([(await onShelf(item, MAIN_BRANCH_ID))[0].q, (await onShelf(item, north))[0].q]).toEqual([3, 5]);
  });
});

describe("closing a clinic", () => {
  it("waits until nothing and nobody is left in it, and never closes the main one", async () => {
    expect(await refused(archiveBranch(ex(), MAIN_BRANCH_ID))).toBe("main_stays");
    expect(await violatedConstraint(db.update(branches).set({ archivedAt: new Date() }).where(eq(branches.id, MAIN_BRANCH_ID)))).toBe("clinic_branches_main_stays");
    const id = (await saveBranch(ex(), { name: "Selatan" })).id;
    const item = await c.item("Sisa");
    const batch = await put(item, 2, id);
    expect(await refused(archiveBranch(ex(), id))).toBe("branch_has_stock");
    const transfer = await sendTransfer(ex(), { fromBranchId: id, toBranchId: north, lines: [{ batchId: batch, qty: 2 }], actorId: c.ownerId });
    expect(await refused(archiveBranch(ex(), id))).toBe("branch_has_transfers");
    await receiveTransfer(ex(), { transferId: transfer.id, actorId: c.ownerId });
    await db.update(clinicEmployees).set({ branchId: id }).where(eq(clinicEmployees.userId, c.rani));
    expect(await refused(archiveBranch(ex(), id))).toBe("branch_in_use");
    await db.update(clinicEmployees).set({ branchId: MAIN_BRANCH_ID }).where(eq(clinicEmployees.userId, c.rani));
    const owner = { id: c.ownerId, isOwner: true, branches: [] };
    await setUserBranches(ex(), { userId: c.rani, branchIds: [MAIN_BRANCH_ID, id] }, owner);
    await archiveBranch(ex(), id);
    expect(await refused(send(await put(item, 1), 1, { toBranchId: id }))).toBe("transfer_clinic");
    // Somebody who could open it can still be edited, and gets it back if it reopens.
    await setUserBranches(ex(), { userId: c.rani, branchIds: [MAIN_BRANCH_ID, id, north] }, owner);
    expect((await setUserBranches(ex(), { userId: c.rani, branchIds: [MAIN_BRANCH_ID] }, owner)).after.toSorted()).toEqual([MAIN_BRANCH_ID, id].toSorted());
    expect(await refused(setUserBranches(ex(), { userId: c.rani, branchIds: [id] }, owner))).toBe("clinic_needed");
  });

  it("comes back with its own shelf when the one it shared is gone, and not under a name somebody took", async () => {
    const lender = (await saveBranch(ex(), { name: "Gudang" })).id;
    const id = (await saveBranch(ex(), { name: "Lantai Dua", stockBranchId: lender })).id;
    await archiveBranch(ex(), id);
    await archiveBranch(ex(), lender);
    const taken = (await saveBranch(ex(), { name: "Lantai Dua" })).id;
    expect(await refused(restoreBranch(ex(), id))).toBe("name_taken");
    await saveBranch(ex(), { id: taken, name: "Lantai Tiga" });
    await restoreBranch(ex(), id);
    expect(await shelfOf(ex(), id)).toBe(id);
  });
});

it("clearing the samples empties the transfers and leaves the clinics", async () => {
  const before = await db.$count(branches);
  await resetDemoData(RESET_CONFIRMATION);
  expect([await db.$count(stockTransfers), await db.$count(batches), await db.$count(branches)]).toEqual([0, 0, before]);
});
