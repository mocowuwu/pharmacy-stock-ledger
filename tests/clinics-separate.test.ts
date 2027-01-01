import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import { auditLog, branches, branchUsers, clientNotes, clients, clinicEmployees, clinicSettings, clinicShiftDays, historyImports, items, payrolls, sales, services, settings, sharedRecords, tickets, users } from "@/db/schema";
import { runAlertJob } from "@/lib/alerts/job";
import { ALL_PERMISSIONS } from "@/lib/auth/permissions";
import type { ActiveSession } from "@/lib/auth/session";
import { branchesFor } from "@/lib/branches/branches";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { clinicsSeparate, LISTED, separateClinics, type Listed } from "@/lib/branches/separate";
import { loadSettings } from "@/lib/clinic/book";
import { runImport } from "@/lib/clinic/import";
import { bookOnline, onlineCatalogue } from "@/lib/clinic/online";
import { ORCHID_PARTS, runOrchid } from "@/lib/clinic/orchid/import";
import type { OrchidClient, OrchidData } from "@/lib/clinic/orchid/read";
import { addBarcode, createCategory, createItem, createSupplier, findItemByBarcode, getItem, isCodeTaken, listCategories, listItems, listSuppliers, updateItem } from "@/lib/dal/catalogue";
import { clinicActivity } from "@/lib/dal/clinic/activity";
import { bookAppointment, readTicket } from "@/lib/dal/clinic/book";
import {
  listEmployees, listForms, listServices, readEmployee, readSeparation, readServiceForm, readClinicSettings, writeBranch, writeCategory, writeClinicSettings, writeForm, writePackage, writeSeparation, writeService,
} from "@/lib/dal/clinic/catalogue";
import { closeAndPay, listGiftCards, listTaxes, lookUpGiftCard, registerGiftCard, saveLines, searchSellable, startTransaction, writeTax } from "@/lib/dal/clinic/checkout";
import { addClientNote, findClients, listClients, mergeTwoClients, readClient, saveClient } from "@/lib/dal/clinic/clients";
import { takeExport } from "@/lib/dal/clinic/import";
import { listCampaigns, writeCampaign } from "@/lib/dal/clinic/messages";
import { listPlans, listPromotions, offerChoices, readClinicOptions, readLoyalty, writeClinicOption, writePlan, writePromotion, writeReward } from "@/lib/dal/clinic/offers";
import { listProducts } from "@/lib/dal/clinic/orders";
import { openReport, reportChoices } from "@/lib/dal/clinic/reports";
import { addImage, listImages } from "@/lib/dal/clinic/site";
import { addLogin, createPayroll, dropPayroll, listPayrolls, listTime, readPayroll, readRates, writeEmployeePay, writePayProfile, writeWeek } from "@/lib/dal/clinic/staff";
import { websitePage } from "@/lib/dal/clinic/website";
import { onHandElsewhere, receiveDelivery } from "@/lib/dal/stock";
import { acceptTransfer, hasOtherShelves, transferTargets } from "@/lib/dal/transfers";
import { addDays, today } from "@/lib/format/date";
import type { Executor } from "@/lib/stock/ledger";
import { commitSale } from "@/lib/stock/sale";
import { sendTransfer } from "@/lib/stock/transfer";

/**
 * Clinics that keep everything apart: nothing one adds, imports or sells may
 * turn up in the other, and nothing already there may be lost on the way.
 *
 * Everything goes through the data layer with a session open at one clinic or
 * the other, because that is where a forgotten clinic would hide: a function
 * that was not told where it is falls back to the main one.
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
let north: string;
const ex = () => db as unknown as Executor;
/** The smallest picture there is. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const refused = (run: Promise<unknown>) => run.then(() => "went through", (error: { code?: string; name: string }) => error.code ?? error.name);

/** As the account really is: the clinics come from the database. */
async function signIn(at: string, id = c.ownerId) {
  const isOwner = id === c.ownerId;
  const { branches: open } = await branchesFor(ex(), { id, isOwner });
  const branch = open.find((b) => b.id === at);
  if (!branch) throw new Error("may not open it");
  here.who = {
    branch, branches: open, sessionId: "s", grant: { isOwner, permissions: new Set(isOwner ? [] : ALL_PERMISSIONS) },
    user: { id, username: "x", fullName: "X", isOwner, kind: "staff", isPharmacist: false, mustChangePassword: false, locale: "id", tutorialSeenAt: new Date() },
  } as unknown as ActiveSession;
}

const person = (firstName: string, phone = "") => ({ firstName, lastName: "", phone, email: "" }) as unknown as Parameters<typeof saveClient>[0];
const product = (genericName: string, over: object = {}) => ({
  code: null, genericName, brandName: null, form: "other", strength: null, unit: "pcs", packSize: null, categoryId: null, drugClass: "bebas", nie: null, isTaxExempt: false,
  reorderPoint: 0, reorderQty: null, defaultPrice: 50_000, minShelfLifeDays: null, notes: null, ...over,
}) as unknown as Parameters<typeof createItem>[0];
const supplier = (name: string) => ({ name, contactPerson: null, phone: null, email: null, address: null, notes: null }) as unknown as Parameters<typeof createSupplier>[0];
const service = (code: string, name: string, categoryId: string) => ({
  code, name, categoryId, price: 100_000, durationMinutes: 60, taxable: false, depositMode: "none" as const, depositValue: 0, onlineBookable: true, employeeIds: [], resourceIds: [], consumables: [],
});
const deliver = (itemId: string, supplierId: string, qty = 5) => receiveDelivery({
  itemId, supplierId, lotNumber: `L-${randomUUID().slice(0, 6)}`, expiryDate: addDays(today(), 300), receivedDate: today(), qty, unitCost: 10_000,
} as unknown as Parameters<typeof receiveDelivery>[0]);

/** One of everything a clinic keeps a list of, made by whoever is signed in where they are signed in. */
async function everything(tag: string) {
  const category = await writeCategory({ name: `Kategori ${tag}`, color: "#3a8fb7" });
  const made = await writeService(service(`SV-${tag}`, `Layanan ${tag}`, category.id));
  const client = await saveClient(person(`Klien ${tag}`, `0812000${tag.length}${tag.charCodeAt(0)}`));
  const pack = await writePackage({ name: `Paket ${tag}`, price: 90_000, taxable: false, items: [{ serviceId: made.id, qty: 2 }] });
  const plan = await writePlan({ name: `Member ${tag}`, price: 50_000, everyMonths: 1, taxable: false, serviceDiscountBps: 500, productDiscountBps: 0, services: [] });
  const promotion = await writePromotion({
    name: `Promo ${tag}`, percent: true, value: 1_000, scope: "all", afterTax: false, serviceIds: [], itemIds: [], packageIds: [], employeeIds: [], categories: [], combinable: true,
  });
  const reward = await writeReward({ kind: "discount", points: 10, amount: 1_000 });
  const form = await writeForm({ name: `Formulir ${tag}`, color: "#3a8fb7", fields: [{ id: "a", type: "short", label: "Alergi" }], requirement: "none", serviceIds: [] } as unknown as Parameters<typeof writeForm>[0]);
  const card = await registerGiftCard({ code: `GIFT${tag}1234`, amount: 100_000, comment: "x" });
  const campaign = await writeCampaign({ name: `Kabar ${tag}`, kind: "once", channel: "email", subject: "Halo", body: "Isi", audience: {} } as unknown as Parameters<typeof writeCampaign>[0]);
  const rule = { mode: "fixed" as const, bps: 1_000, tiers: [] };
  const tax = await writeTax({ name: `Pajak ${tag}`, rateBps: 500 });
  await writePayProfile({ name: `Tarif ${tag}`, service: rule, product: rule, packageSale: rule });
  const rates = (await readRates()).profiles.find((p) => p.name === `Tarif ${tag}`)!;
  const shelf = await createCategory(`Rak ${tag}`);
  const vendor = await createSupplier(supplier(`PT ${tag}`));
  const item = await createItem(product(`Krim ${tag}`, { categoryId: shelf.id }));
  return {
    serviceCategories: category.id, services: made.id, clients: client.id, packages: pack.id, membershipPlans: plan.id, promotions: promotion.id, loyaltyRewards: reward.id, forms: form.id,
    giftCards: card.id, campaigns: campaign.id, categories: shelf.id, suppliers: vendor.id, items: item.id, clinicTaxes: tax.id, payProfiles: rates.id,
  } satisfies Record<keyof typeof LISTED, string>;
}

/** What each screen's list shows at the clinic that is open. */
async function lists() {
  const ids = (rows: ReadonlyArray<{ id: string }>) => rows.map((r) => r.id);
  const offers = await offerChoices();
  const catalogue = await listServices();
  return {
    serviceCategories: ids(catalogue.categories), services: ids(catalogue.services), clients: ids((await listClients({})).rows), packages: ids(catalogue.packages), membershipPlans: ids(await listPlans()),
    promotions: ids((await listPromotions()).map((p) => p.promotion)), loyaltyRewards: ids((await readLoyalty()).rewards), forms: ids(await listForms()), giftCards: ids(await listGiftCards("")),
    campaigns: ids(await listCampaigns()), categories: ids(await listCategories()), suppliers: ids(await listSuppliers()), items: ids((await listProducts({})).rows), clinicTaxes: ids(await listTaxes()), payProfiles: ids((await readRates()).profiles), offers: ids(offers.services),
  };
}

let mainHas: Awaited<ReturnType<typeof everything>>;
let northHas: Awaited<ReturnType<typeof everything>>;

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  here.db = db;
  c = await seedClinic(ex());
  await db.insert(settings).values({ id: 1, clinicEnabled: true, businessName: "Confid" }).onConflictDoUpdate({ target: settings.id, set: { clinicEnabled: true, businessName: "Confid" } });
  await signIn(MAIN_BRANCH_ID);
  north = await writeBranch({ name: "Utara" }).then((b) => b.id);
  mainHas = await everything("A");
  await signIn(north);
  northHas = await everything("B");
});
afterAll(async () => { await close(); });
beforeEach(() => signIn(MAIN_BRANCH_ID));

describe("before they are separated", () => {
  it("writes down which clinic made each record, and shows everything to both", async () => {
    expect(await clinicsSeparate(ex())).toBe(false);
    for (const [kind, table] of Object.entries(LISTED) as Array<[keyof typeof LISTED, Listed]>) {
      const rows = await db.select({ id: table.id, at: table.branchId }).from(table as typeof items).where(inArray(table.id, [mainHas[kind], northHas[kind]]));
      expect([kind, new Map(rows.map((r) => [r.id, r.at]))]).toEqual([kind, new Map([[mainHas[kind], MAIN_BRANCH_ID], [northHas[kind], north]])]);
    }
    for (const at of [MAIN_BRANCH_ID, north]) {
      await signIn(at);
      for (const [kind, ids] of Object.entries(await lists())) {
        if (kind === "offers") continue;
        expect([kind, ids.includes(mainHas[kind as keyof typeof LISTED]), ids.includes(northHas[kind as keyof typeof LISTED])]).toEqual([kind, true, true]);
      }
    }
  });
  it("still treats one code as one code, whichever clinic has it", async () => {
    await createItem(product("Sabun", { code: "SHARED-1" }));
    await signIn(north);
    expect(await isCodeTaken("shared-1")).toBe(true);
  });
  it("lets nobody but the owner separate them", async () => {
    const manager = await addLogin({ username: "manager", fullName: "Manajer", levelId: null } as unknown as Parameters<typeof addLogin>[0]).catch(() => null);
    const id = (manager as { userId?: string } | null)?.userId ?? c.dewi;
    await signIn(MAIN_BRANCH_ID, id);
    expect(await refused(writeSeparation(true))).toBe("PermissionError");
    expect((await readSeparation()).mayChange).toBe(false);
  });
});

describe("the day they are separated", () => {
  let regular: string;
  let used: string;
  it("waits for a shared shelf and for stock on its way", async () => {
    const room = (await writeBranch({ name: "Ruang Dua", stockBranchId: north })).id;
    expect(await refused(writeSeparation(true))).toBe("separate_shelf_shared");
    await db.update(branches).set({ archivedAt: new Date() }).where(eq(branches.id, room));

    used = (await createItem(product("Toner"))).id;
    await deliver(used, mainHas.suppliers, 9);
    const [lot] = (await db.execute(sql`select id from batches where item_id = ${used}`)).rows as Array<{ id: string }>;
    const sent = await sendTransfer(ex(), { fromBranchId: MAIN_BRANCH_ID, toBranchId: north, lines: [{ batchId: lot.id, qty: 3 }], actorId: c.ownerId });
    expect(await refused(writeSeparation(true))).toBe("separate_stock_moving");
    await signIn(north);
    await acceptTransfer(sent.id);
  });

  it("keeps on both lists what both had used, and nothing else", async () => {
    // Somebody seen at both, for the same treatment.
    regular = (await saveClient(person("Setia", "081299990000"))).id;
    for (const at of [MAIN_BRANCH_ID, north]) {
      await signIn(at);
      await bookAppointment({ clientId: regular, day: addDays(today(), at === north ? 9 : 8), lines: [{ serviceId: mainHas.services, employeeId: c.dewi, startMinute: 600, durationMinutes: 60 }], acceptWarnings: true });
    }
    await signIn(MAIN_BRANCH_ID);
    await addClientNote({ clientId: regular, body: "Alergi lidokain", popup: true });

    const { both } = await writeSeparation(true);
    expect(await clinicsSeparate(ex())).toBe(true);
    expect(await db.$count(sharedRecords)).toBe(both);
    const kept = new Set((await db.select({ id: sharedRecords.recordId }).from(sharedRecords)).map((r) => r.id));
    for (const id of [regular, used, mainHas.services, mainHas.serviceCategories, mainHas.suppliers]) expect(kept.has(id)).toBe(true);
    for (const id of [mainHas.clients, northHas.clients, mainHas.items, northHas.items, northHas.services]) expect(kept.has(id)).toBe(false);

    await signIn(north);
    expect((await listClients({})).rows.map((r) => r.id)).toContain(regular);
    const seen = await readClient(regular);
    expect(JSON.stringify(seen)).toContain("Alergi lidokain");
    expect((await listProducts({})).rows.map((r) => r.id)).toContain(used);
    await db.delete(clientNotes);
  });

  it("writes down who did it", async () => {
    const [row] = await db.select().from(auditLog).where(eq(auditLog.action, "clinic.clinics_separated"));
    expect(row.userId).toBe(c.ownerId);
  });
});

describe("once they are separate", () => {
  it("lists at each clinic only what is its own", async () => {
    for (const [at, own, others] of [[MAIN_BRANCH_ID, mainHas, northHas], [north, northHas, mainHas]] as const) {
      await signIn(at);
      const shown = await lists();
      for (const kind of Object.keys(LISTED) as Array<keyof typeof LISTED>) {
        // These three were used at both, and stay on both.
        const both = at === north && ["services", "serviceCategories", "suppliers"].includes(kind);
        expect([at, kind, shown[kind].includes(own[kind]), shown[kind].includes(others[kind])]).toEqual([at, kind, true, both]);
      }
      expect(shown.offers.includes(northHas.services)).toBe(at === north);
    }
  });

  it("finds nobody and nothing of the other clinic by searching, scanning or typing a code", async () => {
    await addBarcode(mainHas.items, { barcode: "8991234567890", packSize: null, note: null });
    await signIn(north);
    expect(await findClients("Klien A")).toEqual([]);
    expect((await listItems({ search: "Krim A" }))).toHaveLength(0);
    expect(await findItemByBarcode("8991234567890")).toBeNull();
    expect(JSON.stringify(await searchSellable("Krim A"))).not.toContain(mainHas.items);
    expect(await refused(lookUpGiftCard("GIFTA1234"))).toBe("gift_card_not_found");
    await addBarcode(northHas.items, { barcode: "8991234567890", packSize: null, note: null });
    expect((await findItemByBarcode("8991234567890"))).toMatchObject({ item: { id: northHas.items } });
    await signIn(MAIN_BRANCH_ID);
    expect((await findItemByBarcode("8991234567890"))).toMatchObject({ item: { id: mainHas.items } });
  });

  it("lets both use the same code, name and number", async () => {
    await createItem(product("Serum", { code: "SAMA-1" }));
    await createCategory("Kembar");
    await createSupplier(supplier("PT Kembar"));
    await signIn(north);
    expect(await isCodeTaken("SAMA-1")).toBe(false);
    await createItem(product("Serum lain", { code: "SAMA-1" }));
    await createCategory("Kembar");
    await createSupplier(supplier("PT Kembar"));
    await writeService(service("SV-A2", "Facial", northHas.serviceCategories));
    expect(await refused(createCategory("kembar"))).toBe("name_taken");
    await saveClient(person("Klien A", "08120001"));
  });

  it("opens nothing of a clinic somebody may not open, whatever the address says", async () => {
    await db.update(users).set({ status: "active" }).where(eq(users.id, c.dewi));
    await signIn(MAIN_BRANCH_ID, c.dewi);
    expect((here.who as ActiveSession).branches).toHaveLength(1);
    expect(await refused(readClient(northHas.clients).then((r) => r ?? Promise.reject({ code: "client_not_found" })))).toBe("client_not_found");
    expect(await getItem(northHas.items)).toBeNull();
    expect(await refused(readServiceForm(northHas.services))).toMatch(/not_found/);
    expect(await refused(saveClient({ ...person("Diganti"), id: northHas.clients }))).toBe("client_not_found");
    expect(await refused(updateItem(northHas.items, product("Diganti")))).toMatch(/not_found/);
    expect(await refused(addClientNote({ clientId: northHas.clients, body: "x", popup: false }))).toMatch(/not_found/);
    expect(await refused(mergeTwoClients({ keepId: mainHas.clients, dropId: northHas.clients } as unknown as Parameters<typeof mergeTwoClients>[0]))).toMatch(/not_found/);
    expect((await db.select({ name: clients.firstName }).from(clients).where(eq(clients.id, northHas.clients)))[0].name).toBe("Klien B");
  });

  it("books, sells and receives only what is on the clinic's own list", async () => {
    await deliver(mainHas.items, mainHas.suppliers);
    const line = { serviceId: northHas.services, employeeId: c.dewi, startMinute: 700, durationMinutes: 60 };
    const day = addDays(today(), 15);
    expect(await refused(bookAppointment({ clientId: mainHas.clients, day, lines: [line] }))).toBe("service_not_here");
    expect(await refused(bookAppointment({ clientId: northHas.clients, day, lines: [{ ...line, serviceId: mainHas.services }] }))).toBe("client_not_found");
    expect(await refused(deliver(northHas.items, mainHas.suppliers))).toBe("item_not_found");
    expect(await refused(deliver(mainHas.items, northHas.suppliers))).toBe("supplier_required");
    expect(await refused(startTransaction(northHas.clients))).toBe("client_not_found");

    const ticket = await startTransaction(mainHas.clients) as unknown as { id: string };
    const ticketId = ticket.id ?? (ticket as unknown as string);
    for (const extra of [
      { kind: "product", itemId: northHas.items, qty: 1 }, { kind: "package", packageId: northHas.packages, qty: 1 }, { kind: "membership", membershipPlanId: northHas.membershipPlans },
    ]) expect(await refused(saveLines({ ticketId, clientId: mainHas.clients, services: [], extras: [extra as never] }))).toMatch(/not_found/);
    await saveLines({ ticketId, clientId: mainHas.clients, services: [], extras: [{ kind: "product", itemId: mainHas.items, qty: 1 }] });
    await closeAndPay({ ticketIds: [ticketId], payments: [{ tender: "tunai", amount: 50_000 }] } as unknown as Parameters<typeof closeAndPay>[0]);

    await signIn(north);
    await deliver(northHas.items, northHas.suppliers);
    const sell = (branchId: string, itemId: string) => commitSale(ex(), { branchId, actorId: c.ownerId, lines: [{ itemId, qty: 1, unitPrice: 50_000 }], paymentMethod: "tunai" });
    expect(await refused(sell(MAIN_BRANCH_ID, northHas.items))).toBe("item_not_found");
    await sell(north, northHas.items);
  });

  it("sends no stock across, and says nothing about the other shelf", async () => {
    expect((await transferTargets()).to).toEqual([]);
    expect(await hasOtherShelves()).toBe(false);
    expect(await onHandElsewhere(mainHas.items)).toEqual([]);
    const [lot] = (await db.execute(sql`select id from batches where item_id = ${mainHas.items} and qty_remaining > 0`)).rows as Array<{ id: string }>;
    expect(await refused(sendTransfer(ex(), { fromBranchId: MAIN_BRANCH_ID, toBranchId: north, lines: [{ batchId: lot.id, qty: 1 }], actorId: c.ownerId }))).toBe("transfer_separate");
    expect(await refused(writeBranch({ name: "Ruang Tiga", stockBranchId: north }))).toBe("shelf_while_separate");
  });

  it("warns each clinic about its own products only", async () => {
    const onlyNorth = (await signIn(north), await createItem(product("Habis di utara", { reorderPoint: 5 }))).id;
    await runAlertJob(ex());
    const rows = (await db.execute(sql`select item_id, branch_id from alerts where item_id in (${onlyNorth}, ${mainHas.items}, ${northHas.items})`)).rows as Array<{ item_id: string; branch_id: string }>;
    expect(rows.some((r) => r.item_id === onlyNorth && r.branch_id === north)).toBe(true);
    expect(rows.every((r) => r.branch_id === (r.item_id === mainHas.items ? MAIN_BRANCH_ID : north))).toBe(true);
  });

  it("reports on each clinic's own clients and cards, and on all of them together when asked", async () => {
    const names = async (key: string, clinic?: string) => JSON.stringify((await openReport(key, (k) => (k === "clinic" ? clinic : undefined)))!.result.tables[0].rows);
    expect(await names("new_clients")).toContain("Klien A");
    expect(await names("new_clients")).not.toContain("Klien B");
    expect(await names("gift_unused")).toContain("1234");
    expect(JSON.parse(await names("gift_unused"))).toHaveLength(1);
    const all = await names("new_clients", "all");
    expect([all.includes("Klien A"), all.includes("Klien B")]).toEqual([true, true]);
    const choices = await reportChoices("products_by_category" as never);
    expect(JSON.stringify(choices)).not.toContain("Kategori B");
  });

  it("keeps the other clinic's clients out of the activity log", async () => {
    const entries = async () => JSON.stringify(await clinicActivity({ from: today(), to: today(), days: 1 }));
    expect(await entries()).not.toContain(northHas.clients);
    expect(await entries()).toContain(mainHas.clients);
    await signIn(north);
    expect(await entries()).toContain(northHas.clients);
  });
});

describe("the people who work there", () => {
  it("lists each clinic's own staff, and one person at both where they work at both", async () => {
    await signIn(north);
    const names = async () => (await listEmployees()).employees.map((e) => e.id);
    expect(await names()).not.toContain(c.rani);
    await db.insert(branchUsers).values([{ userId: c.rani, branchId: north }, { userId: c.rani, branchId: MAIN_BRANCH_ID }]);
    expect(await names()).toContain(c.rani);
    expect(await names()).not.toContain(c.dewi);
    expect((await listTime({ from: today(), to: today() })).people.map((p) => p.id)).not.toContain(c.dewi);
  });
  it("keeps somebody of one clinic from opening or changing the staff of another", async () => {
    const [{ id }] = await db.insert(users).values({ username: "nila", fullName: "Nila", passwordHash: "x" }).returning({ id: users.id });
    await db.insert(clinicEmployees).values({ userId: id, displayName: "Nila", branchId: north, createdBy: c.ownerId });
    await signIn(MAIN_BRANCH_ID, c.dewi);
    expect(await refused(readEmployee(id))).toBe("employee_not_found");
    expect(await refused(writeWeek(id, []))).toBe("employee_not_found");
    await signIn(MAIN_BRANCH_ID);
    expect((await readEmployee(id)).account.name).toBe("Nila");
  });
});

describe("people who come in from outside", () => {
  it("offers each clinic's own services online, and knows somebody only where they have been", async () => {
    await loadSettings(ex(), MAIN_BRANCH_ID);
    await db.update(clinicSettings).set({ onlineEnabled: true });
    await db.update(branches).set({ online: true });
    const offered = async (at: string) => JSON.stringify(await onlineCatalogue(ex(), at));
    expect([(await offered(north)).includes(northHas.services), (await offered(MAIN_BRANCH_ID)).includes(northHas.services)]).toEqual([true, false]);

    // Rani works at both; a guest whose number the main clinic knows books at the other one.
    await db.insert(clinicShiftDays).values({ userId: c.rani, day: addDays(today(), 20), startMinute: 540, endMinute: 1020, branchId: north, reason: "x", updatedBy: c.ownerId });
    const [known] = await db.select({ phone: clients.phone }).from(clients).where(eq(clients.id, mainHas.clients));
    const before = await db.$count(clients, eq(clients.branchId, MAIN_BRANCH_ID));
    const asked = { day: addDays(today(), 20), minute: 600, client: { firstName: "Tamu", phone: known.phone! }, acceptPolicy: true, clinic: north };
    expect(await refused(bookOnline(ex(), { ...asked, choices: [{ serviceId: mainHas.packages, employeeId: null }] }))).not.toBe("went through");
    await bookOnline(ex(), { ...asked, choices: [{ serviceId: northHas.services, employeeId: null }] });
    const same = await db.select({ id: clients.id, at: clients.branchId }).from(clients).where(eq(clients.phone, known.phone!));
    expect(same.map((r) => r.at).sort()).toEqual([MAIN_BRANCH_ID, north].sort());
    expect(await db.$count(clients, eq(clients.branchId, MAIN_BRANCH_ID))).toBe(before);
  });
});

/* ------------------------------------------------------------------ imports */

const patient = (id: number, firstName: string): OrchidClient => ({
  id, firstName, lastName: "", phones: [], email: "", address: "", city: "", province: "", postalCode: "", birthday: null, gender: "", comment: "", popup: "", serviceDiscount: 0, productDiscount: 0, balance: 0,
});
/** Two clinics' own backups: the same program numbered both, so the numbers, codes and some of the names are the same. */
const backup = (who: string): OrchidData => ({
  clients: [{ ...patient(1, `Pasien ${who}`), balance: 50_000 }, patient(2, `Lain ${who}`)],
  items: [
    { code: "ORC1", name: `Krim Malam ${who}`, product: true, category: "Wajah", price: 70_000, minutes: 0, pack: "TUBE" },
    { code: "ORF1", name: `Facial ${who}`, product: false, category: "Terapis", price: 150_000, minutes: 30, pack: "" },
  ],
  employees: [{ firstName: "Sari", lastName: "", title: "Terapis", phone: "" }],
  visits: [], hours: [],
  sales: [{ day: "2021-03-02", ticket: 7, code: "ORC1", name: `Krim Malam ${who}`, qty: 2, price: 70_000, total: 140_000, cost: 40_000, payment: "Cash", cashier: "Sari" }],
  prepaid: [{ clientId: 2, code: "ORF1", name: `Facial ${who}`, left: 3, price: 100_000 }],
});
const account = async (inner: Executor, { username, fullName }: { username: string; fullName: string }) => {
  const [u] = await inner.insert(users).values({ username, fullName, passwordHash: "x" }).returning({ id: users.id });
  return { userId: u.id, password: "temporary" };
};
const orchid = (data: OrchidData, branchId: string) =>
  db.transaction((tx) => runOrchid(tx as unknown as Executor, data, ORCHID_PARTS, { actorId: c.ownerId, branchId, account: account as never }));

describe("an Orchid backup for each clinic", () => {
  it("goes in whole at the clinic that is open, even when the other brought in the same numbers and codes", async () => {
    for (const [who, at] of [["SBY", MAIN_BRANCH_ID], ["Aotik", north]] as const) {
      const done = await orchid(backup(who), at);
      expect([who, done.left, done.parts.map((p) => [p.part, p.added])]).toEqual([who, [], [["clients", 2], ["services", 1], ["products", 1], ["employees", 1], ["pay", 0], ["bonuses", 0], ["balances", 1], ["prepaid", 1], ["sales", 1], ["visits", 0], ["hours", 0]]]);
    }
    for (const table of [clients, services, items] as Listed[]) {
      const code = table === clients ? sql`client_number = 'ORC-1'` : table === services ? sql`code = 'ORF1'` : sql`code = 'ORC1'`;
      const rows = await db.select({ at: table.branchId }).from(table as typeof items).where(code);
      expect(rows.map((r) => r.at).sort()).toEqual([MAIN_BRANCH_ID, north].sort());
    }
    // Two people called Sari, each at her own clinic and signing in there.
    const saris = await db.select({ id: users.id, username: users.username, at: clinicEmployees.branchId }).from(users).innerJoin(clinicEmployees, eq(clinicEmployees.userId, users.id)).where(eq(users.fullName, "Sari"));
    expect(saris.map((s) => s.at).sort()).toEqual([MAIN_BRANCH_ID, north].sort());
    expect(new Set(saris.map((s) => s.username)).size).toBe(2);
    for (const s of saris) expect((await branchesFor(ex(), { id: s.id, isOwner: false })).branches.map((b) => b.id)).toEqual([s.at]);
  });

  it("adds nothing when one clinic's is brought in again, and touches nothing of the other's", async () => {
    const count = () => Promise.all([clients, services, items, clinicEmployees, historyImports].map((t) => db.$count(t as typeof items)));
    const before = await count();
    const again = await orchid(backup("Aotik"), north);
    expect(again.parts.map((p) => p.added)).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await count()).toEqual(before);
    expect((await db.select({ n: clients.firstName }).from(clients).where(and(eq(clients.clientNumber, "ORC-1"), eq(clients.branchId, MAIN_BRANCH_ID))))[0].n).toBe("Pasien SBY");
  });

  it("does the same for a spreadsheet: it updates and exports only this clinic's", async () => {
    await db.transaction((tx) => runImport(tx as unknown as Executor, { header: ["Nomor", "Nama"], rows: [["ORC-1", "Diubah"]] },
      { kind: "clients", mapping: { clientNumber: 0, firstName: 1 }, dates: "dmy", rule: "update" } as never, { actorId: c.ownerId, branchId: north, account: account as never }));
    const rows = await db.select({ name: clients.firstName, at: clients.branchId }).from(clients).where(eq(clients.clientNumber, "ORC-1"));
    expect(rows.find((r) => r.at === MAIN_BRANCH_ID)!.name).toBe("Pasien SBY");
    for (const kind of ["clients", "services", "employees"] as const) {
      await signIn(north);
      const sheet = JSON.stringify((await takeExport(kind)).table);
      expect([kind, sheet.includes("SBY"), sheet.includes("Dewi")]).toEqual([kind, false, false]);
    }
  });
});

/* ------------------------------------------- numbers, settings, pay, pages */

/** The numbers a clinic has given out today, in order. */
const given = async (at: string) => (await db.select({ n: tickets.ticketNumber }).from(tickets).where(eq(tickets.branchId, at)).orderBy(asc(tickets.ticketNumber))).map((r) => r.n);
const after = (number: string) => `${number.slice(0, -4)}${String(Number(number.slice(-4)) + 1).padStart(4, "0")}`;
const open = async (clientId: string | null = null) => (await startTransaction(clientId)) as unknown as { id: string; ticketNumber: string };

describe("each clinic's own numbers", () => {
  it("counts tickets at each on its own, so both may have the same one", async () => {
    for (const at of [north, MAIN_BRANCH_ID, north, MAIN_BRANCH_ID]) {
      await signIn(at);
      const last = (await given(at)).at(-1)!;
      await open();
      expect((await given(at)).at(-1)).toBe(after(last));
    }
    // The one with fewer catches up, and passes numbers the other gave out long ago.
    const [a, b] = [await given(MAIN_BRANCH_ID), await given(north)];
    const [behind, ahead] = a.at(-1)! < b.at(-1)! ? [MAIN_BRANCH_ID, b] : [north, a];
    await signIn(behind);
    while ((await given(behind)).at(-1)! < ahead.at(-1)!) await open();
    expect((await given(behind)).at(-1)).toBe(ahead.at(-1));
  });

  it("does the same for pharmacy receipts", async () => {
    const receipts = async (at: string) => (await db.select({ n: sales.saleNumber }).from(sales).where(eq(sales.branchId, at)).orderBy(asc(sales.saleNumber))).map((r) => r.n);
    for (const [at, has] of [[MAIN_BRANCH_ID, mainHas], [north, northHas]] as const) {
      const last = (await receipts(at)).at(-1)!;
      await commitSale(ex(), { branchId: at, actorId: c.ownerId, lines: [{ itemId: has.items, qty: 1, unitPrice: 50_000 }], paymentMethod: "tunai" });
      expect((await receipts(at)).at(-1)).toBe(after(last));
    }
  });

  it("never gives one number twice at one clinic", async () => {
    const [one, other] = await db.select({ id: tickets.id, n: tickets.ticketNumber }).from(tickets).where(eq(tickets.branchId, north)).limit(2);
    const twice = db.update(tickets).set({ ticketNumber: one.n }).where(eq(tickets.id, other.id));
    expect(await twice.then(() => "", (e: { cause?: { constraint?: string } }) => e.cause?.constraint)).toBe("clinic_tickets_number_idx");
  });

  it("gives a visit that moves to the other clinic a number there, and remembers the old one", async () => {
    const [regular] = await db.select().from(clients).where(eq(clients.firstName, "Setia"));
    const visit = { clientId: regular.id, day: addDays(today(), 12), lines: [{ serviceId: mainHas.services, employeeId: c.rani, startMinute: 600, durationMinutes: 60 }], acceptWarnings: true };
    const [made] = (await bookAppointment(visit)) as unknown as Array<{ id: string; ticketNumber: string }>;
    const next = after((await given(north)).at(-1)!);
    await bookAppointment({ ...visit, ticketId: made.id, branchId: north });
    const now = await readTicket(made.id);
    expect([now.branchId, now.number]).toEqual([north, next]);
    expect(now.log.find((l) => l.detail?.formerNumber)?.detail?.formerNumber).toBe(made.ticketNumber);
  });

  it("moves nobody to a clinic that does not know them", async () => {
    const visit = { clientId: mainHas.clients, day: addDays(today(), 13), lines: [{ serviceId: mainHas.services, employeeId: c.rani, startMinute: 600, durationMinutes: 60 }], acceptWarnings: true };
    const [made] = (await bookAppointment(visit)) as unknown as Array<{ id: string }>;
    expect(await refused(bookAppointment({ ...visit, ticketId: made.id, branchId: north }))).toBe("client_not_found");
    expect((await readTicket(made.id)).branchId).toBe(MAIN_BRANCH_ID);
  });

  it("tells two tickets with one number apart in a report on all the clinics", async () => {
    const rows = async (clinic?: string) => (await openReport("open_tickets", (k) => (k === "clinic" ? clinic : undefined)))!.result.tables[0];
    const all = await rows("all");
    const number = all.columns.findIndex((x) => x.key === "ticket");
    const numbers = all.rows.map((r) => String(r[number]));
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers.some((n) => n.endsWith("· Utara")) && numbers.some((n) => n.endsWith("· Confid"))).toBe(true);
    expect(JSON.stringify((await rows()).rows)).not.toContain("·");
  });
});

describe("each clinic's own settings", () => {
  it("keeps what one changes from the other: hours, rules, taxes and pictures", async () => {
    const before = await readClinicSettings();
    await signIn(north);
    await writeClinicSettings({ ...(await readClinicSettings()), dayStart: 600, dayEnd: 840 } as unknown as Parameters<typeof writeClinicSettings>[0]);
    await writeClinicOption("loyalty", { enabled: true, servicePoints: 3, servicePer: 10_000, productPoints: 0, productPer: 10_000, referralPoints: 0 });
    await addImage({ kind: "logo", bytes: PNG });
    expect([(await readClinicSettings()).dayStart, (await readClinicOptions()).loyalty.servicePoints, (await listImages(["logo"])).length]).toEqual([600, 3, 1]);
    await signIn(MAIN_BRANCH_ID);
    expect(await readClinicSettings()).toEqual(before);
    expect([(await readClinicOptions()).loyalty.enabled, (await listImages(["logo"])).length]).toEqual([false, 0]);
    // Somebody of this clinic only; the owner may open both, and so either's.
    await signIn(MAIN_BRANCH_ID, c.dewi);
    expect(await refused(writeTax({ id: northHas.clinicTaxes, name: "Diganti", rateBps: 100 }))).toBe("tax_not_found");
  });

  it("has a website for each, and the other's stays unpublished until somebody publishes it", async () => {
    here.who = null;
    const shown = async (at: string) => JSON.stringify(await websitePage(at));
    await signIn(MAIN_BRANCH_ID);
    await writeClinicOption("website", { published: true, headline: "Halo dari utama" });
    here.who = null;
    expect(await shown(MAIN_BRANCH_ID)).toContain("Halo dari utama");
    expect(await shown(north)).toBe("null");
    await signIn(north);
    await writeClinicOption("website", { published: true, headline: "Halo dari utara" });
    here.who = null;
    expect(await shown(north)).toContain("Halo dari utara");
    expect(await shown(north)).toContain(northHas.services);
    expect(await shown(MAIN_BRANCH_ID)).not.toContain("utara");
    expect(await shown(MAIN_BRANCH_ID)).not.toContain(northHas.services);
  });
});

const day = addDays(today(), -1);
describe("each clinic's own payroll", () => {
  const none = { mode: "none" as const, bps: 0, tiers: [] };
  const pay = (userId: string, fixed: number) => writeEmployeePay({ userId, hourly: null, fixed, higherOf: false, profileId: null, service: none, product: none, packageSale: none, exceptions: [] });
  let mainRun: string;

  it("pays each clinic's people in its own run, over the same days", async () => {
    await pay(c.dewi, 1_000_000);
    await signIn(north);
    const [nila] = await db.select({ id: users.id }).from(users).where(eq(users.username, "nila"));
    await pay(nila.id, 700_000);
    await signIn(MAIN_BRANCH_ID, c.dewi);
    expect(await refused(pay(nila.id, 1))).toBe("employee_not_found");
    await signIn(MAIN_BRANCH_ID);
    mainRun = await createPayroll({ from: day, to: day, payDay: today() });
    await signIn(north);
    const northRun = await createPayroll({ from: day, to: day, payDay: today() });
    expect((await readPayroll(northRun))!.people.map((p) => [p.name, p.total])).toEqual([["Nila", 700_000]]);
    expect((await listPayrolls()).runs.map((r) => r.id)).toEqual([northRun]);
    expect(await refused(createPayroll({ from: day, to: day, payDay: today() }))).toBe("payroll_overlap");
    await signIn(MAIN_BRANCH_ID);
    expect((await readPayroll(mainRun))!.people.map((p) => p.name)).not.toContain("Nila");
  });

  it("lets nobody who may open one clinic only read or undo the other's", async () => {
    await signIn(north);
    const northRun = (await listPayrolls()).runs[0].id;
    await signIn(MAIN_BRANCH_ID, c.dewi);
    expect((await readPayroll(mainRun))!.latest).toBe(true);
    expect(await readPayroll(northRun)).toBeNull();
    expect(await refused(dropPayroll(northRun))).toBe("not_found");
  });
});

describe("turning it back", () => {
  it("shows everything to both again, loses nothing, and can be separated once more", async () => {
    const counts = () => Promise.all((Object.values(LISTED) as Listed[]).map((t) => db.$count(t as typeof items)));
    const before = await counts();
    await writeSeparation(false);
    await signIn(north);
    expect((await listClients({ query: "Klien A" })).rows.map((r) => r.id)).toContain(mainHas.clients);
    // One code now stands on two products: each can still be saved as it is, and the clinic's own is found first.
    const [own] = await db.select().from(items).where(and(eq(items.code, "SAMA-1"), eq(items.branchId, north)));
    await updateItem(own.id, product("Serum lain", { code: "SAMA-1" }));
    expect((await findItemByBarcode("8991234567890"))).toMatchObject({ item: { id: northHas.items } });
    expect((await writeSeparation(true)).both).toBeGreaterThanOrEqual(0);
    expect(await counts()).toEqual(before);
    await signIn(MAIN_BRANCH_ID);
    expect((await listClients({ query: "Klien B" })).rows.map((r) => r.id)).not.toContain(northHas.clients);
  });
  it("changes nothing when it is already so", async () => {
    expect(await db.transaction((tx) => separateClinics(tx as unknown as Executor, true, c.ownerId))).toEqual({ both: 0 });
  });
});

describe("one business for a while, and separate again", () => {
  it("counts on from the highest number of all, and uses the main clinic's settings", async () => {
    await writeSeparation(false);
    await signIn(north);
    const highest = [...(await given(MAIN_BRANCH_ID)), ...(await given(north))].sort().at(-1)!;
    await open();
    expect((await given(north)).at(-1)).toBe(after(highest));
    expect((await readClinicSettings()).dayStart).not.toBe(600);
    await signIn(MAIN_BRANCH_ID);
    await open();
    expect((await given(MAIN_BRANCH_ID)).at(-1)).toBe(after(after(highest)));
  });

  it("keeps a payroll that paid everybody readable at both, and lets neither change it", async () => {
    for (const run of (await listPayrolls()).runs) await dropPayroll(run.id).catch(() => undefined);
    await db.update(payrolls).set({ voidedAt: new Date(), voidedBy: c.ownerId }).where(isNull(payrolls.voidedAt));
    const everybody = await createPayroll({ from: day, to: day, payDay: today() });
    expect((await readPayroll(everybody))!.people.map((p) => p.name)).toEqual(expect.arrayContaining(["Dewi", "Nila"]));
    await writeSeparation(true);
    for (const [at, own, other] of [[MAIN_BRANCH_ID, "Dewi", "Nila"], [north, "Nila", "Dewi"]] as const) {
      await signIn(at);
      const run = (await readPayroll(everybody))!;
      const names = run.people.map((p) => p.name);
      expect([at, run.together, run.latest, names.includes(own), names.includes(other)]).toEqual([at, true, false, true, false]);
      expect(await refused(dropPayroll(everybody))).toBe("payroll_shared");
      // Nobody is paid twice for a day the shared run already paid.
      expect(await refused(createPayroll({ from: day, to: day, payDay: today() }))).toBe("payroll_overlap");
    }
  });

  it("finds each clinic's settings as it left them", async () => {
    await signIn(north);
    expect([(await readClinicSettings()).dayStart, (await readClinicOptions()).loyalty.servicePoints]).toEqual([600, 3]);
  });
});
