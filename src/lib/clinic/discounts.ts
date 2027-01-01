import { applyRateBps } from "@/lib/format/money";
import type { TotalsTax } from "@/lib/stock/totals";
import type { DiscountKind, LineKind, PromotionScope, RewardKind } from "./enums";

/**
 * Every discount on a ticket, worked out in one place.
 *
 * Pure, so the checkout screen shows with it exactly what the server will
 * charge. The order never varies, because a different order is a different
 * bill: what staff typed on the line; then the client's own discount or their
 * membership's, whichever is better for them; then promotions in the order they
 * were added; then the discount on the whole ticket; then loyalty rewards. Each
 * is taken from what the ones before it left, so a line never goes below zero.
 *
 * Gift cards, credit and memberships are never discounted: the first two are
 * money, and the third is itself a promise of discounts.
 */

export type DiscountLine = {
  key: string;
  kind: LineKind;
  qty: number;
  unitPrice: number;
  manualDiscount: number;
  taxable: boolean;
  serviceId?: string | null;
  itemId?: string | null;
  packageId?: string | null;
};

export type StandingDiscount = {
  name: string | null;
  serviceBps: number;
  productBps: number;
  /** A category's own rate, spelled out per service or item. 0 is a rate: nothing off there. */
  byService?: Readonly<Record<string, number>>;
  byItem?: Readonly<Record<string, number>>;
};

export type PromotionTerms = {
  id: string;
  name: string;
  percent: boolean;
  value: number;
  scope: PromotionScope;
  afterTax: boolean;
  serviceIds: readonly string[];
  itemIds: readonly string[];
  packageIds: readonly string[];
};

export type RewardTerms = {
  id: string;
  name: string;
  kind: RewardKind;
  points: number;
  amount: number | null;
  serviceId: string | null;
  itemId: string | null;
};

export type DiscountContext = {
  client?: StandingDiscount | null;
  membership?: StandingDiscount | null;
  skipStanding?: boolean;
  promotions?: readonly PromotionTerms[];
  ticketBps?: number;
  ticketAmount?: number;
  rewards?: readonly RewardTerms[];
  tax?: TotalsTax;
};

export type DiscountPart = {
  key: string;
  kind: DiscountKind;
  name: string | null;
  promotionId: string | null;
  rewardId: string | null;
  amount: number;
};

export type DiscountResult = {
  /** Total off each line, what staff typed included. */
  byLine: Map<string, number>;
  parts: DiscountPart[];
  /** Rewards with nothing on the ticket to take them: no points are spent. */
  unusedRewards: string[];
};

const discountable = (kind: LineKind) => kind === "service" || kind === "product" || kind === "package";

/**
 * Shares an amount over weights in whole rupiah, adding up exactly.
 *
 * Largest remainder, ties to the earlier line. BigInt because a rupiah amount
 * times another passes what a number can hold exactly.
 */
export function spread(amount: number, weights: readonly number[]): number[] {
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (total <= 0 || amount <= 0) return weights.map(() => 0);
  const capped = BigInt(Math.min(amount, total));
  const all = BigInt(total);
  const shares = weights.map((w, i) => {
    const exact = capped * BigInt(w);
    return { i, whole: Number(exact / all), rest: exact % all };
  });
  let left = Number(capped) - shares.reduce((sum, s) => sum + s.whole, 0);
  for (const share of [...shares].sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1))) {
    if (left === 0) break;
    share.whole += 1;
    left -= 1;
  }
  return shares.map((s) => s.whole);
}

/** Whether a promotion covers a line. An item list narrows the scope. */
export function promotionCovers(promo: PromotionTerms, line: DiscountLine): boolean {
  if (!discountable(line.kind)) return false;
  const listed = promo.serviceIds.length + promo.itemIds.length + promo.packageIds.length > 0;
  if (line.kind === "service") {
    return promo.scope !== "products" && (!listed || promo.serviceIds.includes(line.serviceId ?? ""));
  }
  if (line.kind === "product") {
    return promo.scope !== "services" && (!listed || promo.itemIds.includes(line.itemId ?? ""));
  }
  // Visits bought ahead are not promoted: their price is already agreed.
  if (!line.packageId) return false;
  // A package has a price of its own already; "services" does not mean it.
  return listed ? promo.packageIds.includes(line.packageId ?? "") : promo.scope === "all";
}

export function applyDiscounts(
  lines: readonly DiscountLine[],
  context: DiscountContext,
): DiscountResult {
  const left = new Map(
    lines.map((l) => [l.key, Math.max(0, l.qty * l.unitPrice - Math.max(0, l.manualDiscount))]),
  );
  const parts: DiscountPart[] = [];
  const unusedRewards: string[] = [];
  const open = lines.filter((l) => discountable(l.kind));
  const remaining = (l: DiscountLine) => left.get(l.key) ?? 0;

  const take = (line: DiscountLine, amount: number, part: Omit<DiscountPart, "key" | "amount">) => {
    const taken = Math.min(Math.max(0, amount), remaining(line));
    if (taken === 0) return 0;
    left.set(line.key, remaining(line) - taken);
    parts.push({ key: line.key, amount: taken, ...part });
    return taken;
  };
  const plain = (kind: DiscountKind, name: string | null) => ({
    kind, name, promotionId: null, rewardId: null,
  });

  if (!context.skipStanding) {
    for (const line of open) {
      if (line.kind === "package") continue;
      const rate = (s: StandingDiscount | null | undefined) =>
        !s
          ? 0
          : line.kind === "service"
            ? (s.byService?.[line.serviceId ?? ""] ?? s.serviceBps)
            : (s.byItem?.[line.itemId ?? ""] ?? s.productBps);
      // The better of the two, never both: a 10% client on a 20% membership
      // was promised 20%.
      const member = rate(context.membership);
      const own = rate(context.client);
      const best = member >= own ? member : own;
      if (best === 0) continue;
      take(
        line,
        applyRateBps(remaining(line), best),
        member >= own
          ? plain("membership", context.membership?.name ?? null)
          : plain("client", context.client?.name ?? null),
      );
    }
  }

  for (const promo of context.promotions ?? []) {
    const covered = open.filter((l) => promotionCovers(promo, l) && remaining(l) > 0);
    const part = { kind: "promotion" as const, name: promo.name, promotionId: promo.id, rewardId: null };
    if (promo.percent) {
      for (const line of covered) take(line, applyRateBps(remaining(line), promo.value), part);
      continue;
    }
    // "After tax" means the client pays that much less in the end. With PPN on
    // top, taking less off the price does it; with PPN inside, it already is.
    const onTop = promo.afterTax && context.tax?.mode === "exclusive" ? context.tax.rateBps : 0;
    const withTax = covered.map((l) =>
      l.taxable && onTop ? remaining(l) + applyRateBps(remaining(l), onTop) : remaining(l),
    );
    const shares = spread(promo.value, withTax);
    covered.forEach((line, i) => {
      const net = line.taxable && onTop ? Math.round((shares[i] * 10_000) / (10_000 + onTop)) : shares[i];
      take(line, net, part);
    });
  }

  if (context.ticketBps) {
    for (const line of open) take(line, applyRateBps(remaining(line), context.ticketBps), plain("ticket", null));
  } else if (context.ticketAmount) {
    const shares = spread(context.ticketAmount, open.map(remaining));
    open.forEach((line, i) => take(line, shares[i], plain("ticket", null)));
  }

  for (const reward of context.rewards ?? []) {
    const part = { kind: "loyalty" as const, name: reward.name, promotionId: null, rewardId: reward.id };
    let used = 0;
    if (reward.kind === "discount") {
      const shares = spread(reward.amount ?? 0, open.map(remaining));
      open.forEach((line, i) => (used += take(line, shares[i], part)));
    } else {
      const match = open.find(
        (l) =>
          remaining(l) > 0 &&
          (reward.kind === "service"
            ? l.kind === "service" && l.serviceId === reward.serviceId
            : l.kind === "product" && l.itemId === reward.itemId),
      );
      // One unit of it, at what one unit now costs.
      if (match) used = take(match, Math.ceil(remaining(match) / match.qty), part);
    }
    if (used === 0) unusedRewards.push(reward.id);
  }

  return {
    byLine: new Map(lines.map((l) => [l.key, l.qty * l.unitPrice - remaining(l)])),
    parts,
    unusedRewards,
  };
}

/* --------------------------------------------- whether a promotion may go on */

export type PromotionRules = PromotionTerms & {
  active: boolean;
  combinable: boolean;
  startsOn: string | null;
  endsOn: string | null;
  fromMinute: number | null;
  toMinute: number | null;
  categories: readonly string[];
  employeeIds: readonly string[];
};

export type PromotionRefusal =
  | "promotion_off"
  | "promotion_dates"
  | "promotion_hours"
  | "promotion_category"
  | "promotion_employee"
  | "promotion_nothing";

/**
 * Why a promotion cannot go on this ticket, or null when it can.
 *
 * `at` is the visit's own day and time -- a morning price is for morning
 * appointments, whenever they are paid -- or now, for a sale with no visit.
 */
export function promotionRefusal(
  promo: PromotionRules,
  ticket: {
    at: { day: string; minute: number };
    clientCategory: string | null;
    actorId: string;
    lines: readonly DiscountLine[];
  },
): PromotionRefusal | null {
  if (!promo.active) return "promotion_off";
  const { day, minute } = ticket.at;
  if ((promo.startsOn && day < promo.startsOn) || (promo.endsOn && day > promo.endsOn)) return "promotion_dates";
  if (promo.fromMinute != null && (minute < promo.fromMinute || minute >= promo.toMinute!)) return "promotion_hours";
  if (promo.categories.length > 0 && !promo.categories.includes(ticket.clientCategory ?? "")) {
    return "promotion_category";
  }
  if (promo.employeeIds.length > 0 && !promo.employeeIds.includes(ticket.actorId)) return "promotion_employee";
  if (!ticket.lines.some((l) => promotionCovers(promo, l))) return "promotion_nothing";
  return null;
}

/* ------------------------------------------------------------------- points */

export type EarnRules = {
  enabled: boolean;
  servicePer: number;
  servicePoints: number;
  productPer: number;
  productPoints: number;
};

/** Points a spend earns. Whole steps only: Rp 99.000 at one per 100.000 is none. */
export function pointsFor(rules: EarnRules, spend: { services: number; products: number }): number {
  if (!rules.enabled) return 0;
  const earn = (amount: number, per: number, points: number) =>
    per > 0 && points > 0 && amount > 0 ? Math.floor(amount / per) * points : 0;
  return (
    earn(spend.services, rules.servicePer, rules.servicePoints) +
    earn(spend.products, rules.productPer, rules.productPoints)
  );
}
