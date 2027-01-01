import "server-only";

import { and, asc, desc, eq, gt, isNull, ne, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/db";
import type { Database } from "@/db/client";
import { batches, branches, items, stockTransfers, users } from "@/db/schema";
import { can } from "@/lib/auth/permissions";
import type { ActiveSession } from "@/lib/auth/session";
import { allBranches, branchCard } from "@/lib/branches/branches";
import { clinicsSeparate } from "@/lib/branches/separate";
import { recordAudit } from "@/lib/audit";
import { today } from "@/lib/format/date";
import { matchesItem } from "@/lib/stock/item-search";
import { LedgerError } from "@/lib/stock/ledger";
import {
  cancelTransfer, receiveTransfer, sendTransfer, TransferError, transferLines, TRANSFER_RESTRICTED_CLASSES, type SendRequest,
} from "@/lib/stock/transfer";
import { isMyShelf, onMyShelves } from "./branches";
import { assertPermission } from "./session";

export { LedgerError, TransferError };

/**
 * Stock on its way between clinics. Sending is done from the clinic that is
 * open; receiving by somebody who works where it arrives, and cancelling by
 * somebody who works where it left. Either of them may read it.
 */

const [from, to] = [alias(branches, "from_clinic"), alias(branches, "to_clinic")];
const [sender, receiver, canceller] = [alias(users, "sender"), alias(users, "receiver"), alias(users, "canceller")];
const called = (table: typeof from | typeof to) =>
  sql<string>`coalesce(nullif(${table.name}, ''), (select business_name from settings where id = 1), '')`;
const openOnly = and(isNull(stockTransfers.receivedAt), isNull(stockTransfers.cancelledAt));

const select = (db: Database) =>
  db
    .select({
      id: stockTransfers.id, number: stockTransfers.transferNumber, fromId: stockTransfers.fromBranchId, toId: stockTransfers.toBranchId,
      from: called(from), to: called(to), notes: stockTransfers.notes, sentAt: stockTransfers.sentAt, sentBy: sender.fullName,
      receivedAt: stockTransfers.receivedAt, receivedBy: receiver.fullName, cancelledAt: stockTransfers.cancelledAt, cancelledBy: canceller.fullName,
      cancelReason: stockTransfers.cancelReason,
      products: sql<number>`(select count(distinct l.item_id) from stock_transfer_lines l where l.transfer_id = "stock_transfers"."id")::int`,
      units: sql<number>`(select coalesce(sum(l.qty), 0) from stock_transfer_lines l where l.transfer_id = "stock_transfers"."id")::int`,
    })
    .from(stockTransfers)
    .innerJoin(from, eq(from.id, stockTransfers.fromBranchId))
    .innerJoin(to, eq(to.id, stockTransfers.toBranchId))
    .innerJoin(sender, eq(sender.id, stockTransfers.sentBy))
    .leftJoin(receiver, eq(receiver.id, stockTransfers.receivedBy))
    .leftJoin(canceller, eq(canceller.id, stockTransfers.cancelledBy));

const touches = (shelfId: string) => or(eq(stockTransfers.fromBranchId, shelfId), eq(stockTransfers.toBranchId, shelfId));

/** What came to and left the clinic that is open, the ones still on their way first. */
export async function listTransfers(limit = 100) {
  const { branch } = await assertPermission("stock.transfer");
  const db = await getDb();
  const rows = await select(db)
    .where(touches(branch.shelfId))
    .orderBy(desc(sql`${stockTransfers.receivedAt} is null and ${stockTransfers.cancelledAt} is null`), desc(stockTransfers.sentAt))
    .limit(limit);
  return rows.map((row) => ({ ...row, incoming: row.toId === branch.shelfId }));
}

/** How many are waiting to be received here. */
export async function incomingTransfers(): Promise<number> {
  const { branch } = await assertPermission("stock.transfer");
  const db = await getDb();
  return db.$count(stockTransfers, and(eq(stockTransfers.toBranchId, branch.shelfId), openOnly));
}

export async function getTransfer(id: string) {
  const session = await assertPermission("stock.transfer");
  const db = await getDb();
  const [row] = await select(db)
    .where(and(eq(stockTransfers.id, id), or(onMyShelves(session, stockTransfers.fromBranchId), onMyShelves(session, stockTransfers.toBranchId))));
  if (!row) return null;
  const [lines, sentFrom, sentTo] = await Promise.all([transferLines(db, id), branchCard(db, row.fromId), branchCard(db, row.toId)]);
  const waiting = !row.receivedAt && !row.cancelledAt;
  const costs = can(session.grant, "reports.financial");
  return {
    ...row,
    lines: lines.map(({ unitCost, ...line }) => ({ ...line, value: costs ? unitCost * line.qty : null })),
    addresses: { from: sentFrom, to: sentTo },
    incoming: row.toId === session.branch.shelfId,
    mayReceive: waiting && isMyShelf(session, row.toId),
    mayCancel: waiting && isMyShelf(session, row.fromId),
  };
}

/** Where the clinic that is open can send to: every other shelf in the business. */
export async function transferTargets() {
  const { branch } = await assertPermission("stock.transfer");
  const db = await getDb();
  const all = (await clinicsSeparate(db)) ? [] : await allBranches(db);
  return { from: all.find((b) => b.id === branch.shelfId)?.name ?? branch.name, to: all.filter((b) => b.id === b.shelfId && b.id !== branch.shelfId).map(({ id, name }) => ({ id, name })) };
}

/** Products on the open clinic's shelf that may be sent, with the batches they stand in, soonest to expire first. */
export async function findToSend(query: string) {
  const { branch } = await assertPermission("stock.transfer");
  const text = query.trim().slice(0, 120);
  if (text.length < 2) return [];
  const db = await getDb();
  const onShelf = and(eq(batches.branchId, branch.shelfId), eq(batches.status, "active"), gt(batches.qtyRemaining, 0), gt(batches.expiryDate, today()));
  const found = await db
    .select({ id: items.id, name: sql<string>`trim(${items.genericName} || ' ' || coalesce(${items.strength}, ''))`, code: items.code, unit: items.unit })
    .from(items)
    .where(
      and(
        ne(items.status, "archived"), notInArray(items.drugClass, [...TRANSFER_RESTRICTED_CLASSES]), matchesItem(text),
        sql`exists (select 1 from ${batches} where ${batches.itemId} = "items"."id" and ${onShelf})`,
      ),
    )
    .orderBy(asc(sql`lower(${items.genericName})`), asc(items.strength))
    .limit(12);
  if (found.length === 0) return [];
  const stock = await db
    .select({ id: batches.id, itemId: batches.itemId, lotNumber: batches.lotNumber, expiryDate: batches.expiryDate, qty: batches.qtyRemaining })
    .from(batches)
    .where(and(onShelf, sql`${batches.itemId} in ${found.map((item) => item.id)}`))
    .orderBy(asc(batches.expiryDate), asc(batches.receivedDate));
  return found.map((item) => ({ ...item, batches: stock.filter((batch) => batch.itemId === item.id) }));
}
export type ToSend = Awaited<ReturnType<typeof findToSend>>[number];

async function write<T extends { id: string; transferNumber: string }>(
  action: string,
  run: (tx: Database, session: ActiveSession) => Promise<T>,
  after: Record<string, unknown>,
) {
  const session = await assertPermission("stock.transfer");
  const db = await getDb();
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Database;
    const done = await run(tx, session);
    await recordAudit(
      {
        userId: session.user.id, actorLabel: session.user.username, action: `stock.${action}`, entityType: "stock_transfers", entityId: done.id,
        after: { transferNumber: done.transferNumber, ...after },
      },
      tx,
    );
    return { id: done.id, number: done.transferNumber };
  });
}

export async function createTransfer(input: Pick<SendRequest, "toBranchId" | "lines" | "notes">) {
  return write(
    "transfer_sent",
    (tx, session) => sendTransfer(tx, { ...input, fromBranchId: session.branch.id, actorId: session.user.id }),
    { to: input.toBranchId, lines: input.lines },
  );
}

/** Refused as if it were not there, for somebody who works at neither end or only at the other one. */
async function assertEnd(tx: Database, session: ActiveSession, id: string, end: "fromBranchId" | "toBranchId") {
  const there = await tx.$count(stockTransfers, and(eq(stockTransfers.id, id), onMyShelves(session, stockTransfers[end])));
  if (there === 0) throw new TransferError("transfer_not_found");
}

export async function acceptTransfer(id: string) {
  return write("transfer_received", async (tx, session) => {
    await assertEnd(tx, session, id, "toBranchId");
    return receiveTransfer(tx, { transferId: id, actorId: session.user.id });
  }, {});
}

export async function callBackTransfer(id: string, reason: string) {
  return write("transfer_cancelled", async (tx, session) => {
    await assertEnd(tx, session, id, "fromBranchId");
    return cancelTransfer(tx, { transferId: id, reason, actorId: session.user.id });
  }, { reason });
}

/** Whether there is anywhere to send to: with one shelf, or clinics that are kept separate, there is no such thing as a transfer. */
export async function hasOtherShelves(): Promise<boolean> {
  const { branch } = await assertPermission("stock.transfer");
  const db = await getDb();
  if (await clinicsSeparate(db)) return false;
  const all = await allBranches(db);
  return all.some((b) => b.shelfId !== branch.shelfId);
}
