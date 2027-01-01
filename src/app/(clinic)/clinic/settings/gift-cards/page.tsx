import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { clinicLook, listImages } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { Panel } from "../../../_ui/parts";
import { PictureField } from "../../../_ui/PictureField";
import { GiftSettings } from "./GiftSettings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.giftcards") };
}

export default async function GiftSettingsPage() {
  const session = await requirePermission("clinic.manage");
  const [t, options, pictures, { own }] = await Promise.all([getTranslations(), readClinicOptions(), listImages(["gift_card"]), clinicLook(session.branch.id)]);
  return (
    <>
        <GiftSettings clinic={own} initial={options.onlineGifts} address={options.site.address} payWords={options.site.payWords != null} />
        <Panel title={t("clinic.gift.designs")}><div className="px-5 pt-1 pb-5"><PictureField kind="gift_card" max={5} pictures={pictures} label={t("clinic.gift.ownDesigns")} hint={t("clinic.gift.designsHint")} /></div></Panel>
    </>
  );
}
