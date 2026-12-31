import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { reviewQueue } from "@/lib/dal/attendance";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { clockIn } from "@/lib/attendance/schedule";
import { formatDate, pharmacyTimezone } from "@/lib/format/date";
import { Alert, Card, Chip, buttonPrimary, buttonSecondary } from "../_ui/pieces";
import { decideDeviceAction, decideOvertimeAction, reviewFlagAction } from "../actions";
import { AttendanceHead, body, Hours } from "../parts";
import { Avatar, NoteWithPresets } from "../_ui/bits";
import { ShiftTimeline } from "../_ui/ShiftTimeline";

const minutesBetween = (from: Date, to: Date) => Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000));

/** A day and time on a clinic's own clock: "05 Des 2026, 16:10". */
function when(instant: Date, zone: string, locale: "id" | "en") {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(instant);
  return `${formatDate(day, locale)}, ${clockIn(instant, zone)}`;
}

/**
 * Everything waiting for a decision, as an inbox: phones first (someone is
 * standing there waiting to check in), then overtime, then flags, each
 * grouped so one person's flags are read together.
 *
 * Every time is on the clinic's own clock -- a Bali clinic's 08:00 shift is
 * not 07:00 because the pharmacy keeps Jakarta time. Each decision is final
 * and goes in the audit log; refusing or closing a flag needs a note, and the
 * usual notes are one tap away.
 */
export default async function AttendanceReviewPage({ searchParams }: PageProps<"/clinic/attendance/review">) {
  const session = await requirePermission("attendance.approve");
  await getSettings();
  const t = await getTranslations("attendance");
  const query = await searchParams;
  const locale = session.user.locale;
  const fallbackZone = pharmacyTimezone();
  const { devices, overtime, flags } = await reviewQueue();
  const waiting = devices.length + overtime.length + flags.length;
  const now = new Date();

  const byPerson = new Map<string, typeof flags>();
  for (const row of flags) byPerson.set(row.flag.userId, [...(byPerson.get(row.flag.userId) ?? []), row]);

  const sections = [
    { id: "phones", label: t("review.tabs.phones"), n: devices.length },
    { id: "overtime", label: t("review.tabs.overtime"), n: overtime.length },
    { id: "flags", label: t("review.tabs.flags"), n: flags.length },
  ];

  return (
    <>

      <AttendanceHead grant={session.grant} waiting={waiting}>
        <p className="text-sm text-muted">{t("review.subtitle")}</p>
      </AttendanceHead>
      <div className={body}>

      {typeof query.done === "string" && (
        <Alert tone="notice" className="mb-5">
          {t(`review.done.${query.done as "device_approved"}`)}
        </Alert>
      )}
      {typeof query.error === "string" && <Alert className="mb-5">{t(`errors.${query.error as "unknown"}`)}</Alert>}

      {waiting === 0 ? (
        <div className="rounded-2xl border border-dashed border-rule bg-surface-2/40 px-6 py-16 text-center">
          <p className="text-3xl" aria-hidden>
            ✓
          </p>
          <p className="mt-2 font-medium">{t("review.empty")}</p>
          <p className="mt-1 text-sm text-muted">{t("review.emptyBody")}</p>
        </div>
      ) : (
        <div className="mb-6 grid grid-cols-3 gap-2 sm:gap-3">
          {sections.map((s) => (
            <a
              key={s.id}
              href={`#${s.id}`}
              className={`rounded-2xl border px-4 py-3 transition-colors ${
                s.n > 0 ? "border-warning/30 bg-warning-soft hover:brightness-95" : "border-rule bg-surface text-faint"
              }`}
            >
              <span className={`block text-2xl font-semibold tabular ${s.n > 0 ? "text-warning-ink" : ""}`}>{s.n}</span>
              <span className="block text-sm text-muted">{s.label}</span>
            </a>
          ))}
        </div>
      )}

      {devices.length > 0 && (
        <section id="phones" className="mb-10 scroll-mt-6">
          <h2 className="mb-1 text-lg font-semibold">{t("review.phonesTitle")}</h2>
          <p className="mb-4 text-sm text-muted">{t("review.phoneCheck")}</p>
          <div className="flex flex-col gap-3">
            {devices.map(({ device, fullName, username, clinicName, takenBy }) => (
              <Card key={device.id} className="p-5">
                <div className="flex flex-wrap items-center gap-4">
                  <Avatar name={fullName} />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {fullName} <span className="text-sm font-normal text-faint">@{username}</span>
                    </p>
                    <p className="text-sm text-muted">
                      {clinicName ?? t("review.noClinic")} · {device.name}
                      {device.model ? ` · ${device.model}` : ""}
                    </p>
                  </div>
                  <div className="rounded-xl border-2 border-dashed border-accent/50 bg-accent-soft px-4 py-2 text-center">
                    <p className="text-[11px] font-medium tracking-wide text-muted uppercase">{t("device.code")}</p>
                    <p className="font-mono text-xl font-semibold tracking-wider text-accent">{device.code}</p>
                  </div>
                </div>
                {takenBy && <Alert className="mt-4">{t("review.phoneTaken", { name: takenBy })}</Alert>}
                <form action={decideDeviceAction} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                  <input type="hidden" name="id" value={device.id} />
                  <input type="hidden" name="returnTo" value="/clinic/attendance/review" />
                  <NoteWithPresets
                    name="note"
                    presets={[t("review.presets.notTheirs"), t("review.presets.codeMismatch")]}
                    placeholder={t("review.notePlaceholder")}
                    maxLength={300}
                  />
                  <div className="flex gap-2">
                    <button name="decision" value="approve" className={`${buttonPrimary} min-h-11 flex-1 sm:flex-none`} disabled={Boolean(takenBy)}>
                      {t("review.approve")}
                    </button>
                    <button name="decision" value="reject" className={`${buttonSecondary} min-h-11`}>
                      {t("review.reject")}
                    </button>
                  </div>
                </form>
                <p className="mt-3 text-xs text-faint">
                  {t("review.requested", { when: when(device.requestedAt, fallbackZone, locale) })}
                  {device.hardwareId && ` · ${t("device.hardwareId")} ${device.hardwareId}`}
                </p>
              </Card>
            ))}
          </div>
        </section>
      )}

      {overtime.length > 0 && (
        <section id="overtime" className="mb-10 scroll-mt-6">
          <h2 className="mb-4 text-lg font-semibold">{t("review.overtimeTitle")}</h2>
          <div className="flex flex-col gap-3">
            {overtime.map((row) => {
              const zone = row.clinicTimezone ?? fallbackZone;
              const end = row.overtime.endsAt ?? row.checkOutAt ?? now;
              const shift = row.plannedStart && row.plannedEnd ? { start: row.plannedStart, end: row.plannedEnd } : null;
              return (
                <Card key={row.overtime.id} className="p-5">
                  <div className="flex flex-wrap items-start gap-3">
                    <Avatar name={row.fullName} />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{row.fullName}</p>
                      <p className="text-sm text-muted">
                        {row.clinicName} · {formatDate(row.overtime.workDate, locale)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-xl font-semibold text-notice">
                        +<Hours minutes={minutesBetween(row.overtime.startsAt, end)} />
                      </p>
                      <p className="text-xs text-muted">{t(`overtimeKind.${row.overtime.kind}`)}</p>
                    </div>
                  </div>
                  <div className="mt-4">
                    <ShiftTimeline
                      shift={shift}
                      spans={[{ start: row.checkInAt, end: row.checkOutAt }]}
                      now={now}
                      timezone={zone}
                      graceMinutes={0}
                      label={t("review.window", {
                        from: clockIn(row.overtime.startsAt, zone),
                        to: row.overtime.endsAt ? clockIn(row.overtime.endsAt, zone) : t("review.stillWorking"),
                      })}
                    />
                  </div>
                  <p className="mt-2 text-sm text-muted">
                    {shift ? t("shift", { start: clockIn(shift.start, zone), end: clockIn(shift.end, zone) }) : t("noShift")}
                    {" · "}
                    {t("review.overtimeWindow", {
                      from: clockIn(row.overtime.startsAt, zone),
                      to: row.overtime.endsAt ? clockIn(row.overtime.endsAt, zone) : t("review.stillWorking"),
                    })}
                  </p>
                  <blockquote className="mt-3 rounded-xl border-l-4 border-notice/60 bg-surface-2 px-4 py-3 text-sm">
                    “{row.overtime.reason}”
                  </blockquote>
                  <form action={decideOvertimeAction} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                    <input type="hidden" name="id" value={row.overtime.id} />
                    <input type="hidden" name="returnTo" value="/clinic/attendance/review" />
                    <NoteWithPresets
                      name="note"
                      presets={[t("review.presets.noPatients"), t("review.presets.notAgreed")]}
                      placeholder={t("review.notePlaceholder")}
                      maxLength={300}
                    />
                    <div className="flex gap-2">
                      <button
                        name="decision"
                        value="approve"
                        className={`${buttonPrimary} min-h-11 flex-1 sm:flex-none`}
                        disabled={row.overtime.userId === session.user.id}
                      >
                        {t("review.approve")}
                      </button>
                      <button name="decision" value="reject" className={`${buttonSecondary} min-h-11`}>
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
        <section id="flags" className="mb-10 scroll-mt-6">
          <h2 className="mb-1 text-lg font-semibold">{t("review.flagsTitle")}</h2>
          <p className="mb-4 text-sm text-muted">{t("review.flagsHelp")}</p>
          <div className="flex flex-col gap-4">
            {[...byPerson.values()].map((rows) => (
              <Card key={rows[0].flag.userId} className="overflow-hidden">
                <div className="flex items-center gap-3 border-b border-rule px-5 py-3.5">
                  <Avatar name={rows[0].fullName} />
                  <div className="min-w-0 flex-1">
                    <Link href={`/clinic/attendance/people/${rows[0].flag.userId}`} className="font-medium hover:text-accent">
                      {rows[0].fullName}
                    </Link>
                    <p className="text-sm text-muted">{rows[0].clinicName ?? "—"}</p>
                  </div>
                  <Chip tone="critical">{t("flags", { count: rows.length })}</Chip>
                </div>
                <ul className="divide-y divide-rule">
                  {rows.map((row) => {
                    const zone = row.clinicTimezone ?? fallbackZone;
                    const details = row.flag.details as { distanceM?: number };
                    return (
                      <li key={row.flag.id} className="px-5 py-4">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                          <p className="font-medium text-critical">{t(`flag.${row.flag.kind}`)}</p>
                          <p className="text-sm text-muted tabular">
                            {when(row.flag.startsAt, zone, locale)}
                            {row.flag.endsAt ? ` – ${clockIn(row.flag.endsAt, zone)}` : ` · ${t("review.ongoing")}`}
                            {row.flag.endsAt && (
                              <>
                                {" · "}
                                <Hours minutes={minutesBetween(row.flag.startsAt, row.flag.endsAt)} />
                              </>
                            )}
                            {typeof details.distanceM === "number" && ` · ${t("metres", { m: details.distanceM })}`}
                          </p>
                        </div>
                        <details className="mt-1 text-sm text-muted">
                          <summary className="cursor-pointer text-xs text-faint hover:text-accent">{t("review.whatIsThis")}</summary>
                          <p className="mt-1">{t(`flagHelp.${row.flag.kind}`)}</p>
                        </details>
                        <form action={reviewFlagAction} className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                          <input type="hidden" name="id" value={row.flag.id} />
                          <input type="hidden" name="returnTo" value="/clinic/attendance/review" />
                          <NoteWithPresets
                            name="note"
                            presets={[
                              t("review.presets.confirmed"),
                              t("review.presets.gps"),
                              t("review.presets.errand"),
                              t("review.presets.battery"),
                            ]}
                            placeholder={t("review.flagNotePlaceholder")}
                            maxLength={500}
                          />
                          <button className={`${buttonSecondary} min-h-11 shrink-0`}>{t("review.markReviewed")}</button>
                        </form>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            ))}
          </div>
        </section>
      )}
      </div>
    </>
  );
}
