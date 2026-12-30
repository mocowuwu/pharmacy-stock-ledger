import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { onlineOffer } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { Offer } from "./Offer";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.site.offer") };
}

export default async function OfferPage() {
  await requirePermission("clinic.manage");
  const [t, options, offer] = await Promise.all([getTranslations(), readClinicOptions(), onlineOffer()]);
  return (
    <>
      <RecordBar over={t("clinic.nav.onlineBooking")} title={t("clinic.site.offer")} close="/clinic/online" />
      <div className={column}><Offer offer={offer} byName={options.site.employeeOrder === "name"} /></div>
    </>
  );
}
