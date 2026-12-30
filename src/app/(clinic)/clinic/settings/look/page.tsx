import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicSettings } from "@/lib/dal/clinic/catalogue";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { BookLook } from "../BookLook";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.look") };
}

export default async function LookPage() {
  await requirePermission("clinic.manage");
  const [settings, options] = await Promise.all([readClinicSettings(), readClinicOptions()]);
  return <BookLook initial={options.book} types={settings.appointmentTypes} />;
}
