import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { getClinic, listAttendees } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { Alert, Card, Chip, SummaryRow, buttonSecondary } from "../../_ui/pieces";
import { Avatar } from "../../_ui/bits";
import { weekSummary } from "../../_ui/week-summary";
import { formatClock } from "@/lib/attendance/schedule";
import { archiveClinicAction } from "../../actions";
import { ClinicForm } from "../../ClinicForm";
import { timezoneChoices, weekForEditor } from "../../clinic-values";
import { RecordBar } from "@/app/(clinic)/_ui/parts";
import { body } from "../../parts";
import { clinicChoices } from "@/lib/dal/branches";

export default async function ClinicPage({ params, searchParams }: PageProps<"/clinic/attendance/places/[id]">) {
  const session = await requirePermission("attendance.view");
  const t = await getTranslations("attendance");
  const { id } = await params;
  const query = await searchParams;
  const [found, people] = await Promise.all([getClinic(id), listAttendees()]);
  if (!found) notFound();
  const { clinic, week } = found;
  const canManage = can(session.grant, "attendance.manage");
  const staff = people.filter((p) => p.clinicId === clinic.id);
  const hours = weekSummary(week, (d) => t(`week.short${d}` as "week.short1"));

  return (
    <>
      <RecordBar
        close="/clinic/attendance/places"
        over={t("nav.clinics")}
        title={clinic.name}
      />
      <div className={body}>
      <p className="mb-5 text-sm text-muted">
        {clinic.archivedAt ? t("clinics.archivedNote") : hours.length > 0 ? hours.join(" · ") : t("clinics.noHours")}
      </p>
      {query.saved === "1" && <Alert tone="notice" className="mb-5">{t("clinics.saved")}</Alert>}
      {typeof query.error === "string" && <Alert className="mb-5">{t(`errors.${query.error as "unknown"}`)}</Alert>}

      <section className="mb-10">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">
            {t("clinics.team")} <span className="font-normal text-faint tabular">{staff.length}</span>
          </h2>
          {canManage && !clinic.archivedAt && (
            <Link href={`/clinic/attendance/people/new?clinic=${clinic.id}`} className="inline-flex min-h-11 items-center text-sm font-medium text-accent">
              + {t("clinics.addPersonShort")}
            </Link>
          )}
        </div>
        {staff.length === 0 ? (
          <Card className="px-5 py-6 text-sm text-muted">{t("clinics.nobodyYet")}</Card>
        ) : (
          <Card className="divide-y divide-rule overflow-hidden">
            {staff.map((person) => (
              <Link
                key={person.id}
                href={`/clinic/attendance/people/${person.id}`}
                className="flex min-h-14 items-center gap-3 px-5 py-2.5 hover:bg-surface-2/60"
              >
                <Avatar name={person.fullName} muted={person.status === "suspended"} />
                <span className={`min-w-0 flex-1 truncate font-medium ${person.status === "suspended" ? "text-muted" : ""}`}>
                  {person.fullName}
                </span>
                {person.status === "suspended" ? (
                  <Chip>{t("suspended")}</Chip>
                ) : person.waiting > 0 ? (
                  <Chip tone="warning">{t("phoneWaiting")}</Chip>
                ) : !person.phone ? (
                  <Chip>{t("noPhone")}</Chip>
                ) : null}
                <span aria-hidden className="text-faint">
                  ›
                </span>
              </Link>
            ))}
          </Card>
        )}
      </section>

      <h2 className="mb-3 text-lg font-semibold">{canManage ? t("clinics.settings") : t("clinics.details")}</h2>
      {canManage ? (
        <ClinicForm
          values={{
            id: clinic.id,
            name: clinic.name,
            address: clinic.address ?? "",
            latitude: String(clinic.latitude),
            longitude: String(clinic.longitude),
            radiusM: String(clinic.radiusM),
            maxAccuracyM: String(clinic.maxAccuracyM),
            graceMinutes: String(clinic.graceMinutes),
            overtimeMinMinutes: String(clinic.overtimeMinMinutes),
            outsideLimitMinutes: String(clinic.outsideLimitMinutes),
            pingMinutes: String(clinic.pingMinutes),
            timezone: clinic.timezone,
            branchId: clinic.branchId ?? "",
          }}
          week={weekForEditor(week, "off")}
          zones={timezoneChoices()}
          places={(await clinicChoices()).clinics}
        />
      ) : (
        <Card className="flex flex-col gap-2 p-5">
          <SummaryRow label={t("clinics.latitude")} value={clinic.latitude} />
          <SummaryRow label={t("clinics.longitude")} value={clinic.longitude} />
          <SummaryRow label={t("clinics.radius")} value={t("metres", { m: clinic.radiusM })} />
          <SummaryRow label={t("clinics.grace")} value={clinic.graceMinutes} />
          {week
            .slice()
            .sort((a, b) => a.weekday - b.weekday)
            .map((day) => (
              <SummaryRow
                key={day.weekday}
                label={t(`week.day${day.weekday}` as "week.day1")}
                value={
                  day.isOff || day.startMinute == null || day.endMinute == null
                    ? t("week.off")
                    : `${formatClock(day.startMinute)}–${formatClock(day.endMinute)}`
                }
              />
            ))}
        </Card>
      )}

      {canManage && (
        <form action={archiveClinicAction} className="mt-2">
          <input type="hidden" name="id" value={clinic.id} />
          <input type="hidden" name="archived" value={clinic.archivedAt ? "0" : "1"} />
          <p className="mb-2 text-sm text-muted">{clinic.archivedAt ? t("clinics.restoreHelp") : t("clinics.archiveHelp")}</p>
          <button className={buttonSecondary}>{clinic.archivedAt ? t("clinics.restore") : t("clinics.archive")}</button>
        </form>
      )}
      </div>
    </>
  );
}
