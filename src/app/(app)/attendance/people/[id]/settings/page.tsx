import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { clinicWeekLabels, getAttendee, listClinics } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { Alert, Card, buttonSecondary } from "@/components/ui";
import { suspendAttendeeAction } from "../../../actions";
import { AttendeeForm, PasswordForm } from "../../../AttendeeForm";
import { weekForEditor } from "../../../clinic-values";
import { Avatar } from "../../../_ui/bits";

/**
 * Everything that can be changed about one person, apart from the record of
 * what they did: details and clinic, their week, a new password, and whether
 * they may check in at all.
 */
export default async function AttendeeSettingsPage({ params, searchParams }: PageProps<"/attendance/people/[id]/settings">) {
  await requirePermission("attendance.manage");
  const t = await getTranslations("attendance");
  const { id } = await params;
  const query = await searchParams;
  const person = await getAttendee(id);
  if (!person) notFound();
  const [clinics, weeks] = await Promise.all([listClinics({ includeArchived: true }), clinicWeekLabels(t("week.off"))]);
  const clinicId = person.profile?.clinicId ?? "";
  const active = person.status === "active";

  return (
    <>
      <Link href={`/attendance/people/${id}`} className="mb-4 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-accent">
        ‹ {person.fullName}
      </Link>
      <div className="mb-6 flex items-center gap-4">
        <Avatar name={person.fullName} size="lg" muted={!active} />
        <div>
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.02em]">{t("people.settingsTitle")}</h1>
          <p className="mt-1 text-sm text-muted">
            {person.fullName} · @{person.username}
          </p>
        </div>
      </div>
      {typeof query.error === "string" && <Alert className="mb-5">{t(`errors.${query.error as "unknown"}`)}</Alert>}

      <section className="mb-10">
        <AttendeeForm
          values={{
            id: person.id,
            username: person.username,
            fullName: person.fullName,
            locale: person.locale,
            clinicId,
            graceMinutes: person.profile?.graceMinutes == null ? "" : String(person.profile.graceMinutes),
          }}
          clinics={clinics
            .filter((c) => !c.archivedAt || c.id === clinicId)
            .map((c) => ({ id: c.id, name: c.name, week: weeks[c.id] ?? {} }))}
          week={weekForEditor(person.week, "inherit")}
        />
      </section>

      <section className="mb-10">
        <h2 className="mb-1 text-lg font-semibold">{t("people.passwordTitle")}</h2>
        <p className="mb-3 text-sm text-muted">{t("people.passwordHelp")}</p>
        <Card className="p-5">
          <PasswordForm id={person.id} />
        </Card>
      </section>

      <section className="mb-10">
        <h2 className="mb-1 text-lg font-semibold">{t("people.access")}</h2>
        <Card className={`p-5 ${active ? "border-critical/30" : ""}`}>
          <form action={suspendAttendeeAction} className="flex flex-col items-start gap-3">
            <input type="hidden" name="id" value={person.id} />
            <input type="hidden" name="suspend" value={active ? "1" : "0"} />
            <p className="text-sm text-muted">{active ? t("people.suspendHelp") : t("people.reactivateHelp")}</p>
            <button className={`${buttonSecondary} min-h-11 ${active ? "text-critical" : ""}`}>
              {active ? t("people.suspend") : t("people.reactivate")}
            </button>
          </form>
        </Card>
      </section>
    </>
  );
}
