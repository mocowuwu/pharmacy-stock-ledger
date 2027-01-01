import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { TitleBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { drawerTabs } from "../tabs";
import { DrawerSettings } from "./DrawerSettings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.drawer") };
}

export default async function DrawerSettingsPage() {
  await requirePermission("clinic.manage");
  const [t, options] = await Promise.all([getTranslations(), readClinicOptions()]);
  return (
    <>
      <TitleBar title={t("clinic.nav.drawer")} tabs={drawerTabs(t, true)} />
      <div className={column}><DrawerSettings initial={options.drawer} /></div>
    </>
  );
}
