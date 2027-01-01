import { createHash } from "node:crypto";
import type { Database } from "@/db/client";
import { categories, clientNotes, clients, items } from "@/db/schema";
import { normaliseCode } from "@/lib/catalogue/code";
import { commitImportRows } from "@/lib/catalogue/import";
import type { DosageForm } from "@/lib/catalogue/enums";
import { listedAt, ownFirst } from "@/lib/branches/separate";
import { today } from "@/lib/format/date";
import { commitHistoryRows, validateHistoryRows, type ParsedHistoryRow } from "@/lib/history/import";
import { createClient } from "../clients";
import { ClinicError } from "../errors";
import { importFields, runImport, type ImportKind, type NewAccount } from "../import";
import { normalisePhone } from "../phone";
import type { OrchidClient, OrchidData } from "./read";

/**
 * Writes what an Orchid backup holds into the clinic. Safe to run again: what
 * is already here is left alone. No stock is created -- the counts in an old
 * backup are not what is on the shelf -- and no money is owed or credited:
 * balances and prepaid visits come back as a list to check.
 *
 * A backup belongs to one clinic and goes on that clinic's lists. While the
 * clinics are kept separate, only those are looked at to see what is already
 * here: another clinic's client ORC-12 or product F01 is another one.
 */

export const ORCHID_PARTS = ["clients", "services", "products", "employees", "sales"] as const;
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

const nameOf = (c: OrchidClient) => `${c.firstName} ${c.lastName}`.trim();
const phoneOf = (c: OrchidClient) => c.phones.map((p) => normalisePhone(p)).find(Boolean) ?? null;

export async function runOrchid(tx: Database, data: OrchidData, parts: readonly OrchidPart[], context: OrchidContext): Promise<OrchidOutcome> {
  const outcome: OrchidOutcome = { parts: [], left: [], accounts: [] };
  // Products before sales, so a sold line finds its product.
  for (const part of ["clients", "services", "products", "employees", "sales"] as const) {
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
    // Of the backup's sales only, so the same backup is recognised whatever the catalogue holds by then.
    const fileHash = createHash("sha256").update(JSON.stringify(data.sales)).digest("hex");
    const preview = await validateHistoryRows(tx, rows, { fileHash, branchId: context.branchId, timezone: context.timezone });
    if (preview.duplicateOf) return { ...count, skipped: rows.length };
    outcome.left.push(...preview.errors.map((e) => ({ part: "sales" as const, what: `${rows[e.row - 2].raw.receipt_number} ${rows[e.row - 2].raw.item_name}`, code: "import_refused" })));
    if (preview.validRows.length > 0) await commitHistoryRows(tx, { actorId: context.actorId, branchId: context.branchId, rows: preview.validRows, fileHash, fileName: "Orchid" });
    return { ...count, added: preview.validRows.length, left: preview.errors.length };
  },
};

/** Who Orchid says is owed something, or owes it. Nothing here is written anywhere. */
export function owed(data: OrchidData): OrchidOwed[] {
  return data.clients.flatMap((c) => {
    const prepaid = data.prepaid.filter((p) => p.clientId === c.id).map((p) => `${p.left} x ${p.name}`).join("; ");
    if (!c.balance && !prepaid) return [];
    return [{ clientNumber: orchidNumber(c.id), name: nameOf(c), phone: phoneOf(c) ?? "", owes: Math.max(0, c.balance), credit: Math.max(0, -c.balance), prepaid }];
  });
}
