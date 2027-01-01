import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Database } from "@/db/client";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { clinicEmployees, employeePay, refunds, serviceCategories, services, ticketLines, tickets, users } from "@/db/schema";
import { openBackup, type Value } from "@/lib/clinic/orchid/bak";
import { runOrchid } from "@/lib/clinic/orchid/import";
import { readOrchid } from "@/lib/clinic/orchid/read";
import { calculatePay } from "@/lib/clinic/payroll";
import type { Executor } from "@/lib/stock/ledger";
import { createTestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";

/**
 * The app's payroll against what Orchid itself worked out, over every period a
 * real backup still holds a commission calculation for. Orchid keeps no wage
 * calculation with an amount in it, so commission and bonus are what can be
 * compared. `PAY_REPORT=<file>` writes the table; it names staff, so keep it
 * out of the repository.
 */
const BACKUP = process.env.ORCHID_BACKUP;

const num = (v: Value) => (typeof v === "number" ? v : 0);
const str = (v: Value) => (typeof v === "string" ? v.trim() : "");
const day = (v: Value) => (v instanceof Date ? v.toISOString().slice(0, 10) : "");

function load(zip: Uint8Array) {
  const db = openBackup(unzipSync(zip, { filter: (f) => f.name === "Database.bak" })["Database.bak"]);
  const all = (table: string) => db.read(table, db.columns(table).map((c) => c.name));
  const closed = new Map(all("tblTicketsSummary").filter((t) => t.fldTicketStatus === "Closed").map((t) => [num(t.fldTicketID), day(t.fldDateClosed)]));
  const lines = all("tblTicketsRow")
    .filter((r) => ["P", "S", "R"].includes(str(r.fldPS)) && closed.has(num(r.fldTicketID)))
    .map((r) => ({
      ticket: num(r.fldTicketID), day: closed.get(num(r.fldTicketID))!, employee: num(r.fldEmployeeID), code: str(r.fldID), kind: str(r.fldPS),
      price: num(r.fldPrice), qty: num(r.fldQuantity), used: num(r.fldQuantityUsed), percent: num(r.fldDiscountPercent), off: num(r.fldDiscountCurrency),
      basis: num(r.fldCommission), bonus: num(r.fldBonus),
    }));
  const details = all("tblPayrollComDetailsRow");
  // Orchid writes a new calculation every time the report is looked at: the
  // last one for a person and period is the one that stood.
  const latest = new Map(all("tblPayrollComDetailsSummary").map((s) => [`${num(s.fldEmployeeID)} ${day(s.fldFrom)} ${day(s.fldTo)}`, s]));
  const runs = [...latest.values()].flatMap((s) => {
    const rows = details.filter((d) => d.fldComDetailsID === s.fldComDetailsID);
    const rate = (type: "S" | "P") => {
      const found = rows.filter((d) => d.fldPSType === type).map((d) => /^(\d+(?:,\d+)?)%/u.exec(str(d.fldFormula))?.[1]).find(Boolean);
      if (found) return Number(found.replace(",", "."));
      // Lines of this sort and no formula: commission on them was off. None at
      // all: the run says nothing, so what stood last for this person does.
      return rows.some((d) => d.fldPSType === type) ? 0 : null;
    };
    // "commission off" for both: nothing was being paid.
    if (!rows.some((d) => d.fldFormula)) return [];
    return [{
      employee: num(s.fldEmployeeID), name: str(s.fldEmployeeName), from: day(s.fldFrom), to: day(s.fldTo), service: rate("S") as number, product: rate("P") as number, said: { service: rate("S"), product: rate("P") },
      commission: Math.round(rows.reduce((sum, d) => sum + num(d.fldCommission), 0)),
      // How far the tickets have moved since Orchid worked this out: lines added,
      // removed or repriced afterwards. Nothing else may separate the two.
      changed: 0, changedBonus: 0, freeReturns: 0,
      bonus: Math.round(rows.reduce((sum, d) => sum + num(d.fldBonus), 0)),
    }];
  });
  for (const run of runs) {
    for (const key of ["service", "product"] as const) {
      const last = [...runs].filter((r) => r.employee === run.employee && r.said[key] != null).sort((a, b) => a.to.localeCompare(b.to)).at(-1);
      run[key] = run.said[key] ?? last?.said[key] ?? 0;
    }
    const now = lines.filter((l) => l.employee === run.employee && l.day >= run.from && l.day <= run.to);
    const rate = (l: Line) => (l.kind === "S" ? run.service : run.product) / 100;
    run.changed = Math.round(now.reduce((sum, l) => sum + l.basis * rate(l), 0)) - run.commission;
    // Orchid turns the bonus of a return round, whatever sign the line holds.
    const bonusOf = (l: Line) => (l.kind === "S" && run.service ? (l.qty < 0 ? -Math.abs(l.bonus) : l.bonus) : 0);
    run.changedBonus = Math.round(now.reduce((sum, l) => sum + bonusOf(l), 0)) - run.bonus;
    // The one thing the app cannot do: refund a service that cost nothing, and
    // so take its bonus back.
    run.freeReturns = -now.filter((l) => l.qty < 0 && l.basis === 0).reduce((sum, l) => sum + bonusOf(l), 0);
  }
  return { lines, runs: runs.sort((a, b) => a.employee - b.employee || a.from.localeCompare(b.from) || a.to.localeCompare(b.to)) };
}

type Line = ReturnType<typeof load>["lines"][number];

/** What a line earns commission on: as the app takes it from the sale, or as Orchid stored it. */
const BASIS = {
  sale: (l: Line) => {
    const units = l.kind === "S" ? l.used : l.qty;
    return Math.round(l.price * (1 - l.percent / 100) * units - (l.qty ? (l.off / l.qty) * units : 0));
  },
  stored: (l: Line) => Math.round(l.basis),
};

async function calculate(zip: Uint8Array, basisOf: (l: Line) => number) {
  const { lines, runs } = load(zip);
  const { db, close } = await createTestDb();
  try {
    const c = await seedClinic(db as unknown as Executor);
    const tx = db as unknown as Executor;
    await db.transaction((t) =>
      runOrchid(t as unknown as Executor, readOrchid(zip), ["services", "employees", "pay", "bonuses"], {
        actorId: c.ownerId, branchId: MAIN_BRANCH_ID,
        account: async (inner, { username, fullName }) => {
          const [u] = await inner.insert(users).values({ username, fullName, passwordHash: "x" }).returning({ id: users.id });
          return { userId: u.id, password: "temporary" };
        },
      }),
    );

    // Staff and services Orchid has since deleted, whose past sales remain.
    const staff = new Map<number, string>();
    for (const run of runs) {
      if (staff.has(run.employee)) continue;
      const words = (s: string) => s.replace(/\s+/gu, " ").trim().toLowerCase();
      const known = (await db.select().from(clinicEmployees)).find((e) => words(e.displayName) === words(run.name));
      let userId = known?.userId;
      if (!userId) {
        const [u] = await db.insert(users).values({ username: `orchid${run.employee}`, fullName: run.name, passwordHash: "x" }).returning({ id: users.id });
        userId = u.id;
        await db.insert(clinicEmployees).values({ userId, displayName: run.name, createdBy: c.ownerId });
      }
      staff.set(run.employee, userId);
    }
    const [category] = await db.select().from(serviceCategories).limit(1);
    const imported = new Map((await db.select().from(services)).map((s) => [s.code.toUpperCase(), s]));
    // The import itself put every bonus on its service.
    const wanted = readOrchid(zip).items.filter((i) => !i.product && i.bonus);
    expect(wanted.map((i) => imported.get(i.code.toUpperCase())?.bonus)).toEqual(wanted.map((i) => i.bonus));
    const serviceIds = new Map<string, string>();
    // Orchid writes the bonus on the line, as it stood that day. The app reads
    // it from the service, so a service whose bonus has changed is here twice.
    const serviceFor = async (code: string, bonus: number) => {
      const key = `${code.toUpperCase()} ${bonus}`;
      let id = serviceIds.get(key);
      if (!id) {
        const own = imported.get(code.toUpperCase());
        if (own && own.bonus === bonus) id = own.id;
        else [{ id }] = await db.insert(services).values({ code: randomUUID(), name: code || "-", categoryId: category.id, price: 0, durationMinutes: 30, bonus, createdBy: c.ownerId }).returning({ id: services.id });
        serviceIds.set(key, id);
      }
      return id;
    };

    const byTicket = new Map<number, Line[]>();
    for (const l of lines) if (staff.has(l.employee)) byTicket.set(l.ticket, [...(byTicket.get(l.ticket) ?? []), l]);
    const at = (d: string) => new Date(`${d}T05:00:00Z`);
    for (const [number, rows] of byTicket) {
      const [ticket] = await db.insert(tickets).values({ ticketNumber: `O${number}`, status: "closed", createdBy: c.ownerId, closedBy: c.ownerId, closedAt: at(rows[0].day), total: 0 }).returning({ id: tickets.id });
      for (const l of rows) {
        const basis = basisOf(l);
        const units = Math.abs(l.kind === "S" ? l.used : l.qty);
        // Sold and not yet used: a service nobody did, which earns nothing yet.
        if (units === 0 && basis === 0) continue;
        const qty = Math.max(1, Math.round(units));
        const unitPrice = Math.max(Math.round(l.price), Math.ceil(Math.abs(basis) / qty));
        // Given back: a return, or a voucher Orchid wrote as a line below zero.
        const back = l.kind === "R" || basis < 0 || l.used < 0;
        const service = l.kind === "S" || (l.kind === "R" && imported.has(l.code.toUpperCase()));
        const values = {
          ticketId: ticket.id, name: l.code || "-", kind: service ? ("service" as const) : ("product" as const),
          serviceId: service ? await serviceFor(l.code, back && l.bonus > 0 ? 0 : Math.abs(l.bonus)) : null, itemId: service ? null : randomUUID(),
          qty, unitPrice, discount: unitPrice * qty - Math.abs(basis),
        };
        if (!back) {
          await db.insert(ticketLines).values({ ...values, employeeId: staff.get(l.employee) });
          continue;
        }
        // Orchid sometimes pays the bonus on a line below zero. Taking the
        // money back here takes the bonus too, so that bonus goes in by itself.
        if (l.bonus > 0 && l.qty >= 0) {
          await db.insert(ticketLines).values({ ticketId: ticket.id, name: l.code, kind: "service", serviceId: await serviceFor(l.code, l.bonus), employeeId: staff.get(l.employee), unitPrice: 0 });
        }
        // Something given back is a refund here, never a line below zero.
        const [line] = await db.insert(ticketLines).values({ ...values, employeeId: null }).returning({ id: ticketLines.id });
        if (basis !== 0) {
          await db.insert(refunds).values({
            refundNumber: `R${line.id}`, ticketId: ticket.id, lineId: line.id, employeeId: staff.get(l.employee), qty, amount: Math.abs(basis), net: Math.abs(basis),
            tender: "tunai", reason: "Orchid", createdBy: c.ownerId, createdAt: at(l.day),
          });
        }
      }
    }

    // What the import set up is what Orchid paid by the last time it did.
    const flat = (p: number) => (p ? { mode: "fixed" as const, bps: p * 100, tiers: [] } : { mode: "none" as const, bps: 0, tiers: [] });
    const results = [];
    for (const run of runs) {
      const userId = staff.get(run.employee)!;
      const [had] = await db.select().from(employeePay).where(eq(employeePay.userId, userId));
      const last = runs.filter((r) => r.employee === run.employee).sort((a, b) => a.to.localeCompare(b.to)).at(-1)!;
      if (had && run === last) expect([had.service, had.product], `${run.employee} imported rates`).toEqual([flat(run.service), flat(run.product)]);
      // Rates were changed over the years, and only today's are kept: each
      // period is worked out at the rates Orchid used for it.
      const rates = { service: flat(run.service), product: flat(run.product) };
      await db.insert(employeePay).values({ userId, ...rates, updatedBy: c.ownerId }).onConflictDoUpdate({ target: employeePay.userId, set: rates });
      const person = (await calculatePay(tx as unknown as Database, run.from, run.to)).find((p) => p.userId === userId);
      results.push({ ...run, app: person?.commission ?? 0, appBonus: person?.bonus ?? 0 });
      if (had) await db.update(employeePay).set({ service: had.service, product: had.product }).where(eq(employeePay.userId, userId));
      else await db.delete(employeePay).where(eq(employeePay.userId, userId));
    }
    return results;
  } finally {
    await close();
  }
}

describe.skipIf(!BACKUP)("payroll against Orchid's own calculations", () => {
  it("comes to what Orchid came to, person by person and period by period", { timeout: 900_000 }, async () => {
    const zip = readFileSync(BACKUP!);
    const [stored, sale] = [await calculate(zip, BASIS.stored), await calculate(zip, BASIS.sale)];
    const table = [
      "| Employee | Period | Rates S/P | Orchid commission | Orchid bonus | Tickets changed since Orchid ran it | App, on Orchid's stored base | App, on the base from the sale |",
      "|---|---|---|---:|---:|---:|---:|---:|",
      ...stored.map((r, i) => {
        const other = sale[i];
        return `| ${r.name} (${r.employee}) | ${r.from} to ${r.to} | ${r.service}/${r.product} | ${r.commission} | ${r.bonus} | ${r.changed} / ${r.changedBonus} | ${r.app - r.commission} / ${r.appBonus - r.bonus} | ${other.app - other.commission} / ${other.appBonus - other.bonus} |`;
      }),
    ].join("\n");
    if (process.env.PAY_REPORT) writeFileSync(process.env.PAY_REPORT, `${table}\n`);
    // On the same base the app is Orchid, to the rupiah of rounding, once what
    // was changed afterwards is counted.
    for (const r of stored) {
      expect(Math.abs(r.app - r.commission - r.changed), `${r.employee} ${r.from} ${r.to} commission`).toBeLessThanOrEqual(1);
      expect(r.appBonus - r.bonus, `${r.employee} ${r.from} ${r.to} bonus`).toBe(r.changedBonus + r.freeReturns);
    }
    expect(stored.length).toBeGreaterThan(0);
  });
});
