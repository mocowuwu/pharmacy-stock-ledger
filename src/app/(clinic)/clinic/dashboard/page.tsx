import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { moduleFlags } from "@/lib/catalogue/modules";
import { BIRTHDAY_DAYS } from "@/lib/clinic/birthdays";
import { attendanceBoard } from "@/lib/dal/attendance";
import { clinicChoices } from "@/lib/dal/branches";
import { listAppointments } from "@/lib/dal/clinic/book";
import { listBirthdays } from "@/lib/dal/clinic/clients";
import { clinicDashboard } from "@/lib/dal/clinic/reports";
import { myLayout } from "@/lib/dal/dashboard";
import { requireSession } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { layoutSpans, visibleWidgets, type Span, type WidgetKey } from "@/lib/dashboard/widgets";
import { clockIn } from "@/lib/attendance/schedule";
import { daysBetween, formatDate, pharmacyTimezone, today } from "@/lib/format/date";
import { resolveRange } from "@/lib/reports/catalogue";
import { FilterSelect } from "../../_ui/lists";
import { outline } from "../../_ui/styles";
import { Card } from "./Card";
import { clinicCards } from "./ClinicCards";
import { Goals } from "./Goals";
import { RunFor } from "./RunFor";
import { stockCards } from "./StockCards";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.dashboard") };
}

/** How many of the four columns, by the width of the dashboard's own box. */
const COLUMNS: Record<Span, string> = {
  1: "",
  2: "@3xl:col-span-2",
  3: "@3xl:col-span-2 @6xl:col-span-3",
  4: "@3xl:col-span-2 @6xl:col-span-4",
};

/**
 * Everybody's first screen: what needs doing, then how the clinic and the shelf
 * are doing.
 *
 * Each account has its own: the owner chooses which widgets it shows and in
 * what order. A layout only chooses; an account still sees nothing it lacks the
 * permission for, and data is fetched only for the widgets that will be drawn.
 * It never sends anybody away, because `/` can lead here.
 */
export default async function ClinicDashboardPage({ searchParams }: PageProps<"/clinic/dashboard">) {
  const session = await requireSession();
  const settings = await getSettings();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const range = resolveRange({ preset: text("preset") ?? "today", from: text("from"), to: text("to") });

  const layout = visibleWidgets(await myLayout(), session.grant, moduleFlags(settings));
  const shows = (key: WidgetKey) => layout.includes(key);
  const reporting = layout.some((key) => key.startsWith("clinic_"));

  const [d, places, appointments, birthdays, board, stock] = await Promise.all([
    reporting ? clinicDashboard(range, text("clinic")) : null,
    reporting ? clinicChoices() : null,
    shows("appointments_today") ? listAppointments({ from: today(), to: today() }) : null,
    shows("birthdays") ? listBirthdays() : null,
    shows("attendance_today") ? attendanceBoard() : null,
    stockCards(session, layout),
  ]);

  const widgets: Partial<Record<WidgetKey, ReactNode>> = { ...stock, ...(d ? await clinicCards(d) : {}) };

  if (appointments) {
    const booked = appointments.filter((a) => a.status !== "cancelled");
    widgets.appointments_today = (
      <Card title={t("dashboardEditor.widget.appointments_today")} more={{ href: "/clinic/list", label: t("dashboard.seeAll") }}>
        {booked.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">{t("dashboard.appointmentsNone")}</p>
        ) : (
          <ul className="px-4 py-1 text-sm">
            {booked.slice(0, 8).map((a) => (
              <li key={a.id} className="border-b border-rule last:border-b-0">
                <Link href={`/clinic/tickets/${a.id}`} className="flex min-h-11 items-center gap-3 py-2 hover:text-accent">
                  <span className="tabular w-12 shrink-0">{a.startsAt ? clockIn(a.startsAt, pharmacyTimezone()) : "–"}</span>
                  <span className="min-w-0 flex-1">{a.clientName || t("clinic.book.walkIn")}<span className="block truncate text-xs text-muted">{[a.services, a.employees].filter(Boolean).join(" · ")}</span></span>
                  <span className="shrink-0 text-xs text-muted">{t(`clinic.status.${a.status}`)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    );
  }

  if (birthdays) {
    const short = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
    widgets.birthdays = (
      <Card title={t("dashboardEditor.widget.birthdays")} note={t("dashboard.birthdays.window", { days: BIRTHDAY_DAYS })}>
        {birthdays.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">{t("dashboard.birthdays.none")}</p>
        ) : (
          <ul className="max-h-96 overflow-y-auto px-4 py-1 text-sm">
            {birthdays.map((b) => {
              const row = (
                <>
                  <span className={`w-24 shrink-0 ${b.inDays === 0 ? "font-medium text-accent" : ""}`}>{b.inDays === 0 ? t("dashboard.birthdays.today") : b.inDays === 1 ? t("dashboard.birthdays.tomorrow") : short.format(new Date(b.day))}</span>
                  <span className="min-w-0 flex-1 truncate">{b.name}</span>
                  <span className="shrink-0 text-xs text-muted">{[b.kind === "staff" ? t("dashboard.birthdays.staff") : null, b.turns == null ? null : t("dashboard.birthdays.turns", { age: b.turns })].filter(Boolean).join(" · ")}</span>
                </>
              );
              return (
                <li key={`${b.kind}-${b.id}`} className="border-b border-rule last:border-b-0">
                  {b.kind === "client" ? <Link href={`/clinic/clients/${b.id}`} className="flex min-h-11 items-center gap-3 py-2 hover:text-accent">{row}</Link> : <div className="flex min-h-11 items-center gap-3 py-2">{row}</div>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    );
  }

  if (board) {
    const places = board.filter((b) => b.totals.people > 0);
    widgets.attendance_today = (
      <Card title={t("dashboardEditor.widget.attendance_today")} more={{ href: "/clinic/attendance", label: t("dashboard.seeAll") }}>
        {places.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted">{t("dashboard.attendance.none")}</p>
        ) : (
          <ul className="px-4 py-1 text-sm">
            {places.map((b) => (
              <li key={b.clinic.id} className="border-b border-rule py-2 last:border-b-0">
                <p>{b.clinic.name}</p>
                <dl className="mt-1 grid grid-cols-4 gap-2 text-center">
                  {([["in", b.totals.inNow], ["present", b.totals.present], ["late", b.totals.late], ["absent", b.totals.missing]] as const).map(([key, n]) => (
                    <div key={key}><dd className="tabular text-2xl font-light text-[#757575]">{n}</dd><dt className="text-xs text-muted">{t(`dashboard.attendance.${key}`)}</dt></div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
        )}
      </Card>
    );
  }

  // A widget with nothing to draw takes no cell, so it cannot leave a gap.
  const placed = layoutSpans(layout.filter((key) => widgets[key]));

  return (
    <div className="@container flex-1 bg-[#e2e2e2] pb-6">
      <h1 className="sr-only">{t("clinic.nav.dashboard")}</h1>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-4">
        <div className="flex flex-wrap items-center gap-2 [&_select]:bg-white">
          {d ? <RunFor value={range} length={daysBetween(range.from, range.to) + 1} /> : <p className="text-sm">{session.user.fullName} · {formatDate(new Date(), locale)}</p>}
          {d?.clinic && places && <FilterSelect name="clinic" label={t("clinic.branch.one")} usual={places.open} options={[...places.clinics.map((c) => ({ value: c.id, label: c.name })), { value: "all", label: t("clinic.branch.all") }]} />}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {d?.mayGoals && d.clinic !== "all" && <Goals goals={d.goals} />}
          {session.user.isOwner && <Link href={`/clinic/dashboard/arrange?user=${session.user.id}`} className={outline}>{t("dashboard.customize")}</Link>}
        </div>
      </div>
      <div className="grid grid-flow-row-dense grid-cols-1 gap-3.5 px-3 sm:px-4 @3xl:grid-cols-2 @6xl:grid-cols-4">
        {placed.map(({ key, span }) => <div key={key} className={`min-w-0 ${COLUMNS[span]}`}>{widgets[key]}</div>)}
      </div>
      {placed.length === 0 && <p className="px-4 py-8 text-center text-sm text-muted">{t("dashboard.emptyLayout")}</p>}
      {d && <p className="px-4 pt-3 text-xs text-muted">{t("clinic.report.note.sales")}</p>}
    </div>
  );
}
