import { exists, ilike, or, sql } from "drizzle-orm";
import { itemBarcodes, items } from "@/db/schema";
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
