import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool, type PoolClient } from "pg";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import * as schema from "@/db/schema";
import { batches, items, suppliers, users } from "@/db/schema";
import { hashPassword } from "@/lib/auth/password";
import { commitSale, SaleError } from "@/lib/stock/sale";
import { cancelTransfer, receiveTransfer, sendTransfer } from "@/lib/stock/transfer";
import { saveBranch } from "@/lib/clinic/catalogue";
import { applyMovement, findLedgerDrift, receiveStock, type Executor } from "@/lib/stock/ledger";
import { addDays, today } from "@/lib/format/date";
import { commitHistoryRows, HistoryImportError, type ValidatedHistoryRow } from "@/lib/history/import";
import { seedClinic } from "./helpers/clinic";
import { loadSettings } from "@/lib/clinic/book";
import { closeTicket, openTransaction, redeemable, saveCheckoutLines, type ExtraLine } from "@/lib/clinic/checkout";
import { bookOnline } from "@/lib/clinic/online";
import { ClinicError } from "@/lib/clinic/errors";

/**
 * Real concurrency, which needs a real Postgres server.
 *
 * PGlite serves a single connection, so `SELECT ... FOR UPDATE` parses and runs
 * but never contends. These tests skip unless CONCURRENCY_DATABASE_URL points
 * at a Postgres server:
 *
 *   brew services start postgresql@18
 *   createdb pharmacy_concurrency
 *   CONCURRENCY_DATABASE_URL=postgres://127.0.0.1:5432/pharmacy_concurrency npm test
 *
 * **They are written to contend deliberately, not to hope for a race.** An
 * earlier version fired several sales with `Promise.allSettled` and asserted
 * the outcome; it passed with the row locks removed from both `sale.ts` and
 * `ledger.ts`, because the work inside each transaction takes about a
 * millisecond and the two never actually overlapped. A test that passes when
 * the thing it tests is deleted is worse than no test: it is a claim of safety
 * with nothing behind it.
 *
 * So each test below opens a real transaction, takes the batch lock itself, and
 * only then lets the application code run. The contended path is guaranteed
 * rather than likely.
 *
 * These were then checked by deleting the locks and confirming the tests fail.
 * What that exercise showed is worth recording: the sale path is protected
 * twice over. `commitSale` locks the batches it allocates from, and
 * `applyMovement` locks the batch again before moving it, so removing either
 * one on its own changes nothing -- the other still serialises the tills. Only
 * with both gone do these tests fail, which is the honest claim to make about
 * them. Neither lock is redundant, though: `applyMovement` is the chokepoint
 * every other path goes through, and receiving, adjustments, returns and
 * disposals have no second lock behind them.
 */
const URL = process.env.CONCURRENCY_DATABASE_URL;

/** Long enough that a query which is not blocked would certainly have finished. */
const BLOCKED_FOR_MS = 300;

describe.skipIf(!URL)("two tills at once", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let cashierA: string;
  let cashierB: string;
  let supplierId: string;

  const ex = () => db as unknown as Executor;

  beforeAll(async () => {
    // Room for the blocker plus every contender, or the test would deadlock on
    // the pool rather than on the row and prove nothing.
    pool = new Pool({ connectionString: URL, max: 16 });
    db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: "./drizzle" });

    await db.execute(
      "truncate table stock_movements, sale_lines, sales, batches, items, suppliers, users restart identity cascade",
    );

    const hash = await hashPassword("a-long-enough-password");
    [{ id: cashierA }] = await db.insert(users)
      .values({ username: "kasir_a", fullName: "Kasir A", passwordHash: hash })
      .returning({ id: users.id });
    [{ id: cashierB }] = await db.insert(users)
      .values({ username: "kasir_b", fullName: "Kasir B", passwordHash: hash })
      .returning({ id: users.id });
    [{ id: supplierId }] = await db.insert(suppliers)
      .values({ name: "PT Sumber Sehat" })
      .returning({ id: suppliers.id });
  });

  afterAll(async () => {
    await pool?.end();
  });

  async function itemWithStock(code: string, qty: number) {
    const [item] = await db
      .insert(items)
      .values({
        code, genericName: `Item ${code}`, form: "tablet",
        unit: "tablet", drugClass: "bebas", defaultPrice: 1_000,
      })
      .returning({ id: items.id });

    const { batchId } = await receiveStock(ex(), {
      branchId: MAIN_BRANCH_ID,
      itemId: item.id,
      lotNumber: `${code}-1`,
      expiryDate: addDays(today(), 365),
      supplierId,
      receivedDate: today(),
      qty,
      unitCost: 500,
      performedBy: cashierA,
    });
    return { itemId: item.id, batchId };
  }

  const sell = (actorId: string, itemId: string, qty: number) =>
    db.transaction(async (tx) =>
      commitSale(tx as unknown as Executor, {
        branchId: MAIN_BRANCH_ID,
        actorId,
        lines: [{ itemId, qty, unitPrice: 1_000 }],
        paymentMethod: "tunai",
      }),
    );

  /**
   * Holds an exclusive lock on one batch until released.
   *
   * This is the starting gun. Everything queued behind it is provably waiting
   * on the row rather than merely likely to be.
   */
  async function holdBatchLock(batchId: string) {
    const client: PoolClient = await pool.connect();
    await client.query("begin");
    await client.query("select id from batches where id = $1 for update", [batchId]);
    return async () => {
      await client.query("commit");
      client.release();
    };
  }

  const settled = async (promise: Promise<unknown>) => {
    let done = false;
    void promise.then(
      () => (done = true),
      () => (done = true),
    );
    await new Promise((resolve) => setTimeout(resolve, BLOCKED_FOR_MS));
    return done;
  };

  it("makes a movement wait for the batch lock rather than reading past it", async () => {
    const { batchId } = await itemWithStock("LOCK", 10);

    const release = await holdBatchLock(batchId);

    const movement = db.transaction(async (tx) =>
      applyMovement(tx as unknown as Executor, {
        batchId,
        type: "adjust",
        qtyDelta: -1,
        performedBy: cashierA,
        reason: "Uji kunci",
      }),
    );

    // With the lock gone this resolves immediately against stale data, which is
    // exactly the bug the lock exists to prevent.
    expect(await settled(movement)).toBe(false);

    await release();
    await expect(movement).resolves.toMatchObject({ qtyAfter: 9 });
  });

  it("lets exactly one of two tills sell the last box", async () => {
    const { itemId, batchId } = await itemWithStock("LAST", 1);

    // Both tills are started while the row is locked, so both are inside
    // `commitSale` and waiting before either can read the quantity.
    const release = await holdBatchLock(batchId);
    const attempts = [sell(cashierA, itemId, 1), sell(cashierB, itemId, 1)];
    const results = Promise.allSettled(attempts);

    expect(await settled(results)).toBe(false);
    await release();

    const outcome = await results;
    const ok = outcome.filter((r) => r.status === "fulfilled");
    const failed = outcome.filter((r) => r.status === "rejected");

    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect((failed[0] as PromiseRejectedResult).reason).toBeInstanceOf(SaleError);
    expect((failed[0] as PromiseRejectedResult).reason.code).toBe("insufficient_stock");

    const [row] = await db
      .select({ q: batches.qtyRemaining })
      .from(batches)
      .where(eq(batches.id, batchId));
    expect(row.q).toBe(0);
    expect(await findLedgerDrift(ex())).toHaveLength(0);
  });

  it("never goes negative when more tills want stock than there is stock", async () => {
    const { itemId, batchId } = await itemWithStock("BURST", 20);

    const release = await holdBatchLock(batchId);
    // Ten tills, three units each: thirty wanted, twenty available.
    const attempts = Array.from({ length: 10 }, (_, i) =>
      sell(i % 2 === 0 ? cashierA : cashierB, itemId, 3),
    );
    const results = Promise.allSettled(attempts);

    expect(await settled(results)).toBe(false);
    await release();

    const outcome = await results;
    const succeeded = outcome.filter((r) => r.status === "fulfilled").length;

    // Six sales of three fit into twenty; the remaining four must be refused,
    // and the two leftover units must still be on the shelf.
    expect(succeeded).toBe(6);
    for (const failure of outcome.filter((r) => r.status === "rejected")) {
      expect((failure as PromiseRejectedResult).reason).toBeInstanceOf(SaleError);
    }

    const [row] = await db
      .select({ q: batches.qtyRemaining })
      .from(batches)
      .where(eq(batches.id, batchId));

    expect(row.q).toBe(2);
    expect(await findLedgerDrift(ex())).toHaveLength(0);
  });

  /** Holds one number series' lock for today, like a commit in progress. */
  async function holdSeries(series: string) {
    const client: PoolClient = await pool.connect();
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(hashtext($1)::bigint)", [`${series}:${today()}`]);
    return async () => {
      await client.query("commit");
      client.release();
    };
  }

  const importFile = (fileHash: string) => {
    const rows: ValidatedHistoryRow[] = [
      {
        row: 2,
        soldOn: addDays(today(), -40),
        receiptNumber: "N1",
        itemId: null,
        itemName: "Obat Lama",
        qty: 1,
        unitPrice: 1_000,
        lineTotal: 1_000,
        unitCost: null,
        paymentMethod: null,
        cashierName: null,
      },
    ];
    return db.transaction((tx) =>
      commitHistoryRows(tx as unknown as Executor, { branchId: MAIN_BRANCH_ID, actorId: cashierA, rows, fileHash, fileName: null }),
    );
  };

  it("refuses the second of two simultaneous imports of one file by name, not by database error", async () => {
    // Both commits pass the duplicate check in the preview before either has
    // written anything; only the number-series lock puts them in a queue.
    const release = await holdSeries("history");
    const results = Promise.allSettled([importFile("same-file"), importFile("same-file")]);
    expect(await settled(results)).toBe(false);
    await release();

    const outcome = await results;
    expect(outcome.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const [failure] = outcome.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(failure.reason).toBeInstanceOf(HistoryImportError);
    expect(failure.reason.code).toBe("already_imported");
  });

  it("numbers simultaneous imports of different files one after the other", async () => {
    const release = await holdSeries("history");
    const results = Promise.allSettled(["file-a", "file-b", "file-c"].map(importFile));
    expect(await settled(results)).toBe(false);
    await release();

    const numbers = (await results).map(
      (r) => (r as PromiseFulfilledResult<{ importNumber: string }>).value.importNumber,
    );
    expect(new Set(numbers).size).toBe(3);
  });

  it("never issues one sale number twice", async () => {
    const { itemId, batchId } = await itemWithStock("NUMS", 100);

    const release = await holdBatchLock(batchId);
    const results = Promise.allSettled(
      Array.from({ length: 10 }, () => sell(cashierA, itemId, 1)),
    );
    expect(await settled(results)).toBe(false);
    await release();

    const outcome = await results;
    const numbers = outcome
      .filter((r) => r.status === "fulfilled")
      .map((r) => (r as PromiseFulfilledResult<{ saleNumber: string }>).value.saleNumber);

    // Two receipts carrying one number would be worse than a refused sale, so
    // the unique index refuses instead of allowing it. Whatever got through
    // must be distinct.
    expect(new Set(numbers).size).toBe(numbers.length);
    expect(numbers.length).toBeGreaterThan(0);
    expect(await findLedgerDrift(ex())).toHaveLength(0);
  });

  /** Stock between two clinics: sent once, received once, and never sold on its way out. */
  describe("a transfer between clinics", () => {
    let there: string;
    const inTx = <T>(run: (tx: Executor) => Promise<T>) => db.transaction((tx) => run(tx as unknown as Executor));
    const send = (batchId: string, qty: number) =>
      inTx((tx) => sendTransfer(tx, { fromBranchId: MAIN_BRANCH_ID, toBranchId: there, lines: [{ batchId, qty }], actorId: cashierA }));
    const codes = (results: PromiseSettledResult<unknown>[]) =>
      results.map((r) => (r.status === "fulfilled" ? "ok" : (r.reason as { code: string }).code)).sort();

    beforeAll(async () => {
      await db.execute("truncate table stock_transfer_lines, stock_transfers cascade");
      await db.delete(schema.branches).where(ne(schema.branches.id, MAIN_BRANCH_ID));
      ({ id: there } = await saveBranch(ex(), { name: "Utara", online: false }));
    });

    it("is received by one of two people pressing at once", async () => {
      const { batchId } = await itemWithStock("KIRIM", 10);
      const transfer = await send(batchId, 4);
      const client = await pool.connect();
      await client.query("begin");
      await client.query("select id from stock_transfers where id = $1 for update", [transfer.id]);
      const results = Promise.allSettled([
        inTx((tx) => receiveTransfer(tx, { transferId: transfer.id, actorId: cashierA })),
        inTx((tx) => receiveTransfer(tx, { transferId: transfer.id, actorId: cashierB })),
        inTx((tx) => cancelTransfer(tx, { transferId: transfer.id, reason: "Batal", actorId: cashierA })),
      ]);
      expect(await settled(results)).toBe(false);
      await client.query("commit");
      client.release();
      expect(codes(await results)).toEqual(["ok", "transfer_decided", "transfer_decided"]);
      const [total] = await db.select({ q: sql<number>`sum(${batches.qtyRemaining})::int` }).from(batches).where(eq(batches.lotNumber, "KIRIM-1"));
      expect(total.q).toBe(10);
      expect(await findLedgerDrift(ex())).toHaveLength(0);
    });

    it("and a sale never take the same strips, and two never take one number", async () => {
      const { itemId, batchId } = await itemWithStock("REBUT", 5);
      const release = await holdBatchLock(batchId);
      const results = Promise.allSettled([send(batchId, 3), sell(cashierB, itemId, 3)]);
      expect(await settled(results)).toBe(false);
      await release();
      expect(codes(await results)).toEqual(["insufficient_stock", "ok"]);

      const lots = [await itemWithStock("NOMOR1", 5), await itemWithStock("NOMOR2", 5), await itemWithStock("NOMOR3", 5)];
      const free = await holdSeries("stock_transfer");
      const sent = Promise.all(lots.map((lot) => send(lot.batchId, 1)));
      expect(await settled(sent)).toBe(false);
      await free();
      expect(new Set((await sent).map((t) => t.transferNumber)).size).toBe(3);
      expect(await findLedgerDrift(ex())).toHaveLength(0);
    });
  });

  /**
   * The clinic's shared things: an hour of somebody's time, the last session of
   * a package, a gift card. Each contender is queued behind the lock itself.
   */
  describe("the clinic", () => {
    let clinicSeed: Awaited<ReturnType<typeof seedClinic>>;
    const inTx = <T>(run: (tx: Executor) => Promise<T>) =>
      db.transaction((tx) => run(tx as unknown as Executor));

    beforeAll(async () => {
      await db.execute("truncate table clinic.service_categories, clinic.clients, clinic.settings cascade");
      clinicSeed = await seedClinic(ex());
      await loadSettings(ex(), MAIN_BRANCH_ID);
      await db.update(schema.clinicSettings).set({ onlineEnabled: true });
    });

    /** Holds whatever a statement locks until released. */
    async function hold(statement: string, params: unknown[]) {
      const client = await pool.connect();
      await client.query("begin");
      await client.query(statement, params);
      return async () => {
        await client.query("commit");
        client.release();
      };
    }

    async function contend(release: () => Promise<void>, runs: Array<Promise<unknown>>) {
      const results = Promise.allSettled(runs);
      expect(await settled(results)).toBe(false);
      await release();
      const outcome = await results;
      return {
        won: outcome.filter((r) => r.status === "fulfilled").length,
        codes: outcome
          .filter((r) => r.status === "rejected")
          .map((r) => (r.reason instanceof ClinicError ? r.reason.code : String(r.reason))),
      };
    }

    const ticketWith = (clientId: string | null, extras: ExtraLine[]) =>
      inTx(async (tx) => {
        const ticket = await openTransaction(tx, { branchId: MAIN_BRANCH_ID, clientId }, clinicSeed.ownerId);
        await saveCheckoutLines(
          tx, { ticketId: ticket.id, services: [], extras }, { id: clinicSeed.ownerId, mayPrice: true },
        );
        return ticket.id;
      });

    it("gives one slot to one of five people asking for it at once", async () => {
      const service = await clinicSeed.service({ employeeIds: [clinicSeed.dewi] });
      const day = addDays(today(), 10);
      const release = await hold("select pg_advisory_xact_lock(hashtext($1)::bigint)", [`clinic-book:${day}`]);
      const { won, codes } = await contend(
        release,
        Array.from({ length: 5 }, (_, i) =>
          inTx((tx) =>
            bookOnline(tx, {
              day, minute: 600, choices: [{ serviceId: service.id, employeeId: null }],
              client: { firstName: `Klien ${i}`, phone: `08120000100${i}` }, acceptPolicy: true,
            }),
          ),
        ),
      );
      expect(won).toBe(1);
      expect(codes).toEqual(Array(4).fill("slot_taken"));
    });

    it("spends the last session of a package once", async () => {
      const service = await clinicSeed.service();
      const pack = await clinicSeed.pack(service.id, 1, 100_000);
      const client = await clinicSeed.client("Sesi");
      const bought = await ticketWith(client.id, [{ kind: "package", packageId: pack.id, qty: 1 }]);
      await inTx((tx) =>
        closeTicket(tx, { ticketId: bought, payments: [{ tender: "tunai", amount: 100_000 }] }, { id: clinicSeed.ownerId }),
      );
      const [session] = await redeemable(ex(), client.id);
      const line: ExtraLine = {
        kind: "service", serviceId: service.id, employeeId: clinicSeed.dewi, qty: 1, redeemsItemId: session.itemId,
      };
      const visits = [await ticketWith(client.id, [line]), await ticketWith(client.id, [line])];
      const release = await hold("select id from clinic.client_package_items where id = $1 for update", [session.itemId]);
      const { won, codes } = await contend(
        release,
        visits.map((ticketId) => inTx((tx) => closeTicket(tx, { ticketId, payments: [] }, { id: clinicSeed.ownerId }))),
      );
      expect([won, codes]).toEqual([1, ["package_used_up"]]);
    });

    it("does not let two checkouts spend one gift card", async () => {
      const service = await clinicSeed.service({ price: 80_000 });
      const sold = await ticketWith(null, [{ kind: "gift_card", code: "RACE1234", amount: 100_000 }]);
      await inTx((tx) =>
        closeTicket(tx, { ticketId: sold, payments: [{ tender: "tunai", amount: 100_000 }] }, { id: clinicSeed.ownerId }),
      );
      const line: ExtraLine = { kind: "service", serviceId: service.id, employeeId: clinicSeed.dewi, qty: 1 };
      const visits = [await ticketWith(null, [line]), await ticketWith(null, [line])];
      const release = await hold("select id from clinic.gift_cards where code = $1 for update", ["RACE1234"]);
      const { won, codes } = await contend(
        release,
        visits.map((ticketId) =>
          inTx((tx) =>
            closeTicket(
              tx,
              { ticketId, payments: [{ tender: "gift_card", amount: 80_000, giftCardCode: "RACE1234" }] },
              { id: clinicSeed.ownerId },
            ),
          ),
        ),
      );
      expect([won, codes]).toEqual([1, ["gift_card_short"]]);
    });
  });
});
