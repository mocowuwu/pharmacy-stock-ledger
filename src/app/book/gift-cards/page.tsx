import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { clinicPath } from "@/lib/branches/ids";
import { giftPage } from "@/lib/dal/clinic/shop";
import { plain } from "../_ui/look";
import { clinicIn } from "../_ui/clinic";
import { ClinicPick } from "../_ui/ClinicPick";
import { Frame, Notice } from "../_ui/Frame";
import { GiftFlow } from "./GiftFlow";

export async function generateMetadata({ searchParams }: PageProps<"/book/gift-cards">): Promise<Metadata> {
  const [t, { name }] = await Promise.all([getTranslations(), clinicIn(searchParams).then(giftPage)]);
  return { title: t("clinic.gift.title", { name: name ?? t("app.name") }), robots: { index: false } };
}

export default async function GiftCardsPage({ searchParams }: PageProps<"/book/gift-cards">) {
  const t = await getTranslations();
  const { shop, clinics, at, ...look } = await giftPage(await clinicIn(searchParams));
  const brand = look.name ?? t("app.name");
  return (
    <Frame brand={brand} logo={look.logo} color={look.color} action={shop ? <Link href={clinicPath("/book/gift-cards/balance", look.own)} className={plain}>{t("clinic.gift.checkBalance")}</Link> : undefined}>
      {clinics.length > 1 ? <ClinicPick clinics={clinics} brand={brand} gift /> : shop ? <GiftFlow shop={shop} brand={brand} at={at} /> : <Notice title={t("clinic.gift.off")}>{look.phone && <p className="tabular font-medium">{look.phone}</p>}</Notice>}
    </Frame>
  );
}
