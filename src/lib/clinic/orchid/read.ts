import { unzipSync } from "fflate";
import { BakError, openBackup, type Value } from "./bak";

/**
 * What the clinic takes from an Orchid backup, as plain records. Passwords,
 * card and social security columns are never asked for.
 */

export type OrchidClient = {
  id: number; firstName: string; lastName: string; phones: string[]; email: string; address: string; city: string; province: string; postalCode: string;
  birthday: string | null; gender: string; comment: string; popup: string; serviceDiscount: number; productDiscount: number;
  /** Positive is owed to the clinic, negative is credit the client holds. */
  balance: number;
};
export type OrchidItem = { code: string; name: string; product: boolean; category: string; price: number; minutes: number; pack: string };
export type OrchidEmployee = { firstName: string; lastName: string; title: string; phone: string };
export type OrchidSale = { day: string; ticket: number; code: string; name: string; qty: number; price: number; total: number; cost: number; payment: string; cashier: string };
export type OrchidPrepaid = { clientId: number; code: string; name: string; left: number; /** What one visit was sold for. */ price: number };
export type OrchidData = {
  clients: OrchidClient[]; items: OrchidItem[]; employees: OrchidEmployee[];
  /** Product lines of closed tickets. Services are not here: the pharmacy's reports never hold them. */
  sales: OrchidSale[];
  prepaid: OrchidPrepaid[];
};

/** The database is about 34 MB for six years of one clinic. */
const MAX_DATABASE = 300 * 1024 * 1024;

const text = (v: Value) => (typeof v === "string" ? v.trim() : "");
const num = (v: Value) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const day = (v: Value) => (v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString().slice(0, 10) : null);

export function readOrchid(zip: Uint8Array): OrchidData {
  let database: Uint8Array | undefined;
  try {
    database = unzipSync(zip, { filter: (f) => f.name === "Database.bak" && f.originalSize <= MAX_DATABASE })["Database.bak"];
  } catch {
    throw new BakError("not_a_backup");
  }
  if (!database) throw new BakError("not_a_backup");
  const db = openBackup(database);

  const clients = db.read("tblClients", ["fldClientID", "fldFirstName", "fldLastName", "fldCellPhone", "fldHomePhone", "fldWorkPhone", "fldEMail", "fldAddress", "fldAddress2", "fldCity", "fldState", "fldZIP", "fldDOB", "fldSex", "fldComment", "fldPopUp", "fldSDiscount", "fldPDiscount", "fldBalance"])
    // Number 0 is Orchid's walk-in, not a person.
    .filter((c) => num(c.fldClientID) > 0)
    .map((c) => ({
      id: num(c.fldClientID), firstName: text(c.fldFirstName), lastName: text(c.fldLastName), phones: [c.fldCellPhone, c.fldHomePhone, c.fldWorkPhone].map(text).filter(Boolean),
      email: text(c.fldEMail), address: [c.fldAddress, c.fldAddress2].map(text).filter(Boolean).join(", "), city: text(c.fldCity), province: text(c.fldState), postalCode: text(c.fldZIP),
      birthday: day(c.fldDOB), gender: text(c.fldSex), comment: text(c.fldComment), popup: text(c.fldPopUp), serviceDiscount: num(c.fldSDiscount), productDiscount: num(c.fldPDiscount), balance: Math.round(num(c.fldBalance)),
    }))
    .sort((a, b) => a.id - b.id);

  const items = db.read("tblProductsAndServices", ["fldID", "fldName", "fldPS", "fldCategory", "fldRetail", "fldDur", "fldMake"]).map((p) => ({
    code: text(p.fldID), name: text(p.fldName), product: text(p.fldPS) === "P", category: text(p.fldCategory), price: Math.round(num(p.fldRetail)), minutes: num(p.fldDur), pack: text(p.fldMake),
  }));

  const employees = db.read("tblEmployees", ["fldFirstName", "fldLastName", "fldCategory", "fldCellPhone"]).map((e) => ({
    firstName: text(e.fldFirstName), lastName: text(e.fldLastName), title: text(e.fldCategory), phone: text(e.fldCellPhone),
  }));

  const tickets = new Map(
    db.read("tblTicketsSummary", ["fldTicketID", "fldTicketStatus", "fldDateClosed", "fldPayType1"])
      .filter((t) => text(t.fldTicketStatus) === "Closed")
      .map((t) => [num(t.fldTicketID), { day: day(t.fldDateClosed), payment: text(t.fldPayType1) }]),
  );
  const rows = db.read("tblTicketsRow", ["fldTicketID", "fldPS", "fldID", "fldDescription", "fldQuantity", "fldPrice", "fldRowTotal", "fldWholesale", "fldEmployeeName", "fldPK"]);
  // Orchid writes a voucher or a package's deduction as a line below zero. It
  // comes off everything else on its ticket, each line by its share.
  const gross = new Map<number, number>();
  const off = new Map<number, number>();
  for (const r of rows) {
    if (text(r.fldPS) === "T") continue; // a tip is nobody's sale
    const total = num(r.fldRowTotal);
    const into = total < 0 ? off : gross;
    into.set(num(r.fldTicketID), (into.get(num(r.fldTicketID)) ?? 0) + Math.abs(total));
  }
  const net = (ticket: number, total: number) => Math.round(total * Math.max(0, 1 - (off.get(ticket) ?? 0) / (gross.get(ticket) || 1)));
  const sales = rows
    .filter((r) => text(r.fldPS) === "P" && num(r.fldQuantity) > 0 && num(r.fldRowTotal) >= 0 && tickets.get(num(r.fldTicketID))?.day)
    .sort((a, b) => num(a.fldTicketID) - num(b.fldTicketID) || num(a.fldPK) - num(b.fldPK))
    .map((r) => {
      const ticket = tickets.get(num(r.fldTicketID))!;
      return {
        day: ticket.day!, ticket: num(r.fldTicketID), code: text(r.fldID), name: text(r.fldDescription), qty: num(r.fldQuantity),
        price: Math.round(num(r.fldPrice)), total: net(num(r.fldTicketID), num(r.fldRowTotal)), cost: Math.round(num(r.fldWholesale)), payment: ticket.payment, cashier: text(r.fldEmployeeName),
      };
    });

  const prepaid = db.read("tblClientsPrePaid", ["fldClientID", "fldPSID", "fldDescription", "fldCurrentQnt", "fldPrice"])
    .filter((p) => num(p.fldCurrentQnt) > 0)
    .map((p) => ({ clientId: num(p.fldClientID), code: text(p.fldPSID), name: text(p.fldDescription), left: Math.round(num(p.fldCurrentQnt)), price: Math.max(0, Math.round(num(p.fldPrice))) }))
    // Nobody collects a visit held by the walk-in.
    .filter((p) => p.left > 0 && p.clientId > 0);

  return { clients, items, employees, sales, prepaid };
}
