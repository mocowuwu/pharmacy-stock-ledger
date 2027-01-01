import { asc, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Database } from "@/db/client";
import { branches, branchUsers, clinicEmployees, settings } from "@/db/schema";
import { MAIN_BRANCH_ID } from "./ids";
import { whileSeparate } from "./separate";

/**
 * Which clinics there are, who may open them, and whose shelf each sells from.
 *
 * One business, several addresses. The catalogue, prices, patients and accounts
 * are the same everywhere; the book, the shelf, the drawer and the figures are
 * each clinic's own. A clinic is a filter on shared tables, never a second copy.
 */

export type OpenBranch = {
  id: string;
  /** Blank for a main clinic whose business has not been named yet. */
  name: string;
  /** Whose shelf it sells from: its own id, unless it shares a storeroom. */
  shelfId: string;
};

export class BranchError extends Error {
  constructor(readonly code: "branch_not_found" | "branch_not_yours" | "branch_not_chosen") {
    super(code);
    this.name = "BranchError";
  }
}

/** The main clinic goes by the business's name until it is given its own. */
export const branchNameSql = sql<string>`coalesce(nullif(${branches.name}, ''), (select ${settings.businessName} from ${settings} where ${settings.id} = 1), '')`;

const columns = {
  id: branches.id,
  name: branchNameSql,
  shelfId: sql<string>`coalesce(${branches.stockBranchId}, ${branches.id})`,
};

/** Every clinic in use, in the owner's order, the main one first. */
export function allBranches(tx: Database): Promise<OpenBranch[]> {
  return tx.select(columns).from(branches).where(isNull(branches.archivedAt)).orderBy(asc(branches.sortOrder), asc(branches.name));
}

/**
 * The clinics an account may open, and the one it starts in.
 *
 * The owner may open them all. Everybody else opens those they were added to,
 * and the main one when they were added to none -- which is everybody until
 * there is a second clinic, so nothing has to be filled in to keep working.
 */
export async function branchesFor(
  tx: Database,
  user: { id: string; isOwner: boolean },
): Promise<{ branches: OpenBranch[]; home: string }> {
  const rows = await tx
    .select({
      ...columns,
      mine: sql<boolean>`exists (select 1 from ${branchUsers} where ${branchUsers.branchId} = "clinic"."branches"."id" and ${branchUsers.userId} = ${user.id})`,
      home: sql<boolean>`exists (select 1 from ${clinicEmployees} where ${clinicEmployees.branchId} = "clinic"."branches"."id" and ${clinicEmployees.userId} = ${user.id})`,
    })
    .from(branches)
    .where(isNull(branches.archivedAt))
    .orderBy(asc(branches.sortOrder), asc(branches.name));
  const added = rows.filter((row) => row.mine);
  const open = user.isOwner ? rows : added.length ? added : rows.filter((row) => row.id === MAIN_BRANCH_ID);
  return {
    branches: open.map(({ id, name, shelfId }) => ({ id, name, shelfId })),
    home: (open.find((row) => row.home) ?? open.find((row) => row.id === MAIN_BRANCH_ID) ?? open[0]).id,
  };
}

/**
 * Whose shelf a clinic's stock is on. The one place that answers it: everything
 * that sells, receives, counts or orders asks here, so a clinic that starts
 * sharing a storeroom needs no other change.
 */
export async function shelfOf(tx: Database, branchId: string): Promise<string> {
  const [row] = await tx.select({ shelfId: columns.shelfId }).from(branches).where(eq(branches.id, branchId));
  if (!row) throw new BranchError("branch_not_found");
  return row.shelfId;
}

const apart = whileSeparate(sql`true`, sql`false`) as SQL<boolean>;

/**
 * Name, address and phone as a receipt or a message gives them. Clinics kept
 * separate go by their own names alone, and by nobody else's phone.
 */
export async function branchCard(tx: Database, branchId: string) {
  const [row] = await tx
    .select({
      id: branches.id,
      name: branches.name,
      address: branches.address,
      phone: branches.phone,
      licenceNumber: branches.licenceNumber,
      businessName: settings.businessName,
      businessAddress: settings.businessAddress,
      businessPhone: settings.businessPhone,
      businessLicence: settings.licenceNumber,
      apart,
    })
    .from(branches)
    .leftJoin(settings, eq(settings.id, 1))
    .where(eq(branches.id, branchId));
  if (!row) throw new BranchError("branch_not_found");
  const main = row.id === MAIN_BRANCH_ID;
  return {
    id: row.id,
    /** The business; the clinic's own name comes under it, when it has one. */
    name: (row.apart && row.name) || (row.businessName ?? ""),
    branch: row.apart ? null : row.name || null,
    // The business's address and licence are the main clinic's. Another one that
    // has not given its own says nothing rather than somebody else's.
    address: row.address ?? (main ? row.businessAddress : null) ?? null,
    phone: row.phone ?? (main || !row.apart ? row.businessPhone : null) ?? null,
    licenceNumber: row.licenceNumber ?? (main ? row.businessLicence : null) ?? null,
  };
}
export type BranchCard = Awaited<ReturnType<typeof branchCard>>;

/** The business and which clinic of it, as one name: "Orchid Ubud". Never the business twice. */
export function clinicTitle(brand: string, clinic: string | null | undefined): string {
  if (!clinic || clinic === brand) return brand;
  return clinic.toLowerCase().includes(brand.toLowerCase()) ? clinic : `${brand} ${clinic}`.trim();
}

/** Every clinic in use with where it is, for people who have to find it. */
export async function clinicCards(tx: Database) {
  const rows = await tx
    .select({ id: branches.id, name: branchNameSql, address: branches.address, phone: branches.phone, online: branches.online, businessAddress: settings.businessAddress, businessPhone: settings.businessPhone, apart })
    .from(branches)
    .leftJoin(settings, eq(settings.id, 1))
    .where(isNull(branches.archivedAt))
    .orderBy(asc(branches.sortOrder), asc(branches.name));
  return rows.map(({ businessAddress, businessPhone, apart, ...row }) => ({
    ...row,
    address: row.address?.trim() || (row.id === MAIN_BRANCH_ID ? businessAddress?.trim() : null) || null,
    phone: row.phone?.trim() || (row.id === MAIN_BRANCH_ID || !apart ? businessPhone?.trim() : null) || null,
  }));
}

/** Who may open a clinic: those added to it, and the owner. */
export async function usersOf(tx: Database, branchId: string): Promise<string[]> {
  const rows = await tx.select({ id: branchUsers.userId }).from(branchUsers).where(eq(branchUsers.branchId, branchId));
  return rows.map((row) => row.id);
}

/**
 * Whether somebody may work at a clinic, when all there is to go by is their id:
 * a cashier signing in on a clinic's phone.
 */
export async function mayOpen(tx: Database, user: { id: string; isOwner: boolean }, branchId: string): Promise<boolean> {
  return (await branchesFor(tx, user)).branches.some((branch) => branch.id === branchId);
}

/**
 * Which clinics a figure adds up. Null is every one, archived ones included --
 * the business as a whole, for its owner and its digest.
 */
export type BranchScope = readonly string[] | null;

/** A report's scope: where things happened, and whose shelves the stock was on. */
export type Scope = { branches: BranchScope; shelves: BranchScope };

export const EVERYWHERE: Scope = { branches: null, shelves: null };

export function inScope(column: AnyPgColumn, scope: BranchScope): SQL | undefined {
  return scope ? inArray(column, [...scope]) : undefined;
}

/** Every batch on these clinics' shelves. Two that share one are one shelf. */
export function shelvesOf(open: readonly OpenBranch[]): string[] {
  return [...new Set(open.map((branch) => branch.shelfId))];
}
