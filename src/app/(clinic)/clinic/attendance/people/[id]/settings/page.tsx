import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { attendanceLinks, clinicWeekLabels, getAttendee, linkChoices, listClinics } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { Alert, Card, Field, buttonSecondary, inputClass } from "../../../_ui/pieces";
import { addStaffAction, linkStaffAction, suspendAttendeeAction } from "../../../actions";
import { AttendeeForm, PasswordForm } from "../../../AttendeeForm";
import { weekForEditor } from "../../../clinic-values";
import { RecordBar } from "@/app/(clinic)/_ui/parts";
import { body } from "../../../parts";
import { can } from "@/lib/auth/permissions";

/**
 * Everything that can be changed about one person, apart from the record of
 * what they did: details and clinic, their week, a new password, and whether
 * they may check in at all.
 */
export default async function AttendeeSettingsPage({ params, searchParams }: PageProps<"/clinic/attendance/people/[id]/settings">) {
  const session = await requirePermission("attendance.manage");
  const t = await getTranslations("attendance");
  const { id } = await params;
  const query = await searchParams;
  const person = await getAttendee(id);
  if (!person) notFound();
  const [clinics, weeks, links, choices] = await Promise.all([
    listClinics({ includeArchived: true }),
    clinicWeekLabels(t("week.off")),
    attendanceLinks(),
    linkChoices(),
  ]);
  const linked = links.find((l) => l.userId === id && l.employeeId);
  const clinicId = person.profile?.clinicId ?? "";
  const active = person.status === "active";

  return (
    <>
      <RecordBar
        close="/clinic/attendance/places"
        over={t("people.settingsTitle")}
        title={person.fullName}
        tabs={[
          { href: `/clinic/attendance/people/${id}`, label: t("people.record") },
          { href: `/clinic/attendance/people/${id}/settings`, label: t("people.settings"), current: true },
        ]}
      />
      <div className={body}>
      <p className="mb-5 text-sm text-muted">@{person.username}</p>
      {typeof query.error === "string" && <Alert className="mb-5">{t(`errors.${query.error as "unknown"}`)}</Alert>}

      <section className="mb-10">
        <h2 className="mb-1 text-lg">{t("staff.title")}</h2>
        <p className="mb-3 text-sm text-muted">{linked ? t("staff.linked", { name: linked.employee ?? "" }) : t("staff.unlinked")}</p>
        <Card className="flex flex-col items-start gap-4 p-5">
          {/* A new form for each link: a select keeps what it first showed, and saving that would undo the link. */}
          <form key={linked?.employeeId ?? ""} action={linkStaffAction} className="flex w-full flex-wrap items-end gap-2">
            <input type="hidden" name="id" value={person.id} />
            <div className="min-w-56 flex-1">
              <Field label={t("staff.person")}>
                <select name="employeeId" defaultValue={linked?.employeeId ?? ""} className={inputClass}>
                  <option value="">{t("staff.nobody")}</option>
                  {linked?.employeeId && <option value={linked.employeeId}>{linked.employee}</option>}
                  {choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </Field>
            </div>
            <button className={buttonSecondary}>{t("staff.save")}</button>
          </form>
          {!linked?.employeeId && can(session.grant, "clinic.manage") && (
            <form action={addStaffAction} className="flex flex-col items-start gap-2">
              <input type="hidden" name="id" value={person.id} />
              <p className="text-sm text-muted">{t("staff.addHelp")}</p>
              <button className={buttonSecondary}>{t("staff.add")}</button>
            </form>
          )}
        </Card>
      </section>

      <section className="mb-10">
        <AttendeeForm
          followsStaff={Boolean(linked?.employeeId)}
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
      </div>
    </>
  );
}
