import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { clinicPath } from "@/lib/branches/ids";
import { readClinicSettings } from "@/lib/dal/clinic/catalogue";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { clinicLook, listImages } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { TitleBar } from "../../../_ui/parts";
import { column, outline } from "../../../_ui/styles";
import { onlineTabs } from "../tabs";
import { DesignForm } from "./DesignForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.site.design") };
}

export default async function DesignPage() {
  const session = await requirePermission("clinic.manage");
  const [t, settings, options, [logo], h, { own }] = await Promise.all([getTranslations(), readClinicSettings(), readClinicOptions(), listImages(["logo"]), headers(), clinicLook(session.branch.id)]);
  // Where this very screen is open is a fair first guess at the address clients could use.
  const here = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host") ?? ""}`;
  return (
    <>
      <TitleBar title={t("clinic.nav.onlineBooking")} tabs={onlineTabs(t)} actions={settings.onlineEnabled ? <Link href={clinicPath("/book", own)} target="_blank" className={outline}>{t("clinic.settings.openPage")}</Link> : undefined} />
      <div className={column}><DesignForm clinic={own} site={options.site} address={options.site.address ?? here} logo={logo ?? null} /></div>
    </>
  );
}
