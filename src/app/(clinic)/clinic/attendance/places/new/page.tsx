import { getTranslations } from "next-intl/server";
import { requirePermission } from "@/lib/dal/session";
import { pharmacyTimezone } from "@/lib/format/date";
import { getSettings } from "@/lib/dal/settings";
import { ClinicForm } from "../../ClinicForm";
import { DEFAULT_CLINIC_WEEK, timezoneChoices } from "../../clinic-values";
import { RecordBar } from "@/app/(clinic)/_ui/parts";
import { body } from "../../parts";
import { clinicChoices } from "@/lib/dal/branches";

export default async function NewClinicPage() {
  await requirePermission("attendance.manage");
  await getSettings();
  const t = await getTranslations("attendance");
  return (
    <>
      <RecordBar close="/clinic/attendance/places" over={t("nav.clinics")} title={t("clinics.newTitle")} />
      <div className={body}>
      <p className="mb-5 text-sm text-muted">{t("clinics.newSubtitle")}</p>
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
          branchId: "",
        }}
        week={DEFAULT_CLINIC_WEEK}
        zones={timezoneChoices()}
        places={(await clinicChoices()).clinics}
      />
      </div>
    </>
  );
}
