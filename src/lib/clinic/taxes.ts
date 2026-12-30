import { and, asc, eq, isNull } from "drizzle-orm";
import type { Database } from "@/db/client";
import { clinicTaxes, serviceTaxes } from "@/db/schema";
import type { ExtraTax } from "./enums";
import { ClinicError } from "./errors";

/** The clinic's own taxes a service carries, as they stand now. */
export async function taxesOf(tx: Database, serviceId: string): Promise<ExtraTax[]> {
  return tx
    .select({ id: clinicTaxes.id, name: clinicTaxes.name, rateBps: clinicTaxes.rateBps })
    .from(serviceTaxes)
    .innerJoin(clinicTaxes, eq(clinicTaxes.id, serviceTaxes.taxId))
    .where(and(eq(serviceTaxes.serviceId, serviceId), isNull(clinicTaxes.archivedAt)))
    .orderBy(asc(clinicTaxes.name));
}

export async function saveTax(tx: Database, input: { id?: string | null; name: string; rateBps: number }) {
  const name = input.name.trim();
  if (!name) throw new ClinicError("name_required");
  if (!Number.isInteger(input.rateBps) || input.rateBps < 1 || input.rateBps > 10_000) throw new ClinicError("invalid_rate");
  const values = { name, rateBps: input.rateBps };
  const [row] = input.id
    ? await tx.update(clinicTaxes).set(values).where(eq(clinicTaxes.id, input.id)).returning()
    : await tx.insert(clinicTaxes).values(values).returning();
  if (!row) throw new ClinicError("tax_not_found");
  return row;
}
