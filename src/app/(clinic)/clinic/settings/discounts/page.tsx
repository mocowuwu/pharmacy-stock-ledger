import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { listDiscountLevels } from "@/lib/dal/clinic/checkout";
import { requirePermission } from "@/lib/dal/session";
import { DiscountLevels } from "./DiscountLevels";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.discounts") };
}

export default async function DiscountLevelsPage() {
  await requirePermission("clinic.manage");
  return <DiscountLevels levels={(await listDiscountLevels()).map(({ archivedAt, ...x }) => ({ ...x, off: archivedAt != null }))} />;
}
