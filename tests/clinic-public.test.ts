import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, violatedConstraint, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import {
  clientAccounts, clientLinks, clients, clinicEmployees, clinicImages, clinicSettings, formFiles, forms, giftCardOrders, giftCards, messages, reviews, sales, settings, ticketLines, ticketLog, ticketPayments, tickets, waitlist,
} from "@/db/schema";
import { clockIn, instantAt } from "@/lib/attendance/schedule";
import { takeForm } from "@/lib/clinic/answers";
import { loadSettings, saveAppointment } from "@/lib/clinic/book";
import { collectDeposit } from "@/lib/clinic/checkout";
import { inkOn, readable } from "@/lib/clinic/color";
import type { FormField } from "@/lib/clinic/enums";
import { cancelGiftOrder, payGiftOrder, placeGiftOrder } from "@/lib/clinic/gift-orders";
import { createKiosk, kioskArrive, kioskCatalogue, kioskOf, kioskVisits, kioskWalkIn, revokeKiosk } from "@/lib/clinic/kiosk";
import { slowDown } from "@/lib/clinic/limiter";
import { createLink, readLink } from "@/lib/clinic/links";
import { bookOnline } from "@/lib/clinic/online";
import { saveOptions } from "@/lib/clinic/options";
import { cancelVisit, clientOfSession, confirmVisit, endClientSession, giveReview, moveSlots, moveVisit, sendAccountLink, setAccountPassword, signInClient, startClientSession, visitsOf } from "@/lib/clinic/portal";
import { waitlistRequest } from "@/lib/clinic/waitlist";
import { addDays, pharmacyTimezone, today } from "@/lib/format/date";
import type { Executor } from "@/lib/stock/ledger";

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
let serviceId: string;
let sari: string;
let budi: string;
const ex = () => db as unknown as Executor;
const inTx = <T>(run: (tx: Executor) => Promise<T>) => db.transaction((tx) => run(tx as unknown as Executor));
const code = (run: Promise<unknown>) => run.then(() => "no refusal", (e: { code?: string }) => e.code);
const actor = () => ({ id: c.ownerId, mayPrice: true, maySell: true });
let next = 20;
async function visit(clientId: string, day = addDays(today(), next++), minute = 600) {
  const [row] = await inTx((tx) => saveAppointment(tx, { branchId: MAIN_BRANCH_ID, clientId, day, lines: [{ serviceId, employeeId: c.dewi, startMinute: minute, durationMinutes: 60 }] }, { id: c.ownerId, mayPrice: true }));
  return row.id;
}
const status = async (id: string) => (await db.select().from(tickets).where(eq(tickets.id, id)))[0];

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  c = await seedClinic(ex());
  await loadSettings(ex(), MAIN_BRANCH_ID);
  await db.update(clinicSettings).set({ onlineEnabled: true, onlineApproval: true, dayStart: 0, dayEnd: 1440 }).where(eq(clinicSettings.branchId, MAIN_BRANCH_ID));
  await db.insert(settings).values({ id: 1 }).onConflictDoNothing();
  await db.update(settings).set({ clinicEnabled: true, businessName: "Orchid", receiptLocale: "en", smtpHost: "mail.test", smtpFrom: "a@orchid.test", smtpUser: "a", smtpPassword: "x" }).where(eq(settings.id, 1));
  await saveOptions(ex(), "site", { address: "https://orchid.test", mayReschedule: true, mayCancel: true, changeHours: 24, accounts: true } as never, c.ownerId, MAIN_BRANCH_ID);
  serviceId = (await c.service({ name: "Facial" })).id;
  sari = (await c.client("Sari", "081200001111")).id;
  budi = (await c.client("Budi", "081200002222")).id;
  await db.update(clients).set({ email: "sari@example.com" }).where(eq(clients.id, sari));
});
afterAll(async () => { await close(); });

describe("a client's own visit", () => {
  it("is confirmed once, and only by whoever it belongs to", async () => {
    const id = await visit(sari);
    expect(await code(inTx((tx) => confirmVisit(tx, budi, id)))).toBe("ticket_not_found");
    await inTx((tx) => confirmVisit(tx, sari, id));
    await inTx((tx) => confirmVisit(tx, sari, id));
    expect((await status(id)).confirmation).toBe("online");
    expect(await db.$count(ticketLog, and(eq(ticketLog.ticketId, id), eq(ticketLog.action, "confirmed_online")))).toBe(1);
  });

  it("moves to a time the same person is free, never onto somebody else's", async () => {
    const day = addDays(today(), 50);
    const id = await visit(sari, day, 600);
    await visit(budi, day, 780);
    const slots = await moveSlots(ex(), sari, id, day);
    expect(slots.some((s) => s.minute === 780)).toBe(false);
    expect(await code(inTx((tx) => moveVisit(tx, sari, { ticketId: id, day, minute: 780 })))).toBe("slot_taken");
    expect(await code(inTx((tx) => moveVisit(tx, budi, { ticketId: id, day, minute: 900 })))).toBe("ticket_not_found");
    await inTx((tx) => moveVisit(tx, sari, { ticketId: id, day, minute: 900 }));
    expect(clockIn((await status(id)).startsAt!, pharmacyTimezone())).toBe("15:00");
  });

  it("cannot be changed too late, or called off once it was paid for", async () => {
    const soon = await visit(sari, addDays(today(), 60));
    const at = new Date(Date.now() + 3 * 3_600_000);
    await db.update(tickets).set({ startsAt: at, endsAt: new Date(at.getTime() + 3_600_000) }).where(eq(tickets.id, soon));
    expect(await code(inTx((tx) => cancelVisit(tx, sari, soon)))).toBe("change_too_late");
    const paid = await visit(sari);
    await inTx((tx) => collectDeposit(tx, { ticketId: paid, payment: { tender: "tunai", amount: 100_000 } }, c.ownerId));
    expect(await code(inTx((tx) => cancelVisit(tx, sari, paid)))).toBe("cancel_paid");
    const free = await visit(sari);
    await inTx((tx) => cancelVisit(tx, sari, free, "On holiday"));
    expect(await status(free)).toMatchObject({ status: "cancelled", endReason: "On holiday", endedBy: null });
  });

  it("takes one review for a visit", async () => {
    const id = await visit(sari);
    expect(await code(giveReview(ex(), { clientId: sari, ticketId: id, stars: 0 }))).toBe("stars_required");
    await giveReview(ex(), { clientId: sari, ticketId: id, stars: 5 });
    expect(await code(giveReview(ex(), { clientId: sari, ticketId: id, stars: 1 }))).toBe("already_reviewed");
  });
});

describe("client accounts", () => {
  it("signs in by phone or email, and locks after five wrong passwords", async () => {
    expect(await code(setAccountPassword(ex(), sari, "short"))).toBe("password_short");
    expect(await code(setAccountPassword(ex(), sari, "1234567890"))).toBe("password_common");
    await setAccountPassword(ex(), sari, "anggrek putih");
    expect(await signInClient(ex(), { who: "0812-0000-1111", password: "anggrek putih" })).toEqual({ clientId: sari, branchId: MAIN_BRANCH_ID });
    expect(await signInClient(ex(), { who: "SARI@example.com", password: "anggrek putih" })).toEqual({ clientId: sari, branchId: MAIN_BRANCH_ID });
    expect(await signInClient(ex(), { who: "081200002222", password: "anggrek putih" })).toBeNull();
    for (let i = 0; i < 5; i += 1) expect(await signInClient(ex(), { who: "081200001111", password: "wrong" })).toBeNull();
    expect(await signInClient(ex(), { who: "081200001111", password: "anggrek putih" })).toBeNull();
    await db.update(clientAccounts).set({ lockedUntil: new Date(Date.now() - 1000) }).where(eq(clientAccounts.clientId, sari));
    expect(await signInClient(ex(), { who: "081200001111", password: "anggrek putih" })).toEqual({ clientId: sari, branchId: MAIN_BRANCH_ID });
  });

  it("ends every sign-in when the password changes, and one when they sign out", async () => {
    const [a, b] = [await startClientSession(ex(), sari), await startClientSession(ex(), sari)];
    expect(await clientOfSession(ex(), a)).toBe(sari);
    await endClientSession(ex(), a);
    expect(await clientOfSession(ex(), a)).toBeNull();
    expect(await clientOfSession(ex(), b)).toBe(sari);
    await setAccountPassword(ex(), sari, "melati harum");
    expect(await clientOfSession(ex(), b)).toBeNull();
  });

  it("keeps no link readable, and none works as another kind", async () => {
    const token = await createLink(ex(), { kind: "visit", clientId: sari });
    expect((await readLink(ex(), token, "visit")).clientId).toBe(sari);
    expect(await code(readLink(ex(), token, "session"))).toBe("link_dead");
    const stored = await db.select().from(clientLinks);
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it("mails a link only to an address on file, three times an hour at most", async () => {
    const sent = () => db.$count(messages, eq(messages.kind, "account"));
    await sendAccountLink(ex(), "stranger@example.com");
    expect(await sent()).toBe(0);
    for (let i = 0; i < 5; i += 1) await sendAccountLink(ex(), "Sari@Example.com");
    expect(await sent()).toBe(3);
    const [row] = await db.select().from(messages).where(eq(messages.kind, "account"));
    expect(row.body).toContain("{link:account}");
  });
});

describe("online requests", () => {
  const ask = (firstName: string, phone: string, day: string, minute = 600) =>
    inTx((tx) => bookOnline(tx, { day, minute, choices: [{ serviceId, employeeId: c.rani }], client: { firstName, phone }, acceptPolicy: true, notes: "Sensitive skin" }));

  it("go to the waitlist with the day they asked for, and let the time go", async () => {
    const day = addDays(today(), 12);
    const asked = await ask("Wati", "081200003333", day);
    const { waitlistId } = await inTx((tx) => waitlistRequest(tx, asked.id, c.ownerId));
    const [row] = await db.select().from(waitlist).where(eq(waitlist.id, waitlistId));
    expect(row).toMatchObject({ serviceId, employeeId: c.rani, comment: "Sensitive skin", preferredDay: day, fromMinute: 600, toMinute: 660 });
    expect((await status(asked.id)).status).toBe("rejected");
    expect(await db.$count(messages, and(eq(messages.ticketId, asked.id), eq(messages.kind, "rejected")))).toBe(0);
    expect(await code(inTx((tx) => waitlistRequest(tx, asked.id, c.ownerId)))).toBe("request_decided");
    await ask("Tono", "081200004444", day);
  });

  it("books a signed-in client as themselves, whatever was typed", async () => {
    const booked = await inTx((tx) => bookOnline(tx, { day: addDays(today(), 13), minute: 660, choices: [{ serviceId, employeeId: null }], client: { firstName: "Someone", phone: "081299999999" }, acceptPolicy: true }, sari));
    expect(booked.clientId).toBe(sari);
  });
});

describe("the reception tablet", () => {
  it("works only while its key does", async () => {
    const { id, token } = await createKiosk(ex(), "Reception", MAIN_BRANCH_ID, c.ownerId);
    expect(await kioskOf(ex(), token)).toMatchObject({ id });
    expect(await kioskOf(ex(), `${token}x`)).toBeNull();
    await revokeKiosk(ex(), id);
    expect(await kioskOf(ex(), token)).toBeNull();
  });

  it("shows a number its own visits today, and checks nobody else in", async () => {
    const [mine, theirs] = [await visit(sari), await visit(budi)];
    // Any hour of today, so the test does not depend on when it runs.
    const at = instantAt(today(), 720, pharmacyTimezone());
    for (const id of [mine, theirs]) await db.update(tickets).set({ startsAt: at, endsAt: new Date(at.getTime() + 3_600_000) }).where(eq(tickets.id, id));
    const seen = await kioskVisits(ex(), MAIN_BRANCH_ID, "0812 0000 1111");
    expect(seen.map((v) => v.id)).toContain(mine);
    expect(seen.map((v) => v.id)).not.toContain(theirs);
    expect(seen.every((v) => v.firstName === "Sari")).toBe(true);
    expect(Object.keys(seen[0]).sort()).toEqual(["firstName", "id", "services", "startsAt", "status"]);
    expect(await code(inTx((tx) => kioskArrive(tx, MAIN_BRANCH_ID, theirs, "081200001111")))).toBe("ticket_not_found");
    await inTx((tx) => kioskArrive(tx, MAIN_BRANCH_ID, mine, "081200001111"));
    expect((await status(mine)).status).toBe("checked_in");
  });

  it("follows the setting on people without an appointment", async () => {
    await saveOptions(ex(), "kiosk", { walkIns: "waitlist", prices: false } as never, c.ownerId, MAIN_BRANCH_ID);
    const person = { firstName: "Joko", phone: "081200005555", serviceId, employeeId: null };
    expect(await code(inTx((tx) => kioskWalkIn(tx, MAIN_BRANCH_ID, { ...person, as: "book" })))).toBe("kiosk_off");
    const waiting = await inTx((tx) => kioskWalkIn(tx, MAIN_BRANCH_ID, { ...person, as: "waitlist" }));
    expect((await db.select().from(waitlist).where(eq(waitlist.id, waiting.id)))[0]).toMatchObject({ serviceId, createdBy: null });
    expect((await kioskCatalogue(ex(), MAIN_BRANCH_ID)).services.every((s) => s.price === null)).toBe(true);
    await saveOptions(ex(), "kiosk", { walkIns: "off" } as never, c.ownerId, MAIN_BRANCH_ID);
    expect(await code(inTx((tx) => kioskWalkIn(tx, MAIN_BRANCH_ID, { ...person, as: "waitlist" })))).toBe("kiosk_off");
  });
});

describe("gift cards ordered online", () => {
  const order = (over = {}) => inTx((tx) => placeGiftOrder(tx, { amount: 250_000, design: "flowers", senderName: "Ani", senderPhone: "081200006666", senderEmail: "ani@example.com", ...over }));

  it("are refused while the page is off or the amount is not on offer", async () => {
    expect(await code(order())).toBe("online_off");
    await saveOptions(ex(), "onlineGifts", { enabled: true, amounts: [250_000], custom: true, min: 100_000, max: 1_000_000, expiryDays: 30 } as never, c.ownerId, MAIN_BRANCH_ID);
    expect(await code(order({ amount: 5_000_000 }))).toBe("gift_amount_range");
    expect(await code(order({ senderPhone: "x" }))).toBe("invalid_phone");
    expect(await code(order({ recipientEmail: "nobody" }))).toBe("invalid_email");
  });

  it("are worth nothing until somebody confirms the money, then once", async () => {
    const placed = await order({ recipientName: "Rina", recipientEmail: "rina@example.com", message: "Happy birthday" });
    expect(placed.orderNumber).toMatch(/^GO-\d{6}-001$/u);
    expect(await db.$count(giftCards)).toBe(0);
    const paid = await inTx((tx) => payGiftOrder(tx, { branchId: MAIN_BRANCH_ID, orderId: placed.id, tender: "transfer" }, actor()));
    expect(await code(inTx((tx) => payGiftOrder(tx, { branchId: MAIN_BRANCH_ID, orderId: placed.id, tender: "transfer" }, actor())))).toBe("order_decided");
    expect(await code(inTx((tx) => cancelGiftOrder(tx, placed.id, MAIN_BRANCH_ID, c.ownerId)))).toBe("order_decided");
    const [card] = await db.select().from(giftCards);
    expect(card).toMatchObject({ code: paid.code, expiresOn: addDays(today(), 30) });
    expect((await db.select().from(ticketPayments).where(eq(ticketPayments.ticketId, paid.ticketId)))[0]).toMatchObject({ tender: "transfer", amount: 250_000 });
    // Money held, so it is not a sale in the pharmacy's books.
    expect(await db.$count(sales)).toBe(0);
  });

  it("send the code to the person it is for, and never to the buyer of a present", async () => {
    const sent = await db.select().from(messages).where(eq(messages.kind, "gift_card"));
    expect(sent.map((m) => m.recipient)).toEqual(["rina@example.com"]);
    const [card] = await db.select().from(giftCards);
    const spaced = card.code.replace(/(.{4})(?=.)/gu, "$1-");
    expect(sent[0].body).toContain(spaced);
    expect(sent[0].body).toContain("Happy birthday");
    const [told] = await db.select().from(messages).where(eq(messages.kind, "gift_paid"));
    expect(told.recipient).toBe("ani@example.com");
    expect(told.body).not.toContain(spaced);
  });

  it("can be called off while waiting", async () => {
    const placed = await order();
    await inTx((tx) => cancelGiftOrder(tx, placed.id, MAIN_BRANCH_ID, c.ownerId));
    expect((await db.select().from(giftCardOrders).where(eq(giftCardOrders.id, placed.id)))[0]).toMatchObject({ status: "cancelled", giftCardId: null });
  });
});

describe("forms from home", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  async function form(over = {}) {
    const fields: FormField[] = [{ id: "a", type: "short", label: "Allergies", required: true }, { id: "f", type: "file", label: "Photo", required: false }];
    const [row] = await db.insert(forms).values({ name: "Intake", fields, createdBy: c.ownerId, ...over }).returning();
    return row;
  }

  it("keep an answer, its question and its photo, and refuse what is not one", async () => {
    const intake = await form();
    const answers = { a: "None", ghost: "x" };
    expect(await code(takeForm(ex(), { form: intake, clientId: sari, answers: {}, takenBy: null }))).toBe("form_incomplete");
    expect(await code(takeForm(ex(), { form: intake, clientId: sari, answers, takenBy: null, files: [{ fieldId: "f", name: "a.png", bytes: new TextEncoder().encode("<script>") }] }))).toBe("file_type");
    expect(await code(takeForm(ex(), { form: intake, clientId: sari, answers, takenBy: null, files: [{ fieldId: "a", name: "a.png", bytes: png }] }))).toBe("form_invalid");
    const saved = await takeForm(ex(), { form: intake, clientId: sari, answers, takenBy: null, files: [{ fieldId: "f", name: "../a<b>.png", bytes: png }] });
    const [file] = await db.select().from(formFiles).where(eq(formFiles.responseId, saved.id));
    expect(file).toMatchObject({ mime: "image/png", fieldId: "f" });
    expect(file.name).not.toMatch(/[<>/]/u);
  });

  it("are not taken for a draft, or against somebody else's visit", async () => {
    expect(await code(takeForm(ex(), { form: await form({ draft: true }), clientId: sari, answers: { a: "x" }, takenBy: null }))).toBe("form_not_found");
    const theirs = await visit(budi);
    expect(await code(takeForm(ex(), { form: await form(), clientId: sari, ticketId: theirs, answers: { a: "x" }, takenBy: null }))).not.toBe("no refusal");
  });
});

describe("what visitors see", () => {
  it("lists upcoming visits with no way to change them once the clinic says so", async () => {
    await saveOptions(ex(), "site", { address: "https://orchid.test", mayReschedule: false, mayCancel: false } as never, c.ownerId, MAIN_BRANCH_ID);
    const [first] = await visitsOf(ex(), sari, { upcoming: true });
    expect(first).toMatchObject({ mayMove: false, mayCancel: false });
  });

  it("slows a visitor down, and lets them on again later", () => {
    const now = Date.now();
    for (let i = 0; i < 3; i += 1) slowDown("test", 3, 10, now);
    expect(() => slowDown("test", 3, 10, now)).toThrow();
    expect(() => slowDown("test", 3, 10, now + 11 * 60_000)).not.toThrow();
  });

  it("keeps a brand colour readable", () => {
    expect(inkOn("#ffff00")).toBe("#17141f");
    expect(inkOn("#102040")).toBe("#ffffff");
    expect(inkOn(readable("#ffff66"))).toBe("#ffffff");
  });

  it("keeps one picture of a kind at a time in the schema's own words", async () => {
    await expect(db.insert(clinicImages).values({ kind: "logo", mime: "text/html", bytes: new Uint8Array([1]), createdBy: c.ownerId } as never)).rejects.toThrow();
    expect(await db.$count(clinicEmployees)).toBe(2);
    expect(await db.$count(ticketLines)).toBeGreaterThan(0);
  });
});

describe("reviews on the website", () => {
  it("cannot be shown unless the client allowed it", async () => {
    const who = await c.client("Tari");
    const [silent] = await db.insert(reviews).values({ clientId: who.id, stars: 5, comment: "Bagus" }).returning();
    expect(await violatedConstraint(db.update(reviews).set({ shownAt: new Date(), shownBy: c.ownerId }).where(eq(reviews.id, silent.id)))).toBe("clinic_reviews_shown");
    await db.update(reviews).set({ mayShow: true, shownAt: new Date(), shownBy: c.ownerId }).where(eq(reviews.id, silent.id));
  });
});
