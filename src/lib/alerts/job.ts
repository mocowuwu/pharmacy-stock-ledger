import { and, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { alerts, batches, items, settings, stockMovements } from "@/db/schema";
import { allBranches, shelvesOf } from "@/lib/branches/branches";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { addDays, adoptPharmacyTimezone, pharmacyTimezone, today } from "@/lib/format/date";
import {
  computeAlerts,
  DEFAULT_THRESHOLDS,
  resolveAlertRules,
  SALES_RATE_WINDOW_DAYS,
  type ComputedAlert,
} from "./rules";

/**
 * The alert job.
 *
 * Runs nightly and after any movement that could change the picture. It does
 * three things in order: quarantines stock that has passed its expiry date,
 * works out what should be on the dashboard, and reconciles that against what
 * is already there.
 *
 * Alerts are persisted rather than recomputed on every page load, because the
 * useful questions are historical: how long has this been out of stock, who
 * acknowledged it, when. A query could answer the first half of that and none
 * of the second.
 *
 * **Every clinic's shelf is judged on its own.** Plenty in one clinic does not
 * help the patient standing in another, so an item can be out here and fine
 * there, and how fast it sells is how fast it sells on that shelf. The main
 * clinic's shelf answers for the whole catalogue; any other only for what it has
 * ever kept, or opening a second clinic would raise an "out of stock" for
 * everything the business sells. Clinics that are kept separate each answer for
 * their own products, and for whatever else they have kept.
 */

/** Key for matching a computed alert against a stored one. */
const keyOf = (a: { type: string; branchId: string; itemId: string; batchId: string | null }) =>
  `${a.type}|${a.branchId}|${a.itemId}|${a.batchId ?? "-"}`;

export type AlertJobResult = {
  quarantined: number;
  opened: number;
  refreshed: number;
  resolved: number;
  total: number;
};

/**
 * Marks batches whose expiry date has passed. This is the auto-quarantine: the
 * ledger already refuses to sell expired stock, and this makes the shelf state
 * match that refusal so nothing appears sellable when it is not.
 */
export async function quarantineExpired(db: Database, on: string): Promise<number> {
  const updated = await db
    .update(batches)
    .set({ status: "expired", updatedAt: new Date() })
    .where(
      and(
        eq(batches.status, "active"),
        lt(batches.expiryDate, on),
        gt(batches.qtyRemaining, 0),
      ),
    )
    .returning({ id: batches.id });
  return updated.length;
}

export async function runAlertJob(
  db: Database,
  options: { on?: string } = {},
): Promise<AlertJobResult> {
  // The settings first: "today" is a day in the owner's chosen timezone, and
  // it decides which batches are quarantined as expired a few lines down.
  const [config] = await db.select().from(settings).where(eq(settings.id, 1));
  adoptPharmacyTimezone(config?.timezone);
  const on = options.on ?? today();

  const quarantined = await quarantineExpired(db, on);

  const thresholds = config
    ? {
        expiringUrgentDays: config.expiringUrgentDays,
        expiringNoticeDays: config.expiringNoticeDays,
        deadStockNoSaleDays: config.deadStockNoSaleDays,
        deadStockExpiryDays: config.deadStockExpiryDays,
        lowStockDefaultPoint: config.lowStockDefaultPoint,
        lowStockCoverDays: config.lowStockCoverDays,
      }
    : DEFAULT_THRESHOLDS;
  const rules = resolveAlertRules(config?.alertRules);

  const itemRows = await db
    .select({
      id: items.id,
      branchId: items.branchId,
      reorderPoint: items.reorderPoint,
      reorderQty: items.reorderQty,
      status: items.status,
    })
    .from(items);

  const batchRows = await db
    .select({
      id: batches.id,
      branchId: batches.branchId,
      itemId: batches.itemId,
      expiryDate: batches.expiryDate,
      qtyRemaining: batches.qtyRemaining,
      unitCost: batches.unitCost,
      status: batches.status,
    })
    .from(batches);

  // Last sale per item and shelf, taken from the ledger rather than from sales, so a
  // voided sale does not count as movement.
  const lastSales = await db
    .select({
      branchId: batches.branchId,
      itemId: stockMovements.itemId,
      // The day in the pharmacy's timezone, not the database's: a sale rung
      // up just after midnight belongs to the day it was rung up in.
      lastSoldAt: sql<string>`(max(${stockMovements.createdAt}) at time zone ${pharmacyTimezone()})::date`,
    })
    .from(stockMovements)
    .innerJoin(batches, eq(batches.id, stockMovements.batchId))
    // An item used up in the clinic's treatments is moving, whoever paid for it.
    .where(inArray(stockMovements.type, ["sale", "treatment"]))
    .groupBy(batches.branchId, stockMovements.itemId);

  const place = (shelfId: string, itemId: string) => `${shelfId}|${itemId}`;
  const lastSoldAt = new Map(lastSales.map((r) => [place(r.branchId, r.itemId), r.lastSoldAt]));

  // How fast each item has been selling, for the days-of-cover rule. A void
  // puts its units back, so it comes back off the rate too. Only asked for
  // when the rule is on: it is the one query here that scans a month of ledger.
  const soldAt = new Map<string, number>();
  if (thresholds.lowStockCoverDays > 0 && rules.low_stock.enabled) {
    const since = addDays(on, -(SALES_RATE_WINDOW_DAYS - 1));
    const rates = await db
      .select({
        branchId: batches.branchId,
        itemId: stockMovements.itemId,
        sold: sql<number>`coalesce(-sum(${stockMovements.qtyDelta}), 0)::int`,
      })
      .from(stockMovements)
      .innerJoin(batches, eq(batches.id, stockMovements.batchId))
      .where(
        and(
          inArray(stockMovements.type, ["sale", "sale_void", "treatment", "treatment_void"]),
          sql`(${stockMovements.createdAt} at time zone ${pharmacyTimezone()})::date between ${since} and ${on}`,
        ),
      )
      .groupBy(batches.branchId, stockMovements.itemId);
    for (const row of rates) soldAt.set(place(row.branchId, row.itemId), Math.max(0, row.sold));
  }

  const separate = config?.clinicsSeparate ?? false;
  const open = await allBranches(db);
  const everything = open.find((branch) => branch.id === MAIN_BRANCH_ID)?.shelfId ?? MAIN_BRANCH_ID;
  const computed = shelvesOf(open).flatMap((shelfId) => {
    const here = batchRows.filter((batch) => batch.branchId === shelfId);
    const kept = new Set(here.map((batch) => batch.itemId));
    return computeAlerts({
      today: on,
      items: itemRows
        .filter((item) => (separate ? item.branchId === shelfId : shelfId === everything) || kept.has(item.id))
        .map((i) => ({
          ...i,
          lastSoldOn: lastSoldAt.get(place(shelfId, i.id)) ?? null,
          soldRecently: soldAt.get(place(shelfId, i.id)) ?? 0,
        })),
      batches: here,
      thresholds,
      rules,
    }).map((alert) => ({ ...alert, branchId: shelfId }));
  });

  const existing = await db
    .select({
      id: alerts.id,
      type: alerts.type,
      branchId: alerts.branchId,
      itemId: alerts.itemId,
      batchId: alerts.batchId,
      status: alerts.status,
      snoozedUntil: alerts.snoozedUntil,
    })
    .from(alerts)
    .where(ne(alerts.status, "resolved"));

  const existingByKey = new Map(existing.map((row) => [keyOf(row), row]));
  const now = new Date();

  const fresh: Array<typeof alerts.$inferInsert> = [];
  const still: Array<{ id: string; severity: string; context: unknown; lapsed: boolean }> = [];

  for (const alert of computed) {
    const match = existingByKey.get(keyOf(alert));

    if (!match) {
      fresh.push({
        type: alert.type,
        severity: alert.severity,
        branchId: alert.branchId,
        itemId: alert.itemId,
        batchId: alert.batchId,
        context: alert.context,
        firstSeenAt: now,
        lastSeenAt: now,
      });
      continue;
    }

    // An expired snooze returns the alert to the open list rather than leaving
    // it hidden: snoozing is a delay, not a dismissal.
    const lapsed =
      match.status === "snoozed" && match.snoozedUntil !== null && match.snoozedUntil <= now;
    still.push({ id: match.id, severity: alert.severity, context: alert.context, lapsed });
    existingByKey.delete(keyOf(alert));
  }

  // One statement each, not one per alert: the clinic's Orders page runs this
  // job when it opens, and a statement per alert was a round trip and a disk
  // flush for everything the pharmacy is short of.
  for (let i = 0; i < fresh.length; i += 500) await db.insert(alerts).values(fresh.slice(i, i + 500));
  if (still.length > 0) {
    await db.execute(sql`
      update alerts a set
        last_seen_at = ${now.toISOString()}::timestamptz,
        severity = s.severity::alert_severity,
        context = s.context,
        status = case when s.lapsed then 'open'::alert_status else a.status end,
        snoozed_until = case when s.lapsed then null else a.snoozed_until end
      from jsonb_to_recordset(${JSON.stringify(still)}::jsonb) as s(id uuid, severity text, context jsonb, lapsed boolean)
      where a.id = s.id`);
  }
  const opened = fresh.length;
  const refreshed = still.length;

  // Whatever is left was true yesterday and is not true now. Resolving is
  // automatic: receive stock and the out-of-stock alert closes itself, with the
  // moment recorded. Nobody ticks anything off.
  const stale = [...existingByKey.values()].map((row) => row.id);
  if (stale.length > 0) {
    await db
      .update(alerts)
      .set({ status: "resolved", resolvedAt: now })
      .where(inArray(alerts.id, stale));
  }

  return {
    quarantined,
    opened,
    refreshed,
    resolved: stale.length,
    total: computed.length,
  };
}

/** Open alerts that are not currently snoozed, newest problem first. */
export function liveAlertFilter() {
  return and(
    ne(alerts.status, "resolved"),
    sql`(${alerts.status} <> 'snoozed' or ${alerts.snoozedUntil} is null or ${alerts.snoozedUntil} <= now())`,
  );
}

export type { ComputedAlert };
