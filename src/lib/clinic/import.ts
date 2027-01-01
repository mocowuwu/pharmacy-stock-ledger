import { asc, eq, isNull, and, sql } from "drizzle-orm";
import Papa from "papaparse";
import type { Database } from "@/db/client";
import { branchUsers, clientNotes, clients, clinicEmployees, serviceCategories, services, users } from "@/db/schema";
import { isValidUsername, normaliseUsername } from "@/lib/accounts/rules";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { listedAt, ownFirst, staffListedAt, whileSeparate } from "@/lib/branches/separate";
import { pharmacyTimezone } from "@/lib/format/date";
import { parseSheetMoney } from "@/lib/format/money";
import { looksLikeZip, readFirstSheet } from "@/lib/format/xlsx";
import { saveCategory, saveEmployee, saveService, type EmployeeInput } from "./catalogue";
import { createClient, updateClient, type ClientInput } from "./clients";
import { ClinicError } from "./errors";
import { normalisePhone } from "./phone";

/**
 * Bringing lists over from another program.
 *
 * The file can have any columns in any order: somebody says which column is
 * what, and that is the mapping. Checking a file is running the whole import
 * and undoing it, so what the check says is what the import does.
 *
 * It goes on the lists of the clinic that is open, and is compared with what is
 * on them: while the clinics are kept separate, a file brought into one neither
 * finds nor changes anything of another's.
 */

export const IMPORT_KINDS = ["clients", "notes", "services", "employees"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

/** What happens to a row that is already here. */
export const DUPLICATE_RULES = ["skip", "update", "add"] as const;
export type DuplicateRule = (typeof DUPLICATE_RULES)[number];

/** How the file writes its dates. Never guessed: 03/04 is two different days. */
export const DATE_ORDERS = ["ymd", "dmy", "mdy"] as const;
export type DateOrder = (typeof DATE_ORDERS)[number];

export const MAX_ROWS = 5000;

/** Every field, with the headings it is recognised by, letters and digits only. */
const FIELDS = {
  clients: {
    clientNumber: ["clientid", "id", "clientnumber", "customerid", "nomorpasien", "nopasien", "norm", "nomor", "kode"],
    firstName: ["firstname", "first", "namadepan"],
    lastName: ["lastname", "last", "surname", "namabelakang"],
    fullName: ["name", "fullname", "clientname", "customername", "nama", "namalengkap", "namapasien"],
    phone: ["phone", "cellphone", "mobile", "mobilephone", "homephone", "cell", "telepon", "nohp", "hp", "nomorhp", "whatsapp", "wa"],
    email: ["email", "emailaddress", "surel"],
    birthday: ["birthday", "birthdate", "dateofbirth", "dob", "tanggallahir", "tgllahir"],
    gender: ["gender", "sex", "jeniskelamin"],
    address: ["address", "address1", "street", "alamat"],
    city: ["city", "kota", "kabupaten"],
    province: ["state", "province", "provinsi"],
    postalCode: ["zip", "zipcode", "postalcode", "postcode", "kodepos"],
    category: ["category", "clienttype", "type", "kategori"],
    heardFrom: ["referral", "referraltype", "referredby", "heardfrom", "source", "sumber"],
    promoOptIn: ["optin", "marketing", "promotions", "emailoptin", "promosi"],
    serviceDiscount: ["servicediscount", "diskonlayanan"],
    productDiscount: ["productdiscount", "diskonproduk"],
    note: ["notes", "note", "comments", "comment", "catatan"],
  },
  notes: {
    clientNumber: ["clientid", "id", "clientnumber", "customerid", "nomorpasien", "nopasien", "norm"],
    phone: ["phone", "cellphone", "mobile", "telepon", "nohp", "hp"],
    body: ["note", "notes", "comment", "comments", "text", "description", "catatan"],
    day: ["date", "notedate", "created", "createdat", "tanggal"],
    popup: ["popup", "alert", "important", "penting"],
  },
  services: {
    code: ["id", "serviceid", "code", "servicecode", "kode"],
    name: ["name", "service", "servicename", "nama", "layanan", "namalayanan"],
    category: ["category", "servicecategory", "department", "kategori"],
    price: ["price", "cost", "amount", "harga", "tarif"],
    minutes: ["duration", "minutes", "length", "time", "durasi", "menit"],
    description: ["description", "details", "deskripsi", "keterangan"],
    taxable: ["taxable", "tax", "pajak", "ppn"],
    online: ["online", "onlinebooking", "bookonline"],
  },
  employees: {
    username: ["username", "login", "id", "employeeid", "namapengguna"],
    fullName: ["name", "fullname", "employee", "employeename", "nama", "namalengkap"],
    firstName: ["firstname", "first", "namadepan"],
    lastName: ["lastname", "last", "namabelakang"],
    title: ["title", "jobtitle", "position", "role", "jabatan"],
    phone: ["phone", "cellphone", "mobile", "telepon", "nohp"],
    email: ["email", "emailaddress"],
    address: ["address", "street", "alamat"],
    birthday: ["birthday", "birthdate", "dateofbirth", "dob", "tanggallahir"],
    hiredOn: ["hiredate", "hired", "hiredon", "startdate", "tanggalmasuk"],
  },
} as const satisfies Record<ImportKind, Record<string, readonly string[]>>;

export const importFields = (kind: ImportKind): string[] => Object.keys(FIELDS[kind]);
/** One column of each group has to be there. */
export const REQUIRED: Record<ImportKind, string[][]> = {
  clients: [["firstName", "fullName"]],
  notes: [["clientNumber", "phone"], ["body"]],
  services: [["name"], ["category"], ["price"]],
  employees: [["fullName", "firstName"]],
};
/** Which rules make sense: a service or a person cannot be there twice. */
export const RULES_FOR: Record<ImportKind, readonly DuplicateRule[]> = {
  clients: DUPLICATE_RULES, notes: ["skip", "add"], services: ["skip", "update"], employees: ["skip", "update"],
};

/** Field to column number. */
export type Mapping = Record<string, number>;
export type Table = { header: string[]; rows: string[][] };

const bare = (heading: string) => heading.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/gu, "");

/** The first sheet of a workbook, or text split by whatever its columns are split by. */
export function readTable(bytes: Uint8Array): Table {
  let lines: string[][];
  if (looksLikeZip(bytes)) {
    const sheet = readFirstSheet(bytes);
    if (!sheet) throw new ClinicError("import_unreadable");
    lines = sheet;
  } else {
    const parsed = Papa.parse<string[]>(decode(bytes).replace(/^\uFEFF/u, ""), { delimitersToGuess: [",", "\t", ";", "|"], skipEmptyLines: true });
    lines = parsed.data;
  }
  const [header, ...rows] = lines.map((cells) => cells.map((c) => (c ?? "").trim())).filter((cells) => cells.some(Boolean));
  if (!header || rows.length === 0) throw new ClinicError("import_empty");
  if (rows.length > MAX_ROWS) throw new ClinicError("import_too_long", { max: MAX_ROWS });
  return { header, rows };
}

/** Files saved by an old Windows program are not UTF-8, and a name with an accent shows it. */
function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Which column is probably what, to be corrected by hand. A column is offered once. */
export function guessMapping(kind: ImportKind, header: readonly string[]): Mapping {
  const names = header.map(bare);
  const mapping: Mapping = {};
  for (const [field, spelled] of Object.entries(FIELDS[kind] as Record<string, readonly string[]>)) {
    const known = [...spelled, field.toLowerCase()];
    const at = known.map((k) => names.indexOf(k)).find((i) => i >= 0 && !Object.values(mapping).includes(i));
    if (at !== undefined) mapping[field] = at;
  }
  return mapping;
}

export function readDay(text: string, order: DateOrder): string | null {
  const m = /^(\d{1,4})[-/. ](\d{1,2})[-/. ](\d{1,4})(?:[ T].*)?$/u.exec(text.trim());
  if (!m) return null;
  // A year written first is a year whatever the rest of the file does; workbooks write their date cells so.
  const [y, mo, d] = m[1].length === 4 ? [m[1], m[2], m[3]] : order === "mdy" ? [m[3], m[1], m[2]] : order === "dmy" ? [m[3], m[2], m[1]] : ["", "", ""];
  if (y.length !== 4) return null;
  const iso = `${y}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

const YES = new Set(["1", "y", "yes", "true", "t", "x", "ya", "on"]);

export type ImportOptions = { kind: ImportKind; mapping: Mapping; rule: DuplicateRule; dates: DateOrder };
export type NewAccount = { name: string; username: string; password: string };
export type ImportOutcome = {
  added: number;
  updated: number;
  skipped: number;
  /** `row` counts from the first line under the headings. */
  errors: Array<{ row: number; code: string; detail?: Record<string, string | number> }>;
  accounts: NewAccount[];
};

type Cells = {
  /** Undefined when the file has no such column or the cell is empty: neither says anything. */
  text: (field: string) => string | undefined;
  day: (field: string) => string | undefined;
  yes: (field: string) => boolean | undefined;
  percent: (field: string) => number | undefined;
  /** First and last name, from two columns or from one. */
  names: () => { first: string; last: string };
};

function cellsOf(row: string[], { mapping, dates }: ImportOptions): Cells {
  const text = (field: string) => (mapping[field] === undefined ? undefined : row[mapping[field]]?.trim() || undefined);
  return {
    text,
    day: (field) => {
      const value = text(field);
      if (!value) return undefined;
      const day = readDay(value, dates);
      if (!day) throw new ClinicError("import_date", { value: value.slice(0, 40) });
      return day;
    },
    yes: (field) => { const value = text(field); return value === undefined ? undefined : YES.has(value.toLowerCase()); },
    percent: (field) => {
      const value = text(field);
      if (!value) return undefined;
      const n = Number(value.replace("%", "").replace(",", ".").trim());
      if (!Number.isFinite(n) || n < 0 || n > 100) throw new ClinicError("invalid_discount");
      return Math.round(n * 100);
    },
    names: () => {
      const [first, last] = [text("firstName"), text("lastName")];
      if (first) return { first, last: last ?? "" };
      const [head = "", ...rest] = (text("fullName") ?? "").split(/\s+/u);
      return { first: head, last: rest.join(" ") || (last ?? "") };
    },
  };
}

type Did = "added" | "updated" | "skipped";
/** `account` makes somebody's login and hands back the password they are given once. */
type Context = { actorId: string; /** Whose lists the file goes on. */ branchId: string; account: (tx: Database, input: { username: string; fullName: string }) => Promise<{ userId: string; password: string }> };

/** Runs the whole file. A row that cannot be taken is left out and reported; the others go in. */
export async function runImport(tx: Database, table: Table, options: ImportOptions, context: Context): Promise<ImportOutcome> {
  const { kind, mapping } = options;
  for (const [field, column] of Object.entries(mapping)) {
    if (!importFields(kind).includes(field) || !Number.isInteger(column) || column < 0 || column >= table.header.length) throw new ClinicError("import_mapping");
  }
  if (!REQUIRED[kind].every((group) => group.some((field) => mapping[field] !== undefined))) throw new ClinicError("import_columns");
  if (!RULES_FOR[kind].includes(options.rule)) throw new ClinicError("import_mapping");
  const outcome: ImportOutcome = { added: 0, updated: 0, skipped: 0, errors: [], accounts: [] };
  const take = await TAKE[kind](tx, options, context, outcome);
  for (const [i, row] of table.rows.entries()) {
    try {
      // Each row on its own footing: half of one never stays behind.
      const did = await tx.transaction((inner) => take(inner as unknown as Database, cellsOf(row, options)));
      outcome[did] += 1;
    } catch (error) {
      if (error instanceof ClinicError) outcome.errors.push({ row: i + 1, code: error.code, detail: error.detail });
      // A value the database itself will not hold. Anything else is a fault, and stops everything.
      else if (/^2[23]/u.test(String((error as { cause?: { code?: string } }).cause?.code))) outcome.errors.push({ row: i + 1, code: "import_refused" });
      else throw error;
    }
  }
  return outcome;
}

type Taker = (tx: Database, options: ImportOptions, context: Context, outcome: ImportOutcome) => Promise<(tx: Database, cells: Cells) => Promise<Did>>;

const TAKE: Record<ImportKind, Taker> = {
  async clients(db, { rule }, { actorId, branchId }) {
    const known = await db.select().from(clients).where(and(isNull(clients.mergedInto), listedAt(clients, branchId))).orderBy(ownFirst(clients, branchId));
    const same = (cells: Cells, name: { first: string; last: string }) => {
      const number = cells.text("clientNumber")?.toUpperCase();
      const byNumber = number && known.find((c) => c.clientNumber === number);
      if (byNumber) return byNumber;
      const phone = cells.text("phone") && normalisePhone(cells.text("phone")!);
      const byPhone = phone && known.find((c) => c.phone === phone && !c.archivedAt);
      if (byPhone) return byPhone;
      const email = cells.text("email")?.toLowerCase();
      return email ? known.find((c) => c.email === email && !c.archivedAt && `${c.firstName} ${c.lastName}`.toLowerCase().trim() === `${name.first} ${name.last}`.toLowerCase().trim()) : undefined;
    };
    return async (tx, cells) => {
      const name = cells.names();
      const twin = same(cells, name);
      if (twin && rule === "skip") return "skipped";
      const [serviceDiscountBps, productDiscountBps] = [cells.percent("serviceDiscount"), cells.percent("productDiscount")];
      // Only what the file says; what it leaves empty stays as it is.
      const said: Partial<ClientInput> = Object.fromEntries(Object.entries({
        clientNumber: cells.text("clientNumber"), phone: cells.text("phone"), email: cells.text("email"), birthday: cells.day("birthday"), gender: cells.text("gender"),
        address: cells.text("address"), city: cells.text("city"), province: cells.text("province"), postalCode: cells.text("postalCode"),
        category: cells.text("category"), heardFrom: cells.text("heardFrom"), promoOptIn: cells.yes("promoOptIn"), serviceDiscountBps, productDiscountBps,
      }).filter(([, value]) => value !== undefined));
      let saved: typeof clients.$inferSelect;
      if (twin && rule === "update") {
        const { firstName, lastName, phone, email, address, city, birthday, category, heardFrom, referredBy, remindBy, promoOptIn, province, postalCode, gender } = twin;
        saved = await updateClient(tx, twin.id, {
          firstName: name.first || firstName, lastName: name.first ? name.last || lastName : lastName, phone, email, address, city, birthday, category, heardFrom, referredBy, remindBy, promoOptIn, province, postalCode, gender, ...said,
        }, actorId);
        known[known.indexOf(twin)] = saved;
      } else {
        saved = await createClient(tx, { firstName: name.first, lastName: name.last, ...said }, { actorId, branchId, allowDuplicate: rule === "add" });
        known.push(saved);
      }
      const note = cells.text("note");
      if (note && !(twin && (await tx.$count(clientNotes, sql`${clientNotes.clientId} = ${saved.id} and ${clientNotes.body} = ${note}`)))) {
        await tx.insert(clientNotes).values({ clientId: saved.id, body: note.slice(0, 4000), popup: false, createdBy: actorId });
      }
      return twin && rule === "update" ? "updated" : "added";
    };
  },

  async notes(db, { rule }, { actorId, branchId }) {
    const people = await db.select({ id: clients.id, number: clients.clientNumber, phone: clients.phone }).from(clients)
      .where(and(isNull(clients.mergedInto), listedAt(clients, branchId))).orderBy(ownFirst(clients, branchId));
    return async (tx, cells) => {
      const number = cells.text("clientNumber")?.toUpperCase();
      const phone = cells.text("phone") && normalisePhone(cells.text("phone")!);
      const who = people.find((c) => number && c.number === number) ?? people.find((c) => phone && c.phone === phone);
      if (!who) throw new ClinicError("import_no_client", { value: (cells.text("clientNumber") ?? cells.text("phone") ?? "-").slice(0, 40) });
      const text = cells.text("body");
      if (!text) throw new ClinicError("note_required");
      // The note is new here; the day it was first written goes in its words.
      const day = cells.day("day");
      const body = (day ? `${day}: ${text}` : text).slice(0, 4000);
      if (rule === "skip" && (await tx.$count(clientNotes, sql`${clientNotes.clientId} = ${who.id} and ${clientNotes.body} = ${body}`)) > 0) return "skipped";
      await tx.insert(clientNotes).values({ clientId: who.id, body, popup: cells.yes("popup") ?? false, createdBy: actorId });
      return "added";
    };
  },

  async services(db, { rule }, { actorId, branchId }) {
    const [known, groups] = [
      await db.select({ id: services.id, code: services.code, name: services.name, days: services.days }).from(services).where(listedAt(services, branchId)).orderBy(ownFirst(services, branchId)),
      await db.select().from(serviceCategories).where(listedAt(serviceCategories, branchId)).orderBy(ownFirst(serviceCategories, branchId)),
    ];
    return async (tx, cells) => {
      const name = cells.text("name");
      if (!name) throw new ClinicError("name_required");
      const code = cells.text("code")?.toUpperCase();
      const twin = (code && known.find((s) => s.code.toUpperCase() === code)) || known.find((s) => s.name.toLowerCase() === name.toLowerCase());
      if (twin && rule === "skip") return "skipped";
      const priced = cells.text("price");
      const price = priced === undefined ? undefined : parseSheetMoney(priced);
      if (price === null) throw new ClinicError("invalid_amount");
      const timed = cells.text("minutes");
      const minutes = timed === undefined ? undefined : Number(/^(\d{1,3})(?:\.0+)?(?:\s*(?:min|mins|minutes|menit|m))?$/iu.exec(timed)?.[1] ?? NaN);
      if (minutes !== undefined && !(minutes >= 5 && minutes <= 720)) throw new ClinicError("invalid_duration");
      const heading = cells.text("category");
      const there = heading && groups.find((g) => g.name.toLowerCase() === heading.toLowerCase());
      const fresh = heading && !there ? await saveCategory(tx, { name: heading, color: "#3a8fb7" }, branchId) : null;
      const group = there || fresh;
      if (twin) {
        await tx.update(services).set({
          name, price, durationMinutes: minutes, categoryId: group ? group.id : undefined, clientDescription: cells.text("description"), taxable: cells.yes("taxable"),
          // One over several days is never booked online, whatever the file says.
          onlineBookable: twin.days > 1 ? undefined : cells.yes("online"),
        }).where(eq(services.id, twin.id));
        if (fresh) groups.push(fresh);
        return "updated";
      }
      if (price === undefined) throw new ClinicError("invalid_amount");
      if (!group) throw new ClinicError("category_not_found");
      const saved = await saveService(tx, {
        code: code ?? freeCode(name, known.map((s) => s.code)), name, clientDescription: cells.text("description"), categoryId: group.id, price, durationMinutes: minutes ?? 60,
        taxable: cells.yes("taxable") ?? false, depositMode: "none", depositValue: 0, onlineBookable: cells.yes("online") ?? false, employeeIds: [], resourceIds: [], consumables: [],
      }, actorId, branchId);
      known.push({ id: saved.id, code: saved.code, name: saved.name, days: saved.days });
      // Remembered only now: a row that fails takes its new category back with it.
      if (fresh) groups.push(fresh);
      return "added";
    };
  },

  async employees(db, { rule }, { actorId, branchId, account }, outcome) {
    const known = await db
      .select({
        id: users.id, username: users.username, name: users.fullName, record: clinicEmployees,
        // Two clinics that are kept separate may each have a Sari. Somebody on no staff list yet is where they may sign in.
        here: sql<boolean>`case when ${clinicEmployees.userId} is not null then ${staffListedAt(branchId)} else ${whileSeparate(
          sql`(exists (select 1 from ${branchUsers} b where b.user_id = ${users.id} and b.branch_id = ${branchId}) or (${branchId} = ${MAIN_BRANCH_ID} and not exists (select 1 from ${branchUsers} b where b.user_id = ${users.id})))`,
          sql`true`,
        )} end`,
      })
      .from(users).leftJoin(clinicEmployees, eq(clinicEmployees.userId, users.id));
    return async (tx, cells) => {
      const { first, last } = cells.names();
      const name = `${first} ${last}`.trim();
      if (!name) throw new ClinicError("name_required");
      const typed = cells.text("username") && normaliseUsername(cells.text("username")!);
      const twin = (typed && known.find((u) => u.username === typed)) || known.find((u) => u.here && u.name.toLowerCase() === name.toLowerCase());
      if (twin?.record && rule === "skip") return "skipped";
      const old = twin?.record;
      const details: EmployeeInput["details"] = {
        onBook: old?.onBook ?? true, onSite: old?.onSite ?? true, contractor: old?.contractor ?? false, color: old?.color ?? null, notifyEmail: old?.notifyEmail ?? false, leftOn: old?.leftOn ?? null, services: old?.services ?? null, branchId: old?.branchId ?? branchId, sortOrder: old?.sortOrder ?? 0,
        email: cells.text("email") ?? old?.email ?? null, phone: cells.text("phone") ?? old?.phone ?? null, address: cells.text("address") ?? old?.address ?? null, birthday: cells.day("birthday") ?? old?.birthday ?? null, hiredOn: cells.day("hiredOn") ?? old?.hiredOn ?? null,
      };
      const record = { displayName: old?.displayName ?? name, title: cells.text("title") ?? old?.title ?? null, bio: old?.bio ?? null, onlineBookable: old?.onlineBookable ?? false, active: old?.active ?? true, details };
      let userId = twin?.id;
      if (!userId) {
        const username = typed ?? freeUsername(name, known.map((u) => u.username));
        if (!isValidUsername(username)) throw new ClinicError("import_username", { value: username.slice(0, 40) });
        const made = await account(tx, { username, fullName: name });
        userId = made.userId;
        const row = await saveEmployee(tx, { userId, ...record }, actorId);
        known.push({ id: userId, username, name, record: row, here: true });
        outcome.accounts.push({ name, username, password: made.password });
        return "added";
      }
      await saveEmployee(tx, { userId, ...record }, actorId);
      return old ? "updated" : "added";
    };
  },
};

/** FACIAL, FACIAL2, ... from the name, for a list that has no codes. */
function freeCode(name: string, used: readonly string[]): string {
  const taken = new Set(used.map((c) => c.toUpperCase()));
  const base = name.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]/gu, "").slice(0, 10) || "SVC";
  for (let n = 1; ; n++) { const code = n === 1 ? base : `${base}${n}`; if (!taken.has(code)) return code; }
}

function freeUsername(name: string, used: readonly string[]): string {
  const base = (name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9 ]/gu, "").trim().replace(/\s+/gu, ".").slice(0, 28) || "staff").padEnd(3, "x");
  for (let n = 1; ; n++) { const username = n === 1 ? base : `${base}${n}`; if (!used.includes(username)) return username; }
}

/* ---------------------------------------------------------------- and out */

/** `clientNumber` as "Client number": read by a person, and found again by `guessMapping`. */
const heading = (field: string) => field.replace(/([A-Z])/gu, (c) => ` ${c.toLowerCase()}`).replace(/^./u, (c) => c.toUpperCase());
const yes = (on: boolean) => (on ? "yes" : "no");
const percentText = (bps: number) => (bps ? String(bps / 100) : null);

const GIVE: Record<ImportKind, (tx: Database, branchId: string) => Promise<Array<Record<string, string | number | null>>>> = {
  async clients(tx, branchId) {
    const rows = await tx.select().from(clients).where(and(isNull(clients.mergedInto), isNull(clients.archivedAt), listedAt(clients, branchId))).orderBy(asc(clients.clientNumber));
    return rows.map((c) => ({
      clientNumber: c.clientNumber, firstName: c.firstName, lastName: c.lastName, phone: c.phone, email: c.email, birthday: c.birthday, gender: c.gender, address: c.address, city: c.city, province: c.province,
      postalCode: c.postalCode, category: c.category, heardFrom: c.heardFrom, promoOptIn: yes(c.promoOptIn), serviceDiscount: percentText(c.serviceDiscountBps), productDiscount: percentText(c.productDiscountBps),
    }));
  },
  async notes(tx, branchId) {
    const rows = await tx
      .select({ clientNumber: clients.clientNumber, phone: clients.phone, body: clientNotes.body, day: sql<string>`to_char(${clientNotes.createdAt} at time zone ${sql.raw(`'${pharmacyTimezone().replace(/'/gu, "")}'`)}, 'YYYY-MM-DD')`, popup: clientNotes.popup })
      .from(clientNotes).innerJoin(clients, eq(clients.id, clientNotes.clientId))
      .where(and(isNull(clientNotes.removedAt), isNull(clients.archivedAt), listedAt(clients, branchId))).orderBy(asc(clients.clientNumber), asc(clientNotes.createdAt));
    return rows.map((n) => ({ ...n, popup: yes(n.popup) }));
  },
  async services(tx, branchId) {
    const rows = await tx.select({ service: services, category: serviceCategories.name }).from(services).innerJoin(serviceCategories, eq(serviceCategories.id, services.categoryId)).where(and(isNull(services.archivedAt), listedAt(services, branchId))).orderBy(asc(serviceCategories.name), asc(services.name));
    return rows.map(({ service: s, category }) => ({ code: s.code, name: s.name, category, price: s.price, minutes: s.durationMinutes, description: s.clientDescription, taxable: yes(s.taxable), online: yes(s.onlineBookable) }));
  },
  async employees(tx, branchId) {
    const rows = await tx.select({ record: clinicEmployees, username: users.username, fullName: users.fullName }).from(clinicEmployees).innerJoin(users, eq(users.id, clinicEmployees.userId)).where(and(eq(clinicEmployees.active, true), staffListedAt(branchId))).orderBy(asc(users.fullName));
    return rows.map(({ record: e, username, fullName }) => ({ username, fullName, title: e.title, phone: e.phone, email: e.email, address: e.address, birthday: e.birthday, hiredOn: e.hiredOn }));
  },
};

/**
 * One list as a table this same screen can read back in. Every cell is text,
 * so a phone number keeps its plus and nothing a client typed becomes a formula.
 */
export async function exportTable(tx: Database, kind: ImportKind, branchId: string = MAIN_BRANCH_ID): Promise<Table> {
  const rows = await GIVE[kind](tx, branchId);
  const fields = importFields(kind).filter((f) => rows.some((r) => f in r));
  return { header: fields.map(heading), rows: rows.map((r) => fields.map((f) => (r[f] == null ? "" : String(r[f])))) };
}
