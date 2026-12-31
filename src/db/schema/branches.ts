import { sql } from "drizzle-orm";
import { type AnyPgColumn, boolean, check, integer, text, uuid } from "drizzle-orm/pg-core";
import { MAIN_BRANCH_ID } from "@/lib/branches/ids";
import { clinic } from "./clinic-base";
import { ts } from "./columns";

/**
 * The addresses of one business: the same clients, services, prices, catalogue
 * and accounts, with a book, a shelf and a cash drawer of their own.
 *
 * In a file of its own because the pharmacy's tables point at it as well as the
 * clinic's: a batch is on one clinic's shelf, and a sale happened at one.
 */
export const branches = clinic.table(
  "branches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Blank only on the main clinic, which then goes by the business's own name. */
    name: text("name").notNull(),
    address: text("address"),
    phone: text("phone"),
    /** A pharmacy's permit is for one address. Blank uses the one in Settings. */
    licenceNumber: text("licence_number"),
    /** Offered to clients on the booking page. */
    online: boolean("online").notNull().default(true),
    /**
     * Whose shelf this clinic sells from. Null is its own; two rooms sharing one
     * storeroom name the clinic that keeps it. Read through `shelfOf`.
     */
    stockBranchId: uuid("stock_branch_id").references((): AnyPgColumn => branches.id),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: ts("archived_at"),
  },
  (t) => [
    check("clinic_branches_name", sql`${t.id} = ${sql.raw(`'${MAIN_BRANCH_ID}'`)}::uuid or length(trim(${t.name})) > 0`),
    check("clinic_branches_main_stays", sql`${t.id} <> ${sql.raw(`'${MAIN_BRANCH_ID}'`)}::uuid or ${t.archivedAt} is null`),
    check("clinic_branches_shelf", sql`${t.stockBranchId} is null or ${t.stockBranchId} <> ${t.id}`),
  ],
);

/**
 * Which clinic a row belongs to. The default is the main clinic, for everything
 * recorded before there was a second one; code that writes a new row always
 * names the clinic itself.
 */
export const branchId = () =>
  uuid("branch_id")
    .notNull()
    .default(MAIN_BRANCH_ID)
    .references(() => branches.id);
