import { createHash } from "node:crypto";
import type { Database } from "@/db/client";
import { and, eq, isNull } from "drizzle-orm";
import { balanceEntries, categories, clientNotes, clientPackageItems, clientPackages, clients, clinicEmployees, employeePay, historyHours, historyImports, historyLines, historySaleLines, historyTickets, items, services, users } from "@/db/schema";
import { normaliseCode } from "@/lib/catalogue/code";
import { commitImportRows } from "@/lib/catalogue/import";
import type { DosageForm } from "@/lib/catalogue/enums";
import { listedAt, ownFirst, staffListedAt } from "@/lib/branches/separate";
import { saveEmployeePay } from "../payroll";
import type { CommissionRule } from "../enums";
import { today } from "@/lib/format/date";
import { commitHistoryRows, validateHistoryRows, type ParsedHistoryRow } from "@/lib/history/import";
import { adjustBalance } from "../checkout";
import { createClient } from "../clients";
import { ClinicError } from "../errors";
import { importFields, runImport, type ImportKind, type NewAccount } from "../import";
import { normalisePhone } from "../phone";
import type { OrchidClient, OrchidData, OrchidPrepaid } from "./read";

/**
 * Writes what an Orchid backup holds into the clinic. Safe to run again: what
 * is already here is left alone. No stock is created -- the counts in an old
 * backup are not what is on the shelf. Balances and prepaid visits are brought
 * over as what a client owes, holds or has left, never as a sale: the money
 * changed hands before this system.
 *
 * Pay setups go only to staff who have none, so one set or changed by hand
 * stays as it is.
 *
 * A backup belongs to one clinic and goes on that clinic's lists. While the
 * clinics are kept separate, only those are looked at to see what is already
 * here: another clinic's client ORC-12 or product F01 is another one.
 */

export const ORCHID_PARTS = ["clients", "services", "products", "employees", "pay", "bonuses", "balances", "prepaid", "sales", "visits", "hours"] as const;
export type OrchidPart = (typeof ORCHID_PARTS)[number];

export type OrchidLeft = { part: OrchidPart; what: string; code: string };
export type OrchidOwed = { clientNumber: string; name: string; phone: string; owes: number; credit: number; prepaid: string };
export type OrchidOutcome = {
  parts: Array<{ part: OrchidPart; added: number; skipped: number; left: number }>;
  left: OrchidLeft[];
  accounts: NewAccount[];
};
export type OrchidContext = {
  actorId: string;
  branchId: string;
  timezone?: string;
  account: (tx: Database, input: { username: string; fullName: string }) => Promise<{ userId: string; password: string }>;
};

/** Orchid's own client number, kept so the paper records still find their person. */
export const orchidNumber = (id: number) => `ORC-${id}`;

/** On the balance entry this import writes, which is how a second run knows it. */
export const ORCHID_BALANCE = "Orchid backup";

const nameOf = (c: OrchidClient) => `${c.firstName} ${c.lastName}`.trim();
const phoneOf = (c: OrchidClient) => c.phones.map((p) => normalisePhone(p)).find(Boolean) ?? null;

export async function runOrchid(tx: Database, data: OrchidData, parts: readonly OrchidPart[], context: OrchidContext): Promise<OrchidOutcome> {
  const outcome: OrchidOutcome = { parts: [], left: [], accounts: [] };
  // Products before sales, so a sold line finds its product.
  for (const part of ORCHID_PARTS) {
    if (parts.includes(part)) outcome.parts.push(await TAKE[part](tx, data, context, outcome));
  }
  return outcome;
}

type Count = OrchidOutcome["parts"][number];
type Taker = (tx: Database, data: OrchidData, context: OrchidContext, outcome: OrchidOutcome) => Promise<Count>;

/** One record on its own footing: a refusal is reported and the rest go in. */
async function each<T>(tx: Database, part: OrchidPart, rows: readonly T[], what: (row: T) => string, outcome: OrchidOutcome, take: (tx: Database, row: T) => Promise<"added" | "skipped">): Promise<Count> {
  const count: Count = { part, added: 0, skipped: 0, left: 0 };
  for (const row of rows) {
    try {
      count[await tx.transaction((inner) => take(inner as unknown as Database, row))] += 1;
    } catch (error) {
      const refused = /^2[23]/u.test(String((error as { cause?: { code?: string } }).cause?.code));
      if (!(error instanceof ClinicError) && !refused) throw error;
      count.left += 1;
      outcome.left.push({ part, what: what(row), code: error instanceof ClinicError ? error.code : "import_refused" });
    }
  }
  return count;
}

/** Hands a list to the clinic's ordinary importer, so its rules are the only rules. */
async function throughImporter(tx: Database, part: "services" | "employees", kind: ImportKind, records: Array<Record<string, string>>, what: (i: number) => string, context: OrchidContext, outcome: OrchidOutcome): Promise<Count> {
  const header = importFields(kind);
  const table = { header, rows: records.map((r) => header.map((field) => r[field] ?? "")) };
  const mapping = Object.fromEntries(header.map((field, i) => [field, i]));
  const done = await runImport(tx, table, { kind, mapping, rule: "skip", dates: "ymd" }, context);
  outcome.accounts.push(...done.accounts);
  outcome.left.push(...done.errors.map((e) => ({ part, what: what(e.row - 1), code: e.code })));
  return { part, added: done.added + done.updated, skipped: done.skipped, left: done.errors.length };
}

const TAKE: Record<OrchidPart, Taker> = {
  async clients(tx, data, { actorId, branchId }, outcome) {
    const here = new Set((await tx.select({ number: clients.clientNumber }).from(clients).where(listedAt(clients, branchId))).map((c) => c.number));
    const now = today();
    return each(tx, "clients", data.clients, (c) => `${orchidNumber(c.id)} ${nameOf(c)}`, outcome, async (inner, c) => {
      const clientNumber = orchidNumber(c.id);
      if (here.has(clientNumber)) return "skipped";
      const phone = phoneOf(c);
      const discount = (percent: number) => (percent > 0 && percent <= 100 ? Math.round(percent * 100) : 0);
      const saved = await createClient(inner, {
        clientNumber,
        firstName: c.firstName || c.lastName,
        lastName: c.firstName ? c.lastName : "",
        phone,
        email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(c.email) ? c.email : null,
        address: c.address, city: c.city, province: c.province, postalCode: c.postalCode,
        // Orchid fills an unknown birthday with years no living person has.
        birthday: c.birthday && c.birthday > "1900-01-01" && c.birthday < now ? c.birthday : null,
        gender: c.gender,
        serviceDiscountBps: discount(c.serviceDiscount),
        productDiscountBps: discount(c.productDiscount),
      }, { actorId, branchId, allowDuplicate: true });
      // What could not be a field is kept as words rather than lost.
      const unused = [...c.phones.filter((p) => !normalisePhone(p)), ...(c.email && !saved.email ? [c.email] : [])];
      const notes = [
        { body: c.comment, popup: false },
        { body: c.popup, popup: true },
        { body: unused.length ? `Orchid: ${unused.join(", ")}` : "", popup: false },
      ].filter((n) => n.body);
      if (notes.length) await inner.insert(clientNotes).values(notes.map((n) => ({ clientId: saved.id, body: n.body.slice(0, 4000), popup: n.popup, createdBy: actorId })));
      return "added";
    });
  },

  async services(tx, data, context, outcome) {
    const list = data.items.filter((i) => !i.product);
    return throughImporter(tx, "services", "services", list.map((i) => ({
      code: i.code, name: i.name, category: i.category || "Orchid", price: String(Math.max(0, i.price)),
      minutes: i.minutes >= 5 && i.minutes <= 720 ? String(i.minutes) : "",
    })), (n) => `${list[n].code} ${list[n].name}`, context, outcome);
  },

  async employees(tx, data, context, outcome) {
    return throughImporter(tx, "employees", "employees", data.employees.map((e) => ({
      firstName: e.firstName, lastName: e.lastName, title: e.title, phone: normalisePhone(e.phone) ?? "",
    })), (n) => `${data.employees[n].firstName} ${data.employees[n].lastName}`, context, outcome);
  },

  async pay(tx, data, { actorId, branchId }, outcome) {
    const staff = await tx
      .select({ userId: clinicEmployees.userId, fullName: users.fullName, displayName: clinicEmployees.displayName })
      .from(clinicEmployees).innerJoin(users, eq(users.id, clinicEmployees.userId)).where(staffListedAt(branchId));
    const set = new Set((await tx.select({ id: employeePay.userId }).from(employeePay)).map((p) => p.id));
    const none: CommissionRule = { mode: "none", bps: 0, tiers: [] };
    const flat = (percent: number): CommissionRule => (percent > 0 ? { mode: "fixed", bps: Math.round(percent * 100), tiers: [] } : none);
    const nameOfStaff = (e: OrchidData["employees"][number]) => `${e.firstName} ${e.lastName}`.trim();
    const paid = data.employees.filter((e) => e.pay && (e.pay.unknown || e.pay.hourly || e.pay.fixed || e.pay.service || e.pay.product));
    return each(tx, "pay", paid, nameOfStaff, outcome, async (inner, e) => {
      const pay = e.pay!;
      if (pay.unknown) throw new ClinicError("orchid_pay_unknown");
      const name = nameOfStaff(e).toLowerCase();
      const found = staff.filter((s) => s.fullName.toLowerCase() === name || s.displayName.toLowerCase() === name);
      // Two people of one name: whose pay it is has to be said by hand.
      if (found.length !== 1) throw new ClinicError("employee_not_found");
      if (set.has(found[0].userId)) return "skipped";
      await saveEmployeePay(inner, {
        userId: found[0].userId, hourly: pay.hourly || null, fixed: pay.fixed, higherOf: false, profileId: null,
        service: flat(pay.service), product: flat(pay.product), packageSale: none, exceptions: [],
      }, actorId, branchId);
      set.add(found[0].userId);
      return "added";
    });
  },

  async bonuses(tx, data, { branchId }, outcome) {
    const wanted = data.items.filter((i) => !i.product && i.bonus);
    const here = await tx.select({ id: services.id, code: services.code, bonus: services.bonus }).from(services).where(listedAt(services, branchId)).orderBy(ownFirst(services, branchId));
    // A list that has any bonus on it has been set up, by an earlier run or by
    // hand: one taken off since is not put back.
    const setUp = here.some((s) => s.bonus > 0);
    return each(tx, "bonuses", wanted, (i) => `${i.code} ${i.name}`, outcome, async (inner, i) => {
      if (setUp) return "skipped";
      const code = normaliseCode(i.code).toLowerCase();
      const service = here.find((s) => s.code.toLowerCase() === code);
      if (!service) throw new ClinicError("service_not_found");
      await inner.update(services).set({ bonus: i.bonus }).where(eq(services.id, service.id));
      return "added";
    });
  },

  async products(tx, data, { actorId, branchId }, outcome) {
    const here = new Set((await tx.select({ code: items.code }).from(items).where(listedAt(items, branchId))).map((i) => i.code.toLowerCase()));
    const groups = new Map((await tx.select().from(categories).where(listedAt(categories, branchId)).orderBy(ownFirst(categories, branchId))).reverse().map((c) => [c.name.toLowerCase(), c.id]));
    return each(tx, "products", data.items.filter((i) => i.product), (i) => `${i.code} ${i.name}`, outcome, async (inner, product) => {
      const code = normaliseCode(product.code);
      if (!code || !product.name) throw new ClinicError("name_required");
      if (here.has(code.toLowerCase())) return "skipped";
      const heading = product.category.toLowerCase();
      let categoryId = groups.get(heading) ?? null;
      if (heading && !categoryId) {
        const [made] = await inner.insert(categories).values({ name: product.category, branchId }).returning();
        categoryId = made.id;
      }
      const pack = product.pack.toLowerCase();
      const form: DosageForm = pack === "tube" || pack === "pot" ? "cream" : pack === "tablet" ? "tablet" : "other";
      await commitImportRows(inner, actorId, branchId, [{
        row: 0, code, genericName: product.name, brandName: null, form, strength: null, unit: pack && pack !== "lainlain" ? pack : "pcs", packSize: null, categoryId,
        // Orchid says nothing about drug classes. The owner's to correct for anything that is medicine.
        drugClass: "consumable", nie: null, isTaxExempt: false, reorderPoint: 0, reorderQty: null, defaultPrice: Math.max(0, product.price), minShelfLifeDays: null, barcode: null, notes: null, batch: null,
      }]);
      here.add(code.toLowerCase());
      if (categoryId) groups.set(heading, categoryId);
      return "added";
    });
  },

  async balances(tx, data, { actorId, branchId }, outcome) {
    const find = await orchidClients(tx, branchId);
    return each(tx, "balances", data.clients.filter((c) => c.balance !== 0), (c) => `${orchidNumber(c.id)} ${nameOf(c)}`, outcome, async (inner, c) => {
      const clientId = find(c.id);
      const manual = await inner.select({ comment: balanceEntries.comment }).from(balanceEntries).where(and(eq(balanceEntries.clientId, clientId), eq(balanceEntries.kind, "manual")));
      if (manual.some((e) => e.comment === ORCHID_BALANCE)) return "skipped";
      // Somebody has already put a figure on this client by hand. Adding to it
      // could count the same debt twice.
      if (manual.length > 0) throw new ClinicError("orchid_balance_by_hand");
      // Orchid counts what is owed upwards; here it is below zero.
      await adjustBalance(inner, { clientId, delta: -c.balance, comment: ORCHID_BALANCE }, actorId);
      return "added";
    });
  },

  async prepaid(tx, data, context, outcome) {
    const { branchId } = context;
    const find = await orchidClients(tx, branchId);
    const names = new Map(data.clients.map((c) => [c.id, nameOf(c)]));
    const catalogue = async () => tx.select({ id: services.id, code: services.code, name: services.name }).from(services).where(listedAt(services, branchId)).orderBy(ownFirst(services, branchId));
    const key = (value: string | null) => (value ?? "").trim().toLowerCase();
    const serviceFor = (list: Awaited<ReturnType<typeof catalogue>>, p: OrchidPrepaid) =>
      list.find((s) => p.code && key(s.code) === key(p.code)) ?? list.find((s) => key(s.name) === key(p.name));

    // A visit can only be used against a service, and Orchid keeps visits of
    // services since deleted. Those are made again, at what the visit cost.
    let list = await catalogue();
    const gone = new Map<string, OrchidPrepaid>();
    for (const p of data.prepaid) if (!serviceFor(list, p)) gone.set(key(p.code) || key(p.name), p);
    if (gone.size > 0) {
      const records = [...gone.values()].map((p) => ({ code: p.code, name: p.name, category: "Orchid", price: String(p.price), minutes: "" }));
      await throughImporter(tx, "services", "services", records, (i) => `${records[i].code} ${records[i].name}`, context, { parts: [], left: outcome.left, accounts: [] });
      list = await catalogue();
    }

    const byClient = new Map<number, OrchidPrepaid[]>();
    for (const p of data.prepaid) byClient.set(p.clientId, [...(byClient.get(p.clientId) ?? []), p]);
    // Counted by client: theirs all go in, or none do.
    return each(tx, "prepaid", [...byClient], ([id]) => `${orchidNumber(id)} ${names.get(id) ?? ""}`, outcome, async (inner, [id, rows]) => {
      const clientId = find(id);
      const [brought] = await inner.select({ id: clientPackages.id }).from(clientPackages).where(and(eq(clientPackages.clientId, clientId), isNull(clientPackages.ticketId))).limit(1);
      if (brought) return "skipped";
      for (const p of rows) {
        const service = serviceFor(list, p);
        if (!service) throw new ClinicError("service_not_found");
        const name = p.name || service.name;
        const [pack] = await inner.insert(clientPackages).values({ clientId, name, price: p.price * p.left }).returning({ id: clientPackages.id });
        await inner.insert(clientPackageItems).values({ clientPackageId: pack.id, serviceId: service.id, serviceName: name, qty: p.left });
      }
      return "added";
    });
  },

  async sales(tx, data, context, outcome) {
    const count: Count = { part: "sales", added: 0, skipped: 0, left: 0 };
    if (data.sales.length === 0) return count;
    const known = new Set((await tx.select({ code: items.code }).from(items).where(listedAt(items, context.branchId))).map((i) => i.code.toUpperCase()));
    const rows: ParsedHistoryRow[] = data.sales.map((s, i) => {
      const code = normaliseCode(s.code);
      return {
        row: i + 2,
        raw: {
          date: s.day, receipt_number: `ORC-${s.ticket}`, item_code: known.has(code) ? code : "", item_name: s.name || s.code, qty: String(s.qty),
          unit_price: String(s.price), line_total: String(s.total), unit_cost: s.cost > 0 ? String(s.cost) : "",
          payment_method: s.payment === "Cash" ? "tunai" : s.payment === "Visa" || s.payment === "MasterCard" ? "kartu_kredit" : s.payment ? "lainnya" : "",
          cashier: s.cashier,
        },
      };
    });
    // A later backup holds the earlier one's tickets again: only those not here yet go in.
    const had = new Set((await tx
      .selectDistinct({ receipt: historySaleLines.receiptNumber })
      .from(historySaleLines)
      .innerJoin(historyImports, eq(historyImports.id, historySaleLines.importId))
      .where(and(eq(historyImports.branchId, context.branchId), eq(historyImports.status, "active")))).map((r) => r.receipt));
    const fresh = rows.filter((r) => !had.has(r.raw.receipt_number));
    count.skipped = rows.length - fresh.length;
    if (fresh.length === 0) return count;
    // Of the backup's sales only, so the same backup is recognised whatever the catalogue holds by then.
    const fileHash = createHash("sha256").update(JSON.stringify(data.sales.filter((s) => !had.has(`ORC-${s.ticket}`)))).digest("hex");
    const preview = await validateHistoryRows(tx, fresh, { fileHash, branchId: context.branchId, timezone: context.timezone });
    if (preview.duplicateOf) return { ...count, skipped: rows.length };
    outcome.left.push(...preview.errors.map((e) => ({ part: "sales" as const, what: `${rows[e.row - 2].raw.receipt_number} ${rows[e.row - 2].raw.item_name}`, code: "import_refused" })));
    if (preview.validRows.length > 0) await commitHistoryRows(tx, { actorId: context.actorId, branchId: context.branchId, rows: preview.validRows, fileHash, fileName: "Orchid" });
    return { ...count, added: preview.validRows.length, left: preview.errors.length };
  },

  async visits(tx, data, { actorId, branchId, timezone }, outcome) {
    const count: Count = { part: "visits", added: 0, skipped: 0, left: 0 };
    const known = await tx.select({ id: clients.id, number: clients.clientNumber, mergedInto: clients.mergedInto }).from(clients).where(listedAt(clients, branchId)).orderBy(ownFirst(clients, branchId));
    const byNumber = new Map(known.reverse().map((c) => [c.number, c.mergedInto ?? c.id]));
    const here = new Map((await tx.select({ id: historyTickets.id, number: historyTickets.number, clientId: historyTickets.clientId }).from(historyTickets).where(eq(historyTickets.branchId, branchId))).map((t) => [t.number, t]));
    const now = today(timezone);
    const fresh: OrchidData["visits"] = [];
    for (const v of data.visits) {
      const had = here.get(v.ticket);
      if (had) {
        count.skipped += 1;
        const clientId = byNumber.get(orchidNumber(v.clientId));
        // The one thing filled in later: whose it was, once that client is here.
        if (!had.clientId && clientId) await tx.update(historyTickets).set({ clientId }).where(and(eq(historyTickets.id, had.id), isNull(historyTickets.clientId)));
      } else if (v.day >= now) {
        // Today belongs to the app.
        count.left += 1;
        outcome.left.push({ part: "visits", what: `${orchidNumber(v.clientId)} #${v.ticket} ${v.day}`, code: "orchid_day_not_past" });
      } else fresh.push(v);
    }
    for (const chunk of chunks(fresh)) {
      const made = await tx.insert(historyTickets)
        .values(chunk.map((v) => ({ branchId, number: v.ticket, day: v.day, clientId: byNumber.get(orchidNumber(v.clientId)) ?? null, total: v.total, payment: v.payment || null, importedBy: actorId })))
        .returning({ id: historyTickets.id, number: historyTickets.number });
      const ids = new Map(made.map((t) => [t.number, t.id]));
      const lines = chunk.flatMap((v) => v.lines.map((l) => ({ ticketId: ids.get(v.ticket)!, position: l.position, kind: l.kind, code: l.code, name: l.name, qty: l.qty, total: l.total, staffName: l.staff || null })));
      for (const part of chunks(lines)) await tx.insert(historyLines).values(part);
      count.added += chunk.length;
    }
    return count;
  },

  async hours(tx, data, { actorId, branchId }) {
    const count: Count = { part: "hours", added: 0, skipped: 0, left: 0 };
    for (const chunk of chunks(data.hours)) {
      const made = await tx.insert(historyHours)
        .values(chunk.map((h) => ({ branchId, number: h.number, day: h.day, staffName: h.staff, inTime: h.inTime, outTime: h.outTime, minutes: h.minutes, comment: h.comment || null, importedBy: actorId })))
        .onConflictDoNothing({ target: [historyHours.branchId, historyHours.number] })
        .returning({ id: historyHours.id });
      count.added += made.length;
      count.skipped += chunk.length - made.length;
    }
    return count;
  },
};

function chunks<T>(list: readonly T[], size = 1000): T[][] {
  return Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
}

/** Finds the client a backup means, following a duplicate that has since been merged away. */
async function orchidClients(tx: Database, branchId: string) {
  const rows = await tx.select({ id: clients.id, number: clients.clientNumber, mergedInto: clients.mergedInto }).from(clients).where(listedAt(clients, branchId)).orderBy(ownFirst(clients, branchId));
  const byNumber = new Map(rows.reverse().map((c) => [c.number, c.mergedInto ?? c.id]));
  return (id: number) => {
    const found = byNumber.get(orchidNumber(id));
    if (!found) throw new ClinicError("client_not_found");
    return found;
  };
}

/** Who Orchid says is owed something, or owes it. */
export function owed(data: OrchidData): OrchidOwed[] {
  return data.clients.flatMap((c) => {
    const prepaid = data.prepaid.filter((p) => p.clientId === c.id).map((p) => `${p.left} x ${p.name}`).join("; ");
    if (!c.balance && !prepaid) return [];
    return [{ clientNumber: orchidNumber(c.id), name: nameOf(c), phone: phoneOf(c) ?? "", owes: Math.max(0, c.balance), credit: Math.max(0, -c.balance), prepaid }];
  });
}
