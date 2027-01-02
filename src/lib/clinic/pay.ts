import { applyRateBps } from "@/lib/format/money";
import { spread } from "./discounts";
import type { CommissionRule } from "./enums";

/**
 * The arithmetic of pay, with no database in it.
 *
 * Everything is whole rupiah and whole minutes. A refund arrives as a line
 * with a negative base, so what was earned on a visit is taken back by the
 * same rules that paid it.
 */

export type OvertimeRule = {
  per: "day" | "week" | "two_weeks";
  /** Hours in that stretch before overtime starts. */
  hours: number;
  /** 150 pays an overtime hour at one and a half. */
  percent: number;
};

/** Regular and overtime minutes, and what they come to. */
export function wageFor(
  worked: ReadonlyArray<{ /** Days since the period began. */ day: number; minutes: number }>,
  hourly: number | null,
  overtime: readonly OvertimeRule[],
): { regularMinutes: number; overtimeMinutes: number; wage: number } {
  const total = worked.reduce((sum, w) => sum + w.minutes, 0);
  const paid = (minutes: number, percent: number) =>
    hourly == null ? 0 : Math.round(((total - minutes) * hourly) / 60 + (minutes * hourly * percent) / 6000);
  let best = { regularMinutes: total, overtimeMinutes: 0, wage: paid(0, 100) };
  for (const rule of overtime) {
    const length = rule.per === "day" ? 1 : rule.per === "week" ? 7 : 14;
    const blocks = new Map<number, number>();
    for (const w of worked) {
      const block = Math.floor(w.day / length);
      blocks.set(block, (blocks.get(block) ?? 0) + w.minutes);
    }
    const over = [...blocks.values()].reduce((sum, m) => sum + Math.max(0, m - rule.hours * 60), 0);
    const wage = paid(over, rule.percent);
    // Two rules never pay for the same hour twice: the better one counts.
    if (wage > best.wage || (hourly == null && over > best.overtimeMinutes)) {
      best = { regularMinutes: total - over, overtimeMinutes: over, wage };
    }
  }
  return best;
}

/** What a rule pays on a total. */
export function commissionOn(rule: CommissionRule, total: number): number {
  if (rule.mode === "none" || total === 0) return 0;
  // More given back than sold: taken back at the rate the first rupiah earned.
  if (rule.mode === "fixed") return applyRateBps(total, rule.bps);
  const tiers = [...rule.tiers].sort((a, b) => a.from - b.from);
  if (tiers.length === 0) return 0;
  if (total < 0) return applyRateBps(total, tiers[0].from === 0 ? tiers[0].bps : 0);
  if (rule.mode === "sliding") {
    const reached = tiers.filter((t) => t.from <= total).at(-1);
    return reached ? applyRateBps(total, reached.bps) : 0;
  }
  return tiers.reduce((sum, tier, i) => {
    const slice = Math.min(total, tiers[i + 1]?.from ?? total) - tier.from;
    return slice > 0 ? sum + applyRateBps(slice, tier.bps) : sum;
  }, 0);
}

export type PayLine = {
  day: string;
  ticket: string;
  name: string;
  kind: "service" | "product" | "package";
  /** What the commission is worked out on: the sale, or for products the profit. */
  base: number;
  /** What was sold, for the scale to climb on. Same sign as `base`. */
  units: number;
  /** A rate of its own instead of the person's. */
  exception?: { percent: boolean; value: number } | null;
  /** Paid flat each time, whatever the client paid: a membership visit. */
  flat?: number | null;
  /** Per unit: what the supplies cost, and when it comes off. */
  backbar?: number;
  backbarAfter?: boolean;
  bonus?: number;
};

/** A `cut` is somebody's share of a sale, whoever did or sold it. */
export type PaidLine = Pick<PayLine, "day" | "ticket" | "name" | "base"> & {
  kind: PayLine["kind"] | "cutService" | "cutProduct";
  commission: number;
  bonus: number;
};

export const isCut = (kind: string) => kind === "cutService" || kind === "cutProduct";

/**
 * Commission on a period's lines, line by line and adding up.
 *
 * A line with its own rate is paid by it and does not climb the scale. The
 * rest are added together first, since a scale is about the total, and the
 * result is shared back over the lines by what each brought in.
 */
export function payLines(
  lines: readonly PayLine[],
  rules: { service: CommissionRule; product: CommissionRule; packageSale: CommissionRule },
): PaidLine[] {
  const out: PaidLine[] = lines.map(({ day, ticket, name, kind, base }) => ({ day, ticket, name, kind, base, commission: 0, bonus: 0 }));
  const each = (amount: number | undefined, units: number) => Math.round((amount ?? 0) * units);

  for (const kind of ["service", "product", "package"] as const) {
    const rule = kind === "service" ? rules.service : kind === "product" ? rules.product : rules.packageSale;
    const pool: Array<{ i: number; base: number }> = [];
    lines.forEach((line, i) => {
      if (line.kind !== kind) return;
      const supplies = each(line.backbar, line.units);
      // Taken off first, the clinic's supplies never earn anybody commission.
      let base = line.backbarAfter ? line.base : line.base - supplies;
      if (Math.sign(base) !== Math.sign(line.base)) base = 0;
      // A flat bonus goes with commission: somebody earning none on this
      // gets no bonus for it either, as Orchid paid it.
      if (rule.mode !== "none" || line.exception || line.flat != null) out[i].bonus = each(line.bonus, line.units);
      if (line.flat != null) out[i].commission = each(line.flat, line.units);
      else if (line.exception) {
        out[i].commission = line.exception.percent ? applyRateBps(base, line.exception.value) : each(line.exception.value, line.units);
      } else if (rule.mode === "amount") out[i].commission = each(rule.amount, line.units);
      else pool.push({ i, base });
    });

    const total = commissionOn(rule, pool.reduce((sum, p) => sum + p.base, 0));
    // Sales and refunds are shared out apart, so that no share changes sign.
    const sold = pool.filter((p) => p.base > 0);
    const back = pool.filter((p) => p.base < 0);
    const soldSum = sold.reduce((sum, p) => sum + p.base, 0);
    const backSum = -back.reduce((sum, p) => sum + p.base, 0);
    const net = soldSum - backSum;
    const taken = net === 0 ? 0 : Math.round((Math.abs(total) * backSum) / Math.abs(net));
    const earned = total + taken;
    spread(Math.max(0, earned), sold.map((p) => p.base)).forEach((amount, n) => { out[sold[n].i].commission = amount; });
    spread(taken, back.map((p) => -p.base)).forEach((amount, n) => { out[back[n].i].commission = -amount; });

    lines.forEach((line, i) => {
      if (line.kind !== kind || !line.backbarAfter || !line.backbar || line.flat != null) return;
      const supplies = each(line.backbar, line.units);
      const after = out[i].commission - supplies;
      // Supplies dearer than the commission leave nothing, not a debt.
      out[i].commission = Math.sign(after) === Math.sign(line.base) ? after : 0;
    });
  }
  return out;
}
