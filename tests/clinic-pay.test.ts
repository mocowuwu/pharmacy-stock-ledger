import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { accessLevelUsers, attendanceClinics, attendanceDevices, attendanceOvertime, attendanceSessions, users, clinicEmployees, payrollLines, settings, ticketLines, ticketTips, timeEntries, userPermissions } from "@/db/schema";
import { assignLevel, leaveLevelIfDifferent, saveAccessLevel } from "@/lib/clinic/access";
import { saveService } from "@/lib/clinic/catalogue";
import { closeTicket, openTransaction, saveCheckoutLines, type ExtraLine } from "@/lib/clinic/checkout";
import type { CommissionRule } from "@/lib/clinic/enums";
import { ClinicError } from "@/lib/clinic/errors";
import { saveOptions } from "@/lib/clinic/options";
import { commissionOn, payLines, wageFor, type PayLine } from "@/lib/clinic/pay";
import { calculatePay, cleanRule, recalculatePayroll, runPayroll, saveEmployeePay, voidPayroll } from "@/lib/clinic/payroll";
import { refundLine } from "@/lib/clinic/refunds";
import { clockIn, clockOut, saveTimeEntry } from "@/lib/clinic/timeclock";
import { addDays, today } from "@/lib/format/date";
import type { Executor } from "@/lib/stock/ledger";

const none: CommissionRule = { mode: "none", bps: 0, tiers: [] };
const fixed = (bps: number): CommissionRule => ({ mode: "fixed", bps, tiers: [] });
const tiers = [{ from: 0, bps: 1000 }, { from: 1_000_000, bps: 2000 }];
const line = (over: Partial<PayLine> = {}): PayLine => ({ day: "2026-01-01", ticket: "K1", name: "x", kind: "service", base: 100_000, units: 1, ...over });
const rules = (service: CommissionRule, product = none, packageSale = none) => ({ service, product, packageSale });

describe("wages", () => {
  it("pays overtime past the threshold, by the better rule", () => {
    const days = [0, 1, 2, 3, 4].map((day) => ({ day, minutes: 600 }));
    expect(wageFor(days, 20_000, [])).toEqual({ regularMinutes: 3000, overtimeMinutes: 0, wage: 1_000_000 });
    const perDay = { per: "day" as const, hours: 8, percent: 150 };
    const perWeek = { per: "week" as const, hours: 48, percent: 200 };
    expect(wageFor(days, 20_000, [perDay])).toEqual({ regularMinutes: 2400, overtimeMinutes: 600, wage: 800_000 + 300_000 });
    expect(wageFor(days, 20_000, [perDay, perWeek]).wage).toBe(1_100_000);
    expect(wageFor(days, null, [perDay])).toEqual({ regularMinutes: 2400, overtimeMinutes: 600, wage: 0 });
  });
});

describe("commission", () => {
  it("lets the bracket set one rate, or pays each slice at its own", () => {
    expect(commissionOn({ mode: "sliding", bps: 0, tiers }, 1_500_000)).toBe(300_000);
    expect(commissionOn({ mode: "stepped", bps: 0, tiers }, 1_500_000)).toBe(200_000);
    expect(commissionOn({ mode: "sliding", bps: 0, tiers }, 999_999)).toBe(100_000);
  });
  it("adds up line by line, and takes a refund back at the same rate", () => {
    const paid = payLines([line({ base: 333_333 }), line({ base: 333_333 }), line({ base: 333_335 })], rules({ mode: "sliding", bps: 0, tiers }));
    expect(paid.reduce((s, p) => s + p.commission, 0)).toBe(commissionOn({ mode: "sliding", bps: 0, tiers }, 1_000_001));
    const back = payLines([line({ base: 200_000 }), line({ base: -50_000, units: -1 })], rules(fixed(4000)));
    expect(back.map((p) => p.commission)).toEqual([80_000, -20_000]);
    expect(payLines([line({ base: -50_000, units: -1, bonus: 5_000 })], rules(fixed(4000)))[0]).toMatchObject({ commission: -20_000, bonus: -5_000 });
  });
  it("takes supplies off before or after, then adds the bonus", () => {
    // ((100.000 - 20.000) x 40%) + 5.000, and (100.000 x 40%) - 20.000 + 5.000
    expect(payLines([line({ backbar: 20_000, bonus: 5_000 })], rules(fixed(4000)))[0]).toMatchObject({ commission: 32_000, bonus: 5_000 });
    expect(payLines([line({ backbar: 20_000, backbarAfter: true, bonus: 5_000 })], rules(fixed(4000)))[0]).toMatchObject({ commission: 20_000, bonus: 5_000 });
    expect(payLines([line({ backbar: 90_000, backbarAfter: true })], rules(fixed(4000)))[0].commission).toBe(0);
  });
  it("pays an exception by itself, outside the scale", () => {
    const paid = payLines([
      line({ base: 900_000 }), line({ base: 900_000, exception: { percent: true, value: 500 } }), line({ base: 0, units: 2, flat: 15_000 }),
    ], rules({ mode: "sliding", bps: 0, tiers }));
    expect(paid.map((p) => p.commission)).toEqual([90_000, 45_000, 30_000]);
  });
  it("refuses a scale with a hole at the bottom", () => {
    expect(() => cleanRule({ mode: "sliding", bps: 0, tiers: [{ from: 5, bps: 100 }] })).toThrow(ClinicError);
  });
});

describe("a payroll", () => {
  let db: TestDb;
  let close: () => Promise<void>;
  let c: Awaited<ReturnType<typeof seedClinic>>;
  const ex = () => db as unknown as Executor;
  const inTx = <T>(run: (tx: Executor) => Promise<T>) => db.transaction((tx) => run(tx as unknown as Executor));
  const day = today();
  const period = { from: day, to: day, payDay: day };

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
  const sell = (extras: ExtraLine[], total: number, clientId: string | null = null, tip = 0) =>
    inTx(async (tx) => {
      const t = await openTransaction(tx, { branchId: MAIN_BRANCH_ID, clientId }, c.ownerId);
      await saveCheckoutLines(tx, { ticketId: t.id, services: [], extras }, { id: c.ownerId, mayPrice: true });
      await closeTicket(tx, {
        ticketId: t.id, payments: total + tip > 0 ? [{ tender: "tunai", amount: total + tip }] : [],
        tips: tip ? [{ employeeId: c.dewi, amount: tip, kind: "withheld" }] : [],
      }, { id: c.ownerId });
      return t.id;
    });
  const pay = (over: object = {}) =>
    inTx((tx) => saveEmployeePay(tx, {
      userId: c.dewi, hourly: null, fixed: 0, higherOf: false, profileId: null, attendanceUserId: null, service: fixed(4000), product: fixed(1000), packageSale: fixed(500), exceptions: [], ...over,
    }, c.ownerId));
  const dewi = async () => (await calculatePay(ex(), day, day)).find((p) => p.userId === c.dewi);

  it("pays a linked person for attendance, with only approved overtime", async () => {
    const [attendee] = await db.insert(users).values({ username: "dewi.hp", fullName: "Dewi (HP)", passwordHash: "x", kind: "attendee" }).returning();
    const [clinic] = await db.insert(attendanceClinics)
      .values({ name: "Absensi", latitude: -8.65, longitude: 115.21, timezone: "Asia/Makassar", createdBy: c.ownerId }).returning();
    const [device] = await db.insert(attendanceDevices)
      .values({ installId: crypto.randomUUID(), userId: attendee.id, name: "HP", code: "CD-TEST", tokenHash: "t" }).returning();
    // An 8-hour shift, stayed two hours past it.
    const at = (hour: number) => new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+08:00`);
    const [session] = await db.insert(attendanceSessions).values({
      userId: attendee.id, clinicId: clinic.id, deviceId: device.id, workDate: day, plannedStart: at(9), plannedEnd: at(17),
      graceMinutes: 10, lateMinutes: 0, checkInClientId: crypto.randomUUID(), checkInAt: at(9), checkInLat: -8.65, checkInLng: 115.21,
      checkInAccuracyM: 10, checkInDistanceM: 0, lastContactAt: at(19), lastInsideAt: at(19),
      checkOutClientId: crypto.randomUUID(), checkOutAt: at(19), checkOutLat: -8.65, checkOutLng: 115.21,
      checkOutAccuracyM: 10, checkOutDistanceM: 0, checkOutInside: true,
    }).returning();
    const [claim] = await db.insert(attendanceOvertime)
      .values({ sessionId: session.id, userId: attendee.id, workDate: day, kind: "late", reason: "Ramai", startsAt: at(17), endsAt: at(19) }).returning();

    await pay({ hourly: 20_000, attendanceUserId: attendee.id });
    await inTx((tx) => saveOptions(tx, "payroll", { overtime: [{ per: "day", hours: 8, percent: 150 }] }, c.ownerId));
    expect(await dewi()).toMatchObject({ regularMinutes: 480, overtimeMinutes: 0, wage: 160_000 });
    await db.update(attendanceOvertime).set({ status: "approved", decidedAt: new Date(), decidedBy: c.ownerId }).where(eq(attendanceOvertime.id, claim.id));
    expect(await dewi()).toMatchObject({ regularMinutes: 480, overtimeMinutes: 120, wage: 220_000 });

    // One account, one person paid for it.
    expect(await refusal(inTx((tx) => saveEmployeePay(tx, {
      userId: c.ownerId, hourly: null, fixed: 0, higherOf: false, profileId: null, attendanceUserId: attendee.id,
      service: fixed(0), product: fixed(0), packageSale: fixed(0), exceptions: [],
    }, c.ownerId)))).toMatch(/attendance_taken|employee_not_found/);
    await pay();
    await inTx((tx) => saveOptions(tx, "payroll", {}, c.ownerId));
  });

  it("pays for the work, the sale and the tip, and never twice", async () => {
    await pay();
    const service = await c.service({ price: 200_000 });
    const itemId = await c.item("Serum", 100_000);
    await c.stock(itemId, 10);
    const id = await sell([
      { kind: "service", serviceId: service.id, employeeId: c.dewi, qty: 1, discount: 50_000 },
      { kind: "product", itemId, employeeId: c.dewi, qty: 1 },
    ], 250_000, null, 20_000);
    expect(await dewi()).toMatchObject({ serviceSales: 150_000, productSales: 100_000, commission: 70_000, tips: 20_000, total: 90_000 });
    await inTx((tx) => saveOptions(tx, "payroll", { originalPrice: true }, c.ownerId));
    expect((await dewi())!.commission).toBe(90_000);
    await inTx((tx) => saveOptions(tx, "payroll", { productOn: "profit" }, c.ownerId));
    expect((await dewi())!.productSales).toBeLessThan(100_000);
    await inTx((tx) => saveOptions(tx, "payroll", {}, c.ownerId));

    const run = await inTx((tx) => runPayroll(tx, period, c.ownerId));
    expect(run.total).toBe(90_000);
    const [tip] = await db.select().from(ticketTips).where(eq(ticketTips.ticketId, id));
    expect(tip).toMatchObject({ payrollId: run.id });
    expect(await refusal(inTx((tx) => runPayroll(tx, period, c.ownerId)))).toBe("payroll_overlap");

    const again = await inTx((tx) => recalculatePayroll(tx, run.id, c.ownerId));
    expect(again.total).toBe(90_000);
    // The first one is still there to read.
    expect(await db.select().from(payrollLines).where(eq(payrollLines.payrollId, run.id))).toHaveLength(1);
    await inTx((tx) => voidPayroll(tx, again.id, c.ownerId));
    expect((await db.select().from(ticketTips).where(eq(ticketTips.ticketId, id)))[0]).toMatchObject({ payrollId: null, settledAt: null });
  });

  it("takes a refund back from whoever earned it", async () => {
    const service = await c.service({ price: 100_000 });
    const before = (await dewi())!.commission;
    const id = await sell([{ kind: "service", serviceId: service.id, employeeId: c.dewi, qty: 1 }], 100_000);
    const [row] = await db.select().from(ticketLines).where(eq(ticketLines.ticketId, id));
    await inTx((tx) => refundLine(tx, { ticketId: id, lineId: row.id, qty: 1, amount: 25_000, tender: "tunai", reason: "Kurang puas" }, { id: c.ownerId }));
    expect((await dewi())!.commission).toBe(before + 30_000);
  });

  it("pays a package visit by its share of the package, and the seller for the sale", async () => {
    const service = await c.service({ price: 100_000 });
    const { id: clientId } = await c.client("Paket");
    const { id: packageId } = await c.pack(service.id, 5, 400_000);
    const before = (await dewi())!.commission;
    await sell([
      { kind: "package", packageId, employeeId: c.dewi, qty: 1 },
      { kind: "service", serviceId: service.id, employeeId: c.dewi, qty: 1, usesPackageId: packageId },
    ], 400_000, clientId);
    // 5% of the 400.000 sale, and 40% of one visit's 80.000.
    expect((await dewi())!.commission).toBe(before + 20_000 + 32_000);
  });

  it("uses a service's own rate and a person's own supplies", async () => {
    const before = (await dewi())!;
    const input = { code: "KHS", name: "Khusus", categoryId: (await c.service({})).categoryId, price: 100_000, durationMinutes: 30, taxable: false, depositMode: "none" as const, depositValue: 0, onlineBookable: false, employeeIds: [], resourceIds: [], consumables: [], bonus: 3_000, backbar: 10_000 };
    const service = await inTx((tx) => saveService(tx, { ...input, commission: { percent: true, value: 5000 }, terms: [{ userId: c.dewi, price: 120_000, durationMinutes: 45, backbar: 20_000 }] }, c.ownerId));
    await sell([{ kind: "service", serviceId: service.id, employeeId: c.dewi, qty: 1 }], 120_000);
    const after = (await dewi())!;
    expect(after.commission - before.commission).toBe(50_000);
    expect(after.bonus - before.bonus).toBe(3_000);
  });

  it("pays the wage or the commission, whichever is higher", async () => {
    const commission = (await dewi())!;
    const start = new Date(Date.now() - 2 * 3_600_000);
    await inTx((tx) => saveTimeEntry(tx, { userId: c.dewi, inAt: start, outAt: new Date(start.getTime() + 3_600_000) }, c.ownerId));
    const worked = (await dewi())!;
    if (worked.regularMinutes === 0) return; // Two hours ago was yesterday.
    await pay({ hourly: 10_000, higherOf: true });
    expect(await dewi()).toMatchObject({ wage: 0, commission: commission.commission });
    await pay({ hourly: 90_000_000, higherOf: true });
    expect(await dewi()).toMatchObject({ wage: 90_000_000, commission: 0, bonus: 0 });
    await pay();
  });

  it("leaves out somebody who works for themself", async () => {
    await db.update(clinicEmployees).set({ contractor: true }).where(eq(clinicEmployees.userId, c.dewi));
    expect(await dewi()).toBeUndefined();
    await db.update(clinicEmployees).set({ contractor: false }).where(eq(clinicEmployees.userId, c.dewi));
    expect(await refusal(inTx((tx) => runPayroll(tx, { ...period, to: addDays(day, 1) }, c.ownerId)))).toBe("invalid_date");
  });

  it("keeps one open stretch each, and what a correction replaced", async () => {
    await inTx((tx) => clockIn(tx, c.rani));
    expect(await refusal(inTx((tx) => clockIn(tx, c.rani)))).toBe("clock_already_in");
    const done = await inTx((tx) => clockOut(tx, c.rani, "Pulang"));
    expect(await refusal(inTx((tx) => clockOut(tx, c.rani)))).toBe("clock_not_in");
    const inAt = new Date(done.inAt.getTime() - 60 * 60_000);
    const fixedEntry = await inTx((tx) => saveTimeEntry(tx, { id: done.id, userId: c.rani, inAt, outAt: done.outAt }, c.ownerId));
    expect(fixedEntry.replacesId).toBe(done.id);
    expect((await db.select().from(timeEntries).where(eq(timeEntries.id, done.id)))[0]).toMatchObject({ comment: "Pulang", voidedBy: c.ownerId });
    expect(await refusal(inTx((tx) => saveTimeEntry(tx, { userId: c.rani, inAt: new Date(inAt.getTime() + 60_000), outAt: done.outAt }, c.ownerId)))).toBe("clock_overlap");
  });

  it("gives a level to several people and changes them together", async () => {
    const held = async (id: string) => (await db.select().from(userPermissions).where(eq(userPermissions.userId, id))).map((p) => p.permission).sort();
    const level = await inTx((tx) => saveAccessLevel(tx, { name: "Meja depan", permissions: ["clinic.view", "clinic.book", "bukan.izin"] }, c.ownerId));
    await inTx((tx) => assignLevel(tx, { userId: c.dewi, levelId: level.id }, c.ownerId));
    expect(await held(c.dewi)).toEqual(["clinic.book", "clinic.view"]);
    await inTx((tx) => saveAccessLevel(tx, { id: level.id, name: "Meja depan", permissions: ["clinic.view"] }, c.ownerId));
    expect(await held(c.dewi)).toEqual(["clinic.view"]);
    expect(await refusal(inTx((tx) => assignLevel(tx, { userId: c.ownerId, levelId: level.id }, c.ownerId)))).toBe("level_owner");
    await inTx((tx) => leaveLevelIfDifferent(tx, c.dewi, ["clinic.view", "clinic.book"]));
    expect(await db.select().from(accessLevelUsers)).toHaveLength(0);
  });
});
