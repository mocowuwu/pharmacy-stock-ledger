import { randomUUID } from "node:crypto";
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { batches, branches, items, stockTransferLines, stockTransfers } from "@/db/schema";
import { shelfOf } from "@/lib/branches/branches";
import { clinicsSeparate } from "@/lib/branches/separate";
import { isExpired, today } from "@/lib/format/date";
import { applyMovement, type TerminalStatus } from "./ledger";
import { lockNumberSeries } from "./numbering";

/**
 * Stock going from one clinic's shelf to another's.
 *
 * Two steps, because it is two moments and usually two people. Sending takes it
 * off the first shelf at once: nobody can sell what is already in a van.
 * Receiving puts it on the second as a child of the batch it left, with the same
 * lot number, expiry date, supplier and cost, so a recall still finds every
 * strip. What never arrived is cancelled with a reason, and goes back.
 *
 * It is neither a delivery nor a loss, and the business holds exactly what it
 * held before, so it stays out of the supplier and the expiry-loss figures.
 */

export type TransferErrorCode =
  | "transfer_empty"
  | "transfer_same_shelf"
  | "transfer_restricted"
  | "transfer_not_here"
  | "transfer_not_found"
  | "transfer_decided"
  | "transfer_clinic"
  | "transfer_separate"
  | "invalid_quantity"
  | "reason_required";

export class TransferError extends Error {
  constructor(readonly code: TransferErrorCode, readonly detail?: Record<string, string>) {
    super(code);
    this.name = "TransferError";
  }
}

/**
 * Never moved here. Between two addresses these need their own order and their
 * own entry in the government's reporting, which this app does not keep.
 */
export const TRANSFER_RESTRICTED_CLASSES = ["narkotika", "psikotropika"] as const;

/** The ledger's `ref_type` for both ends of a transfer. */
export const TRANSFER_REF = "stock_transfers";

export async function nextTransferNumber(tx: Database, on: string): Promise<string> {
  await lockNumberSeries(tx, "stock_transfer", on);
  const prefix = `P${on.replaceAll("-", "").slice(2)}`; // PYYMMDD, for pindah
  const [last] = await tx
    .select({ number: stockTransfers.transferNumber })
    .from(stockTransfers)
    .where(sql`${stockTransfers.transferNumber} like ${`${prefix}-%`}`)
    .orderBy(desc(stockTransfers.transferNumber))
    .limit(1);
  const seq = last ? Number(last.number.split("-")[1]) + 1 : 1;
  return `${prefix}-${String(seq).padStart(4, "0")}`;
}

export type SendRequest = {
  fromBranchId: string;
  toBranchId: string;
  lines: Array<{ batchId: string; qty: number }>;
  notes?: string | null;
  actorId: string;
};

/** Takes the stock off the sending clinic's shelf and writes the transfer that says where it went. */
export async function sendTransfer(tx: Database, request: SendRequest) {
  // Each clinic's products are its own: there is nothing on the other list for this to arrive as.
  if (await clinicsSeparate(tx)) throw new TransferError("transfer_separate");
  const wanted = new Map<string, number>();
  for (const line of request.lines) {
    if (!Number.isInteger(line.qty) || line.qty <= 0) throw new TransferError("invalid_quantity");
    wanted.set(line.batchId, (wanted.get(line.batchId) ?? 0) + line.qty);
  }
  if (wanted.size === 0) throw new TransferError("transfer_empty");

  // Held until it is written, so neither clinic is closed or changes shelf meanwhile.
  const ends = await tx
    .select({ id: branches.id, archivedAt: branches.archivedAt })
    .from(branches)
    .where(inArray(branches.id, [request.fromBranchId, request.toBranchId]))
    .orderBy(asc(branches.id))
    .for("share");
  if (ends.length !== 2 || ends.some((end) => end.archivedAt)) throw new TransferError("transfer_clinic");
  const [from, to] = [await shelfOf(tx, request.fromBranchId), await shelfOf(tx, request.toBranchId)];
  if (from === to) throw new TransferError("transfer_same_shelf");

  const held = await tx
    .select({ id: batches.id, itemId: batches.itemId, branchId: batches.branchId, name: items.genericName, drugClass: items.drugClass })
    .from(batches)
    .innerJoin(items, eq(items.id, batches.itemId))
    .where(inArray(batches.id, [...wanted.keys()]))
    // Batches in one order everywhere, so two people sending cannot deadlock.
    .orderBy(asc(batches.id))
    .for("update", { of: batches });
  if (held.length !== wanted.size || held.some((batch) => batch.branchId !== from)) throw new TransferError("transfer_not_here");
  const barred = held.find((batch) => (TRANSFER_RESTRICTED_CLASSES as readonly string[]).includes(batch.drugClass));
  if (barred) throw new TransferError("transfer_restricted", { item: barred.name });

  const id = randomUUID();
  for (const batch of held) {
    await applyMovement(tx, {
      batchId: batch.id, type: "transfer_out", qtyDelta: -wanted.get(batch.id)!, performedBy: request.actorId, refType: TRANSFER_REF, refId: id,
    });
  }
  const [transfer] = await tx
    .insert(stockTransfers)
    .values({
      // Named by the clinics whose shelves they are, so one that shares a shelf sees the same list.
      id, transferNumber: await nextTransferNumber(tx, today()), fromBranchId: from, toBranchId: to,
      notes: request.notes?.trim().slice(0, 500) || null, sentBy: request.actorId,
    })
    .returning();
  await tx.insert(stockTransferLines).values(held.map((batch) => ({ transferId: id, itemId: batch.itemId, batchId: batch.id, qty: wanted.get(batch.id)! })));
  return transfer;
}

async function lockOnTheRoad(tx: Database, transferId: string) {
  const [transfer] = await tx.select().from(stockTransfers).where(eq(stockTransfers.id, transferId)).for("update");
  if (!transfer) throw new TransferError("transfer_not_found");
  if (transfer.receivedAt || transfer.cancelledAt) throw new TransferError("transfer_decided");
  const lines = await tx.select().from(stockTransferLines).where(eq(stockTransferLines.transferId, transferId)).orderBy(asc(stockTransferLines.batchId));
  return { transfer, lines };
}

/**
 * Puts it on the receiving clinic's shelf, all of it. If a strip is missing the
 * whole still arrives here and is written off or corrected there, by name and
 * with a reason: a transfer that quietly shrank would be a loss nobody signed.
 */
export async function receiveTransfer(tx: Database, input: { transferId: string; actorId: string }) {
  const { transfer, lines } = await lockOnTheRoad(tx, input.transferId);
  const shelfId = await shelfOf(tx, transfer.toBranchId);
  for (const line of lines) {
    const [source] = await tx.select().from(batches).where(eq(batches.id, line.batchId)).for("update");
    // What happened to the lot while it was on its way happened to these too.
    const status: TerminalStatus | null = source.status === "quarantined" ? "quarantined" : isExpired(source.expiryDate) ? "expired" : null;
    const [batch] = await tx
      .insert(batches)
      .values({
        branchId: shelfId, itemId: source.itemId, lotNumber: source.lotNumber, expiryDate: source.expiryDate, supplierId: source.supplierId,
        receivedDate: today(), qtyReceived: line.qty, qtyRemaining: 0, unitCost: source.unitCost, isLegacy: source.isLegacy,
        parentBatchId: source.id, transferId: transfer.id, receivedBy: input.actorId,
      })
      .returning({ id: batches.id });
    await applyMovement(tx, {
      batchId: batch.id, type: "transfer_in", qtyDelta: line.qty, performedBy: input.actorId, refType: TRANSFER_REF, refId: transfer.id, setStatus: status,
    });
    await tx.update(stockTransferLines).set({ targetBatchId: batch.id }).where(eq(stockTransferLines.id, line.id));
  }
  await tx.update(stockTransfers).set({ receivedAt: new Date(), receivedBy: input.actorId }).where(eq(stockTransfers.id, transfer.id));
  return transfer;
}

/** It never left, or came back: everything returns to the batches it was taken from. */
export async function cancelTransfer(tx: Database, input: { transferId: string; reason: string; actorId: string }) {
  const reason = input.reason.trim().slice(0, 300);
  if (!reason) throw new TransferError("reason_required");
  const { transfer, lines } = await lockOnTheRoad(tx, input.transferId);
  for (const line of lines) {
    await applyMovement(tx, {
      batchId: line.batchId, type: "transfer_in", qtyDelta: line.qty, performedBy: input.actorId, reason, refType: TRANSFER_REF, refId: transfer.id,
    });
  }
  await tx
    .update(stockTransfers)
    .set({ cancelledAt: new Date(), cancelledBy: input.actorId, cancelReason: reason })
    .where(eq(stockTransfers.id, transfer.id));
  return transfer;
}

/** What is on a transfer, for its page and its paper. */
export function transferLines(tx: Database, transferId: string) {
  return tx
    .select({
      id: stockTransferLines.id, batchId: stockTransferLines.batchId, targetBatchId: stockTransferLines.targetBatchId, qty: stockTransferLines.qty,
      itemId: items.id, code: items.code, name: sql<string>`trim(${items.genericName} || ' ' || coalesce(${items.strength}, ''))`, brand: items.brandName, unit: items.unit,
      drugClass: items.drugClass, lotNumber: batches.lotNumber, expiryDate: batches.expiryDate, unitCost: batches.unitCost,
    })
    .from(stockTransferLines)
    .innerJoin(items, eq(items.id, stockTransferLines.itemId))
    .innerJoin(batches, eq(batches.id, stockTransferLines.batchId))
    .where(eq(stockTransferLines.transferId, transferId))
    .orderBy(asc(items.genericName), asc(batches.expiryDate));
}
