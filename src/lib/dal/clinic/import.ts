import "server-only";

import { z } from "zod";
import type { Database } from "@/db";
import { userPermissions, users } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { generateTemporaryPassword, hashPassword } from "@/lib/auth/password";
import type { ActiveSession } from "@/lib/auth/session";
import { ClinicError } from "@/lib/clinic/errors";
import { BakError } from "@/lib/clinic/orchid/bak";
import { ORCHID_PARTS, owed, runOrchid, type OrchidOutcome, type OrchidPart } from "@/lib/clinic/orchid/import";
import { readOrchid, type OrchidData } from "@/lib/clinic/orchid/read";
import { can, type Permission } from "@/lib/auth/permissions";
import { DATE_ORDERS, DUPLICATE_RULES, exportTable, guessMapping, IMPORT_KINDS, readTable, runImport, type ImportOutcome } from "@/lib/clinic/import";
import { clinicRead, clinicWrite, need } from "./write";

const request = z.object({
  kind: z.enum(IMPORT_KINDS), rule: z.enum(DUPLICATE_RULES), dates: z.enum(DATE_ORDERS),
  mapping: z.record(z.string().max(40), z.number().int()),
});
export type ImportRequest = z.infer<typeof request>;

/** What is in the file, and which column looks like what. Nothing is written. */
export async function readImport(kind: unknown, bytes: Uint8Array) {
  const which = await allowed(kind);
  const table = readTable(bytes);
  return { header: table.header, count: table.rows.length, sample: table.rows.slice(0, 3), mapping: guessMapping(which, table.header) };
}

async function allowed(kind: unknown) {
  const { session } = await clinicRead("clinic.manage");
  const which = z.enum(IMPORT_KINDS).safeParse(kind);
  if (!which.success) throw new ClinicError("import_mapping");
  // Everybody on the list gets an account.
  if (which.data === "employees") need(session, "users.manage");
  return which.data;
}

class Undo extends Error {
  constructor(readonly outcome: ImportOutcome) { super("undo"); }
}

/** Runs the import and takes it all back, to say beforehand exactly what it would do. */
export async function checkImport(input: unknown, bytes: Uint8Array): Promise<ImportOutcome> {
  const { session, db } = await clinicRead("clinic.manage");
  const options = parse(input);
  await allowed(options.kind);
  const table = readTable(bytes);
  try {
    await db.transaction(async (raw) => {
      const tx = raw as unknown as Database;
      throw new Undo(await runImport(tx, table, options, { actorId: session.user.id, branchId: session.branch.id, account: (inner, person) => makeAccount(inner, session, person, "not a hash", "") }));
    });
  } catch (error) {
    if (error instanceof Undo) return { ...error.outcome, accounts: [] };
    throw error;
  }
  throw new Error("unreachable");
}

export async function writeImport(input: unknown, bytes: Uint8Array): Promise<ImportOutcome> {
  const options = parse(input);
  await allowed(options.kind);
  const table = readTable(bytes);
  return clinicWrite(
    "clinic.manage",
    (tx, session) => runImport(tx, table, options, {
      actorId: session.user.id,
      branchId: session.branch.id,
      account: async (inner, person) => {
        const password = generateTemporaryPassword();
        return makeAccount(inner, session, person, await hashPassword(password), password);
      },
    }),
    (done) => ({ action: "import_done", entityType: "settings", after: { kind: options.kind, added: done.added, updated: done.updated, skipped: done.skipped, left: done.errors.length } }),
  );
}

/** What each part of an Orchid backup takes, beside `clinic.manage`. */
const ORCHID_NEEDS: Record<OrchidPart, Permission> = { clients: "clinic.clients", services: "clinic.manage", products: "items.import", employees: "users.manage", pay: "clinic.payroll", bonuses: "clinic.payroll", balances: "clinic.balance", prepaid: "clinic.balance", sales: "sales.import_history", visits: "sales.import_history", hours: "clinic.payroll" };

const orchidPartsFor = (session: ActiveSession) => ORCHID_PARTS.filter((part) => can(session.grant, ORCHID_NEEDS[part]));

function openOrchid(bytes: Uint8Array): OrchidData {
  try {
    return readOrchid(bytes);
  } catch (error) {
    // Which table and why is for the log; the person needs to know the file cannot be read.
    if (!(error instanceof BakError)) throw error;
    console.error("Orchid backup:", error.message);
    throw new ClinicError(error.reason === "not_a_backup" ? "orchid_not_a_backup" : "orchid_unreadable");
  }
}

function orchidRequest(session: ActiveSession, input: unknown): OrchidPart[] {
  const read = z.array(z.enum(ORCHID_PARTS)).min(1).safeParse(input);
  if (!read.success) throw new ClinicError("orchid_nothing");
  for (const part of read.data) need(session, ORCHID_NEEDS[part]);
  return read.data;
}

/** What the backup holds, and who it says is owed something. Nothing is written. */
export async function readOrchidBackup(bytes: Uint8Array) {
  const { session } = await clinicRead("clinic.manage");
  const data = openOrchid(bytes);
  const may = orchidPartsFor(session);
  const counts: Record<OrchidPart, number> = {
    clients: data.clients.length, services: data.items.filter((i) => !i.product).length, products: data.items.filter((i) => i.product).length, employees: data.employees.length,
    pay: data.employees.filter((e) => e.pay && (e.pay.unknown || e.pay.hourly || e.pay.fixed || e.pay.service || e.pay.product)).length, bonuses: data.items.filter((i) => !i.product && i.bonus).length,
    balances: data.clients.filter((c) => c.balance !== 0).length, prepaid: new Set(data.prepaid.map((p) => p.clientId)).size, sales: data.sales.length, visits: data.visits.length, hours: data.hours.length,
  };
  return { parts: may.map((part) => ({ part, count: counts[part] })), owed: may.includes("clients") ? owed(data) : [] };
}

class OrchidUndo extends Error {
  constructor(readonly outcome: OrchidOutcome) { super("undo"); }
}

/** The whole import, taken back again, so what it says is what importing does. */
export async function checkOrchidBackup(input: unknown, bytes: Uint8Array): Promise<OrchidOutcome> {
  const { session, db } = await clinicRead("clinic.manage");
  const parts = orchidRequest(session, input);
  const data = openOrchid(bytes);
  try {
    await db.transaction(async (raw) => {
      const tx = raw as unknown as Database;
      throw new OrchidUndo(await runOrchid(tx, data, parts, { actorId: session.user.id, branchId: session.branch.id, account: (inner, person) => makeAccount(inner, session, person, "not a hash", "") }));
    });
  } catch (error) {
    if (error instanceof OrchidUndo) return { ...error.outcome, accounts: [] };
    throw error;
  }
  throw new Error("unreachable");
}

export async function writeOrchidBackup(input: unknown, bytes: Uint8Array): Promise<OrchidOutcome> {
  const { session } = await clinicRead("clinic.manage");
  const parts = orchidRequest(session, input);
  const data = openOrchid(bytes);
  return clinicWrite(
    "clinic.manage",
    (tx, current) => runOrchid(tx, data, parts, {
      actorId: current.user.id,
      branchId: current.branch.id,
      account: async (inner, person) => {
        const password = generateTemporaryPassword();
        return makeAccount(inner, current, person, await hashPassword(password), password);
      },
    }),
    (done) => ({ action: "import_done", entityType: "settings", after: { source: "orchid", parts: done.parts } }),
  );
}

/** A list as a table to take away. Who may see it here may take it, and the log says they did. */
export async function takeExport(kind: unknown) {
  const which = await allowed(kind);
  return clinicWrite(
    "clinic.manage",
    async (tx, session) => {
      need(session, "clinic.clients");
      return { kind: which, table: await exportTable(tx, which, session.branch.id) };
    },
    ({ table }) => ({ action: "export_taken", entityType: "settings", after: { kind: which, count: table.rows.length } }),
  );
}

function parse(input: unknown): ImportRequest {
  const read = request.safeParse(input);
  if (!read.success) throw new ClinicError("import_mapping");
  return read.data;
}

/** An account that sees its own column and no more, until somebody gives it an access level. */
async function makeAccount(tx: Database, session: ActiveSession, { username, fullName }: { username: string; fullName: string }, passwordHash: string, password: string) {
  const [user] = await tx
    .insert(users)
    .values({ username, fullName, passwordHash, locale: session.user.locale, isOwner: false, mustChangePassword: true, createdBy: session.user.id })
    .returning({ id: users.id });
  await tx.insert(userPermissions).values({ userId: user.id, permission: "clinic.view", grantedBy: session.user.id });
  await recordAudit({ userId: session.user.id, actorLabel: session.user.username, action: "user.created", entityType: "users", entityId: user.id, after: { username, fullName, permissions: ["clinic.view"], imported: true } }, tx);
  return { userId: user.id, password };
}
