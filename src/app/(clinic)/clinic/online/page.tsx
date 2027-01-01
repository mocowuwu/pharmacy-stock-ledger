import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicSettings } from "@/lib/dal/clinic/catalogue";
import { sendingState } from "@/lib/dal/clinic/messages";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { TitleBar } from "../../_ui/parts";
import { OnlineForm } from "./OnlineForm";
import { onlineTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.onlineBooking") };
}

export default async function OnlinePage() {
  await requirePermission("clinic.manage");
  const [t, settings, options, sending] = await Promise.all([getTranslations(), readClinicSettings(), readClinicOptions(), sendingState()]);
  return (
    <>
      <TitleBar title={t("clinic.nav.onlineBooking")} tabs={onlineTabs(t)} />
      <OnlineForm settings={settings} site={options.site} mail={sending.mail} />
    </>
  );
}
