import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { listTaxes } from "@/lib/dal/clinic/checkout";
import { requirePermission } from "@/lib/dal/session";
import { Taxes } from "./Taxes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.taxes") };
}

export default async function TaxesPage() {
  await requirePermission("clinic.manage");
  return <Taxes taxes={(await listTaxes()).map(({ archivedAt, ...x }) => ({ ...x, off: archivedAt != null }))} />;
}
