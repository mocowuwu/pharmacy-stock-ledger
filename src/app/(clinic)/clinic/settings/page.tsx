import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { readClinicSettings } from "@/lib/dal/clinic/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { BookTabs } from "../_book/BookTabs";
import { SettingsForm } from "./SettingsForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.settings") };
}

export default async function ClinicSettingsPage() {
  const session = await requirePermission("clinic.manage");
  const settings = await readClinicSettings();
  return (
    <>
      <BookTabs grant={session.grant} />
      <div className="mx-auto w-full max-w-3xl p-3 sm:p-5"><SettingsForm initial={settings} /></div>
    </>
  );
}
