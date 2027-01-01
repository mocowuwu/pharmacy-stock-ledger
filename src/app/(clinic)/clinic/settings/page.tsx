import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicSettings } from "@/lib/dal/clinic/catalogue";
import { requireSession } from "@/lib/dal/session";
import { redirect } from "next/navigation";
import { myMenu } from "../../_ui/my-menu";
import { settingsHome } from "../../_ui/settings-menu";
import { SettingsForm } from "./SettingsForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.book") };
}

export default async function ClinicSettingsPage() {
  const session = await requireSession();
  // Whoever sets up only the pharmacy's part, or only the phones, starts there.
  const first = settingsHome(session.grant, (await myMenu(session)).flags);
  if (first !== "/clinic/settings") redirect(first ?? "/");
  return <SettingsForm initial={await readClinicSettings()} />;
}
