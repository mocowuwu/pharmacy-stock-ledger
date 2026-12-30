import type { Tender } from "@/lib/clinic/enums";

/** A payment type's name: the clinic's own where it has one. */
export function tenderLabel(t: (key: string) => string, tender: Tender, name?: string | null): string {
  return tender === "lainnya" && name ? name : t(`clinic.tender.${tender}`);
}
