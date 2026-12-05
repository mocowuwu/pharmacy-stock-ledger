import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { attendeeDay, clinicWeekLabels, getAttendee, listClinics } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { addDay, clockIn } from "@/lib/attendance/schedule";
import { summariseSession } from "@/lib/attendance/summary";
import { formatDate, formatDateTime, today as todayIn } from "@/lib/format/date";
import { isReportDay } from "@/lib/reports/catalogue";
import { Alert, Card, Chip, PageHeader, SectionHeading, buttonSecondary, buttonSecondarySmall, inputBase } from "@/components/ui";
import { revokeDeviceAction, suspendAttendeeAction } from "../../actions";
import { AttendeeForm, PasswordForm } from "../../AttendeeForm";
import { weekForEditor } from "../../clinic-values";
import { Hours } from "../../parts";

const STATUS_TONE = { approved: "accent", pending: "warning", rejected: "neutral", revoked: "neutral" } as const;

export default async function AttendeePage({ params, searchParams }: PageProps<"/attendance/people/[id]">) {
  const session = await requirePermission("attendance.view");
  await getSettings();
  const t = await getTranslations("attendance");
  const { id } = await params;
  const query = await searchParams;
  const person = await getAttendee(id);
  if (!person) notFound();
  const locale = session.user.locale;
  const today = todayIn();
  const day = typeof query.day === "string" && isReportDay(query.day) && query.day <= today ? query.day : today;
  const canManage = can(session.grant, "attendance.manage");
  const canApprove = can(session.grant, "attendance.approve");

  const [clinics, weeks, detail] = await Promise.all([
    listClinics({ includeArchived: true }),
    clinicWeekLabels(t("week.off")),
    attendeeDay(id, day),
  ]);
  const clinic = clinics.find((c) => c.id === person.profile?.clinicId);
  const zone = clinic?.timezone ?? "Asia/Jakarta";
  const now = new Date();

  return (
    <>
      <PageHeader
        title={person.fullName}
        subtitle={`@${person.username}${clinic ? ` · ${clinic.name}` : ""}`}
        actions={
          <Link href="/attendance/people" className={buttonSecondary}>
            {t("people.back")}
          </Link>
        }
      />
      {typeof query.error === "string" && <Alert className="mb-5">{t(`errors.${query.error as "unknown"}`)}</Alert>}
      {typeof query.done === "string" && <Alert tone="notice" className="mb-5">{t(`review.done.${query.done as "device_revoked"}`)}</Alert>}
      {person.status === "suspended" && <Alert tone="warning" className="mb-5">{t("people.suspendedNote")}</Alert>}

      <section className="mb-8">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <SectionHeading>{t("people.dayTitle", { day: formatDate(day, locale) })}</SectionHeading>
          <form className="ml-auto flex items-center gap-2" action={`/attendance/people/${id}`}>
            <Link href={`/attendance/people/${id}?day=${addDay(day, -1)}`} className={buttonSecondarySmall} aria-label={t("previousDay")}>
              ‹
            </Link>
            <input type="date" name="day" defaultValue={day} max={today} className={inputBase} aria-label={t("pickDay")} />
            <button className={buttonSecondarySmall}>{t("show")}</button>
          </form>
        </div>
        {!detail || detail.sessions.length === 0 ? (
          <Card className="px-5 py-6 text-sm text-muted">{t("people.noSessions")}</Card>
        ) : (
          <div className="flex flex-col gap-3">
            {detail.sessions.map((s) => {
              const claims = detail.overtime.filter((o) => o.sessionId === s.id);
              const summary = summariseSession(s, claims, now);
              const pings = detail.pings.filter((p) => p.sessionId === s.id);
              const outside = pings.filter((p) => !p.inside);
              return (
                <Card key={s.id} className="p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium tabular">
                      {clockIn(s.checkInAt, zone)} – {s.checkOutAt ? clockIn(s.checkOutAt, zone) : t("review.stillWorking")}
                    </p>
                    {s.plannedStart && s.plannedEnd ? (
                      <Chip>{t("shift", { start: clockIn(s.plannedStart, zone), end: clockIn(s.plannedEnd, zone) })}</Chip>
                    ) : (
                      <Chip>{t("noShift")}</Chip>
                    )}
                    {s.lateMinutes > 0 && <Chip tone="warning">{t("lateBy", { minutes: s.lateMinutes })}</Chip>}
                    {s.checkOutAutomatic && <Chip tone="critical">{t("flag.no_checkout")}</Chip>}
                    {s.checkOutInside === false && <Chip tone="critical">{t("flag.checkout_outside")}</Chip>}
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="text-xs text-faint">{t("people.regular")}</dt>
                      <dd><Hours minutes={summary.regularMinutes} /></dd>
                    </div>
                    <div>
                      <dt className="text-xs text-faint">{t("overtimeApproved")}</dt>
                      <dd><Hours minutes={summary.overtime.approved} /></dd>
                    </div>
                    <div>
                      <dt className="text-xs text-faint">{t("people.overtimePending")}</dt>
                      <dd><Hours minutes={summary.overtime.pending} /></dd>
                    </div>
                    <div>
                      <dt className="text-xs text-faint">{t("worked")}</dt>
                      <dd className="font-semibold"><Hours minutes={summary.workedMinutes} /></dd>
                    </div>
                  </dl>
                  <p className="mt-3 text-xs text-faint">
                    {t("people.checkInWhere", { m: Math.round(s.checkInDistanceM), accuracy: Math.round(s.checkInAccuracyM) })}
                    {s.checkOutDistanceM != null &&
                      ` · ${t("people.checkOutWhere", { m: Math.round(s.checkOutDistanceM) })}`}
                    {` · ${t("people.reports", { count: pings.length, outside: outside.length })}`}
                  </p>
                  {claims.map((claim) => (
                    <div key={claim.id} className="mt-3 rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm">
                      <span className="font-medium">{t(`overtimeKind.${claim.kind}`)}</span> ·{" "}
                      <Chip tone={claim.status === "approved" ? "accent" : claim.status === "pending" ? "warning" : "neutral"}>
                        {t(`overtimeStatus.${claim.status}`)}
                      </Chip>
                      <p className="mt-1">{claim.reason}</p>
                      {claim.decisionNote && <p className="mt-1 text-xs text-faint">{claim.decisionNote}</p>}
                    </div>
                  ))}
                  {detail.flags
                    .filter((f) => f.sessionId === s.id)
                    .map((flag) => (
                      <p key={flag.id} className="mt-2 text-sm">
                        <Chip tone={flag.reviewedAt ? "neutral" : "critical"}>{t(`flag.${flag.kind}`)}</Chip>{" "}
                        <span className="tabular">
                          {clockIn(flag.startsAt, zone)}
                          {flag.endsAt ? `–${clockIn(flag.endsAt, zone)}` : ""}
                        </span>
                        {flag.reviewNote && <span className="text-faint"> · {flag.reviewNote}</span>}
                      </p>
                    ))}
                  {outside.length > 0 && (
                    <details className="mt-3 text-sm">
                      <summary className="cursor-pointer text-accent">{t("people.outsideReports")}</summary>
                      <ul className="mt-2 flex flex-col gap-1">
                        {outside.map((p) => (
                          <li key={p.id} className="tabular text-muted">
                            {clockIn(p.takenAt, zone)} · {t("metres", { m: Math.round(p.distanceM) })}{" "}
                            <a
                              className="text-accent underline underline-offset-2"
                              target="_blank"
                              rel="noreferrer"
                              href={`https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}`}
                            >
                              {t("people.map")}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <section className="mb-8">
        <SectionHeading>{t("people.phones")}</SectionHeading>
        {person.devices.length === 0 ? (
          <Card className="px-5 py-6 text-sm text-muted">{t("people.noPhones")}</Card>
        ) : (
          <ul className="flex flex-col gap-2">
            {person.devices.map((device) => (
              <li key={device.id}>
                <Card className="flex flex-wrap items-center gap-3 p-4">
                  <span className="font-mono font-semibold">{device.code}</span>
                  <span>{device.name}</span>
                  <span className="text-sm text-faint">{device.model}</span>
                  <Chip tone={STATUS_TONE[device.status]}>{t(`device.status.${device.status}`)}</Chip>
                  <span className="text-xs text-faint">{formatDateTime(device.requestedAt, locale)}</span>
                  {device.status === "approved" && canApprove && (
                    <form action={revokeDeviceAction} className="ml-auto">
                      <input type="hidden" name="id" value={device.id} />
                      <input type="hidden" name="returnTo" value={`/attendance/people/${id}`} />
                      <button className={buttonSecondarySmall}>{t("people.revoke")}</button>
                    </form>
                  )}
                  {device.status === "pending" && canApprove && (
                    <Link href="/attendance/review" className="ml-auto text-sm text-accent underline underline-offset-2">
                      {t("people.decide")}
                    </Link>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>

      {canManage && (
        <>
          <section className="mb-8">
            <SectionHeading>{t("people.details")}</SectionHeading>
            <AttendeeForm
              values={{
                id: person.id,
                username: person.username,
                fullName: person.fullName,
                locale: person.locale,
                clinicId: person.profile?.clinicId ?? "",
                graceMinutes: person.profile?.graceMinutes == null ? "" : String(person.profile.graceMinutes),
              }}
              clinics={clinics.filter((c) => !c.archivedAt || c.id === clinic?.id).map((c) => ({ id: c.id, name: c.name, week: weeks[c.id] ?? {} }))}
              week={weekForEditor(person.week, "inherit")}
            />
          </section>
          <section className="mb-8">
            <SectionHeading>{t("people.passwordTitle")}</SectionHeading>
            <Card className="p-5">
              <PasswordForm id={person.id} />
            </Card>
          </section>
          <section className="mb-8">
            <SectionHeading>{t("people.access")}</SectionHeading>
            <form action={suspendAttendeeAction}>
              <input type="hidden" name="id" value={person.id} />
              <input type="hidden" name="suspend" value={person.status === "active" ? "1" : "0"} />
              <p className="mb-2 text-sm text-muted">{person.status === "active" ? t("people.suspendHelp") : t("people.reactivateHelp")}</p>
              <button className={buttonSecondary}>{person.status === "active" ? t("people.suspend") : t("people.reactivate")}</button>
            </form>
          </section>
        </>
      )}
    </>
  );
}
