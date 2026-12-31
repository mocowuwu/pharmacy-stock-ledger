import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { stockDebts } from "@/db/schema";

/**
 * Stock sold before it was in the books.
 *
 * A batch never goes below zero, so what the till sold that no batch held is
 * kept as a debt beside them. On-hand is the batches less what is owed, which
 * is how a shelf reads minus; `applyMovement` pays the debts, oldest first,
 * out of whatever sellable stock arrives next.
 */

/**
 * Serialises a shelf's debts for one item. Without it, a delivery committing
 * beside a sale could look for debts before the sale's was visible and leave it
 * unpaid with the stock sitting there. Taken after batch locks, before any
 * document number.
 */
export async function lockDebts(tx: Database, itemId: string, shelfId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`debt:${itemId}:${shelfId}`})::bigint)`);
}

/** Units still owed on one shelf, by item. */
export async function owedByItem(
  tx: Database,
  shelfId: string,
  itemIds: readonly string[],
): Promise<Map<string, number>> {
  if (itemIds.length === 0) return new Map();
  const rows = await tx
    .select({
      itemId: stockDebts.itemId,
      owed: sql<number>`sum(${stockDebts.qty} - ${stockDebts.settledQty})::int`,
    })
    .from(stockDebts)
    .where(
      and(
        eq(stockDebts.branchId, shelfId),
        inArray(stockDebts.itemId, [...itemIds]),
        isNull(stockDebts.cancelledAt),
        lt(stockDebts.settledQty, stockDebts.qty),
      ),
    )
    .groupBy(stockDebts.itemId);
  return new Map(rows.map((r) => [r.itemId, r.owed]));
}
