import "server-only";

import { and, asc, eq, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { alerts, batches, items, users } from "@/db/schema";
import { onMyShelves } from "./branches";
import { assertPermission } from "./session";
import { recordAudit } from "@/lib/audit";
import { runAlertJob } from "@/lib/alerts/job";
import { canSnooze, type AlertSeverity, type AlertType, type Thresholds } from "@/lib/alerts/rules";
import { readAlertConfig, saveAlertConfig } from "@/lib/alerts/config";

/** Alerts that should be on screen now: open, or snoozed past their snooze. */
const LIVE = sql`${alerts.status} <> 'resolved' and (${alerts.status} <> 'snoozed' or ${alerts.snoozedUntil} is null or ${alerts.snoozedUntil} <= now())`;

const SEVERITY_ORDER = sql`case ${alerts.severity}
  when 'critical' then 0 when 'warning' then 1 else 2 end`;

export type AlertRow = Awaited<ReturnType<typeof listAlerts>>[number];

export async function listAlerts(
  filter: { type?: AlertType; severity?: AlertSeverity; limit?: number } = {},
) {
  const { branch } = await assertPermission("alerts.view");
  const db = await getDb();

  return db
    .select({
      id: alerts.id,
      type: alerts.type,
      severity: alerts.severity,
      status: alerts.status,
      context: alerts.context,
      firstSeenAt: alerts.firstSeenAt,
      snoozedUntil: alerts.snoozedUntil,
      acknowledgedAt: alerts.acknowledgedAt,
      acknowledgedBy: users.fullName,
      itemId: items.id,
      itemCode: items.code,
      itemName: items.genericName,
      strength: items.strength,
      unit: items.unit,
      lotNumber: batches.lotNumber,
      expiryDate: batches.expiryDate,
    })
    .from(alerts)
    .innerJoin(items, eq(items.id, alerts.itemId))
    .leftJoin(batches, eq(batches.id, alerts.batchId))
    .leftJoin(users, eq(users.id, alerts.acknowledgedBy))
    .where(
      and(
        eq(alerts.branchId, branch.shelfId),
        LIVE,
        filter.type ? eq(alerts.type, filter.type) : undefined,
        filter.severity ? eq(alerts.severity, filter.severity) : undefined,
      ),
    )
    .orderBy(SEVERITY_ORDER, asc(alerts.firstSeenAt))
    .limit(Math.min(Math.max(Math.trunc(filter.limit ?? 500), 1), 500));
}

/** Counts for the dashboard tiles, in one query rather than one per tile. */
export async function alertCounts() {
  const { branch } = await assertPermission("alerts.view");
  const db = await getDb();

  const rows = await db
    .select({ type: alerts.type, n: sql<number>`count(*)::int` })
    .from(alerts)
    .where(and(eq(alerts.branchId, branch.shelfId), LIVE))
    .groupBy(alerts.type);

  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.type] = row.n;
  return counts;
}

/**
 * The number on the sidebar's Alerts entry. Critical is counted apart so the
 * badge can go red for expired stock and stay amber for a low shelf.
 */
export async function alertBadge() {
  const { branch } = await assertPermission("alerts.view");
  const db = await getDb();

  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      critical: sql<number>`count(*) filter (where ${alerts.severity} = 'critical')::int`,
    })
    .from(alerts)
    .where(and(eq(alerts.branchId, branch.shelfId), LIVE));

  return { total: row?.total ?? 0, critical: row?.critical ?? 0 };
}

/**
 * Acknowledging means "seen, ordered, on its way". The alert dims but stays
 * open, tagged with who acknowledged it -- it is not a way to make something
 * disappear.
 */
export async function acknowledgeAlert(alertId: string, note?: string) {
  const session = await assertPermission("alerts.manage");
  const db = await getDb();

  const [updated] = await db
    .update(alerts)
    .set({
      status: "acknowledged",
      acknowledgedBy: session.user.id,
      acknowledgedAt: new Date(),
      acknowledgeNote: note?.trim() || null,
    })
    .where(and(eq(alerts.id, alertId), onMyShelves(session, alerts.branchId), ne(alerts.status, "resolved")))
    .returning({ id: alerts.id, type: alerts.type });

  if (updated) {
    await recordAudit({
      userId: session.user.id,
      actorLabel: session.user.username,
      action: "alert.acknowledged",
      entityType: "alerts",
      entityId: alertId,
      after: { note: note ?? null },
    });
  }
  return updated ?? null;
}

export class AlertError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "AlertError";
  }
}

/** Warnings and notices only, and never longer than 30 days. */
export const MAX_SNOOZE_DAYS = 30;

export async function snoozeAlert(alertId: string, days: number) {
  const session = await assertPermission("alerts.manage");
  const db = await getDb();

  const [alert] = await db
    .select({ type: alerts.type, severity: alerts.severity })
    .from(alerts)
    .where(and(eq(alerts.id, alertId), onMyShelves(session, alerts.branchId)))
    .limit(1);
  if (!alert) throw new AlertError("alert_not_found");

  // Expired stock on the shelf stays on screen until it is off the shelf.
  if (!canSnooze(alert.type as AlertType)) throw new AlertError("cannot_snooze_critical");

  const capped = Math.min(Math.max(Math.trunc(days), 1), MAX_SNOOZE_DAYS);
  const until = new Date(Date.now() + capped * 86_400_000);

  await db
    .update(alerts)
    .set({ status: "snoozed", snoozedUntil: until, snoozedBy: session.user.id })
    .where(eq(alerts.id, alertId));

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "alert.snoozed",
    entityType: "alerts",
    entityId: alertId,
    after: { days: capped, until: until.toISOString() },
  });

  return { until, days: capped };
}

/** Recomputes on demand, for the refresh button and after stock changes. */
export async function refreshAlerts() {
  await assertPermission("alerts.view");
  const db = await getDb();
  return runAlertJob(db);
}

/* ---------------------------------------------------------------- the rules */

/**
 * What the pharmacy has decided counts as an alert.
 *
 * Reading needs `alerts.view`: the list a person is looking at makes more
 * sense when they can see why something is on it. **Changing it needs
 * `alerts.configure`** -- its own permission, not `settings.manage` and not
 * `alerts.manage`. Marking an alert as handled is shop-floor work; deciding
 * what the whole pharmacy is warned about is not, and the owner hands the two
 * out separately.
 */
export async function alertConfig() {
  await assertPermission("alerts.view");
  return readAlertConfig(await getDb());
}

/**
 * Saves the rules and recomputes the list straight away, so the person who
 * tightened a window sees what it caught rather than waiting for the night job.
 */
export async function updateAlertConfig(input: { thresholds: Thresholds; rules: unknown }) {
  const session = await assertPermission("alerts.configure");
  const db = await getDb();

  await db.transaction(async (tx) => {
    const { before, after } = await saveAlertConfig(
      tx as unknown as typeof db,
      session.user.id,
      input,
    );
    await recordAudit(
      {
        userId: session.user.id,
        actorLabel: session.user.username,
        action: "alerts.rules_updated",
        entityType: "settings",
        entityId: null,
        before,
        after,
      },
      tx as unknown as typeof db,
    );
  });

  return runAlertJob(db);
}
