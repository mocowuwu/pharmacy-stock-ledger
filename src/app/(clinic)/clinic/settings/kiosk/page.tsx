import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { listImages, onlineOffer, readKiosks } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime } from "@/lib/format/date";
import { Panel } from "../../../_ui/parts";
import { PictureField } from "../../../_ui/PictureField";
import { KioskDevices, KioskSettings } from "./KioskSettings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.kiosk") };
}

export default async function KioskSettingsPage() {
  await requirePermission("clinic.manage");
  await getSettings();
  const locale = (await getLocale()) as "id" | "en";
  const [t, options, pictures, kiosks, offer] = await Promise.all([getTranslations(), readClinicOptions(), listImages(["kiosk"]), readKiosks(), onlineOffer()]);
  return (
    <>
        <KioskDevices address={options.site.address} rows={kiosks.map((k) => ({ id: k.id, name: k.name, seen: k.lastSeenAt ? formatDateTime(k.lastSeenAt, locale) : null }))} />
        <KioskSettings initial={options.kiosk} categories={offer.categories.map((c) => ({ id: c.id, name: c.name }))} />
        <Panel title={t("clinic.kiosk.background")}><div className="px-5 pt-1 pb-5"><PictureField kind="kiosk" pictures={pictures} label={t("clinic.kiosk.background")} hint={t("clinic.kiosk.backgroundHint")} /></div></Panel>
    </>
  );
}
