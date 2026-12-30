import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { CompanyForm } from "./CompanyForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.company") };
}

export default async function CompanyPage() {
  const session = await requirePermission("clinic.manage");
  const [options, s] = await Promise.all([readClinicOptions(), getSettings()]);
  return (
    <CompanyForm
      initial={{ businessName: s.businessName, businessPhone: s.businessPhone ?? "", businessAddress: s.businessAddress ?? "" }} mayEdit={can(session.grant, "settings.manage")}
      mail={s.smtpFrom ?? s.smtpUser ?? null} timezone={s.timezone} site={options.site.address}
    />
  );
}
