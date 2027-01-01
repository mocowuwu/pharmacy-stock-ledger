import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { listServices, readClinicSettings } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { Lists } from "./Lists";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.lists") };
}

export default async function ListsPage() {
  await requirePermission("clinic.manage");
  const [settings, { categories }] = await Promise.all([readClinicSettings(), listServices()]);
  return <Lists categories={categories} settings={settings} />;
}
