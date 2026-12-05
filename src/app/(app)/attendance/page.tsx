import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { attendanceBoard, reviewCount } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { addDay, clockIn } from "@/lib/attendance/schedule";
import { formatDate, today as todayIn } from "@/lib/format/date";
import { isReportDay } from "@/lib/reports/catalogue";
import { Alert, Card, Chip, EmptyState, PageHeader, Stat, buttonPrimary, buttonSecondary, inputBase } from "@/components/ui";
import { AttendanceNav, Hours, StatusChip } from "./parts";

/**
 * Every clinic on one page.
 *
 * A section per clinic, and in it a card per person, ordered by what needs
 * looking at: on shift and not in first, then whoever is in, then the rest.
 * The figures above are the whole business; each section's own are beside its
 * name. Any day can be looked at; today's is live.
 */
export default async function AttendanceBoardPage({ searchParams }: PageProps<"/attendance">) {
  const session = await requirePermission("attendance.view");
  await getSettings();
  const t = await getTranslations("attendance");
  const query = await searchParams;
  const today = todayIn();
  const day = typeof query.day === "string" && isReportDay(query.day) && query.day <= today ? query.day : today;
  const locale = session.user.locale;
  const canApprove = can(session.grant, "attendance.approve");

  const [board, waiting] = await Promise.all([
    attendanceBoard(day),
    canApprove ? reviewCount() : Promise.resolve(0),
  ]);
  const people = board.flatMap((c) => c.people);
  const isToday = day === today;
  const sum = (pick: (c: (typeof board)[number]["totals"]) => number) =>
    board.reduce((total, c) => total + pick(c.totals), 0);

  return (
    <>
      <PageHeader
        title={t("title")}
        subtitle={isToday ? t("subtitleToday") : t("subtitleDay", { day: formatDate(day, locale) })}
        actions={
          <form className="flex flex-wrap items-center gap-2" action="/attendance">
            <Link href={`/attendance?day=${addDay(day, -1)}`} className={buttonSecondary} aria-label={t("previousDay")}>
              ‹
            </Link>
            <input type="date" name="day" defaultValue={day} max={today} className={inputBase} aria-label={t("pickDay")} />
            <button type="submit" className={buttonSecondary}>
              {t("show")}
            </button>
            {!isToday && (
              <Link href="/attendance" className={buttonPrimary}>
                {t("today")}
              </Link>
            )}
          </form>
        }
      />
      <AttendanceNav grant={session.grant} current="board" waiting={waiting} />

      {waiting > 0 && (
        <Alert tone="warning" className="mb-6">
          <Link href="/attendance/review" className="font-medium underline underline-offset-2">
            {t("waitingBanner", { count: waiting })}
          </Link>
        </Alert>
      )}

      {board.length === 0 ? (
        <EmptyState title={t("noClinics")} body={t("noClinicsBody")} />
      ) : (
        <>
          <div className="mb-8 grid grid-cols-2 gap-3 @container sm:grid-cols-4">
            <Stat label={t("totals.present")} value={`${sum((c) => c.present)}/${sum((c) => c.scheduled)}`} tone="accent" />
            {isToday && <Stat label={t("totals.inNow")} value={sum((c) => c.inNow)} />}
            <Stat label={t("totals.late")} value={sum((c) => c.late)} tone={sum((c) => c.late) > 0 ? "warning" : "quiet"} />
            <Stat
              label={t("totals.missing")}
              value={sum((c) => c.missing)}
              tone={sum((c) => c.missing) > 0 ? "critical" : "quiet"}
            />
            {!isToday && <Stat label={t("totals.worked")} value={<Hours minutes={sum((c) => c.workedMinutes)} />} />}
          </div>

          <div className="flex flex-col gap-8">
            {board.map(({ clinic, people: staff, totals }) => (
              <section key={clinic.id} aria-labelledby={`clinic-${clinic.id}`}>
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <h2 id={`clinic-${clinic.id}`} className="mr-2 text-lg font-semibold tracking-tight">
                    {clinic.name}
                  </h2>
                  <Chip tone="accent">{t("clinicPresent", { present: totals.present, scheduled: totals.scheduled })}</Chip>
                  {totals.late > 0 && <Chip tone="warning">{t("clinicLate", { count: totals.late })}</Chip>}
                  {totals.missing > 0 && <Chip tone="critical">{t("clinicMissing", { count: totals.missing })}</Chip>}
                  {totals.openFlags > 0 && <Chip tone="critical">{t("clinicFlags", { count: totals.openFlags })}</Chip>}
                  <span className="ml-auto text-sm text-muted">
                    {t("clinicWorked")} <Hours minutes={totals.workedMinutes} />
                  </span>
                </div>

                {staff.length === 0 ? (
                  <Card className="px-5 py-6 text-sm text-muted">
                    {t("clinicEmpty")}{" "}
                    <Link href="/attendance/people/new" className="text-accent underline underline-offset-2">
                      {t("addPerson")}
                    </Link>
                  </Card>
                ) : (
                  <div className="@container">
                    <ul className="grid gap-3 @xl:grid-cols-2 @5xl:grid-cols-3">
                      {staff.map((person) => (
                        <li key={person.userId}>
                          <Link
                            href={`/attendance/people/${person.userId}?day=${day}`}
                            className="block h-full rounded-2xl border border-rule bg-surface p-4 shadow-[var(--shadow-card),var(--edge)] transition-colors hover:border-accent/50"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="truncate font-medium">{person.fullName}</p>
                                <p className="text-xs text-faint">
                                  {person.shift
                                    ? t("shift", {
                                        start: clockIn(person.shift.start, clinic.timezone),
                                        end: clockIn(person.shift.end, clinic.timezone),
                                      })
                                    : t("noShift")}
                                </p>
                              </div>
                              <StatusChip status={person.status} />
                            </div>

                            <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
                              <div>
                                <dt className="text-xs text-faint">{t("in")}</dt>
                                <dd className="tabular">{person.firstIn ? clockIn(person.firstIn, clinic.timezone) : "—"}</dd>
                              </div>
                              <div>
                                <dt className="text-xs text-faint">{t("out")}</dt>
                                <dd className="tabular">{person.lastOut ? clockIn(person.lastOut, clinic.timezone) : "—"}</dd>
                              </div>
                              <div>
                                <dt className="text-xs text-faint">{t("worked")}</dt>
                                <dd>
                                  <Hours minutes={person.summary.workedMinutes} />
                                </dd>
                              </div>
                            </dl>

                            <div className="mt-3 flex flex-wrap gap-1.5">
                              {person.summary.lateMinutes > 0 && (
                                <Chip tone="warning">{t("lateBy", { minutes: person.summary.lateMinutes })}</Chip>
                              )}
                              {person.insideNow === true && <Chip tone="notice">{t("insideNow")}</Chip>}
                              {person.insideNow === false && <Chip tone="critical">{t("outsideNow")}</Chip>}
                              {person.lastContactAt && isToday && (
                                <Chip>{t("lastContact", { time: clockIn(person.lastContactAt, clinic.timezone) })}</Chip>
                              )}
                              {person.summary.overtime.approved > 0 && (
                                <Chip tone="accent">
                                  {t("overtimeApproved")} <Hours minutes={person.summary.overtime.approved} />
                                </Chip>
                              )}
                              {person.pendingOvertime > 0 && (
                                <Chip tone="warning">{t("overtimePending", { count: person.pendingOvertime })}</Chip>
                              )}
                              {person.openFlags > 0 && <Chip tone="critical">{t("flags", { count: person.openFlags })}</Chip>}
                              {!person.device && <Chip>{t("noPhone")}</Chip>}
                              {person.device?.status === "pending" && <Chip tone="warning">{t("phoneWaiting")}</Chip>}
                              {person.suspended && <Chip>{t("suspended")}</Chip>}
                            </div>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            ))}
          </div>
          {people.length === 0 && (
            <p className="mt-6 text-sm text-muted">
              <Link href="/attendance/people/new" className="text-accent underline underline-offset-2">
                {t("addPerson")}
              </Link>
            </p>
          )}
        </>
      )}
    </>
  );
}
