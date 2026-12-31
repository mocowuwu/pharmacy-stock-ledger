import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import { branches, devices, offlineSaleReviews, sales, users } from "@/db/schema";
import type { ActiveSession } from "@/lib/auth/session";
import { branchNameSql } from "@/lib/branches/branches";
import { BranchError, isMine, mine } from "./branches";
import { assertPermission } from "./session";
import { recordAudit } from "@/lib/audit";
import { closeOfflineReview, retryOfflineReview } from "@/lib/offline/replay";
import type { OfflineSale } from "@/lib/offline/contract";

/**
 * The review list for offline sales, and the devices screen.
 *
 * Reviewing needs `sales.view_all`: it is the manager's view of every
 * cashier's sales, and the list shows whose they were. Devices belong with
 * accounts, under `users.manage`.
 */

export class OfflineReviewError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "OfflineReviewError";
  }
}

export async function openOfflineReviewCount(): Promise<number> {
  const { branch } = await assertPermission("sales.view_all");
  const db = await getDb();
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(offlineSaleReviews)
    .where(and(eq(offlineSaleReviews.branchId, branch.id), isNull(offlineSaleReviews.resolvedAt)));
  return row?.n ?? 0;
}

export async function listOfflineReviews(opts: { open: boolean }) {
  const { branch } = await assertPermission("sales.view_all");
  const db = await getDb();
  const resolver = alias(users, "resolver");

  const rows = await db
    .select({
      id: offlineSaleReviews.id,
      kind: offlineSaleReviews.kind,
      offlineNumber: offlineSaleReviews.offlineNumber,
      soldAt: offlineSaleReviews.soldAt,
      reasons: offlineSaleReviews.reasons,
      payload: offlineSaleReviews.payload,
      createdAt: offlineSaleReviews.createdAt,
      resolvedAt: offlineSaleReviews.resolvedAt,
      resolutionNote: offlineSaleReviews.resolutionNote,
      resolvedBy: resolver.fullName,
      cashier: users.fullName,
      device: devices.name,
      saleId: offlineSaleReviews.saleId,
      saleNumber: sales.saleNumber,
    })
    .from(offlineSaleReviews)
    .innerJoin(users, eq(users.id, offlineSaleReviews.cashierId))
    .innerJoin(devices, eq(devices.id, offlineSaleReviews.deviceId))
    .leftJoin(sales, eq(sales.id, offlineSaleReviews.saleId))
    .leftJoin(resolver, eq(resolver.id, offlineSaleReviews.resolvedBy))
    .where(
      and(
        eq(offlineSaleReviews.branchId, branch.id),
        opts.open
          ? isNull(offlineSaleReviews.resolvedAt)
          : sql`${offlineSaleReviews.resolvedAt} is not null`,
      ),
    )
    .orderBy(desc(offlineSaleReviews.soldAt))
    .limit(200);

  return rows.map((row) => {
    const sale = row.payload as OfflineSale;
    return { ...row, total: sale.total, lineCount: sale.lines.length };
  });
}

/** A phone's sales are reviewed at the clinic they were made at. */
async function assertReview(session: ActiveSession, reviewId: string) {
  const db = await getDb();
  const [review] = await db
    .select({ id: offlineSaleReviews.id })
    .from(offlineSaleReviews)
    .where(and(eq(offlineSaleReviews.id, reviewId), mine(session, offlineSaleReviews.branchId)))
    .limit(1);
  if (!review) throw new OfflineReviewError("review_not_open");
}

export async function retryOfflineReviewAs(reviewId: string, note: string) {
  const session = await assertPermission("sales.view_all");
  if (!note.trim()) throw new OfflineReviewError("reason_required");
  const db = await getDb();
  await assertReview(session, reviewId);

  const result = await retryOfflineReview(db, {
    reviewId,
    actorId: session.user.id,
    note: note.trim(),
  });
  if (!result.ok) throw new OfflineReviewError(result.code);

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "offline_review.posted",
    entityType: "offline_sale_reviews",
    entityId: reviewId,
    after: { saleNumber: result.saleNumber, note: note.trim() },
  });
  return result;
}

export async function closeOfflineReviewAs(reviewId: string, note: string) {
  const session = await assertPermission("sales.view_all");
  if (!note.trim()) throw new OfflineReviewError("reason_required");
  const db = await getDb();
  await assertReview(session, reviewId);

  const closed = await closeOfflineReview(db, {
    reviewId,
    actorId: session.user.id,
    note: note.trim(),
  });
  if (!closed) throw new OfflineReviewError("review_not_open");

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "offline_review.closed",
    entityType: "offline_sale_reviews",
    entityId: reviewId,
    after: { note: note.trim() },
  });
}

/* ---------------------------------------------------------------- devices */

export async function listDevices() {
  await assertPermission("users.manage");
  const db = await getDb();
  const registrar = alias(users, "registrar");

  return db
    .select({
      id: devices.id,
      name: devices.name,
      role: devices.role,
      code: devices.code,
      appVersion: devices.appVersion,
      createdAt: devices.createdAt,
      lastSeenAt: devices.lastSeenAt,
      lastSyncAt: devices.lastSyncAt,
      revokedAt: devices.revokedAt,
      registeredBy: registrar.fullName,
      branchId: devices.branchId,
      clinic: branchNameSql,
      offlineSales: sql<number>`(select count(*)::int from ${sales} where ${sales.deviceId} = ${devices.id} and ${sales.offlineNumber} is not null)`,
    })
    .from(devices)
    .innerJoin(registrar, eq(registrar.id, devices.registeredBy))
    .innerJoin(branches, eq(branches.id, devices.branchId))
    .orderBy(desc(devices.lastSeenAt));
}

/**
 * Cuts a device off: its token stops working and it cannot register again
 * under the same id. Its offline sales stay, naming it.
 */
export async function revokeDevice(deviceId: string) {
  const session = await assertPermission("users.manage");
  const db = await getDb();

  const [revoked] = await db
    .update(devices)
    .set({ revokedAt: new Date(), revokedBy: session.user.id })
    .where(and(eq(devices.id, deviceId), isNull(devices.revokedAt)))
    .returning({ id: devices.id, name: devices.name, code: devices.code });
  if (!revoked) return;

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "device.revoked",
    entityType: "devices",
    entityId: deviceId,
    after: { name: revoked.name, code: revoked.code },
  });
}

/**
 * Puts a phone at another clinic: from its next sync it sells off that shelf and
 * prints that address. What it sold offline before then stays with the clinic
 * whose stock it was carrying: its pass says which.
 */
export async function moveDevice(deviceId: string, branchId: string) {
  const session = await assertPermission("users.manage");
  const db = await getDb();
  if (!isMine(session, branchId)) throw new BranchError("branch_not_found");
  const [before] = await db.select().from(devices).where(and(eq(devices.id, deviceId), isNull(devices.revokedAt))).limit(1);
  if (!before || before.branchId === branchId) return;
  await db.update(devices).set({ branchId }).where(eq(devices.id, deviceId));

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "device.moved",
    entityType: "devices",
    entityId: deviceId,
    before: { branchId: before.branchId },
    after: { branchId, name: before.name, code: before.code },
  });
}
