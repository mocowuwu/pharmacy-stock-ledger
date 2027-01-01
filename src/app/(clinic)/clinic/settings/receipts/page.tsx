import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { listImages } from "@/lib/dal/clinic/site";
import { requirePermission } from "@/lib/dal/session";
import { ReceiptSettings } from "./ReceiptSettings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.receipts") };
}

export default async function ReceiptsPage() {
  await requirePermission("clinic.manage");
  const [options, [logo]] = await Promise.all([readClinicOptions(), listImages(["logo"])]);
  return <ReceiptSettings initial={options.receipt} logo={logo ?? null} />;
}
