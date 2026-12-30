import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicSettings } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { SettingsForm } from "./SettingsForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.book") };
}

export default async function ClinicSettingsPage() {
  await requirePermission("clinic.manage");
  return <SettingsForm initial={await readClinicSettings()} />;
}
