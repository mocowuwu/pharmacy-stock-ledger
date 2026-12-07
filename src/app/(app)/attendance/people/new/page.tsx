import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { listClinics } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { Alert, PageHeader } from "@/components/ui";
import { AttendeeForm } from "../../AttendeeForm";

/**
 * Adding someone. Opened from a clinic, they join that clinic -- the usual
 * way in -- and the choice can still be changed here or later.
 */
export default async function NewAttendeePage({ searchParams }: PageProps<"/attendance/people/new">) {
  const session = await requirePermission("attendance.manage");
  const t = await getTranslations("attendance");
  const query = await searchParams;
  const clinics = await listClinics();
  const from = clinics.find((c) => c.id === query.clinic);
  const clinicId = from?.id ?? (clinics.length === 1 ? clinics[0].id : "");
  return (
    <>
      <Link
        href={from ? `/attendance/clinics#clinic-${from.id}` : "/attendance/clinics"}
        className="mb-4 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-accent"
      >
        ‹ {from?.name ?? t("nav.clinics")}
      </Link>
      <PageHeader
        title={from ? t("people.newTitleIn", { clinic: from.name }) : t("people.newTitle")}
        subtitle={t("people.newSubtitle")}
      />
      {clinics.length === 0 && (
        <Alert tone="warning" className="mb-5">
          {t("people.needClinic")}
        </Alert>
      )}
      <AttendeeForm
        values={{ id: null, username: "", fullName: "", locale: session.user.locale, clinicId, graceMinutes: "" }}
        clinics={clinics.map((c) => ({ id: c.id, name: c.name, week: {} }))}
        fromClinic={Boolean(clinicId)}
      />
    </>
  );
}
