import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { NAV } from "../../../_ui/nav";
import { MenuSettings } from "./MenuSettings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.menu") };
}

export default async function MenuPage() {
  await requirePermission("clinic.manage");
  const [t, options] = await Promise.all([getTranslations(), readClinicOptions()]);
  return <MenuSettings initial={options.navigation} entries={NAV.map((e) => ({ key: e.key, icon: e.icon, label: t(`clinic.nav.${e.key}`) }))} />;
}
