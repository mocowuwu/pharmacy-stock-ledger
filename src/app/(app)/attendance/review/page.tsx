import { getTranslations } from "next-intl/server";
import { reviewQueue } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { clockIn } from "@/lib/attendance/schedule";
import { formatDate, formatDateTime, pharmacyTimezone } from "@/lib/format/date";
import { Alert, Card, Chip, EmptyState, PageHeader, SectionHeading, buttonPrimary, buttonSecondary, inputClass } from "@/components/ui";
import { decideDeviceAction, decideOvertimeAction, reviewFlagAction } from "../actions";
import { AttendanceNav, Hours } from "../parts";

const minutesBetween = (from: Date, to: Date) => Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000));

/**
 * Everything waiting for the owner, oldest first: phones asking to be used,
 * overtime asking to count, and flags asking to be looked at. Each decision is
 * final and goes in the audit log; a refusal needs a note.
 */
export default async function AttendanceReviewPage({ searchParams }: PageProps<"/attendance/review">) {
  const session = await requirePermission("attendance.approve");
  await getSettings();
  const t = await getTranslations("attendance");
  const query = await searchParams;
  const locale = session.user.locale;
  const zone = pharmacyTimezone();
  const { devices, overtime, flags } = await reviewQueue();
  const waiting = devices.length + overtime.length + flags.length;

  return (
    <>
      <PageHeader title={t("review.title")} subtitle={t("review.subtitle")} />
      <AttendanceNav grant={session.grant} current="review" waiting={waiting} />

      {typeof query.done === "string" && (
        <Alert tone="notice" className="mb-5">
          {t(`review.done.${query.done as "device_approved"}`)}
        </Alert>
      )}
      {typeof query.error === "string" && (
        <Alert className="mb-5">{t(`errors.${query.error as "unknown"}`)}</Alert>
      )}

      {waiting === 0 && <EmptyState title={t("review.empty")} body={t("review.emptyBody")} />}

      {devices.length > 0 && (
        <section className="mb-8">
          <SectionHeading>{t("review.phones", { count: devices.length })}</SectionHeading>
          <div className="flex flex-col gap-3">
            {devices.map(({ device, fullName, username, clinicName, takenBy }) => (
              <Card key={device.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-medium">
                      {fullName} <span className="text-sm text-faint">@{username}</span>
                    </p>
                    <p className="text-sm text-muted">{clinicName ?? t("review.noClinic")}</p>
                  </div>
                  <Chip tone="warning">{formatDateTime(device.requestedAt, locale)}</Chip>
                </div>
                <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-faint">{t("device.name")}</dt>
                    <dd>{device.name}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-faint">{t("device.code")}</dt>
                    <dd className="font-mono font-semibold">{device.code}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-faint">{t("device.model")}</dt>
                    <dd>{device.model || "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-faint">{t("device.hardwareId")}</dt>
                    <dd className="font-mono text-xs break-all">{device.hardwareId || "—"}</dd>
                  </div>
                </dl>
                <p className="mt-3 text-xs text-faint">{t("review.phoneCheck")}</p>
                {takenBy && <Alert className="mt-3">{t("review.phoneTaken", { name: takenBy })}</Alert>}
                <form action={decideDeviceAction} className="mt-4 flex flex-col gap-2 sm:flex-row">
                  <input type="hidden" name="id" value={device.id} />
                  <input type="hidden" name="returnTo" value="/attendance/review" />
                  <input name="note" className={inputClass} placeholder={t("review.notePlaceholder")} maxLength={300} />
                  <div className="flex gap-2">
                    <button name="decision" value="approve" className={buttonPrimary} disabled={Boolean(takenBy)}>
                      {t("review.approve")}
                    </button>
                    <button name="decision" value="reject" className={buttonSecondary}>
                      {t("review.reject")}
                    </button>
                  </div>
                </form>
              </Card>
            ))}
          </div>
        </section>
      )}

      {overtime.length > 0 && (
        <section className="mb-8">
          <SectionHeading>{t("review.overtime", { count: overtime.length })}</SectionHeading>
          <div className="flex flex-col gap-3">
            {overtime.map((row) => {
              const end = row.overtime.endsAt ?? row.checkOutAt ?? new Date();
              return (
                <Card key={row.overtime.id} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{row.fullName}</p>
                      <p className="text-sm text-muted">
                        {row.clinicName} · {formatDate(row.overtime.workDate, locale)}
                      </p>
                    </div>
                    <Chip tone="accent">
                      {t(`overtimeKind.${row.overtime.kind}`)} · <Hours minutes={minutesBetween(row.overtime.startsAt, end)} />
                    </Chip>
                  </div>
                  <p className="mt-3 text-sm">
                    {t("review.window", {
                      from: clockIn(row.overtime.startsAt, zone),
                      to: row.overtime.endsAt ? clockIn(row.overtime.endsAt, zone) : t("review.stillWorking"),
                    })}
                    {row.plannedStart && row.plannedEnd
                      ? ` · ${t("shift", { start: clockIn(row.plannedStart, zone), end: clockIn(row.plannedEnd, zone) })}`
                      : ` · ${t("noShift")}`}
                  </p>
                  <blockquote className="mt-2 rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm">{row.overtime.reason}</blockquote>
                  <form action={decideOvertimeAction} className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <input type="hidden" name="id" value={row.overtime.id} />
                    <input type="hidden" name="returnTo" value="/attendance/review" />
                    <input name="note" className={inputClass} placeholder={t("review.notePlaceholder")} maxLength={300} />
                    <div className="flex gap-2">
                      <button
                        name="decision"
                        value="approve"
                        className={buttonPrimary}
                        disabled={row.overtime.userId === session.user.id}
                      >
                        {t("review.approve")}
                      </button>
                      <button name="decision" value="reject" className={buttonSecondary}>
                        {t("review.reject")}
                      </button>
                    </div>
                  </form>
                </Card>
              );
            })}
          </div>
        </section>
      )}

      {flags.length > 0 && (
        <section className="mb-8">
          <SectionHeading>{t("review.flags", { count: flags.length })}</SectionHeading>
          <div className="flex flex-col gap-3">
            {flags.map((row) => {
              const details = row.flag.details as { distanceM?: number; accuracyM?: number; action?: string };
              return (
                <Card key={row.flag.id} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{row.fullName}</p>
                      <p className="text-sm text-muted">
                        {row.clinicName ?? "—"}
                        {row.workDate ? ` · ${formatDate(row.workDate, locale)}` : ""}
                      </p>
                    </div>
                    <Chip tone="critical">{t(`flag.${row.flag.kind}`)}</Chip>
                  </div>
                  <p className="mt-3 text-sm">{t(`flagHelp.${row.flag.kind}`)}</p>
                  <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-xs text-faint">{t("review.from")}</dt>
                      <dd className="tabular">{formatDateTime(row.flag.startsAt, locale)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs text-faint">{t("review.until")}</dt>
                      <dd className="tabular">
                        {row.flag.endsAt ? formatDateTime(row.flag.endsAt, locale) : t("review.ongoing")}
                      </dd>
                    </div>
                    {row.flag.endsAt && (
                      <div>
                        <dt className="text-xs text-faint">{t("review.duration")}</dt>
                        <dd>
                          <Hours minutes={minutesBetween(row.flag.startsAt, row.flag.endsAt)} />
                        </dd>
                      </div>
                    )}
                    {row.checkInAt && (
                      <div>
                        <dt className="text-xs text-faint">{t("in")}</dt>
                        <dd className="tabular">{formatDateTime(row.checkInAt, locale)}</dd>
                      </div>
                    )}
                    {row.checkOutAt && (
                      <div>
                        <dt className="text-xs text-faint">{t("out")}</dt>
                        <dd className="tabular">{formatDateTime(row.checkOutAt, locale)}</dd>
                      </div>
                    )}
                    {typeof details.distanceM === "number" && (
                      <div>
                        <dt className="text-xs text-faint">{t("review.distance")}</dt>
                        <dd className="tabular">{t("metres", { m: details.distanceM })}</dd>
                      </div>
                    )}
                  </dl>
                  <form action={reviewFlagAction} className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <input type="hidden" name="id" value={row.flag.id} />
                    <input type="hidden" name="returnTo" value="/attendance/review" />
                    <input
                      name="note"
                      required
                      className={inputClass}
                      placeholder={t("review.flagNotePlaceholder")}
                      maxLength={500}
                    />
                    <button className={buttonPrimary}>{t("review.markReviewed")}</button>
                  </form>
                </Card>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}
