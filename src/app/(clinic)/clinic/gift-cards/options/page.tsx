import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { waitingGiftOrders } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { TitleBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { giftCardTabs } from "../tabs";
import { GiftCardOptions } from "./GiftCardOptions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.giftCards") };
}

export default async function GiftCardOptionsPage() {
  await requirePermission("clinic.manage");
  const [t, options, waiting] = await Promise.all([getTranslations(), readClinicOptions(), waitingGiftOrders()]);
  return (
    <>
      <TitleBar title={t("clinic.nav.giftCards")} tabs={giftCardTabs(t, waiting, true)} />
      <div className={column}><GiftCardOptions initial={options.giftCards} /></div>
    </>
  );
}
