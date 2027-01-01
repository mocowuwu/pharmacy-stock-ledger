import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { TimeClockSettings } from "./TimeClockSettings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.timeclock") };
}

export default async function TimeClockPage() {
  await requirePermission("clinic.manage");
  return <TimeClockSettings initial={(await readClinicOptions()).timeClock} />;
}
