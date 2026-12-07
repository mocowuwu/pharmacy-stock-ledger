import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { attendeeDay, attendeeHistory, getAttendee, listClinics } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { addDay, clockIn, isoWeekday } from "@/lib/attendance/schedule";
import { summariseSession } from "@/lib/attendance/summary";
import { formatDate, formatDateTime, today as todayIn } from "@/lib/format/date";
import { isReportDay } from "@/lib/reports/catalogue";
import { Alert, Card, Chip, buttonSecondary, buttonSecondarySmall } from "@/components/ui";
import { revokeDeviceAction } from "../../actions";
import { Hours } from "../../parts";
import { Avatar } from "../../_ui/bits";
import { DayStepper } from "../../_ui/DayStepper";
import { ShiftTimeline } from "../../_ui/ShiftTimeline";

const STRIP_DAYS = 14;
const DEVICE_TONE = { approved: "accent", pending: "warning", rejected: "neutral", revoked: "neutral" } as const;

type Outcome = "ontime" | "late" | "absent" | "off" | "upcoming" | "extra";

/**
 * One person: the last two weeks at a glance, this month's figures, and any
 * day in detail. What can be changed about them -- details, schedule,
 * password, access -- is on their settings page, so this one reads as a
 * record rather than a form.
 */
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

  const monthStart = `${today.slice(0, 8)}01`;
  const stripStart = addDay(today, -(STRIP_DAYS - 1));
  const from = stripStart < monthStart ? stripStart : monthStart;
  const [clinics, detail, history] = await Promise.all([
    listClinics({ includeArchived: true }),
    attendeeDay(id, day),
    attendeeHistory(id, from, today),
  ]);
  const clinic = clinics.find((c) => c.id === person.profile?.clinicId);
  const zone = clinic?.timezone ?? "Asia/Jakarta";
  const grace = person.profile?.graceMinutes ?? clinic?.graceMinutes ?? 0;
  const now = new Date();

  const worked = new Map((history?.days ?? []).map((d) => [d.workDate, d]));
  const scheduled = new Set(history?.scheduledDays ?? []);
  const outcome = (d: string): Outcome => {
    const w = worked.get(d);
    if (w) return w.summary.lateCount > 0 ? "late" : scheduled.has(d) ? "ontime" : "extra";
    if (!scheduled.has(d)) return "off";
    return d < today ? "absent" : "upcoming";
  };
  const strip = Array.from({ length: STRIP_DAYS }, (_, i) => addDay(stripStart, i));
  const TONE: Record<Outcome, string> = {
    ontime: "bg-accent",
    late: "bg-warning",
    absent: "bg-critical",
    off: "bg-transparent border border-dashed border-rule",
    upcoming: "bg-mark-quiet",
    extra: "bg-notice",
  };

  const month = (history?.days ?? []).filter((d) => d.workDate >= monthStart);
  // Today counts once it has been worked; until then it is still to come, not missed.
  const monthScheduled = (history?.scheduledDays ?? []).filter((d) => d >= monthStart && (d < today || worked.has(d)));
  const monthAbsent = monthScheduled.filter((d) => d < today && !worked.has(d)).length;
  const sum = (pick: (d: (typeof month)[number]) => number) => month.reduce((n, d) => n + pick(d), 0);
  const approvedPhone = person.devices.find((d) => d.status === "approved");
  const waitingPhone = person.devices.find((d) => d.status === "pending");

  return (
    <>
      <Link
        href={clinic ? `/attendance/clinics#clinic-${clinic.id}` : "/attendance/clinics"}
        className="mb-4 inline-flex min-h-11 items-center gap-1.5 text-sm text-muted hover:text-accent"
      >
        ‹ {clinic?.name ?? t("nav.clinics")}
      </Link>
      <div className="mb-6 flex flex-wrap items-center gap-4">
        <Avatar name={person.fullName} size="lg" muted={person.status === "suspended"} />
        <div className="min-w-0 flex-1">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.02em]">{person.fullName}</h1>
          <p className="mt-1 text-sm text-muted">
            @{person.username}
            {clinic && (
              <>
                {" · "}
                <Link href={`/attendance/clinics/${clinic.id}`} className="hover:text-accent">
                  {clinic.name}
                </Link>
              </>
            )}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {person.status === "suspended" && <Chip tone="critical">{t("suspended")}</Chip>}
            {approvedPhone ? (
              <Chip tone="accent">
                {approvedPhone.code} · {approvedPhone.name}
              </Chip>
            ) : waitingPhone ? (
              <Chip tone="warning">{t("phoneWaiting")}</Chip>
            ) : (
              <Chip>{t("noPhone")}</Chip>
            )}
            {person.mustChangePassword && <Chip>{t("people.mustChangeChip")}</Chip>}
          </div>
        </div>
        {canManage && (
          <Link href={`/attendance/people/${id}/settings`} className={`${buttonSecondary} min-h-11`}>
            {t("people.settings")}
          </Link>
        )}
      </div>

      {typeof query.error === "string" && <Alert className="mb-5">{t(`errors.${query.error as "unknown"}`)}</Alert>}
      {typeof query.done === "string" && (
        <Alert tone="notice" className="mb-5">
          {t(`review.done.${query.done as "device_revoked"}`)}
        </Alert>
      )}
      {person.status === "suspended" && (
        <Alert tone="warning" className="mb-5">
          {t("people.suspendedNote")}
        </Alert>
      )}

      {/* The last two weeks. */}
      <Card className="mb-6 p-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">{t("people.lastDays", { count: STRIP_DAYS })}</h2>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            {(["ontime", "late", "absent", "extra", "off"] as const).map((o) => (
              <li key={o} className="flex items-center gap-1.5">
                <span className={`inline-block h-2.5 w-2.5 rounded-sm ${TONE[o]}`} aria-hidden />
                {t(`people.outcome.${o}`)}
              </li>
            ))}
          </ul>
        </div>
        <ol className="grid grid-cols-7 gap-1.5 sm:grid-cols-14">
          {strip.map((d) => {
            const o = outcome(d);
            const selected = d === day;
            return (
              <li key={d}>
                <Link
                  href={`/attendance/people/${id}${d === today ? "" : `?day=${d}`}`}
                  scroll={false}
                  aria-current={selected ? "date" : undefined}
                  aria-label={`${formatDate(d, locale)}: ${t(`people.outcome.${o}`)}`}
                  className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border text-xs transition-colors ${
                    selected ? "border-accent bg-accent-soft" : "border-transparent hover:border-rule"
                  }`}
                >
                  <span className="text-faint">{t(`week.short${isoWeekday(d)}` as "week.short1")}</span>
                  <span className={`font-medium tabular ${d === today ? "text-accent" : ""}`}>{Number(d.slice(8))}</span>
                  <span className={`h-1.5 w-6 rounded-full ${TONE[o]}`} aria-hidden />
                </Link>
              </li>
            );
          })}
        </ol>
      </Card>

      {/* This month so far. */}
      <h2 className="mb-3 text-sm font-semibold text-muted">{t("people.thisMonth")}</h2>
      <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: t("people.daysWorked"), value: `${month.length}/${monthScheduled.length}`, tone: "" },
          { label: t("totals.late"), value: String(sum((d) => d.summary.lateCount)), tone: sum((d) => d.summary.lateCount) > 0 ? "text-warning-ink" : "text-faint" },
          { label: t("status.absent"), value: String(monthAbsent), tone: monthAbsent > 0 ? "text-critical" : "text-faint" },
          { label: t("worked"), value: <Hours minutes={sum((d) => d.summary.workedMinutes)} />, tone: "" },
        ].map((s) => (
          <Card key={s.label} className="px-4 py-3.5">
            <p className="text-sm text-muted">{s.label}</p>
            <p className={`mt-1 text-2xl font-semibold tabular ${s.tone}`}>{s.value}</p>
          </Card>
        ))}
      </div>

      {/* One day in detail. */}
      <section className="mb-10">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{t("people.dayDetail")}</h2>
          <DayStepper
            day={day}
            today={today}
            path={`/attendance/people/${id}`}
            locale={locale}
            labels={{ previous: t("previousDay"), next: t("nextDay"), today: t("today"), pick: t("pickDay") }}
          />
        </div>
        {!detail || detail.sessions.length === 0 ? (
          <Card className="px-5 py-8 text-center text-sm text-muted">
            {outcome(day) === "absent" ? t("people.absentDay") : outcome(day) === "off" ? t("people.offDay") : t("people.noSessions")}
          </Card>
        ) : (
          <div className="flex flex-col gap-3">
            {detail.sessions.map((s) => {
              const claims = detail.overtime.filter((o) => o.sessionId === s.id);
              const summary = summariseSession(s, claims, now);
              const pings = detail.pings.filter((p) => p.sessionId === s.id);
              const outside = pings.filter((p) => !p.inside);
              const shift = s.plannedStart && s.plannedEnd ? { start: s.plannedStart, end: s.plannedEnd } : null;
              return (
                <Card key={s.id} className="p-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-xl font-semibold tabular">
                      {clockIn(s.checkInAt, zone)} – {s.checkOutAt ? clockIn(s.checkOutAt, zone) : <span className="text-muted">{t("review.stillWorking")}</span>}
                    </p>
                    <p className="text-sm text-muted">
                      {shift ? t("shift", { start: clockIn(shift.start, zone), end: clockIn(shift.end, zone) }) : t("noShift")}
                    </p>
                  </div>
                  <div className="mt-4">
                    <ShiftTimeline
                      shift={shift}
                      spans={[{ start: s.checkInAt, end: s.checkOutAt }]}
                      now={now}
                      timezone={zone}
                      graceMinutes={grace}
                      label={`${clockIn(s.checkInAt, zone)} – ${s.checkOutAt ? clockIn(s.checkOutAt, zone) : t("review.stillWorking")}`}
                    />
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {s.lateMinutes > 0 && <Chip tone="warning">{t("lateBy", { minutes: s.lateMinutes })}</Chip>}
                    {s.checkOutAutomatic && <Chip tone="critical">{t("flag.no_checkout")}</Chip>}
                    {s.checkOutInside === false && <Chip tone="critical">{t("flag.checkout_outside")}</Chip>}
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-rule pt-4 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="text-xs text-faint">{t("people.regular")}</dt>
                      <dd className="tabular">
                        <Hours minutes={summary.regularMinutes} />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-faint">{t("overtimeApproved")}</dt>
                      <dd>
                        <Hours minutes={summary.overtime.approved} />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-faint">{t("people.overtimePending")}</dt>
                      <dd>
                        <Hours minutes={summary.overtime.pending} />
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-faint">{t("worked")}</dt>
                      <dd className="font-semibold">
                        <Hours minutes={summary.workedMinutes} />
                      </dd>
                    </div>
                  </dl>
                  {claims.map((claim) => (
                    <div key={claim.id} className="mt-3 rounded-xl bg-surface-2 px-4 py-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{t(`overtimeKind.${claim.kind}`)}</span>
                        <Chip tone={claim.status === "approved" ? "accent" : claim.status === "pending" ? "warning" : "neutral"}>
                          {t(`overtimeStatus.${claim.status}`)}
                        </Chip>
                      </div>
                      <p className="mt-1">“{claim.reason}”</p>
                      {claim.decisionNote && <p className="mt-1 text-xs text-faint">{claim.decisionNote}</p>}
                    </div>
                  ))}
                  {detail.flags
                    .filter((f) => f.sessionId === s.id)
                    .map((flag) => (
                      <p key={flag.id} className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                        <Chip tone={flag.reviewedAt ? "neutral" : "critical"}>{t(`flag.${flag.kind}`)}</Chip>
                        <span className="tabular text-muted">
                          {clockIn(flag.startsAt, zone)}
                          {flag.endsAt ? `–${clockIn(flag.endsAt, zone)}` : ""}
                        </span>
                        {flag.reviewNote && <span className="text-faint">· {flag.reviewNote}</span>}
                      </p>
                    ))}
                  <p className="mt-4 text-xs text-faint">
                    {t("people.checkInWhere", { m: Math.round(s.checkInDistanceM), accuracy: Math.round(s.checkInAccuracyM) })}
                    {s.checkOutDistanceM != null && ` · ${t("people.checkOutWhere", { m: Math.round(s.checkOutDistanceM) })}`}
                    {` · ${t("people.reports", { count: pings.length, outside: outside.length })}`}
                  </p>
                  {outside.length > 0 && (
                    <details className="mt-2 text-sm">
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
        <h2 className="mb-3 text-lg font-semibold">{t("people.phones")}</h2>
        {person.devices.length === 0 ? (
          <Card className="px-5 py-6 text-sm text-muted">{t("people.noPhones")}</Card>
        ) : (
          <Card className="divide-y divide-rule overflow-hidden">
            {person.devices.map((device) => (
              <div key={device.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3.5">
                <span className="font-mono font-semibold">{device.code}</span>
                <span className="min-w-0 flex-1">
                  {device.name}
                  <span className="block text-xs text-faint">
                    {device.model} · {formatDateTime(device.requestedAt, locale)}
                  </span>
                </span>
                <Chip tone={DEVICE_TONE[device.status]}>{t(`device.status.${device.status}`)}</Chip>
                {device.status === "approved" && canApprove && (
                  <form action={revokeDeviceAction}>
                    <input type="hidden" name="id" value={device.id} />
                    <input type="hidden" name="returnTo" value={`/attendance/people/${id}`} />
                    <button className={buttonSecondarySmall}>{t("people.revoke")}</button>
                  </form>
                )}
                {device.status === "pending" && canApprove && (
                  <Link href="/attendance/review#phones" className="text-sm font-medium text-accent underline underline-offset-2">
                    {t("people.decide")}
                  </Link>
                )}
              </div>
            ))}
          </Card>
        )}
      </section>
    </>
  );
}
