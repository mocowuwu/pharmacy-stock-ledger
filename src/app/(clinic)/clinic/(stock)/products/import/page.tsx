import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requirePermission } from "@/lib/dal/session";
import { Head } from "../../../../_ui/Head";
import { ImportCatalogue } from "./ImportCatalogue";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.import") };
}

export default async function ImportPage() {
  await requirePermission("items.import");
  const t = await getTranslations();
  return (
    <>
      <Head title={t("clinic.stock.item.import")} hint={t("itemsImport.subtitle")} />
      <ImportCatalogue />
    </>
  );
}
