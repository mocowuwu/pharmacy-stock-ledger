import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { giftPage } from "@/lib/dal/clinic/shop";
import { plain } from "../_ui/look";
import { Frame, Notice } from "../_ui/Frame";
import { GiftFlow } from "./GiftFlow";

export async function generateMetadata(): Promise<Metadata> {
  const [t, { name }] = await Promise.all([getTranslations(), giftPage()]);
  return { title: t("clinic.gift.title", { name: name ?? t("app.name") }), robots: { index: false } };
}

export default async function GiftCardsPage() {
  const t = await getTranslations();
  const { shop, ...look } = await giftPage();
  const brand = look.name ?? t("app.name");
  return (
    <Frame brand={brand} logo={look.logo} color={look.color} action={shop ? <Link href="/book/gift-cards/balance" className={plain}>{t("clinic.gift.checkBalance")}</Link> : undefined}>
      {shop ? <GiftFlow shop={shop} brand={brand} /> : <Notice title={t("clinic.gift.off")}>{look.phone && <p className="tabular font-medium">{look.phone}</p>}</Notice>}
    </Frame>
  );
}
