import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { INDONESIAN_TIMEZONES, otherTimezones, systemTimezone, timezoneLabel } from "@/lib/format/timezones";
import { CompanyForm } from "./CompanyForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.company") };
}

export default async function CompanyPage() {
  const session = await requirePermission("clinic.manage");
  const mayEdit = can(session.grant, "settings.manage");
  const [options, s] = await Promise.all([readClinicOptions(), getSettings()]);
  return (
    <CompanyForm
      initial={{
        businessName: s.businessName, businessTagline: s.businessTagline ?? "", businessPhone: s.businessPhone ?? "", businessAddress: s.businessAddress ?? "",
        licenceNumber: s.licenceNumber ?? "", npwp: s.npwp ?? "", timezone: s.timezone,
      }}
      mayEdit={mayEdit} mail={s.smtpFrom ?? s.smtpUser ?? null} site={options.site.address} machineZone={systemTimezone()}
      zones={{ home: INDONESIAN_TIMEZONES.map(({ zone }) => ({ zone, name: timezoneLabel(zone) })), other: otherTimezones() }}
    />
  );
}
