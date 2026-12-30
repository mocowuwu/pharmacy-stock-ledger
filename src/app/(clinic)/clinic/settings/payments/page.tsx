import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { PaymentSettings } from "./PaymentSettings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.payments") };
}

export default async function PaymentsPage() {
  await requirePermission("clinic.manage");
  return <PaymentSettings initial={(await readClinicOptions()).payments} />;
}
