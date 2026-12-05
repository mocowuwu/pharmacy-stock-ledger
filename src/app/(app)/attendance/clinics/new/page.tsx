import { getTranslations } from "next-intl/server";
import { requirePermission } from "@/lib/dal/session";
import { pharmacyTimezone } from "@/lib/format/date";
import { getSettings } from "@/lib/dal/settings";
import { PageHeader } from "@/components/ui";
import { ClinicForm } from "../../ClinicForm";
import { DEFAULT_CLINIC_WEEK, timezoneChoices } from "../../clinic-values";

export default async function NewClinicPage() {
  await requirePermission("attendance.manage");
  await getSettings();
  const t = await getTranslations("attendance");
  return (
    <>
      <PageHeader title={t("clinics.newTitle")} subtitle={t("clinics.newSubtitle")} />
      <ClinicForm
        values={{
          id: null,
          name: "",
          address: "",
          latitude: "",
          longitude: "",
          radiusM: "100",
          maxAccuracyM: "75",
          graceMinutes: "10",
          overtimeMinMinutes: "15",
          outsideLimitMinutes: "60",
          pingMinutes: "10",
          timezone: pharmacyTimezone(),
        }}
        week={DEFAULT_CLINIC_WEEK}
        zones={timezoneChoices()}
      />
    </>
  );
}
