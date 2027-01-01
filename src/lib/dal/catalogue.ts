import "server-only";

import { and, asc, count, desc, eq, ilike, inArray, ne, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import type { Database } from "@/db/client";
import {
  categories,
  itemBarcodes,
  items,
  suppliers,
  type drugClass as drugClassEnum,
} from "@/db/schema";
import { known } from "./branches";
import { assertPermission, assertSession } from "./session";
import { recordAudit } from "@/lib/audit";
import { assertListed, listedAt, suppliersAt } from "@/lib/branches/separate";
import { codePrefix, nextCode, normaliseCode } from "@/lib/catalogue/code";
import type { ItemInput, SupplierInput } from "@/lib/catalogue/validation";
import { ClinicError } from "@/lib/clinic/errors";
import { itemByBarcode } from "@/lib/stock/item-search";

/**
 * Products, categories and suppliers are on one list for every clinic, or on
 * each clinic's own (`src/lib/branches/separate.ts`). What is made here belongs
 * to the clinic that is open; a product that is changed keeps the one it has,
 * and its code, category and barcodes are checked against that clinic's list.
 */

export type DrugClass = (typeof drugClassEnum.enumValues)[number];

export type ItemFilters = {
  search?: string;
  categoryId?: string;
  drugClass?: DrugClass;
  status?: "active" | "archived" | "all";
};

/* ------------------------------------------------------------------- items */

export async function listItems(filters: ItemFilters = {}) {
  const { branch } = await assertPermission("items.view");
  const db = await getDb();

  const search = filters.search?.trim();
  const conditions = [
    listedAt(items, branch.id),
    filters.status === "all" ? undefined : eq(items.status, filters.status ?? "active"),
    filters.categoryId ? eq(items.categoryId, filters.categoryId) : undefined,
    filters.drugClass ? eq(items.drugClass, filters.drugClass) : undefined,
    search
      ? or(
          ilike(items.genericName, `%${search}%`),
          ilike(items.brandName, `%${search}%`),
          ilike(items.code, `%${search}%`),
          ilike(items.nie, `%${search}%`),
        )
      : undefined,
  ];

  return db
    .select({
      id: items.id,
      code: items.code,
      genericName: items.genericName,
      brandName: items.brandName,
      form: items.form,
      strength: items.strength,
      unit: items.unit,
      packSize: items.packSize,
      drugClass: items.drugClass,
      defaultPrice: items.defaultPrice,
      reorderPoint: items.reorderPoint,
      status: items.status,
      categoryName: categories.name,
    })
    .from(items)
    .leftJoin(categories, eq(categories.id, items.categoryId))
    .where(and(...conditions))
    .orderBy(asc(items.genericName), asc(items.strength))
    .limit(500);
}

export async function getItem(id: string) {
  const session = await assertPermission("items.view");
  const db = await getDb();

  const [item] = await db
    .select()
    .from(items)
    .where(and(eq(items.id, id), known(session, items)))
    .limit(1);
  if (!item) return null;

  const barcodes = await db
    .select()
    .from(itemBarcodes)
    .where(eq(itemBarcodes.itemId, id))
    .orderBy(asc(itemBarcodes.createdAt));

  return { ...item, barcodes };
}

/**
 * Allocates a code for a new item when the operator left the field blank.
 * Retried by the caller on a unique violation: two people adding items at the
 * same moment is rare on one till, but the failure would be a confusing error
 * rather than a wrong number, so it is worth handling.
 */
async function allocateCode(db: Database, genericName: string, clinicId: string): Promise<string> {
  const prefix = codePrefix(genericName);
  const existing = await db
    .select({ code: items.code })
    .from(items)
    .where(and(ilike(items.code, `${prefix}%`), listedAt(items, clinicId)));
  return nextCode(prefix, existing.map((r) => r.code));
}

export async function createItem(input: ItemInput) {
  const session = await assertPermission("items.create");
  // The same line `updateItem` draws: whoever may not set a price adds the
  // item without one, whichever form they came from.
  if (input.defaultPrice !== 0) await assertPermission("items.set_price");
  const db = await getDb();
  await assertListed(db, categories, [input.categoryId], session.branch.id, "category_not_found");

  const code = input.code
    ? normaliseCode(input.code)
    : await allocateCode(db, input.genericName, session.branch.id);

  const [created] = await db
    .insert(items)
    .values({
      ...input,
      code,
      branchId: session.branch.id,
      createdBy: session.user.id,
    })
    .returning();

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "item.created",
    entityType: "items",
    entityId: created.id,
    after: created,
  });

  return created;
}

export async function updateItem(id: string, input: ItemInput) {
  const session = await assertPermission("items.edit");
  const db = await getDb();

  const [before] = await db.select().from(items).where(and(eq(items.id, id), known(session, items))).limit(1);
  if (!before) throw new ClinicError("item_not_found");
  if (input.categoryId !== before.categoryId) await assertListed(db, categories, [input.categoryId], before.branchId, "category_not_found");

  // Changing a sale price is a separate permission from editing the item: it is
  // what a shift manager should not be able to do quietly.
  if (input.defaultPrice !== before.defaultPrice) {
    await assertPermission("items.set_price");
  }

  const [updated] = await db
    .update(items)
    .set({
      ...input,
      code: input.code ? normaliseCode(input.code) : before.code,
      updatedAt: new Date(),
    })
    .where(eq(items.id, id))
    .returning();

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "item.updated",
    entityType: "items",
    entityId: id,
    before,
    after: updated,
  });

  return updated;
}

/**
 * Items are archived, never deleted: batches, sale lines and ledger rows all
 * point at them, and history that cannot name what was sold is not history.
 */
export async function setItemStatus(id: string, status: "active" | "archived") {
  const session = await assertPermission("items.archive");
  const db = await getDb();

  const [updated] = await db
    .update(items)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(items.id, id), known(session, items)))
    .returning();
  if (!updated) throw new ClinicError("item_not_found");

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: status === "archived" ? "item.archived" : "item.restored",
    entityType: "items",
    entityId: id,
    after: { status },
  });

  return updated;
}

/** Whether another product on the same list has this code. The one a product already has is never in its own way. */
export async function isCodeTaken(code: string, exceptId?: string): Promise<boolean> {
  const session = await assertSession();
  const db = await getDb();
  const [self] = exceptId ? await db.select({ code: items.code, at: items.branchId }).from(items).where(and(eq(items.id, exceptId), known(session, items))) : [];
  if (self?.code.toLowerCase() === normaliseCode(code).toLowerCase()) return false;
  const [row] = await db
    .select({ id: items.id })
    .from(items)
    .where(
      and(
        sql`lower(${items.code}) = lower(${normaliseCode(code)})`,
        listedAt(items, self?.at ?? session.branch.id),
        exceptId ? ne(items.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  return Boolean(row);
}

/* ---------------------------------------------------------------- barcodes */

export async function addBarcode(
  itemId: string,
  input: { barcode: string; packSize: number | null; note: string | null },
) {
  const session = await assertPermission("items.edit");
  const db = await getDb();

  const [item] = await db.select({ at: items.branchId }).from(items).where(and(eq(items.id, itemId), known(session, items)));
  if (!item) throw new ClinicError("item_not_found");
  if (await itemByBarcode(db, input.barcode, item.at)) throw new ClinicError("barcode_taken");

  const [created] = await db
    .insert(itemBarcodes)
    .values({ itemId, ...input, branchId: item.at })
    .returning();

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "item.barcode_added",
    entityType: "items",
    entityId: itemId,
    after: created,
  });

  return created;
}

export async function removeBarcode(barcodeId: string) {
  const session = await assertPermission("items.edit");
  const db = await getDb();

  const [removed] = await db
    .delete(itemBarcodes)
    .where(and(eq(itemBarcodes.id, barcodeId), inArray(itemBarcodes.itemId, db.select({ id: items.id }).from(items).where(known(session, items)))))
    .returning();

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "item.barcode_removed",
    entityType: "items",
    entityId: removed?.itemId ?? null,
    before: removed,
  });

  return removed;
}

/** The product of the open clinic that already carries this code. */
export async function findItemByBarcode(barcode: string) {
  const { branch } = await assertPermission("items.view");
  return itemByBarcode(await getDb(), barcode.trim(), branch.id);
}

/* -------------------------------------------------------------- categories */

/** The open clinic's categories, or those one product may be put in: its own clinic's. */
export async function listCategories(forItem?: { branchId: string }) {
  const { branch } = await assertPermission("items.view");
  const at = forItem?.branchId ?? branch.id;
  const db = await getDb();
  return db
    .select({
      id: categories.id,
      name: categories.name,
      sortOrder: categories.sortOrder,
      itemCount: count(items.id),
    })
    .from(categories)
    .leftJoin(items, and(eq(items.categoryId, categories.id), eq(items.status, "active"), listedAt(items, at)))
    .where(listedAt(categories, at))
    .groupBy(categories.id, categories.name, categories.sortOrder)
    .orderBy(asc(categories.sortOrder), asc(categories.name));
}

export async function createCategory(name: string) {
  const session = await assertPermission("items.create");
  const db = await getDb();
  const at = session.branch.id;
  const taken = await db.$count(categories, and(sql`lower(${categories.name}) = lower(${name})`, listedAt(categories, at)));
  if (taken > 0) throw new ClinicError("name_taken");
  const [created] = await db.insert(categories).values({ name, branchId: at }).returning();
  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "category.created",
    entityType: "categories",
    entityId: created.id,
    after: created,
  });
  return created;
}

/* --------------------------------------------------------------- suppliers */

export async function listSuppliers(includeInactive = false) {
  const { branch } = await assertPermission("items.view");
  const db = await getDb();
  return db
    .select()
    .from(suppliers)
    .where(and(includeInactive ? undefined : eq(suppliers.isActive, true), suppliersAt(branch.id)))
    .orderBy(desc(suppliers.isSystem), asc(suppliers.name));
}

/** Two suppliers on one list cannot go by one name: the import finds them by it. */
async function assertSupplierName(db: Database, name: string, clinicId: string, exceptId?: string) {
  const taken = await db.$count(suppliers, and(sql`lower(${suppliers.name}) = lower(${name})`, exceptId ? ne(suppliers.id, exceptId) : undefined, suppliersAt(clinicId)));
  if (taken > 0) throw new ClinicError("name_taken");
}

export async function createSupplier(input: SupplierInput) {
  const session = await assertPermission("suppliers.manage");
  const db = await getDb();
  await assertSupplierName(db, input.name, session.branch.id);
  const [created] = await db.insert(suppliers).values({ ...input, branchId: session.branch.id }).returning();
  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "supplier.created",
    entityType: "suppliers",
    entityId: created.id,
    after: created,
  });
  return created;
}

export async function updateSupplier(id: string, input: SupplierInput) {
  const session = await assertPermission("suppliers.manage");
  const db = await getDb();

  const [before] = await db.select().from(suppliers).where(and(eq(suppliers.id, id), known(session, suppliers))).limit(1);
  if (!before) throw new Error("Supplier not found");
  // The opening-balance supplier is referenced by every go-live batch and must
  // stay identifiable, so it cannot be renamed away.
  if (before.isSystem) throw new Error("System supplier cannot be edited");
  if (input.name.toLowerCase() !== before.name.toLowerCase()) await assertSupplierName(db, input.name, before.branchId, id);

  const [updated] = await db
    .update(suppliers)
    .set(input)
    .where(eq(suppliers.id, id))
    .returning();

  await recordAudit({
    userId: session.user.id,
    actorLabel: session.user.username,
    action: "supplier.updated",
    entityType: "suppliers",
    entityId: id,
    before,
    after: updated,
  });

  return updated;
}
