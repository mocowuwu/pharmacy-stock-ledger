import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, like } from "drizzle-orm";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { buildXlsx } from "@/lib/format/xlsx";
import { auditLog, clientNotes, clients, clinicEmployees, serviceCategories, services, users } from "@/db/schema";
import { NAV, splitNav, USUAL_BAR } from "@/app/(clinic)/_ui/nav";
import { ACTIVITY_PAGE, readActivity } from "@/lib/clinic/activity";
import { saveBranch } from "@/lib/clinic/catalogue";
import { exportTable, guessMapping, IMPORT_KINDS, REQUIRED, readDay, readTable, runImport, type ImportOptions, type Table } from "@/lib/clinic/import";
import { optionsSchema } from "@/lib/clinic/options";
import type { Executor } from "@/lib/stock/ledger";
import en from "@/i18n/messages/en.json";
import { createTestDb, type TestDb } from "./helpers/db";
import { seedClinic } from "./helpers/clinic";

let db: TestDb;
let close: () => Promise<void>;
let c: Awaited<ReturnType<typeof seedClinic>>;
const ex = () => db as unknown as Executor;
const bytes = (text: string) => new TextEncoder().encode(text);

beforeAll(async () => {
  ({ db, close } = await createTestDb());
  c = await seedClinic(ex());
});
afterAll(() => close());

/** Runs a table the way the DAL does, in one transaction. */
const run = (table: Table, options: Partial<ImportOptions> & Pick<ImportOptions, "kind">) =>
  db.transaction((tx) =>
    runImport(tx as unknown as Executor, table, { mapping: guessMapping(options.kind, table.header), rule: "skip", dates: "ymd", ...options }, {
      branchId: MAIN_BRANCH_ID,
      actorId: c.ownerId,
      account: async (inner, { username, fullName }) => {
        const [u] = await inner.insert(users).values({ username, fullName, passwordHash: "x" }).returning({ id: users.id });
        return { userId: u.id, password: `pw-${username}` };
      },
    }),
  );

describe("reading a file from another program", () => {
  it("takes commas, tabs, semicolons, workbooks and old Windows text", () => {
    const want = { header: ["First Name", "Phone"], rows: [["Ayu", "0812"]] };
    expect(readTable(bytes("First Name,Phone\nAyu,0812\n"))).toEqual(want);
    expect(readTable(bytes("\uFEFFFirst Name\tPhone\r\nAyu\t0812\r\n\r\n"))).toEqual(want);
    expect(readTable(bytes("First Name;Phone\nAyu;0812"))).toEqual(want);
    expect(readTable(buildXlsx([{ name: "Data", widths: [20, 20], rows: [{ cells: ["First Name", "Phone"] }, { cells: ["Ayu", "0812"] }] }]))).toEqual(want);
    // "José" as an old Windows program saves it.
    expect(readTable(new Uint8Array([...bytes("Name,Phone\nJos"), 0xe9, ...bytes(",1")])).rows[0][0]).toBe("José");
  });
  it("refuses a file with nothing in it", () => {
    expect(() => readTable(bytes("First Name,Phone\n"))).toThrow("import_empty");
  });
  it("guesses columns by their headings, in either language, each once", () => {
    expect(guessMapping("clients", ["Client ID", "First Name", "Last Name", "Cell Phone", "Shoe size"])).toEqual({ clientNumber: 0, firstName: 1, lastName: 2, phone: 3 });
    expect(guessMapping("clients", ["Nama", "No. HP", "Tanggal Lahir"])).toEqual({ fullName: 0, phone: 1, birthday: 2 });
  });
  it("reads a date only in the order it was told", () => {
    expect(readDay("03/04/2026", "mdy")).toBe("2026-03-04");
    expect(readDay("03/04/2026", "dmy")).toBe("2026-04-03");
    expect(readDay("2026-03-04", "dmy")).toBe("2026-03-04");
    expect(readDay("03/04/2026", "ymd")).toBeNull();
    expect(readDay("31/02/2026", "dmy")).toBeNull();
    expect(readDay("03/04/26", "dmy")).toBeNull();
  });
});

describe("importing clients", () => {
  const table = readTable(bytes([
    "Client ID,First Name,Last Name,Phone,Email,Birthday,Service Discount,Notes",
    "A-100,Sari,Dewi,081234500001,sari@example.com,1990-05-02,10%,Allergic to latex",
    "A-101,Putu,,081234500002,,,,",
    ",Made,Ari,,made@example.com,,,",
    "A-103,,NoName,081234500004,,,,",
    "A-104,Bad,Date,081234500005,,05/02/1990,,",
  ].join("\n")));

  it("adds the good rows, keeps their numbers, and says why the others stayed out", async () => {
    const done = await run(table, { kind: "clients" });
    expect(done).toMatchObject({ added: 3, updated: 0, skipped: 0, errors: [{ row: 4, code: "client_name_required" }, { row: 5, code: "import_date" }] });
    const [sari] = await db.select().from(clients).where(eq(clients.clientNumber, "A-100"));
    expect(sari).toMatchObject({ firstName: "Sari", lastName: "Dewi", birthday: "1990-05-02", serviceDiscountBps: 1000, createdBy: c.ownerId, promoOptIn: false });
    expect(await db.select({ body: clientNotes.body }).from(clientNotes).where(eq(clientNotes.clientId, sari.id))).toEqual([{ body: "Allergic to latex" }]);
    const [made] = await db.select().from(clients).where(eq(clients.email, "made@example.com"));
    expect(made.clientNumber).toMatch(/^P\d{6}$/u);
  });
  it("leaves people who are already here alone", async () => {
    expect(await run(table, { kind: "clients" })).toMatchObject({ added: 0, skipped: 3 });
  });
  it("updates only what the file says", async () => {
    const changes = readTable(bytes("Phone,First Name,City,Email\n081234500001,Sari,Ubud,"));
    expect(await run(changes, { kind: "clients", rule: "update" })).toMatchObject({ added: 0, updated: 1 });
    const [sari] = await db.select().from(clients).where(eq(clients.clientNumber, "A-100"));
    expect(sari).toMatchObject({ city: "Ubud", email: "sari@example.com", lastName: "Dewi", serviceDiscountBps: 1000 });
  });
  it("adds a second profile when told to", async () => {
    const twin = readTable(bytes("First Name,Phone\nSari,081234500001"));
    expect(await run(twin, { kind: "clients", rule: "add" })).toMatchObject({ added: 1 });
    // Two rows for one person in the same file meet each other too.
    const both = readTable(bytes("First Name,Phone\nWayan,081234500009\nWayan,081234500009"));
    expect(await run(both, { kind: "clients" })).toMatchObject({ added: 1, skipped: 1 });
  });
  it("wants a name column, and only columns the file has", async () => {
    await expect(run(table, { kind: "clients", mapping: { phone: 3 } })).rejects.toThrow("import_columns");
    await expect(run(table, { kind: "clients", mapping: { firstName: 40 } })).rejects.toThrow("import_mapping");
    await expect(run(table, { kind: "clients", mapping: { firstName: 1, isOwner: 2 } })).rejects.toThrow("import_mapping");
  });
});

describe("importing the rest", () => {
  it("puts notes on the right client, dated in their own words", async () => {
    const table = readTable(bytes("Client ID,Date,Note\nA-101,2024-03-01,Prefers mornings\nZZ,2024-03-01,Nobody"));
    expect(await run(table, { kind: "notes" })).toMatchObject({ added: 1, errors: [{ row: 2, code: "import_no_client", detail: { value: "ZZ" } }] });
    expect(await db.$count(clientNotes, eq(clientNotes.body, "2024-03-01: Prefers mornings"))).toBe(1);
    expect(await run(table, { kind: "notes" })).toMatchObject({ added: 0, skipped: 1 });
  });
  it("adds services with a code and a category of their own, and undoes a failed row whole", async () => {
    const table = readTable(bytes("Service,Category,Price,Duration\nHot Stone,Massage,350.000,90 min\nBroken,Lasers,abc,30\nToo short,Lasers,100000,2\nDeep Tissue,massage,\"400,000\",60"));
    expect(await run(table, { kind: "services" })).toMatchObject({ added: 2, errors: [{ row: 2, code: "invalid_amount" }, { row: 3, code: "invalid_duration" }] });
    const [stone] = await db.select().from(services).where(eq(services.name, "Hot Stone"));
    expect(stone).toMatchObject({ code: "HOTSTONE", price: 350_000, durationMinutes: 90, onlineBookable: false });
    expect(await db.$count(serviceCategories, eq(serviceCategories.name, "Massage"))).toBe(1);
    expect(await db.$count(serviceCategories, eq(serviceCategories.name, "Lasers"))).toBe(0);
    const dearer = readTable(bytes("Service,Category,Price\nHot Stone,Massage,375000"));
    expect(await run(dearer, { kind: "services", rule: "update" })).toMatchObject({ updated: 1 });
    expect((await db.select().from(services).where(eq(services.name, "Hot Stone")))[0]).toMatchObject({ price: 375_000, durationMinutes: 90 });
    await expect(run(dearer, { kind: "services", rule: "add" })).rejects.toThrow("import_mapping");
  });
  it("gives new employees an account and tells their password once", async () => {
    const table = readTable(bytes("Employee,Title,Hire Date\nNi Luh Ayu,Therapist,2023-01-09\nDewi,Senior,"));
    const done = await run(table, { kind: "employees", rule: "update" });
    expect(done).toMatchObject({ added: 1, updated: 1, accounts: [{ name: "Ni Luh Ayu", username: "ni.luh.ayu", password: "pw-ni.luh.ayu" }] });
    const [ayu] = await db.select().from(clinicEmployees).where(eq(clinicEmployees.displayName, "Ni Luh Ayu"));
    expect(ayu).toMatchObject({ title: "Therapist", hiredOn: "2023-01-09", onlineBookable: false });
    expect((await db.select().from(clinicEmployees).where(eq(clinicEmployees.userId, c.dewi)))[0].title).toBe("Senior");
  });
});

describe("the activity log", () => {
  it("lists the clinic's entries newest first, in pages, and shows no more of them than it should", async () => {
    const at = (i: number) => new Date(Date.UTC(2026, 5, 1, 3, 0, 0, i));
    await db.insert(auditLog).values([
      ...Array.from({ length: ACTIVITY_PAGE + 5 }, (_, i) => ({ userId: c.ownerId, actorLabel: "owner", action: "clinic.client_note_added", entityType: "clinic.client_notes", createdAt: at(Math.floor(i / 2)), after: { body: "secret" } })),
      { userId: c.dewi, actorLabel: "dewi", action: "clinic.expense_added", entityType: "clinic.expenses", createdAt: at(900), after: { amount: 5000, name: "Kapas" } },
      { userId: c.ownerId, actorLabel: "owner", action: "sale.created", entityType: "sales", createdAt: at(901) },
      { userId: null, actorLabel: "kiosk", action: "clinic.option_saved", entityType: "clinic.settings", createdAt: at(902), after: { section: "book" } },
    ]);
    const range = { from: at(0), to: new Date(Date.UTC(2026, 5, 2)) };
    const first = await readActivity(ex(), range);
    expect(first.rows.slice(0, 2).map((r) => [r.action, r.by, r.label])).toEqual([["option_saved", null, "kiosk"], ["expense_added", "Dewi", "dewi"]]);
    expect(first.rows[1].detail).toMatchObject({ amount: 5000, name: "Kapas" });
    expect(JSON.stringify(first)).not.toContain("secret");
    expect([first.rows.length, first.more]).toEqual([ACTIVITY_PAGE, true]);
    const last = first.rows.at(-1)!;
    const second = await readActivity(ex(), { ...range, before: { at: last.at, id: last.id } });
    // Nothing twice, nothing missed, though two share each moment.
    expect(second.more).toBe(false);
    expect(new Set([...first.rows, ...second.rows].map((r) => r.id)).size).toBe(ACTIVITY_PAGE + 7);
    expect((await readActivity(ex(), { ...range, userId: c.dewi })).rows).toHaveLength(1);
    expect((await readActivity(ex(), { ...range, group: "money" })).rows).toHaveLength(1);
    expect((await readActivity(ex(), { ...range, group: "setup" })).rows.map((r) => r.action)).toEqual(["option_saved"]);
    expect(await db.$count(auditLog, like(auditLog.action, "sale.%"))).toBe(1);
  });

  it("has words for everything the clinic writes down", () => {
    const folder = "src/lib/dal/clinic";
    const names = new Set<string>();
    for (const file of readdirSync(folder)) {
      const source = readFileSync(join(folder, file), "utf8");
      for (const [, expression] of source.matchAll(/action: ([^{}]{1,160}?),\s*entityType/gu)) {
        for (const [, name] of expression.matchAll(/[?:]\s*"([a-z_]+)"|^"([a-z_]+)"/gu)) if (name) names.add(name);
        const alone = /^"([a-z_]+)"$/u.exec(expression.trim());
        if (alone) names.add(alone[1]);
      }
      for (const [, name] of source.matchAll(/(?:campaignAudit|runAudit)\("([a-z_]+)"\)/gu)) names.add(name);
      for (const [, name] of source.matchAll(/act\(by, "([a-z_]+)"/gu)) names.add(name);
      for (const [, , asked] of source.matchAll(/noteFrom\(tx, "([a-z ]+)", ([^,]+),/gu)) for (const [, name] of asked.matchAll(/(?:^|[?:] )"([a-z_]+)"/gu)) names.add(name);
    }
    for (const kind of ["service", "package", "resource", "form", "category", "branch"]) { names.add(`${kind}_archived`); names.add(`${kind}_restored`); }
    expect(names.size).toBeGreaterThan(120);
    const words = en.clinic.activity.action as Record<string, string>;
    expect([...names].filter((name) => !words[name])).toEqual([]);
    expect(Object.keys(optionsSchema.shape).filter((s) => !(en.clinic.activity.section as Record<string, string>)[s])).toEqual([]);
  });
});

describe("pages and the browser's modules", () => {
  // A page gets a stand-in for a value that lives in a "use client" file. It still
  // renders, with the wrong text in place of the class names, so nothing fails loudly.
  it("takes only components from a browser module", () => {
    const wrong: string[] = [];
    const visit = (folder: string) => {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) { visit(path); continue; }
        if (!/^(?:page|layout|route)\.tsx?$/u.test(entry.name)) continue;
        for (const [, names, from] of readFileSync(path, "utf8").matchAll(/import \{([^}]*)\} from "((?:\.|@\/)[^"]+)"/gu)) {
          const base = from.startsWith("@/") ? join("src", from.slice(2)) : join(folder, from);
          const file = [`${base}.tsx`, `${base}.ts`].find((f) => existsSync(f));
          if (!file || !/^\s*"use client"/u.test(readFileSync(file, "utf8"))) continue;
          for (const name of names.split(",").map((n) => n.trim())) if (/^(?!type )[a-z]/u.test(name)) wrong.push(`${path}: ${name}`);
        }
      }
    };
    visit("src/app");
    expect(wrong).toEqual([]);
  });
});

describe("the menu and the locations", () => {
  it("puts the chosen screens in the bar and the rest under More", () => {
    expect(splitNav(NAV, null).main.map((e) => e.key)).toEqual(USUAL_BAR);
    const chosen = splitNav(NAV, ["clients", "gone", "book"]);
    expect(chosen.main.map((e) => e.key)).toEqual(["clients", "book"]);
    expect(chosen.main.length + chosen.more.length).toBe(NAV.length);
    // Somebody who may open none of the chosen ones is not left without a menu.
    const theirs = NAV.filter((e) => ["book", "reports"].includes(e.key));
    expect(splitNav(theirs, ["payroll"]).main.map((e) => e.key)).toEqual(["book", "reports"]);
  });
  it("names every screen in the menu", () => {
    for (const { key } of NAV) expect((en.clinic.nav as Record<string, string>)[key], key).toBeTruthy();
  });
  it("keeps one location per name", async () => {
    const ubud = await saveBranch(ex(), { name: "Ubud" });
    await expect(saveBranch(ex(), { name: "ubud" })).rejects.toThrow("name_taken");
    expect((await saveBranch(ex(), { id: ubud.id, name: "Ubud", phone: "0361" })).phone).toBe("0361");
  });
});

describe("taking a list out", () => {
  it("comes back in through the import: nobody new, nothing changed", async () => {
    await run({ header: ["First name", "Phone", "Birthday", "Service discount", "Notes"], rows: [["Nyoman", "0813 7777 001", "1990-02-03", "12.5", "Alergi lateks, \"berat\""]] }, { kind: "clients" });
    await c.service({ name: "Peel", price: 450_000 });
    for (const kind of IMPORT_KINDS) {
      const table = await exportTable(ex(), kind);
      expect(table.rows.length, kind).toBeGreaterThan(0);
      const file = readTable(buildXlsx([{ name: kind, widths: table.header.map(() => 20), textColumns: true, rows: [{ cells: table.header }, ...table.rows.map((cells) => ({ cells }))] }]));
      const mapping = guessMapping(kind, file.header);
      expect(Object.keys(mapping), kind).toHaveLength(file.header.length);
      expect(REQUIRED[kind].every((group) => group.some((f) => mapping[f] !== undefined)), kind).toBe(true);
      const before = JSON.stringify(table);
      const done = await run(file, { kind, rule: kind === "notes" ? "add" : "update", mapping });
      expect(done.errors, kind).toEqual([]);
      if (kind === "notes") continue;
      expect(done.added, kind).toBe(0);
      expect(JSON.stringify(await exportTable(ex(), kind)), kind).toBe(before);
    }
    const people = await exportTable(ex(), "clients");
    const nyoman = people.rows.find((r) => r.includes("Nyoman"))!;
    expect(nyoman[people.header.indexOf("Phone")]).toBe("+628137777001");
    expect(nyoman[people.header.indexOf("Service discount")]).toBe("12.5");
  });
});
