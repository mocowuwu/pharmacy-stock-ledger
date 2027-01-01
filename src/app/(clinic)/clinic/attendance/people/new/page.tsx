import { getTranslations } from "next-intl/server";
import { linkChoices, listClinics } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { Alert } from "../../_ui/pieces";
import { AttendeeForm } from "../../AttendeeForm";
import { RecordBar } from "@/app/(clinic)/_ui/parts";
import { body } from "../../parts";

/**
 * Adding someone. Opened from a clinic, they join that clinic -- the usual
 * way in -- and the choice can still be changed here or later.
 */
export default async function NewAttendeePage({ searchParams }: PageProps<"/clinic/attendance/people/new">) {
  const session = await requirePermission("attendance.manage");
  const t = await getTranslations("attendance");
  const query = await searchParams;
  const [clinics, choices] = await Promise.all([listClinics(), linkChoices()]);
  const from = clinics.find((c) => c.id === query.clinic);
  const clinicId = from?.id ?? (clinics.length === 1 ? clinics[0].id : "");
  return (
    <>
      <RecordBar
        close={from ? `/clinic/attendance/places#clinic-${from.id}` : "/clinic/attendance/places"}
        over={from?.name ?? t("nav.clinics")}
        title={from ? t("people.newTitleIn", { clinic: from.name }) : t("people.newTitle")}
      />
      <div className={body}>
      <p className="mb-5 text-sm text-muted">{t("people.newSubtitle")}</p>
      {clinics.length === 0 && (
        <Alert tone="warning" className="mb-5">
          {t("people.needClinic")}
        </Alert>
      )}
      <AttendeeForm
        values={{ id: null, username: "", fullName: "", locale: session.user.locale, clinicId, graceMinutes: "" }}
        clinics={clinics.map((c) => ({ id: c.id, name: c.name, week: {} }))}
        fromClinic={Boolean(clinicId)}
        staff={choices}
      />
      </div>
    </>
  );
}
