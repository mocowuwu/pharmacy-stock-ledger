import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { batches, stockCounts, stockTransfers, tickets } from "@/db/schema";

/**
 * What a clinic still has going on: the batches on its own shelf, a count under
 * way, stock on the road, visits not finished. Asked before it is closed, or
 * before it gives its shelf up for somebody else's.
 */
export async function branchHoldings(tx: Database, branchId: string) {
  const [stock, counts, transfers, [visits]] = [
    await tx.$count(batches, and(eq(batches.branchId, branchId), gt(batches.qtyRemaining, 0))),
    await tx.$count(stockCounts, and(eq(stockCounts.branchId, branchId), eq(stockCounts.status, "counting"))),
    await tx.$count(
      stockTransfers,
      and(
        isNull(stockTransfers.receivedAt), isNull(stockTransfers.cancelledAt),
        or(eq(stockTransfers.fromBranchId, branchId), eq(stockTransfers.toBranchId, branchId)),
      ),
    ),
    await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(tickets)
      .where(and(eq(tickets.branchId, branchId), inArray(tickets.status, ["requested", "scheduled", "checked_in"]))),
  ];
  return { stock, counts, transfers, visits: visits.n };
}
