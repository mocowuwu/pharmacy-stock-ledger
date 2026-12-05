import { getTranslations } from "next-intl/server";
import { listClinics } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { Alert, PageHeader } from "@/components/ui";
import { AttendeeForm } from "../../AttendeeForm";

export default async function NewAttendeePage() {
  const session = await requirePermission("attendance.manage");
  const t = await getTranslations("attendance");
  const clinics = await listClinics();
  return (
    <>
      <PageHeader title={t("people.newTitle")} subtitle={t("people.newSubtitle")} />
      {clinics.length === 0 && <Alert tone="warning" className="mb-5">{t("people.needClinic")}</Alert>}
      <AttendeeForm
        values={{ id: null, username: "", fullName: "", locale: session.user.locale, clinicId: clinics[0]?.id ?? "", graceMinutes: "" }}
        clinics={clinics.map((c) => ({ id: c.id, name: c.name, week: {} }))}
      />
    </>
  );
}
