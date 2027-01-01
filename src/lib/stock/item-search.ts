import { and, asc, eq, exists, ilike, inArray, or, sql } from "drizzle-orm";
import type { Database } from "@/db/client";
import { itemBarcodes, items } from "@/db/schema";
import { listedAt, ownFirst } from "@/lib/branches/separate";
import { gtinVariants, parseScan } from "./gs1";

/**
 * What a typed word or a scanned box finds: a name, a brand, the pharmacy's
 * own code, or a barcode in any of the ways it can be written. For a query
 * over `items` alone.
 */
export function matchesItem(text: string) {
  const like = `%${text.replace(/[\\%_]/gu, "\\$&")}%`;
  const scan = parseScan(text);
  const code = scan.kind === "gs1" ? scan.gtin : scan.kind === "plain" ? scan.code : null;
  return or(
    ilike(items.genericName, like), ilike(items.brandName, like), ilike(items.code, like),
    code ? exists(sql`(select 1 from ${itemBarcodes} b where b.item_id = "items"."id" and b.barcode in ${gtinVariants(code)})`) : undefined,
  );
}

/**
 * The product a scanned box is, on this clinic's list. One box can be two
 * products in a business whose clinics once kept separate lists and no longer
 * do; then it is the clinic's own.
 */
export async function itemByBarcode(tx: Database, code: string, clinicId: string) {
  const [row] = await tx
    .select({ item: items, packSize: itemBarcodes.packSize })
    .from(itemBarcodes)
    .innerJoin(items, eq(items.id, itemBarcodes.itemId))
    .where(and(inArray(itemBarcodes.barcode, gtinVariants(code)), listedAt(items, clinicId)))
    .orderBy(ownFirst(items, clinicId), asc(itemBarcodes.createdAt))
    .limit(1);
  return row ?? null;
}
