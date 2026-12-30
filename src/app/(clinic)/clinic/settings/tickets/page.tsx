import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { TicketSettings } from "./TicketSettings";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.tickets") };
}

export default async function TicketsPage() {
  await requirePermission("clinic.manage");
  return <TicketSettings initial={(await readClinicOptions()).tickets} />;
}
