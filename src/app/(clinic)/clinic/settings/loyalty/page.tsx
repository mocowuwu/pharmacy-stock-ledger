import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { offerChoices, readLoyalty } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { LoyaltyForm } from "./LoyaltyForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.loyalty") };
}

export default async function LoyaltyPage() {
  await requirePermission("clinic.manage");
  const [{ rules, rewards }, choices] = await Promise.all([readLoyalty(), offerChoices()]);
  return <LoyaltyForm rules={rules} rewards={rewards} services={choices.services} />;
}
