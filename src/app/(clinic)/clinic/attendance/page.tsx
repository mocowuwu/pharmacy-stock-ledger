import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { attendanceBoard, reviewCount } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import type { BoardPerson, PersonStatus } from "@/lib/attendance/board";
import { clockIn } from "@/lib/attendance/schedule";
import { formatDate, today as todayIn } from "@/lib/format/date";
import { isReportDay } from "@/lib/reports/catalogue";
import { Card, Chip } from "./_ui/pieces";
import { AttendanceHead, body, Hours, SetupGuide, StatusChip } from "./parts";
import { Avatar } from "./_ui/bits";
import { DayStepper } from "./_ui/DayStepper";
import { ShiftTimeline, TimeAxis, TimelineLegend, sharedRange } from "./_ui/ShiftTimeline";

/** Who needs looking at first. */
const ORDER: Record<PersonStatus, number> = { missing: 0, absent: 1, in: 2, not_yet: 3, out: 4, off: 5 };

/**
 * Today, across every clinic.
 *
 * One card says how the day is going; under it, anyone who needs looking at;
 * then each clinic's roster, a row per person with their shift drawn as a
 * line -- late, missing and overtime are colours on it before they are
 * numbers. Anyone off today folds away at the end of their clinic. Any past
 * day can be looked at; today's is live.
 */
export default async function AttendanceBoardPage({ searchParams }: PageProps<"/clinic/attendance">) {
  const session = await requirePermission("attendance.view");
  await getSettings();
  const t = await getTranslations("attendance");
  const query = await searchParams;
  const today = todayIn();
  const day = typeof query.day === "string" && isReportDay(query.day) && query.day <= today ? query.day : today;
  const locale = session.user.locale;
  const canApprove = can(session.grant, "attendance.approve");
  const canManage = can(session.grant, "attendance.manage");

  const [board, waiting] = await Promise.all([attendanceBoard(day), canApprove ? reviewCount() : Promise.resolve(0)]);
  const clinicFilter = typeof query.clinic === "string" && board.some((c) => c.clinic.id === query.clinic) ? query.clinic : null;
  const shown = clinicFilter ? board.filter((c) => c.clinic.id === clinicFilter) : board;
  const isToday = day === today;
  const now = new Date();

  const people = shown.flatMap((c) => c.people.map((p) => ({ ...p, clinic: c.clinic })));
  const everyone = board.flatMap((c) => c.people);
  const count = (s: PersonStatus) => people.filter((p) => p.status === s).length;
  const scheduled = people.filter((p) => p.shift !== null).length;
  const present = count("in") + count("out");
  const late = people.filter((p) => p.summary.lateCount > 0).length;
  const worked = people.reduce((sum, p) => sum + p.summary.workedMinutes, 0);

  const attention = people
    // Who needs someone to act today. Flags from other days wait in To review.
    .filter((p) => p.status === "missing" || p.status === "absent" || p.insideNow === false)
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.fullName.localeCompare(b.fullName));

  const setup = {
    clinic: board.length > 0,
    people: everyone.length > 0,
    invited: everyone.some((p) => p.device !== null),
    approved: everyone.some((p) => p.device?.status === "approved"),
  };

  const segments = [
    { key: "in", n: count("in"), tone: "bg-accent" },
    { key: "out", n: count("out"), tone: "bg-accent/45" },
    { key: "not_yet", n: count("not_yet"), tone: "bg-mark-quiet" },
    { key: "missing", n: count("missing") + count("absent"), tone: "bg-critical" },
  ] as const;

  const timelineLabel = (p: BoardPerson & { clinic: { timezone: string } }) =>
    [
      p.fullName,
      p.shift
        ? t("shift", { start: clockIn(p.shift.start, p.clinic.timezone), end: clockIn(p.shift.end, p.clinic.timezone) })
        : t("noShift"),
      p.firstIn ? `${t("in")} ${clockIn(p.firstIn, p.clinic.timezone)}` : null,
      p.lastOut ? `${t("out")} ${clockIn(p.lastOut, p.clinic.timezone)}` : null,
      p.summary.lateMinutes > 0 ? t("lateBy", { minutes: p.summary.lateMinutes }) : null,
    ]
      .filter(Boolean)
      .join(". ");

  return (
    <>
      <AttendanceHead grant={session.grant} waiting={waiting}>
        <DayStepper
          day={day}
          today={today}
          path="/clinic/attendance"
          keep={clinicFilter ? { clinic: clinicFilter } : {}}
          locale={locale}
          labels={{ previous: t("previousDay"), next: t("nextDay"), today: t("today"), pick: t("pickDay") }}
        />
        <p className="text-sm text-muted">{isToday ? t("subtitleToday") : t("subtitleDay", { day: formatDate(day, locale) })}</p>
      </AttendanceHead>
      <div className={body}>

      {canManage && !(setup.clinic && setup.people && setup.approved) && <SetupGuide done={setup} />}

      {board.length > 0 && (
        <>
          {/* How the day is going. */}
          <Card className="mb-6 p-5 sm:p-6">
            <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
              <div>
                <p className="text-sm font-medium text-muted">{t("board.presentLabel")}</p>
                <p className="mt-1 flex items-baseline gap-2">
                  <span className="text-[2.75rem] leading-none font-semibold tracking-[-0.03em] text-accent tabular">{present}</span>
                  <span className="text-lg text-muted">{t("board.ofScheduled", { scheduled })}</span>
                </p>
              </div>
              <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
                {isToday && (
                  <div>
                    <dt className="text-muted">{t("totals.inNow")}</dt>
                    <dd className="text-xl font-semibold tabular">{count("in")}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-muted">{t("totals.late")}</dt>
                  <dd className={`text-xl font-semibold tabular ${late > 0 ? "text-warning-ink" : "text-faint"}`}>{late}</dd>
                </div>
                <div>
                  <dt className="text-muted">{t("totals.missing")}</dt>
                  <dd className={`text-xl font-semibold tabular ${count("missing") + count("absent") > 0 ? "text-critical" : "text-faint"}`}>
                    {count("missing") + count("absent")}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted">{t("totals.worked")}</dt>
                  <dd className="text-xl font-semibold">
                    <Hours minutes={worked} />
                  </dd>
                </div>
              </dl>
            </div>

            {scheduled > 0 ? (
              <>
                <div className="mt-5 flex h-3 gap-0.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
                  {segments
                    .filter((s) => s.n > 0)
                    .map((s) => (
                      <span key={s.key} className={`${s.tone} h-full`} style={{ flexGrow: s.n }} />
                    ))}
                </div>
                <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
                  {segments.map((s) => (
                    <li key={s.key} className="flex items-center gap-2 text-muted">
                      <span className={`inline-block h-2.5 w-2.5 rounded-full ${s.tone}`} aria-hidden />
                      {t(`status.${s.key}`)}
                      <span className="font-semibold text-foreground tabular">{s.n}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-4 text-sm text-muted">{t("board.nobodyScheduled")}</p>
            )}

            {waiting > 0 && (
              <Link
                href="/clinic/attendance/review"
                className="mt-5 flex min-h-11 items-center justify-between gap-3 rounded-xl bg-warning-soft px-4 py-2.5 text-sm font-medium text-warning-ink hover:brightness-95"
              >
                <span>{t("board.reviewCount", { count: waiting })}</span>
                <span aria-hidden>→</span>
              </Link>
            )}
          </Card>

          {board.length > 1 && (
            <nav aria-label={t("board.clinicFilter")} className="mb-6 flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] print:hidden">
              {[{ id: null, name: t("board.allClinics"), totals: null }, ...board.map((c) => ({ id: c.clinic.id, name: c.clinic.name, totals: c.totals }))].map(
                (c) => {
                  const params = new URLSearchParams();
                  if (c.id) params.set("clinic", c.id);
                  if (!isToday) params.set("day", day);
                  const selected = clinicFilter === c.id;
                  return (
                    <Link
                      key={c.id ?? "all"}
                      href={`/clinic/attendance${params.size ? `?${params}` : ""}`}
                      aria-current={selected ? "true" : undefined}
                      scroll={false}
                      className={`inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm transition-colors ${
                        selected ? "border-accent bg-accent-soft font-medium text-accent" : "border-rule text-muted hover:text-accent"
                      }`}
                    >
                      {c.name}
                      {c.totals && (
                        <span className="tabular text-xs text-faint">
                          {c.totals.present}/{c.totals.scheduled}
                        </span>
                      )}
                    </Link>
                  );
                },
              )}
            </nav>
          )}

          {attention.length > 0 && (
            <section className="mb-8" aria-labelledby="attention">
              <h2 id="attention" className="mb-3 text-base font-semibold">
                {t("board.attention")} <span className="font-normal text-faint tabular">{attention.length}</span>
              </h2>
              <Card className="divide-y divide-rule overflow-hidden">
                {attention.map((p) => (
                  <Link
                    key={p.userId}
                    href={`/clinic/attendance/people/${p.userId}${isToday ? "" : `?day=${day}`}`}
                    className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-surface-2/60"
                  >
                    <Avatar name={p.fullName} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{p.fullName}</p>
                      <p className="truncate text-xs text-faint">
                        {p.clinic.name}
                        {p.shift &&
                          ` · ${t("shift", { start: clockIn(p.shift.start, p.clinic.timezone), end: clockIn(p.shift.end, p.clinic.timezone) })}`}
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {(p.status === "missing" || p.status === "absent") && <StatusChip status={p.status} />}
                      {p.insideNow === false && <Chip tone="critical">{t("outsideNow")}</Chip>}
                    </div>
                  </Link>
                ))}
              </Card>
            </section>
          )}

          {scheduled > 0 && (
            <div className="mb-4">
              <TimelineLegend
                labels={{
                  shift: t("timeline.shift"),
                  worked: t("timeline.worked"),
                  late: t("timeline.late"),
                  missing: t("timeline.missing"),
                  outside: t("timeline.outside"),
                }}
              />
            </div>
          )}

          <div className="flex flex-col gap-8">
            {shown.map(({ clinic, people: staff, totals }) => {
              const working = staff
                .filter((p) => p.status !== "off")
                .sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.fullName.localeCompare(b.fullName));
              const off = staff.filter((p) => p.status === "off");
              const range = sharedRange(working, now);
              return (
                <section key={clinic.id} aria-labelledby={`clinic-${clinic.id}`}>
                  <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h2 id={`clinic-${clinic.id}`} className="text-lg font-semibold tracking-tight">
                      <Link href={`/clinic/attendance/places/${clinic.id}`} className="hover:text-accent">
                        {clinic.name}
                      </Link>
                    </h2>
                    <span className="text-sm text-muted tabular">
                      {t("clinicPresent", { present: totals.present, scheduled: totals.scheduled })}
                    </span>
                    <span className="ml-auto text-sm text-muted">
                      {t("clinicWorked")} <Hours minutes={totals.workedMinutes} />
                    </span>
                  </div>

                  {staff.length === 0 ? (
                    <Card className="px-5 py-6 text-sm text-muted">
                      {t("clinicEmpty")}{" "}
                      {canManage && (
                        <Link href="/clinic/attendance/people/new" className="font-medium text-accent underline underline-offset-2">
                          {t("addPerson")}
                        </Link>
                      )}
                    </Card>
                  ) : (
                    <Card className="@container overflow-hidden">
                      {working.length === 0 && <p className="px-5 py-5 text-sm text-muted">{t("board.nobodyHere")}</p>}
                      {range && working.length > 0 && (
                        <div className="hidden grid-cols-[auto_minmax(0,14rem)_1fr_7rem_7.5rem] gap-x-3 border-b border-rule px-4 pt-3 pb-1.5 @3xl:grid">
                          <span className="w-10" />
                          <span />
                          <TimeAxis range={range} timezone={clinic.timezone} />
                        </div>
                      )}
                      <ul className="divide-y divide-rule">
                        {working.map((p) => {
                          const person = { ...p, clinic };
                          return (
                            <li key={p.userId}>
                              <Link
                                href={`/clinic/attendance/people/${p.userId}${isToday ? "" : `?day=${day}`}`}
                                className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2.5 px-4 py-3.5 hover:bg-surface-2/60 @3xl:grid-cols-[auto_minmax(0,14rem)_1fr_7rem_7.5rem]"
                              >
                                <Avatar name={p.fullName} muted={p.suspended} />
                                <div className="min-w-0">
                                  <p className="truncate font-medium">{p.fullName}</p>
                                  <p className="truncate text-xs text-faint">
                                    {p.shift
                                      ? t("shift", { start: clockIn(p.shift.start, clinic.timezone), end: clockIn(p.shift.end, clinic.timezone) })
                                      : t("noShift")}
                                    {p.firstIn && (
                                      <span className="text-muted @3xl:hidden">
                                        {" · "}
                                        {clockIn(p.firstIn, clinic.timezone)}–{p.lastOut ? clockIn(p.lastOut, clinic.timezone) : "…"}
                                      </span>
                                    )}
                                  </p>
                                </div>
                                <div className="col-span-3 col-start-1 row-start-2 min-w-0 @3xl:col-span-1 @3xl:col-start-3 @3xl:row-start-1">
                                  <ShiftTimeline
                                    shift={p.shift}
                                    spans={p.spans}
                                    now={now}
                                    timezone={clinic.timezone}
                                    graceMinutes={p.graceMinutes}
                                    label={timelineLabel(person)}
                                    showTimes={false}
                                    range={range}
                                  />
                                  <div className="mt-1.5 flex flex-wrap gap-1.5 empty:hidden">
                                    {p.summary.lateMinutes > 0 && <Chip tone="warning">{t("lateBy", { minutes: p.summary.lateMinutes })}</Chip>}
                                    {p.insideNow === false && <Chip tone="critical">{t("outsideNow")}</Chip>}
                                    {p.pendingOvertime > 0 && <Chip tone="warning">{t("overtimePending", { count: p.pendingOvertime })}</Chip>}
                                    {p.openFlags > 0 && <Chip tone="critical">{t("flags", { count: p.openFlags })}</Chip>}
                                    {!p.device && <Chip>{t("noPhone")}</Chip>}
                                    {p.device?.status === "pending" && <Chip tone="warning">{t("phoneWaiting")}</Chip>}
                                    {p.suspended && <Chip>{t("suspended")}</Chip>}
                                  </div>
                                </div>
                                <p className="hidden text-sm tabular @3xl:block">
                                  {p.firstIn ? (
                                    <>
                                      {clockIn(p.firstIn, clinic.timezone)}
                                      <span className="text-faint"> – </span>
                                      {p.status === "in" || !p.lastOut ? (
                                        <span className="text-faint">…</span>
                                      ) : (
                                        clockIn(p.lastOut, clinic.timezone)
                                      )}
                                      <span className="block text-xs text-faint">
                                        <Hours minutes={p.summary.workedMinutes} />
                                      </span>
                                    </>
                                  ) : (
                                    <span className="text-faint">—</span>
                                  )}
                                </p>
                                <div className="col-start-3 row-start-1 justify-self-end @3xl:col-start-5">
                                  <StatusChip status={p.status} />
                                </div>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                      {off.length > 0 && (
                        <details className="border-t border-rule">
                          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm text-muted hover:text-accent">
                            {t("board.offToday", { count: off.length })}
                          </summary>
                          <ul className="flex flex-wrap gap-2 px-4 pb-4">
                            {off.map((p) => (
                              <li key={p.userId}>
                                <Link
                                  href={`/clinic/attendance/people/${p.userId}`}
                                  className="inline-flex min-h-9 items-center gap-2 rounded-full border border-rule px-3 text-sm text-muted hover:text-accent"
                                >
                                  {p.fullName}
                                </Link>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </Card>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
      </div>
    </>
  );
}
