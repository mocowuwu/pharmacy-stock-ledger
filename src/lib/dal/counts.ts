import "server-only";

import { and, asc, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  batches,
  categories,
  items,
  stockCountLines,
  stockCounts,
  users,
} from "@/db/schema";
import type { ActiveSession } from "@/lib/auth/session";
import { listedAt } from "@/lib/branches/separate";
import { onMyShelves } from "./branches";
import { assertPermission } from "./session";
import { recordAudit } from "@/lib/audit";
import {
  cancelCount,
  CountError,
  openCount,
  postCount,
  recordCount,
  type OpenCountRequest,
} from "@/lib/stock/count";

export { CountError };

/** A count is of one shelf. Somebody else's clinic's is answered as if it did not exist. */
async function assertCount(session: ActiveSession, countId: string) {
  const db = await getDb();
  const [count] = await db
    .select({ id: stockCounts.id })
    .from(stockCounts)
    .where(and(eq(stockCounts.id, countId), onMyShelves(session, stockCounts.branchId)))
    .limit(1);
  if (!count) throw new CountError("count_not_found");
}

export type CreateCountRequest = Omit<OpenCountRequest, "actorId" | "branchId">;

export async function startCount(request: CreateCountRequest) {
  const session = await assertPermission("stock.count");
  const db = await getDb();

  const result = await db.transaction(async (tx) =>
    openCount(tx as unknown as typeof db, { ...request, branchId: session.branch.id, actorId: session.user.id }),
  );

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "stock.count_opened",
    entityType: "stock_counts",
    entityId: result.countId,
    after: { countNumber: result.countNumber, lines: result.lines, ...request },
  });

  return result;
}

export async function listCounts(limit = 50) {
  const { branch } = await assertPermission("stock.count");
  const db = await getDb();

  return db
    .select({
      id: stockCounts.id,
      countNumber: stockCounts.countNumber,
      name: stockCounts.name,
      status: stockCounts.status,
      startedAt: stockCounts.startedAt,
      postedAt: stockCounts.postedAt,
      startedBy: users.fullName,
      categoryName: categories.name,
      lines: sql<number>`(select count(*)::int from ${stockCountLines} where ${stockCountLines.countId} = ${stockCounts.id})`,
      counted: sql<number>`(select count(*)::int from ${stockCountLines} where ${stockCountLines.countId} = ${stockCounts.id} and ${stockCountLines.countedQty} is not null)`,
      variances: sql<number>`(select count(*)::int from ${stockCountLines} where ${stockCountLines.countId} = ${stockCounts.id} and ${stockCountLines.countedQty} is not null and ${stockCountLines.countedQty} <> ${stockCountLines.expectedQty})`,
    })
    .from(stockCounts)
    .innerJoin(users, eq(users.id, stockCounts.startedBy))
    .leftJoin(categories, eq(categories.id, stockCounts.categoryId))
    .where(eq(stockCounts.branchId, branch.shelfId))
    .orderBy(desc(stockCounts.startedAt))
    .limit(limit);
}

/**
 * One count sheet: every batch in scope, in the order somebody walking the
 * shelves would meet them -- by item, then by expiry.
 */
export async function getCount(countId: string) {
  const session = await assertPermission("stock.count");
  const db = await getDb();

  const [count] = await db
    .select({
      id: stockCounts.id,
      countNumber: stockCounts.countNumber,
      name: stockCounts.name,
      status: stockCounts.status,
      startedAt: stockCounts.startedAt,
      postedAt: stockCounts.postedAt,
      notes: stockCounts.notes,
      startedBy: users.fullName,
      categoryName: categories.name,
    })
    .from(stockCounts)
    .innerJoin(users, eq(users.id, stockCounts.startedBy))
    .leftJoin(categories, eq(categories.id, stockCounts.categoryId))
    .where(and(eq(stockCounts.id, countId), onMyShelves(session, stockCounts.branchId)))
    .limit(1);

  if (!count) return null;

  const lines = await db
    .select({
      id: stockCountLines.id,
      batchId: stockCountLines.batchId,
      expectedQty: stockCountLines.expectedQty,
      countedQty: stockCountLines.countedQty,
      reason: stockCountLines.reason,
      lotNumber: batches.lotNumber,
      expiryDate: batches.expiryDate,
      batchStatus: batches.status,
      itemId: items.id,
      code: items.code,
      genericName: items.genericName,
      strength: items.strength,
      unit: items.unit,
      drugClass: items.drugClass,
    })
    .from(stockCountLines)
    .innerJoin(batches, eq(batches.id, stockCountLines.batchId))
    .innerJoin(items, eq(items.id, stockCountLines.itemId))
    .where(eq(stockCountLines.countId, countId))
    .orderBy(asc(items.genericName), asc(batches.expiryDate));

  return { ...count, lines };
}

export async function saveCountLine(input: {
  lineId: string;
  countedQty: number | null;
  reason?: string | null;
}) {
  const session = await assertPermission("stock.count");
  const db = await getDb();
  const [line] = await db
    .select({ countId: stockCountLines.countId })
    .from(stockCountLines)
    .where(eq(stockCountLines.id, input.lineId))
    .limit(1);
  if (!line) throw new CountError("line_not_found");
  await assertCount(session, line.countId);

  return db.transaction(async (tx) =>
    recordCount(tx as unknown as typeof db, { ...input, actorId: session.user.id }),
  );
}

/**
 * Posts the count. This is the one action here that moves stock, so it carries
 * the audit entry that names how many batches it corrected.
 */
export async function postStockCount(countId: string) {
  const session = await assertPermission("stock.count");
  await assertPermission("stock.adjust");
  const db = await getDb();
  await assertCount(session, countId);

  const result = await db.transaction(async (tx) =>
    postCount(tx as unknown as typeof db, { countId, actorId: session.user.id }),
  );

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "stock.count_posted",
    entityType: "stock_counts",
    entityId: countId,
    after: { adjusted: result.adjusted },
  });

  return result;
}

export async function cancelStockCount(countId: string) {
  const session = await assertPermission("stock.count");
  const db = await getDb();
  await assertCount(session, countId);

  const result = await db.transaction(async (tx) =>
    cancelCount(tx as unknown as typeof db, { countId, actorId: session.user.id }),
  );

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "stock.count_cancelled",
    entityType: "stock_counts",
    entityId: countId,
  });

  return result;
}

/** Categories with something countable in them, for the new-count form. */
export async function countableCategories() {
  const { branch } = await assertPermission("stock.count");
  const db = await getDb();

  return db
    .select({
      id: categories.id,
      name: categories.name,
      batches: sql<number>`count(${batches.id})::int`,
    })
    .from(categories)
    .leftJoin(items, eq(items.categoryId, categories.id))
    .leftJoin(
      batches,
      and(eq(batches.itemId, items.id), eq(batches.branchId, branch.shelfId), sql`${batches.status} in ('active','quarantined','expired')`),
    )
    .where(listedAt(categories, branch.id))
    .groupBy(categories.id, categories.name)
    .orderBy(asc(categories.name));
}
