import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { saveDiscountLevel, switchDiscountLevel } from "@/lib/clinic/discount-levels";
import {
  categories, clinicSettings, giftCards, items, services, loyaltyEntries, membershipPeriods, memberships, sales, settings, taxRates, ticketDiscounts,
  ticketLines, tickets,
} from "@/db/schema";
import {
  applyDiscounts, pointsFor, promotionRefusal, spread, type DiscountLine, type PromotionRules, type PromotionTerms,
} from "@/lib/clinic/discounts";
import { lineShares, ticketTotals } from "@/lib/clinic/totals";
import { addMonths, endMembership, membershipState, membershipVisits, pauseMembership, resumeMembership, runningMembership, savePlan } from "@/lib/clinic/memberships";
import { moveAppointment, saveAppointment } from "@/lib/clinic/book";
import {
  closeTicket, correctSessions, giftCardBalance, openTransaction, promoteTickets, readTotals, redeemable, saveCheckoutLines, voidTicket, type ExtraLine,
  type PaymentInput,
} from "@/lib/clinic/checkout";
import { createClient, mergeClients, updateClient } from "@/lib/clinic/clients";
import { savePackage } from "@/lib/clinic/catalogue";
import { savePromotion, setPromotionActive, type PromotionInput, type TicketDiscountInput } from "@/lib/clinic/promotions";
import { pointsBalance, saveReward } from "@/lib/clinic/loyalty";
import { readOptions, saveOptions } from "@/lib/clinic/options";
import { ClinicError } from "@/lib/clinic/errors";
import { addDays, today } from "@/lib/format/date";
import type { Executor } from "@/lib/stock/ledger";

/* -------------------------------------------------------------- pure rules */

const line = (key: string, over: Partial<DiscountLine> = {}): DiscountLine => ({
  key, kind: "service", qty: 1, unitPrice: 100_000, manualDiscount: 0, taxable: true, serviceId: key, ...over,
});
const promo = (over: Partial<PromotionTerms> = {}): PromotionTerms => ({
  id: "p", name: "Promo", percent: true, value: 1_000, scope: "all", afterTax: false, serviceIds: [], itemIds: [], packageIds: [], ...over,
});

describe("discount arithmetic", () => {
  it("shares an amount out exactly, whatever the sizes", () => {
    expect(spread(100, [500, 500, 500])).toEqual([34, 33, 33]);
    expect(spread(10, [0, 5, 5])).toEqual([0, 5, 5]);
    expect(spread(999, [100])).toEqual([100]);
    const big = [900_000_000, 700_000_001, 1];
    expect(spread(123_456_789, big).reduce((a, b) => a + b)).toBe(123_456_789);
  });

  it("gives a client the better of their own and their membership's, not both", () => {
    const standing = {
      client: { name: null, serviceBps: 1_000, productBps: 3_000 },
      membership: { name: "Gold", serviceBps: 2_000, productBps: 500 },
    };
    const result = applyDiscounts([line("a"), line("b", { kind: "product", itemId: "b" })], standing);
    expect([result.byLine.get("a"), result.byLine.get("b")]).toEqual([20_000, 30_000]);
    expect(result.parts.map((p) => p.kind)).toEqual(["membership", "client"]);
    expect(applyDiscounts([line("a")], { ...standing, skipStanding: true }).byLine.get("a")).toBe(0);
  });

  it("takes each discount from what the one before left, and never below zero", () => {
    const result = applyDiscounts([line("a", { manualDiscount: 10_000 })], {
      client: { name: null, serviceBps: 1_000, productBps: 0 },
      promotions: [promo({ value: 5_000 }), promo({ id: "q", percent: false, value: 20_000 })],
      ticketBps: 1_000,
      rewards: [{ id: "r", name: "", kind: "discount", points: 1, amount: 900_000, serviceId: null, itemId: null }],
    });
    // 100.000 -10.000 = 90.000; -10% = 81.000; -50% = 40.500; -20.000 = 20.500;
    // -10% = 18.450; then the reward takes all of it and no more.
    expect(result.parts.map((p) => p.amount)).toEqual([9_000, 40_500, 20_000, 2_050, 18_450]);
    expect(result.byLine.get("a")).toBe(100_000);
  });

  it("never discounts money or memberships", () => {
    const lines = [line("g", { kind: "gift_card" }), line("c", { kind: "credit" }), line("m", { kind: "membership" })];
    const result = applyDiscounts(lines, { promotions: [promo()], ticketAmount: 50_000 });
    expect(result.parts).toEqual([]);
  });

  it("covers what a promotion names, and packages only when it means them", () => {
    const lines = [line("s"), line("s2"), line("k", { kind: "package", serviceId: null, packageId: "k" })];
    const hit = (p: PromotionTerms) => applyDiscounts(lines, { promotions: [p] }).parts.map((x) => x.key);
    expect(hit(promo())).toEqual(["s", "s2", "k"]);
    expect(hit(promo({ scope: "services" }))).toEqual(["s", "s2"]);
    expect(hit(promo({ serviceIds: ["s2"] }))).toEqual(["s2"]);
    expect(hit(promo({ packageIds: ["k"] }))).toEqual(["k"]);
  });

  it("takes an after-tax amount off what the client pays", () => {
    const tax = { mode: "exclusive" as const, rateBps: 1_100 };
    const l = line("a");
    const off = applyDiscounts([l], { promotions: [promo({ percent: false, value: 11_100, afterTax: true })], tax }).byLine.get("a")!;
    expect(off).toBe(10_000);
    const total = (discount: number) => ticketTotals([{ ...l, discount }], tax).total;
    expect(total(0) - total(off)).toBe(11_100);
  });

  it("frees one unit for a free-service reward, or says there is none", () => {
    const reward = { id: "r", name: "", kind: "service" as const, points: 1, amount: null, serviceId: "a", itemId: null };
    expect(applyDiscounts([line("a", { qty: 3 })], { rewards: [reward] }).byLine.get("a")).toBe(100_000);
    expect(applyDiscounts([line("b")], { rewards: [reward] }).unusedRewards).toEqual(["r"]);
  });

  it("says why a promotion may not go on", () => {
    const rules: PromotionRules = {
      ...promo(), active: true, combinable: true, startsOn: "2026-01-10", endsOn: "2026-01-20", fromMinute: 540, toMinute: 720,
      categories: ["VIP"], employeeIds: ["me"],
    };
    const ticket = { at: { day: "2026-01-15", minute: 600 }, clientCategory: "VIP", actorId: "me", lines: [line("a")] };
    expect(promotionRefusal(rules, ticket)).toBeNull();
    expect(promotionRefusal(rules, { ...ticket, at: { day: "2026-01-21", minute: 600 } })).toBe("promotion_dates");
    expect(promotionRefusal(rules, { ...ticket, at: { day: "2026-01-15", minute: 720 } })).toBe("promotion_hours");
    expect(promotionRefusal(rules, { ...ticket, clientCategory: null })).toBe("promotion_category");
    expect(promotionRefusal(rules, { ...ticket, actorId: "you" })).toBe("promotion_employee");
    expect(promotionRefusal(rules, { ...ticket, lines: [] })).toBe("promotion_nothing");
    expect(promotionRefusal({ ...rules, active: false }, ticket)).toBe("promotion_off");
  });

  it("earns points in whole steps only", () => {
    const rules = { enabled: true, servicePer: 100_000, servicePoints: 2, productPer: 50_000, productPoints: 1 };
    expect(pointsFor(rules, { services: 250_000, products: 99_999 })).toBe(5);
    expect(pointsFor({ ...rules, enabled: false }, { services: 250_000, products: 0 })).toBe(0);
    expect(pointsFor({ ...rules, servicePer: 0 }, { services: 250_000, products: 0 })).toBe(0);
  });
});

describe("the clinic's own taxes", () => {
  const levy = { id: "t", name: "PB1", rateBps: 1_000 };
  const lines = [
    { id: "a", kind: "service" as const, qty: 1, unitPrice: 100_000, discount: 0, taxable: true, extraTaxes: [levy] },
    { id: "b", kind: "service" as const, qty: 1, unitPrice: 33_333, discount: 0, taxable: true },
    { id: "c", kind: "product" as const, qty: 2, unitPrice: 10_000, discount: 0, taxable: true },
  ];

  it("come on top of the price and never on PPN", () => {
    const t = ticketTotals(lines, { mode: "exclusive", rateBps: 1_100 });
    expect(t.extraTaxes).toEqual([{ ...levy, amount: 10_000 }]);
    expect(t.total).toBe(153_333 + t.tax + 10_000);
  });

  it("share a closed ticket out by line, adding up to what was paid", () => {
    for (const mode of ["exclusive", "inclusive"] as const) {
      const t = ticketTotals(lines, { mode, rateBps: 1_100 });
      const shares = [...lineShares(lines, {
        servicesTax: t.servicesTax, productsTax: t.tax - t.servicesTax, taxMode: mode, extraTaxes: t.extraTaxes,
      }).values()];
      expect(shares.reduce((sum, s) => sum + s.gross, 0)).toBe(t.total);
      expect(shares.reduce((sum, s) => sum + s.tax, 0)).toBe(t.tax);
      expect(shares.every((s) => s.gross === s.net + s.tax + s.extraTax)).toBe(true);
    }
  });
});

describe("membership states", () => {
  const m = { endedOn: null, pausedOn: null, resumesOn: null, endsAtPeriod: false, paidUntil: "2026-02-10" };
  it("follow from the dates", () => {
    expect(membershipState(m, "2026-01-15")).toBe("active");
    expect(membershipState(m, "2026-02-05")).toBe("expiring");
    expect(membershipState(m, "2026-02-10")).toBe("expiring");
    expect(membershipState(m, "2026-02-11")).toBe("overdue");
    expect(membershipState({ ...m, endsAtPeriod: true }, "2026-02-10")).toBe("ending");
    expect(membershipState({ ...m, endsAtPeriod: true }, "2026-02-11")).toBe("ended");
    expect(membershipState({ ...m, pausedOn: "2026-01-20" }, "2026-06-01")).toBe("paused");
    expect(membershipState({ ...m, pausedOn: "2026-01-20", resumesOn: "2026-01-25" }, "2026-01-25")).toBe("active");
    expect(membershipState({ ...m, endedOn: "2026-01-20" }, "2026-01-20")).toBe("ended");
  });
  it("count months to the same day, or the month's last", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-01-31", 3)).toBe("2026-04-30");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
  });
});

describe("clinic options", () => {
  it("fall back a section at a time", () => {
    const options = readOptions({ loyalty: { enabled: true, servicePer: -5 }, giftCards: { allowResell: true }, junk: 1 });
    expect(options.loyalty.enabled).toBe(false);
    expect(options.giftCards).toMatchObject({ allowResell: true, requireExpiry: false });
    expect(readOptions(null).payments.types.length).toBeGreaterThan(3);
  });
});

/* ------------------------------------------------------------ on a ticket */

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
const ex = () => db as unknown as Executor;
const inTx = <T>(run: (tx: Executor) => Promise<T>) => db.transaction((tx) => run(tx as unknown as Executor));
const actor = () => ({ id: c.ownerId, mayPrice: true });
const none: TicketDiscountInput = { promotionIds: [], rewardIds: [], skipStanding: false, ticketBps: 0, ticketAmount: 0 };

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
async function desk(clientId: string | null, extras: ExtraLine[], discounts?: Partial<TicketDiscountInput>, who = actor()) {
  return inTx(async (tx) => {
    const ticket = await openTransaction(tx, { branchId: MAIN_BRANCH_ID, clientId }, c.ownerId);
    const totals = await saveCheckoutLines(tx, {
      ticketId: ticket.id, services: [], extras, discounts: discounts ? { ...none, ...discounts } : undefined,
    }, who);
    return { id: ticket.id, ...totals };
  });
}
const pay = (ticketId: string, amount: number, more: Partial<PaymentInput> = {}) =>
  inTx((tx) => closeTicket(tx, { ticketId, payments: amount ? [{ tender: "tunai", amount, ...more }] : [] }, actor()));
const undo = (ticketId: string) => inTx((tx) => voidTicket(tx, { ticketId, reason: "Salah", refund: "original" }, c.ownerId));
const newPromo = (over: Partial<PromotionInput> = {}) =>
  inTx((tx) => savePromotion(tx, {
    name: "Promo", percent: true, value: 1_000, scope: "all", afterTax: false, serviceIds: [], itemIds: [], packageIds: [],
    employeeIds: [], categories: [], combinable: true, ...over,
  }, c.ownerId));
const withDiscount = (first: string, bps: number) =>
  inTx((tx) => createClient(tx, { firstName: first, serviceDiscountBps: bps, productDiscountBps: bps }, { actorId: c.ownerId }));

describe("a client's own discount", () => {
  it("comes off by itself, products through the pharmacy's sale", async () => {
    const service = await c.service({ price: 200_000 });
    const itemId = await c.item("Toner", 50_000);
    await c.stock(itemId, 5);
    const client = await withDiscount("Ayu", 1_000);
    const t = await desk(client.id, [did(service.id), { kind: "product", itemId, qty: 1 }]);
    expect([t.discount, t.total]).toEqual([25_000, 225_000]);
    await pay(t.id, 225_000);
    const [ticket] = await db.select().from(tickets).where(eq(tickets.id, t.id));
    const [sale] = await db.select().from(sales).where(eq(sales.id, ticket.saleId!));
    expect(sale).toMatchObject({ total: 45_000, discount: 5_000 });
    expect((await db.select().from(ticketDiscounts).where(eq(ticketDiscounts.ticketId, t.id))).map((d) => d.kind)).toEqual(["client", "client"]);
  });

  it("applies to a booking, survives a move, and follows a change to the profile", async () => {
    const service = await c.service({ price: 100_000 });
    const client = await withDiscount("Bela", 2_000);
    const day = addDays(today(), 9);
    const [visit] = await inTx((tx) => saveAppointment(tx, {
      branchId: MAIN_BRANCH_ID,
      clientId: client.id, day, lines: [{ serviceId: service.id, employeeId: c.dewi, startMinute: 600, durationMinutes: 60 }],
    }, { id: c.ownerId }));
    expect((await readTotals(ex(), visit.id)).total).toBe(80_000);
    const [first] = await db.select().from(ticketLines).where(eq(ticketLines.ticketId, visit.id));
    await inTx((tx) => saveCheckoutLines(tx, {
      ticketId: visit.id, extras: [], services: [{ lineId: first.id, qty: 1, employeeId: c.dewi, discount: 10_000 }],
    }, actor()));
    expect((await readTotals(ex(), visit.id)).total).toBe(72_000);
    await inTx((tx) => moveAppointment(tx, { ticketId: visit.id, day, startMinute: 700 }, { id: c.ownerId }));
    expect((await readTotals(ex(), visit.id)).total).toBe(72_000);
    await inTx((tx) => updateClient(tx, client.id, { firstName: "Bela", serviceDiscountBps: 0, productDiscountBps: 0 }, c.ownerId));
    expect((await readTotals(ex(), visit.id)).total).toBe(90_000);
  });
});

describe("a client's category rates at the desk", () => {
  it("reach the services and products filed in the category", async () => {
    const service = await c.service({ price: 200_000 });
    const itemId = await c.item("Krim", 100_000);
    await c.stock(itemId, 5);
    const [group] = await db.insert(categories).values({ name: "Kulit" }).returning();
    await db.update(items).set({ categoryId: group.id }).where(eq(items.id, itemId));
    const [{ categoryId }] = await db.select({ categoryId: services.categoryId }).from(services).where(eq(services.id, service.id));
    const client = await withDiscount("Citra", 1_000);
    await inTx((tx) => updateClient(tx, client.id, {
      firstName: "Citra",
      categoryDiscounts: [{ kind: "service", categoryId, bps: 2_500 }, { kind: "product", categoryId: group.id, bps: 0 }],
    }, c.ownerId));
    const t = await desk(client.id, [did(service.id), { kind: "product", itemId, qty: 1 }]);
    expect([t.discount, t.total]).toEqual([50_000, 250_000]);
  });
});

describe("promotions on a ticket", () => {
  it("are refused, kept and frozen as the rules say", async () => {
    const service = await c.service({ price: 100_000 });
    const vip = await newPromo({ categories: ["VIP"] });
    const solo = await newPromo({ name: "Solo", combinable: false, percent: false, value: 30_000 });
    expect(await refusal(desk(null, [did(service.id)], { promotionIds: [vip.id] }))).toBe("promotion_category");
    expect(await refusal(desk(null, [did(service.id)], { promotionIds: [solo.id, vip.id] }))).toBe("promotion_alone");
    const t = await desk(null, [did(service.id)], { promotionIds: [solo.id] });
    expect(t.total).toBe(70_000);
    expect(await refusal(inTx((tx) => savePromotion(tx, { ...solo, id: solo.id, value: 1 }, c.ownerId)))).toBe("promotion_used");
    // Switched off, it stays on the ticket that has it and goes on no other.
    await inTx((tx) => setPromotionActive(tx, solo.id, false));
    const again = await inTx((tx) => saveCheckoutLines(tx, {
      ticketId: t.id, services: [], extras: [did(service.id)], discounts: { ...none, promotionIds: [solo.id] },
    }, actor()));
    expect(again.total).toBe(70_000);
    expect(await refusal(desk(null, [did(service.id)], { promotionIds: [solo.id] }))).toBe("promotion_off");
  });

  it("need no pricing right, while a discount on the whole ticket does", async () => {
    const service = await c.service({ price: 100_000 });
    const p = await newPromo();
    const clerk = { id: c.dewi, mayPrice: false };
    expect((await desk(null, [did(service.id)], { promotionIds: [p.id] }, clerk)).total).toBe(90_000);
    expect(await refusal(desk(null, [did(service.id)], { ticketBps: 500 }, clerk))).toBe("price_not_allowed");
    expect((await desk(null, [did(service.id)], { ticketAmount: 1_000 })).total).toBe(99_000);
  });

  it("go on every ticket of a group that fits, and say when not everybody got it", async () => {
    const [facial, peel] = [await c.service({ price: 100_000 }), await c.service({ price: 200_000 })];
    const p = await newPromo({ name: "Facial", scope: "services", serviceIds: [facial.id] });
    const [a, b, other] = [await desk(null, [did(facial.id)]), await desk(null, [did(facial.id)]), await desk(null, [did(peel.id)])];
    const promote = (ticketIds: string[], promotionId: string, on: boolean) =>
      inTx((tx) => promoteTickets(tx, { ticketIds, promotionId, on }, { id: c.ownerId }));
    const total = async (id: string) => (await readTotals(ex(), id)).total;

    // The one it does not fit is left alone and counted; the same ticket twice is one ticket.
    expect(await promote([a.id, b.id, other.id, a.id], p.id, true)).toEqual({ done: 2, left: 1 });
    expect([await total(a.id), await total(b.id), await total(other.id)]).toEqual([90_000, 90_000, 200_000]);
    // Again changes nothing, and taking it off gives the price back.
    expect(await promote([a.id, b.id], p.id, true)).toEqual({ done: 2, left: 0 });
    expect(await total(a.id)).toBe(90_000);
    expect(await promote([a.id, b.id], p.id, false)).toEqual({ done: 2, left: 0 });
    expect(await total(a.id)).toBe(100_000);

    // Nobody getting it is a refusal with the reason, and what stood on the ticket stays.
    expect(await refusal(promote([other.id], p.id, true))).toBe("promotion_nothing");
    const solo = await newPromo({ name: "Solo", combinable: false });
    await promote([a.id, b.id], p.id, true);
    expect(await refusal(promote([a.id, b.id], solo.id, true))).toBe("promotion_alone");
    expect([await total(a.id), await total(b.id)]).toEqual([90_000, 90_000]);

    // One closed ticket stops the whole of it, so a group never gets half.
    await pay(a.id, 90_000);
    expect(await refusal(promote([a.id, b.id], p.id, false))).toBe("ticket_not_open");
    expect(await total(b.id)).toBe(90_000);
  });
});

describe("loyalty points", () => {
  it("are earned on spend, given for a referral, spent, and undone by a void", async () => {
    await inTx((tx) => saveOptions(tx, "loyalty", {
      enabled: true, servicePer: 10_000, servicePoints: 1, productPer: 0, productPoints: 0, referralPoints: 5,
    }, c.ownerId, MAIN_BRANCH_ID));
    const service = await c.service({ price: 100_000 });
    const client = await c.client("Citra");
    const friend = await inTx((tx) => createClient(tx, { firstName: "Teman", referredBy: client.id }, { actorId: c.ownerId }));
    await inTx((tx) => updateClient(tx, friend.id, { firstName: "Teman", referredBy: client.id }, c.ownerId));
    expect(await pointsBalance(ex(), client.id)).toBe(5);

    const reward = await inTx((tx) => saveReward(tx, { kind: "service", points: 12, serviceId: service.id }));
    expect(await refusal(desk(client.id, [did(service.id)], { rewardIds: [reward.id] }))).toBe("points_short");
    const first = await desk(client.id, [did(service.id)]);
    await pay(first.id, 100_000);
    expect(await pointsBalance(ex(), client.id)).toBe(15);

    const free = await desk(client.id, [did(service.id)], { rewardIds: [reward.id] });
    expect(free.total).toBe(0);
    await pay(free.id, 0);
    expect(await pointsBalance(ex(), client.id)).toBe(3);
    await undo(free.id);
    expect(await pointsBalance(ex(), client.id)).toBe(15);
    await undo(first.id);
    expect(await pointsBalance(ex(), client.id)).toBe(5);
    expect((await db.select().from(loyaltyEntries).where(eq(loyaltyEntries.clientId, client.id))).length).toBe(5);
    await inTx((tx) => saveOptions(tx, "loyalty", { enabled: false }, c.ownerId, MAIN_BRANCH_ID));
  });
});

describe("memberships", () => {
  it("are paid at the desk, discount, cover visits, renew and refuse a second", async () => {
    const facial = await c.service({ price: 200_000 });
    const peel = await c.service({ price: 100_000 });
    const plan = await inTx((tx) => savePlan(tx, {
      name: "Gold", price: 500_000, everyMonths: 1, taxable: false, serviceDiscountBps: 1_000, productDiscountBps: 0,
      services: [{ serviceId: facial.id, qty: 1, commission: 0 }],
    }, c.ownerId));
    const client = await c.client("Dian");
    expect(await refusal(desk(null, [{ kind: "membership", planId: plan.id }]))).toBe("client_required");
    const sale = await desk(client.id, [{ kind: "membership", planId: plan.id }]);
    expect(sale.total).toBe(500_000);
    await pay(sale.id, 500_000);
    const running = (await runningMembership(ex(), client.id))!;
    expect(running).toMatchObject({ state: "active", paidUntil: addDays(addMonths(today(), 1), -1) });
    expect(await refusal(desk(client.id, [{ kind: "membership", planId: plan.id }]))).toBe("membership_running");

    const visit = await desk(client.id, [did(facial.id, { membershipId: running.id }), did(peel.id)]);
    expect(visit.total).toBe(90_000);
    await pay(visit.id, 90_000);
    const over = await desk(client.id, [did(facial.id, { membershipId: running.id })]);
    expect(await refusal(pay(over.id, 0))).toBe("membership_used_up");
    expect(await refusal(undo(sale.id))).toBe("membership_used");
    await undo(visit.id);
    expect((await membershipVisits(ex(), running.id))!.services[0].left).toBe(1);

    const renewal = await desk(client.id, [{ kind: "membership", planId: plan.id, membershipId: running.id }]);
    await pay(renewal.id, 500_000);
    const periods = await db.select().from(membershipPeriods).where(eq(membershipPeriods.membershipId, running.id));
    expect(periods.map((p) => p.startsOn).sort()).toEqual([today(), addMonths(today(), 1)]);
    await undo(renewal.id);
    await undo(sale.id);
    expect(await runningMembership(ex(), client.id)).toBeNull();
  });

  it("give back the days they were on hold, and stop when told", async () => {
    const plan = await inTx((tx) => savePlan(tx, {
      name: "Silver", price: 0, everyMonths: 1, taxable: false, serviceDiscountBps: 0, productDiscountBps: 0, services: [],
    }, c.ownerId));
    const client = await c.client("Eka");
    const sale = await desk(client.id, [{ kind: "membership", planId: plan.id }]);
    await pay(sale.id, 0);
    const m = (await runningMembership(ex(), client.id))!;
    await inTx((tx) => pauseMembership(tx, { membershipId: m.id, resumesOn: addDays(today(), 10) }));
    expect((await runningMembership(ex(), client.id))).toMatchObject({ state: "paused", paidUntil: addDays(m.paidUntil!, 10) });
    // Back early, today: none of the ten days were used up.
    await inTx((tx) => resumeMembership(tx, { membershipId: m.id }));
    expect((await runningMembership(ex(), client.id))).toMatchObject({ state: "active", paidUntil: m.paidUntil });
    await db.update(memberships).set({ pausedOn: addDays(today(), -4) }).where(eq(memberships.id, m.id));
    await inTx((tx) => resumeMembership(tx, { membershipId: m.id }));
    expect((await runningMembership(ex(), client.id))!.paidUntil).toBe(addDays(m.paidUntil!, 4));
    await inTx((tx) => endMembership(tx, { membershipId: m.id, when: "period_end" }, c.ownerId));
    expect((await runningMembership(ex(), client.id))!.state).toBe("ending");
    await inTx((tx) => endMembership(tx, { membershipId: m.id, when: "now", reason: "Pindah" }, c.ownerId));
    expect(await runningMembership(ex(), client.id)).toBeNull();
    expect(await refusal(inTx((tx) => resumeMembership(tx, { membershipId: m.id })))).toBe("membership_ended");
  });

  it("stop two profiles that both have one from being merged", async () => {
    const plan = await inTx((tx) => savePlan(tx, {
      name: "Basic", price: 0, everyMonths: 1, taxable: false, serviceDiscountBps: 0, productDiscountBps: 0, services: [],
    }, c.ownerId));
    const [a, b] = [await c.client("Fina"), await c.client("Fina")];
    await pay((await desk(b.id, [{ kind: "membership", planId: plan.id }])).id, 0);
    await inTx((tx) => mergeClients(tx, { keepId: a.id, mergeId: b.id }));
    expect(await runningMembership(ex(), a.id)).not.toBeNull();
    const d = await c.client("Fina");
    await pay((await desk(d.id, [{ kind: "membership", planId: plan.id }])).id, 0);
    expect(await refusal(inTx((tx) => mergeClients(tx, { keepId: a.id, mergeId: d.id })))).toBe("merge_two_memberships");
  });
});

describe("packages and prepaid visits", () => {
  it("hold products too, follow the prices inside, and cover today's visit", async () => {
    const facial = await c.service({ price: 100_000 });
    const itemId = await c.item("Masker", 20_000);
    const batchId = await c.stock(itemId, 5);
    const pack = await inTx((tx) => savePackage(tx, {
      name: "Glow", priceMode: "percent", price: 0, discountBps: 1_000, taxable: false, autoRedeem: true,
      items: [{ serviceId: facial.id, qty: 5 }], products: [{ itemId, qty: 2 }],
    }, c.ownerId));
    expect(pack.price).toBe(486_000);
    const client = await c.client("Gita");
    const t = await desk(client.id, [
      { kind: "package", packageId: pack.id, qty: 1 }, did(facial.id, { usesPackageId: pack.id }),
      { kind: "product", itemId, qty: 1, usesPackageId: pack.id },
    ]);
    expect(t.total).toBe(486_000);
    await pay(t.id, 486_000);
    const left = (await redeemable(ex(), client.id)).map((r) => [r.serviceName, r.left]);
    expect(Object.fromEntries(left)).toEqual({ [facial.name]: 4, Masker: 1 });
    expect(await c.left(batchId)).toBe(4);
    // The visit it covered on the same ticket goes back with the ticket.
    await undo(t.id);
    expect(await redeemable(ex(), client.id)).toEqual([]);
    expect(await c.left(batchId)).toBe(5);
  });

  it("can be sold as so many visits of one service, and put right by hand", async () => {
    const facial = await c.service({ price: 100_000 });
    const client = await c.client("Hana");
    const t = await desk(client.id, [
      { kind: "prepaid", serviceId: facial.id, qty: 10, amount: 800_000 }, did(facial.id, { usesPrepaid: true }),
    ]);
    expect(t.total).toBe(800_000);
    await pay(t.id, 800_000);
    const [item] = await redeemable(ex(), client.id);
    expect([item.packageName, item.left]).toEqual([`${facial.name} × 10`, 9]);
    const fix = (left: number, comment: string) => inTx((tx) => correctSessions(tx, { itemId: item.itemId, left, comment }, c.ownerId));
    expect(await refusal(fix(7, " "))).toBe("reason_required");
    await fix(7, "Dua kunjungan belum dicatat");
    expect((await redeemable(ex(), client.id))[0].left).toBe(7);
    const none = await desk(client.id, [did(facial.id, { usesPrepaid: true })]);
    expect(await refusal(pay(none.id, 0))).toBe("package_used_up");
  });
});

describe("gift card options", () => {
  it("resell a used-up card only when allowed, and fill in or insist on an expiry", async () => {
    const card = (amount: number): ExtraLine => ({ kind: "gift_card", code: "GIFT-0001", amount });
    const service = await c.service({ price: 100_000 });
    const first = await desk(null, [card(100_000)]);
    await pay(first.id, 100_000);
    const spend = await desk(null, [did(service.id)]);
    await pay(spend.id, 100_000, { tender: "gift_card", giftCardCode: "GIFT0001" });
    expect(await refusal(desk(null, [card(50_000)]))).toBe("gift_card_code_taken");
    await inTx((tx) => saveOptions(tx, "giftCards", { allowResell: true, autoExpiryMonths: 6 }, c.ownerId, MAIN_BRANCH_ID));
    const second = await desk(null, [card(50_000)]);
    await pay(second.id, 50_000);
    const [row] = await db.select().from(giftCards).where(eq(giftCards.code, "GIFT0001"));
    expect([await giftCardBalance(ex(), row.id), row.expiresOn]).toEqual([50_000, addMonths(today(), 6)]);
    // Undoing the second sale leaves the card usable for a third.
    await undo(second.id);
    const [after] = await db.select().from(giftCards).where(eq(giftCards.id, row.id));
    expect([await giftCardBalance(ex(), row.id), after.disabledAt]).toEqual([0, null]);
    expect(await refusal(undo(first.id))).toBe("gift_card_used");
    await inTx((tx) => saveOptions(tx, "giftCards", { requireExpiry: true }, c.ownerId, MAIN_BRANCH_ID));
    expect(await refusal(desk(null, [{ ...card(1_000), code: "GIFT0002" } as ExtraLine]))).toBe("gift_card_expiry_required");
    await db.update(clinicSettings).set({ options: {} });
  });
});

describe("PPN and the clinic's own taxes on a ticket", () => {
  it("are stored as they stood", async () => {
    await db.update(settings).set({ taxEnabled: true, taxMode: "exclusive" });
    await db.insert(taxRates).values({ name: "PPN", rateBps: 1_100, effectiveFrom: "2020-01-01", createdBy: c.ownerId });
    const service = await c.service({ price: 100_000, taxable: true });
    const { saveTax } = await import("@/lib/clinic/taxes");
    const { serviceTaxes } = await import("@/db/schema");
    const levy = await inTx((tx) => saveTax(tx, { name: "Service", rateBps: 500 }, MAIN_BRANCH_ID));
    await db.insert(serviceTaxes).values({ serviceId: service.id, taxId: levy.id });
    const t = await desk(null, [did(service.id, { discount: 10_000 })]);
    expect([t.tax, t.extraTax, t.total]).toEqual([9_900, 4_500, 104_400]);
    await inTx((tx) => saveTax(tx, { id: levy.id, name: "Service", rateBps: 2_000 }, MAIN_BRANCH_ID));
    await pay(t.id, 104_400);
    const [row] = await db.select().from(tickets).where(eq(tickets.id, t.id));
    expect(row).toMatchObject({ extraTax: 4_500, servicesTax: 9_900, total: 104_400 });
    await db.update(settings).set({ taxEnabled: false });
  });
});

describe("a client's own rate for a category", () => {
  const client = { name: null, serviceBps: 1_000, productBps: 0, byService: { facial: 2_000, laser: 0 }, byItem: { serum: 500 } };
  const lines = [
    line("a", { serviceId: "facial" }),
    line("b", { serviceId: "laser" }),
    line("c", { serviceId: "other" }),
    line("d", { kind: "product", itemId: "serum" }),
    line("e", { kind: "product", itemId: "soap" }),
  ];
  const off = (context: Parameters<typeof applyDiscounts>[1]) => {
    const result = applyDiscounts(lines, context);
    return lines.map((l) => result.byLine.get(l.key)! / (l.qty * l.unitPrice));
  };

  it("replaces the general rate there, 0% included", () => {
    expect(off({ client })).toEqual([0.2, 0, 0.1, 0.05, 0]);
  });

  it("still gives way to a better membership", () => {
    expect(off({ client, membership: { name: "Gold", serviceBps: 1_500, productBps: 0 } })).toEqual([0.2, 0.15, 0.15, 0.05, 0]);
  });
});

describe("a named discount category", () => {
  const level = (name: string, serviceDiscountBps: number, id: string | null = null) =>
    inTx((tx) => saveDiscountLevel(tx, { id, name, serviceDiscountBps, productDiscountBps: 0 }));

  it("comes off for its patients, never stacked on their own rate, and follows a change to the category", async () => {
    const service = await c.service({ price: 200_000 });
    const vvip = await level("VVIP", 2_000);
    const client = await withDiscount("Dewi", 1_000);
    await inTx((tx) => updateClient(tx, client.id, { firstName: "Dewi", discountLevelId: vvip.id }, c.ownerId));
    const t = await desk(client.id, [did(service.id)]);
    expect([t.discount, t.total]).toEqual([40_000, 160_000]);

    await level("VVIP", 3_000, vvip.id);
    const off = async () =>
      (await db.select().from(ticketLines).where(eq(ticketLines.ticketId, t.id))).reduce((sum, l) => sum + l.discount, 0);
    expect(await off()).toBe(60_000);

    await inTx((tx) => switchDiscountLevel(tx, vvip.id, true));
    expect(await off()).toBe(20_000);
  });

  it("does not share a name with another running one, and a stopped one takes nobody new", async () => {
    const gold = await level("Gold", 500);
    await expect(level("gold", 700)).rejects.toMatchObject({ code: "level_name_taken" });
    await inTx((tx) => switchDiscountLevel(tx, gold.id, true));
    const client = await withDiscount("Eka", 0);
    await expect(
      inTx((tx) => updateClient(tx, client.id, { firstName: "Eka", discountLevelId: gold.id }, c.ownerId)),
    ).rejects.toMatchObject({ code: "invalid_discount" });
  });
});
