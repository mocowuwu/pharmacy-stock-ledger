import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, like } from "drizzle-orm";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import {
  auditLog, clients, giftCards, historyLines, historyTickets, itemBarcodes, items, messages, saleLines, serviceConsumables, settings, ticketLines, ticketPromotions, tickets, userPermissions, users,
} from "@/db/schema";
import { ALL_PERMISSIONS, type Permission } from "@/lib/auth/permissions";
import type { ActiveSession } from "@/lib/auth/session";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import type { ExtraLine } from "@/lib/clinic/checkout";
import { createItem } from "@/lib/dal/catalogue";
import { bookAppointment } from "@/lib/dal/clinic/book";
import {
  batchesToSell, closeAndPay, closedTickets, giftCardState, listGiftCards, openTickets, registerGiftCard, saveLines, searchSellable, setGiftCardDisabled, startTransaction,
  voidClosedTicket, type GiftCardState,
} from "@/lib/dal/clinic/checkout";
import { readClient, setClientContact } from "@/lib/dal/clinic/clients";
import { sendReceipt } from "@/lib/dal/clinic/messages";
import { editGiftCard, writePromotion } from "@/lib/dal/clinic/offers";
import { listProducts, PRODUCT_SORTS, productOrdering } from "@/lib/dal/clinic/orders";
import { addLogin, listTime, punchClock, readAccess, setAccessLevel, writeAccessLevel } from "@/lib/dal/clinic/staff";
import { RESET_CONFIRMATION, resetDemoData } from "@/lib/dal/maintenance";
import { createReturn, voidSale } from "@/lib/dal/sales";
import { PermissionError } from "@/lib/dal/session";
import { changeSettings } from "@/lib/dal/settings";
import { updateAccount } from "@/lib/dal/users";
import { addDays, today } from "@/lib/format/date";
import type { Executor } from "@/lib/stock/ledger";

/**
 * The clinic's data layer with somebody signed in: what each person may read
 * and change, which is the one thing the rules' own tests cannot see.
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
const ex = () => db as unknown as Executor;

/** Signed in at the one clinic there is, as everybody is until a second one is added. */
const main = { id: MAIN_BRANCH_ID, name: "", shelfId: MAIN_BRANCH_ID };
const HERE = { branch: main, branches: [main] };
function signIn(id: string, permissions: readonly Permission[] | "owner", kind: "staff" | "attendee" = "staff") {
  here.who = {
    ...HERE, sessionId: "s", grant: { isOwner: permissions === "owner", permissions: new Set(permissions === "owner" ? [] : permissions) },
    user: { id, username: "x", fullName: "X", isOwner: permissions === "owner", kind, isPharmacist: false, mustChangePassword: false, locale: "id", tutorialSeenAt: new Date() },
  } as unknown as ActiveSession;
}

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  here.db = db;
  c = await seedClinic(ex());
  await db.insert(settings).values({ id: 1, clinicEnabled: true }).onConflictDoNothing();
  [{ id: stranger }] = await db.insert(users).values({ username: "nobody", fullName: "Nobody", passwordHash: "x" }).returning({ id: users.id });
});
afterAll(async () => { await close(); });
beforeEach(() => signIn(c.ownerId, "owner"));


const junk = "00000000-0000-4000-8000-000000000000";
/** An account with no permission and nobody on the staff list: staff may always use their own time clock. */
let stranger: string;
const words = (text: string) => new TextEncoder().encode(text);
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

/** Pages for people with no account: they answer to a link, a cookie or a kiosk's key, and have tests of their own. */
const OPEN = ["online.ts", "portal.ts", "public.ts", "shop.ts", "website.ts", "desk.ts", "write.ts"];
/** Not a door: words on a page, a picture anybody may see, and a sum. */
const HARMLESS = ["clinicLook", "publicImage", "giftCardState", "ClinicError"];
/** These look at what they were given first, so they are given something good. */
const GOOD: Record<string, unknown[]> = {
  addClientNote: [{ clientId: junk, body: "x", popup: false }], editClientNote: [{ noteId: junk, body: "x", popup: false }],
  addTreatmentRecord: [{ clientId: junk, treatment: "x" }], addClientPhoto: [{ clientId: junk, kind: "before", bytes: png }],
  registerGiftCard: [{ code: "ABCD1234", amount: 1, comment: "x" }], editGiftCard: [{ id: junk, balance: 1, expiresOn: null, comment: "", reason: "x" }],
  writeImport: [{ kind: "clients", mapping: { firstName: 0 }, dates: "dmy", rule: "skip" }, words("Name\nAyu")],
  writeReview: [{ clientId: junk, stars: 5 }], replyToReview: [{ reviewId: junk, reply: "x" }],
  addImage: [{ kind: "logo", bytes: png }], writeReportList: [junk, []], writeTimeEntry: [{ userId: junk, day: "2026-12-01", inMinute: 540, outMinute: 600 }],
};

describe("who may use the clinic's data", () => {
  const files = import.meta.glob("../src/lib/dal/clinic/*.ts");
  const doors = async () => {
    const all: Array<{ name: string; call: () => Promise<unknown> }> = [];
    for (const [path, load] of Object.entries(files)) {
      const file = path.split("/").pop()!;
      if (OPEN.includes(file)) continue;
      for (const [name, value] of Object.entries((await load()) as Record<string, unknown>)) {
        if (typeof value !== "function" || HARMLESS.includes(name)) continue;
        all.push({ name: `${file} ${name}`, call: async () => (value as (...a: unknown[]) => unknown)(...(GOOD[name] ?? [{}, {}, {}])) });
      }
    }
    return all;
  };
  const answers = async () => {
    const wrong: string[] = [];
    for (const door of await doors()) {
      const said = await door.call().then(() => "let in", (error: Error) => error.name);
      if (said !== "PermissionError") wrong.push(`${door.name}: ${said}`);
    }
    return wrong;
  };

  it("turns away somebody signed in with no permission, at every door", async () => {
    expect((await doors()).length).toBeGreaterThan(150);
    signIn(stranger, []);
    expect(await answers()).toEqual([]);
  });
  it("lets somebody on the staff list keep their own hours, and only theirs", async () => {
    signIn(c.dewi, []);
    await punchClock({ on: true });
    await punchClock({ on: false });
    const seen = await listTime({ from: today(), to: today(), employeeId: c.rani });
    expect(seen.rows.map((r) => r.userId)).toEqual([c.dewi]);
    expect(seen.people).toEqual([]);
  });
  it("turns away an attendance account whatever it holds", async () => {
    signIn(c.dewi, ALL_PERMISSIONS, "attendee");
    expect(await answers()).toEqual([]);
  });
});

/* ------------------------------------------------------- booking and tickets */

const day = addDays(today(), 12);
const at = (serviceId: string, startMinute: number, employeeId = c.dewi) => [{ serviceId, employeeId, startMinute, durationMinutes: 60 }];
const promo = (name: string) => writePromotion({
  name, percent: true, value: 1_000, scope: "all", afterTax: false, serviceIds: [], itemIds: [], packageIds: [], employeeIds: [], categories: [], combinable: true,
});

describe("booking with things on the ticket", () => {
  it("puts products and promotions on it, each with its own right", async () => {
    const [service, client] = [await c.service({ price: 100_000 }), await c.client("Ayu", "08125550001")];
    const itemId = await c.item("Toner", 50_000);
    await c.stock(itemId, 3);
    const p = await promo("Hemat");
    const input = { clientId: client.id, day, lines: at(service.id, 600) };
    const toner: ExtraLine[] = [{ kind: "product", itemId, qty: 1 }];

    signIn(c.dewi, ["clinic.view", "clinic.book"]);
    await expect(bookAppointment({ ...input, extras: toner })).rejects.toThrow(PermissionError);
    await expect(bookAppointment({ ...input, promotionIds: [p.id] })).rejects.toThrow(PermissionError);
    signIn(c.dewi, ["clinic.view", "clinic.book", "clinic.checkout"]);
    await expect(bookAppointment({ ...input, extras: toner })).rejects.toThrow(PermissionError);
    // A refusal leaves nothing behind, not even the booking itself.
    expect(await db.$count(tickets, eq(tickets.clientId, client.id))).toBe(0);

    signIn(c.dewi, ["clinic.view", "clinic.book", "clinic.checkout", "sales.create"]);
    const [visit] = await bookAppointment({ ...input, extras: toner, promotionIds: [p.id] });
    expect((await db.select({ kind: ticketLines.kind }).from(ticketLines).where(eq(ticketLines.ticketId, visit.id))).map((l) => l.kind).sort()).toEqual(["product", "service"]);
    expect(await db.$count(ticketPromotions, eq(ticketPromotions.ticketId, visit.id))).toBe(1);

    // Edited: the promotion goes when it is unticked, and stays when nobody mentions it.
    await bookAppointment({ ...input, ticketId: visit.id, lines: at(service.id, 660) });
    expect(await db.$count(ticketPromotions, eq(ticketPromotions.ticketId, visit.id))).toBe(1);
    await bookAppointment({ ...input, ticketId: visit.id, promotionIds: [] });
    expect(await db.$count(ticketPromotions, eq(ticketPromotions.ticketId, visit.id))).toBe(0);
  });

  it("changes only the phone and email from the booking window", async () => {
    const client = await c.client("Bela", "08125550002");
    await db.update(clients).set({ category: "VIP", promoOptIn: true, keyDates: [{ label: "Nikah", day: "2020-02-02" }], serviceDiscountBps: 500 }).where(eq(clients.id, client.id));
    await setClientContact({ clientId: client.id, phone: "08125550099", email: "bela@example.com" });
    const [row] = await db.select().from(clients).where(eq(clients.id, client.id));
    expect(row).toMatchObject({ firstName: "Bela", email: "bela@example.com", category: "VIP", promoOptIn: true, keyDates: [{ label: "Nikah", day: "2020-02-02" }], serviceDiscountBps: 500 });
    expect(row.phone).toContain("8125550099");
    await expect(setClientContact({ clientId: junk, phone: "", email: "" })).rejects.toThrow("client_not_found");
  });
});

describe("the lists of tickets", () => {
  it("show today's open ones, any by name, and closed or voided apart", async () => {
    const [service, client] = [await c.service({ price: 80_000 }), await c.client("Citra", "08125550003")];
    const later = (await bookAppointment({ clientId: client.id, day: addDays(day, 1), lines: at(service.id, 600) }))[0];
    const now = await startTransaction(client.id);
    await saveLines({ ticketId: now.id, services: [], extras: [{ kind: "service", serviceId: service.id, employeeId: c.dewi, qty: 1 }] });

    const ids = async (input: Parameters<typeof openTickets>[0]) => (await openTickets(input)).map((t) => t.id);
    expect(await ids({ day: today() })).toEqual([now.id]);
    expect(await ids({ day: addDays(day, 1) })).toEqual([later.id]);
    expect((await ids({ day: today(), query: "citra" })).sort()).toEqual([later.id, now.id].sort());
    expect((await ids({ day: today(), also: later.id })).sort()).toEqual([later.id, now.id].sort());
    expect(await ids({ day: today(), query: "100%" })).toEqual([]);
    const [shown] = await openTickets({ day: today() });
    expect([Number(shown.amount), shown.clientName, shown.employees]).toEqual([80_000, "Citra", "Dewi"]);

    await closeAndPay({ ticketIds: [now.id], payerClientId: null, payments: [{ tender: "tunai", amount: 80_000 }] });
    expect(await ids({ day: today() })).toEqual([]);
    expect((await closedTickets({ clientId: client.id, status: "closed" })).map((t) => t.id)).toEqual([now.id]);
    await voidClosedTicket({ ticketId: now.id, reason: "Salah", refund: "original" });
    expect(await closedTickets({ clientId: client.id, status: "closed" })).toEqual([]);
    expect((await closedTickets({ query: "citra", status: "voided" })).map((t) => t.id)).toEqual([now.id]);
  });
});

describe("gift cards", () => {
  it("are listed by what is left, and by whether they still work", async () => {
    const card = async (code: string, amount: number, expiresOn: string | null = null) => (await registerGiftCard({ code, amount, expiresOn, comment: "Lama" })).id;
    const [good, off, late, spent] = [
      await card("GOOD-0001", 50_000), await card("STOP-0002", 60_000), await card("LATE-0003", 70_000, addDays(today(), 30)), await card("DONE-0004", 80_000),
    ];
    await setGiftCardDisabled(off, true);
    await db.update(giftCards).set({ expiresOn: addDays(today(), -1) }).where(eq(giftCards.id, late));
    await editGiftCard({ id: spent, balance: 0, expiresOn: null, comment: "", reason: "Dipakai" });
    const ids = async (state?: GiftCardState) => (await listGiftCards("", state)).map((g) => g.id);
    expect([await ids("outstanding"), await ids("off"), await ids("expired"), await ids("used")]).toEqual([[good], [off], [late], [spent]]);
    expect((await listGiftCards("good 0001")).map((g) => g.balance)).toEqual([50_000]);
    // Switched off says more than expired or empty, and the last day still counts.
    const state = { disabledAt: null, expiresOn: "2026-12-31", balance: 1 };
    expect([giftCardState(state, "2026-12-31"), giftCardState(state, "2027-01-01"), giftCardState({ ...state, disabledAt: new Date() }, "2027-01-01")]).toEqual(["outstanding", "expired", "off"]);
  });
});

/* ------------------------------------------------------- people and business */

describe("accounts made in the clinic", () => {
  it("get their level's rights and a password shown once", async () => {
    const level = await writeAccessLevel({ name: "Resepsionis", permissions: ["clinic.view", "clinic.book"] });
    const made = await addLogin({ fullName: "Sari", username: "sari", access: level.id });
    expect(made.temporaryPassword.length).toBeGreaterThan(7);
    const [user] = await db.select().from(users).where(eq(users.id, made.userId));
    expect(user).toMatchObject({ isOwner: false, mustChangePassword: true, kind: "staff" });
    expect(user.passwordHash).not.toContain(made.temporaryPassword);
    const held = async () => (await db.select().from(userPermissions).where(eq(userPermissions.userId, made.userId))).map((p) => p.permission).sort();
    expect(await held()).toEqual(["clinic.book", "clinic.view"]);

    // The level changes, and so does everybody on it; off it, they keep what they are given.
    await writeAccessLevel({ id: level.id, name: "Resepsionis", permissions: ["clinic.view"] });
    expect(await held()).toEqual(["clinic.view"]);
    await setAccessLevel({ userId: made.userId, levelId: null, permissions: ["clinic.view", "clinic.checkout", "not.a.right"] });
    expect(await held()).toEqual(["clinic.checkout", "clinic.view"]);
    await writeAccessLevel({ id: level.id, name: "Resepsionis", permissions: ["clinic.manage"] });
    expect(await held()).toEqual(["clinic.checkout", "clinic.view"]);
    expect((await readAccess(made.userId)).permissions.sort()).toEqual(["clinic.checkout", "clinic.view"]);

    // Nobody puts the owner on a level, and the password is written down nowhere.
    await expect(setAccessLevel({ userId: c.ownerId, levelId: level.id })).rejects.toThrow("level_owner");

    // Changing who somebody is leaves alone what they may do.
    await updateAccount(made.userId, { fullName: "Sari Dewi", username: "sari.dewi", locale: "en", isPharmacist: false });
    expect((await db.select().from(users).where(eq(users.id, made.userId)))[0]).toMatchObject({ fullName: "Sari Dewi", username: "sari.dewi", locale: "en" });
    expect(await held()).toEqual(["clinic.checkout", "clinic.view"]);
    expect(JSON.stringify(await db.select().from(auditLog))).not.toContain(made.temporaryPassword);
  });
});

describe("a receipt that is sent", () => {
  it("lists every line before the discounts it then takes off, so it adds up", async () => {
    const service = await c.service({ name: "Facial", price: 200_000 });
    const client = await c.client("Rina", "081234567001");
    const promotion = await promo("Promo struk");
    const ticket = await startTransaction(client.id);
    await saveLines({
      ticketId: ticket.id, services: [], extras: [{ kind: "service", serviceId: service.id, employeeId: c.dewi, qty: 1, discount: 50_000 }],
      discounts: { promotionIds: [promotion.id], rewardIds: [], skipStanding: false, ticketBps: 0, ticketAmount: 0 },
    });
    // 200.000, less the 50.000 typed on the line, less 10% of what is left.
    await closeAndPay({ ticketIds: [ticket.id], payerClientId: null, payments: [{ tender: "tunai", amount: 135_000 }] });
    await sendReceipt({ ticketId: ticket.id, channel: "whatsapp" });
    const [{ body }] = await db.select({ body: messages.body }).from(messages).where(eq(messages.ticketId, ticket.id));
    const amounts = [...body.matchAll(/Rp\s?([\d.]+)/gu)].map((m) => Number(m[1].replaceAll(".", "")));
    expect(amounts.slice(0, 3)).toEqual([200_000, 65_000, 135_000]);
  });
});

describe("the business details", () => {
  it("change those three and nothing else in Settings", async () => {
    await db.update(settings).set({ smtpPassword: "rahasia", taxMode: "exclusive", receiptFooter: "Terima kasih" });
    const [before] = await db.select().from(settings);
    await changeSettings({ businessName: "Klinik Contoh", businessAddress: "Jl. Contoh 1", businessPhone: "0361 555" });
    const [now] = await db.select().from(settings);
    expect(now).toEqual({ ...before, businessName: "Klinik Contoh", businessAddress: "Jl. Contoh 1", businessPhone: "0361 555", updatedAt: now.updatedAt, updatedBy: now.updatedBy });
  });

  it("refuse what is not a setting's value, and keep the mail password when the field is blank", async () => {
    await changeSettings({ smtpHost: "smtp.example.com", smtpPassword: "" });
    expect((await db.select().from(settings))[0]).toMatchObject({ smtpHost: "smtp.example.com", smtpPassword: "rahasia" });
    await expect(changeSettings({ taxMode: "gratis" } as never)).rejects.toThrow("invalid_settings");
    signIn(c.dewi, ["clinic.view", "clinic.manage"]);
    await expect(changeSettings({ businessName: "Lain" })).rejects.toThrow(PermissionError);
  });
});

describe("products", () => {
  it("are read with what is on the shelf and on the way", async () => {
    const itemId = await c.item("Serum 100%", 90_000);
    await c.stock(itemId, 4);
    const hidden = await c.item("Serum lama", 1_000);
    await db.update(items).set({ status: "archived" }).where(eq(items.id, hidden));
    signIn(c.dewi, ["items.view"]);
    expect((await listProducts({ query: "serum" })).rows.map((r) => [r.id, r.onHand])).toEqual([[itemId, 4]]);
    expect((await listProducts({ query: "serum", archived: true })).rows.map((r) => r.id)).toEqual([hidden]);
    expect((await listProducts({ query: "%" })).rows.map((r) => r.id)).toEqual([itemId]);
    expect(await listProducts({ query: "tidak ada" })).toEqual({ rows: [], pages: 1 });
    expect(await productOrdering(itemId)).toMatchObject({ auto: true, holdUntil: null, onHand: 4, onOrder: 0 });
  });

  it("turn a page at fifty", async () => {
    for (let n = 0; n < 51; n++) await c.item(`Zed ${String(n).padStart(2, "0")}`);
    const [first, second] = [await listProducts({ query: "zed" }), await listProducts({ query: "zed", page: 2 })];
    expect([first.pages, first.rows.length, second.rows.map((r) => r.name)]).toEqual([2, 50, ["Zed 50"]]);
    // Sorted across every page, not just the one on screen.
    for (const sort of PRODUCT_SORTS) expect((await listProducts({ query: "zed", sort })).rows).toHaveLength(50);
    expect((await listProducts({ query: "zed", sort: "code", page: 2 })).rows).toHaveLength(1);
  });
});

describe("the pharmacy's work, done in the clinic", () => {
  const spec = { genericName: "Salep", form: "other", unit: "pcs", drugClass: "bebas", defaultPrice: 0, reorderPoint: 0 } as Parameters<typeof createItem>[0];

  it("lets nobody set a price on a new product without the right to", async () => {
    signIn(c.dewi, ["items.create"]);
    await expect(createItem({ ...spec, defaultPrice: 5_000 })).rejects.toThrow(PermissionError);
    await createItem(spec);
    signIn(c.dewi, ["items.create", "items.set_price"]);
    await createItem({ ...spec, genericName: "Salep mata", defaultPrice: 5_000 });
    expect((await db.select({ price: items.defaultPrice }).from(items).where(like(items.genericName, "Salep%"))).map((i) => i.price).sort()).toEqual([0, 5_000]);
  });

  it("finds a product by its barcode at checkout, however the box writes it", async () => {
    const itemId = await c.item("Pelembap", 60_000);
    const near = await c.stock(itemId, 2, 90);
    const far = await c.stock(itemId, 2, 400);
    await db.insert(itemBarcodes).values({ itemId, barcode: "8991234567891" });
    const found = async (text: string) => (await searchSellable(text)).products.map((p) => p.id);
    expect(await found("8991234567891")).toEqual([itemId]);
    expect(await found("01089912345678911727123110LOT7")).toEqual([itemId]);
    expect(await found("8991234567892")).toEqual([]);
    // First to expire first, and nothing about what they cost.
    const shelf = await batchesToSell(itemId);
    expect(shelf.map((b) => b.id)).toEqual([near, far]);
    expect(Object.keys(shelf[0]).sort()).toEqual(["expiresOn", "id", "lot", "qty"]);
    signIn(c.dewi, ["clinic.view", "clinic.checkout"]);
    expect(await found("8991234567891")).toEqual([]);
    await expect(batchesToSell(itemId)).rejects.toThrow(PermissionError);
  });

  it("takes a ticket's products back on the ticket, never on its pharmacy sale", async () => {
    const itemId = await c.item("Sabun", 30_000);
    await c.stock(itemId, 5);
    const ticket = await startTransaction(null);
    await saveLines({ ticketId: ticket.id, services: [], extras: [{ kind: "product", itemId, qty: 2 }] });
    await closeAndPay({ ticketIds: [ticket.id], payerClientId: null, payments: [{ tender: "tunai", amount: 60_000 }] });
    const [{ saleId }] = await db.select({ saleId: tickets.saleId }).from(tickets).where(eq(tickets.id, ticket.id));
    const [line] = await db.select().from(saleLines).where(eq(saleLines.saleId, saleId!));
    await expect(voidSale(saleId!, "Salah")).rejects.toThrow("sale_on_clinic_ticket");
    await expect(createReturn({ saleId: saleId!, refundMethod: "tunai", reason: "Salah", lines: [{ saleLineId: line.id, qty: 1 }] } as never)).rejects.toThrow("sale_on_clinic_ticket");
  });

  // Last: it empties the shelf the tests above stand on.
  it("keeps the clinic's own records when the sample data is cleared, and its services still close", async () => {
    const itemId = await c.item("Ampul");
    await c.stock(itemId, 5);
    const service = await c.service({ price: 100_000, consumables: [{ itemId, qty: 1 }] });
    const before = [await db.$count(tickets), await db.$count(ticketLines), await db.$count(clients)];
    await expect(resetDemoData("ya")).rejects.toThrow("confirmation_mismatch");
    await resetDemoData(RESET_CONFIRMATION);
    expect([await db.$count(items), await db.$count(serviceConsumables)]).toEqual([0, 0]);
    expect([await db.$count(tickets), await db.$count(ticketLines), await db.$count(clients)]).toEqual(before);
    const ticket = await startTransaction(null);
    await saveLines({ ticketId: ticket.id, services: [], extras: [{ kind: "service", serviceId: service.id, employeeId: c.dewi, qty: 1 }] });
    await closeAndPay({ ticketIds: [ticket.id], payerClientId: null, payments: [{ tender: "tunai", amount: 100_000 }] });
    expect((await closedTickets({})).length).toBeGreaterThan(0);
  });
});

describe("tickets from before this system", () => {
  it("are on the client's record, and are no visit or spending of this one", async () => {
    const [who] = await db.insert(clients).values({ firstName: "Lama", clientNumber: "OLD-1", createdBy: c.ownerId }).returning({ id: clients.id });
    const [old] = await db.insert(historyTickets).values({ branchId: MAIN_BRANCH_ID, number: 5, day: "2021-03-02", clientId: who.id, total: 240_000, importedBy: c.ownerId }).returning({ id: historyTickets.id });
    await db.insert(historyLines).values([
      { ticketId: old.id, position: 1, kind: "service", code: "FA", name: "Facial", qty: 1, total: 100_000, staffName: "Sari" },
      { ticketId: old.id, position: 2, kind: "product", code: "NCR", name: "Cream", qty: 2, total: 140_000 },
    ]);
    const profile = await readClient(who.id);
    expect(profile.before).toMatchObject([{ number: 5, total: 240_000, services: "Facial", products: "2 × Cream", employees: "Sari", all: 1 }]);
    expect([profile.stats.visits, Number(profile.stats.spent), profile.visits.length]).toEqual([0, 0, 0]);
  });
});
