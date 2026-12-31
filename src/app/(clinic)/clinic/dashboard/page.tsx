import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { AWAY_DAYS } from "@/lib/clinic/reporting/clients";
import { goalFor } from "@/lib/clinic/reporting/dashboard";
import { clinicDashboard } from "@/lib/dal/clinic/reports";
import { clinicChoices } from "@/lib/dal/branches";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { daysBetween } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { resolveRange } from "@/lib/reports/catalogue";
import { FilterSelect } from "../../_ui/lists";
import { Columns, Dial, niceEnd, Rod } from "./charts";
import { Goals } from "./Goals";
import { RunFor } from "./RunFor";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.dashboard") };
}

/** One block of the dashboard: its name in the middle of a grey bar over it. */
function Card({ title, className = "", children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className={`flex min-w-0 flex-col border border-[#c6c6c6] bg-surface ${className}`}>
      <h2 className="border-b border-rule bg-[#f8f8f8] px-3 py-1.5 text-center text-[0.9375rem]">{title}</h2>
      {children}
    </section>
  );
}

export default async function ClinicDashboardPage({ searchParams }: PageProps<"/clinic/dashboard">) {
  await requirePermission("clinic.reports");
  await getSettings();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const range = resolveRange({ preset: text("preset") ?? "today", from: text("from"), to: text("to") });
  const [d, places] = [await clinicDashboard(range, text("clinic")), await clinicChoices()];
  const number = new Intl.NumberFormat(locale);
  const brief = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
  const hours = (minutes: number) => number.format(Math.round(minutes / 6) / 10);
  const percent = (share: number | null) => (share == null ? "–" : `${Math.round(share * 100)}%`);
  const cash = (amount: number | null) => (amount == null ? "–" : formatMoney(Math.round(amount)));
  const short = (n: number) => `Rp ${brief.format(n)}`;
  const goal = (key: Parameters<typeof goalFor>[1]) => goalFor(d.goals, key, d.days);
  const goalText = (key: Parameters<typeof goalFor>[1], show: (n: number) => string) => { const g = goal(key); return g == null ? null : t("clinic.dash.goalIs", { goal: show(g) }); };
  const asPercent = (n: number) => `${n}%`;
  const change = d.last.net > 0 ? (d.totals.net - d.last.net) / d.last.net : null;
  const b = d.benchmarks;
  const sales = [
    { key: "services" as const, value: d.services }, { key: "products" as const, value: d.products }, { key: "sales" as const, value: d.totals.net },
  ].map((x) => ({ ...x, label: t(`clinic.dash.goal.${x.key}`), shown: formatMoney(x.value), goal: goal(x.key), goalText: goalText(x.key, formatMoney) }));
  const count = (key: string, value: number, note?: string | null, href?: string) => {
    const body = <><span className="text-5xl font-light text-[#8a8a8a]">{number.format(value)}</span>{note && <span className="mt-1 text-xs text-muted">{note}</span>}</>;
    const look = "flex min-h-24 flex-1 flex-col items-center justify-center px-2 py-4 text-center";
    return <Card key={key} title={t(`clinic.dash.${key}`)}>{href ? <Link href={href} className={`${look} hover:bg-surface-2`}>{body}</Link> : <div className={look}>{body}</div>}</Card>;
  };
  const rod = (key: "averageService" | "retailPerTicket" | "retailPerServiceTicket" | "retailPerRetailTicket") => (
    <Rod key={key} label={t(`clinic.dash.goal.${key}`)} value={b[key] ?? 0} shown={cash(b[key])} goal={goal(key)} goalText={goalText(key, formatMoney)} end={niceEnd(Math.max(b[key] ?? 0, (goal(key) ?? 0) * 1.25), 100_000)} axis={(n) => brief.format(n)} />
  );
  return (
    <div className="flex-1 bg-[#e2e2e2] pb-6">
      <h1 className="sr-only">{t("clinic.nav.dashboard")}</h1>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-4">
        <div className="flex flex-wrap items-center gap-2 [&_select]:bg-white">
          <RunFor value={range} length={daysBetween(range.from, range.to) + 1} />
          {d.clinic && <FilterSelect name="clinic" label={t("clinic.branch.one")} usual={places.open} options={[...places.clinics.map((c) => ({ value: c.id, label: c.name })), { value: "all", label: t("clinic.branch.all") }]} />}
        </div>
        {d.mayGoals && d.clinic !== "all" && <Goals goals={d.goals} />}
      </div>
      <div className="grid grid-cols-1 gap-3.5 px-3 sm:px-4 lg:grid-cols-[1fr_2.05fr_1fr]">
        <Card title={t("clinic.dash.productivity")}>
          <div className="flex flex-1 flex-col justify-center p-3 text-center">
            <Dial share={d.productivity} shown={percent(d.productivity)} goal={goal("productivity")} label={[`${t("clinic.dash.productivity")}: ${percent(d.productivity)}`, goalText("productivity", asPercent)].filter(Boolean).join(". ")} />
            <p className="mt-1 text-xs text-muted">{[d.productivity == null ? t("clinic.dash.noHours") : t("clinic.dash.productivityHint", { booked: hours(d.booked), rostered: hours(d.rostered) }), goalText("productivity", asPercent)].filter(Boolean).join(" · ")}</p>
          </div>
        </Card>
        <Card title={t("clinic.dash.sales")}>
          <div className="flex flex-1 flex-col sm:flex-row">
            <div className="flex min-w-0 flex-1 flex-col p-3">
              <Columns rows={sales} axis={short} />
              <p className="mt-2 text-center text-xs text-muted">{change == null ? t("clinic.dash.noBefore") : t(change >= 0 ? "clinic.dash.up" : "clinic.dash.down", { percent: `${number.format(Math.abs(Math.round(change * 1000) / 10))}%`, before: formatMoney(d.last.net) })}</p>
            </div>
            <dl className="grid shrink-0 grid-cols-3 border-rule max-sm:border-t sm:w-36 sm:grid-cols-1 sm:border-l">
              {[sales[2], sales[0], sales[1]].map((x) => (
                <div key={x.key} className="flex flex-col items-center justify-center gap-0.5 border-rule px-1 py-3 text-center max-sm:not-first:border-l sm:not-first:border-t">
                  <dd className="tabular text-sm sm:text-[0.9375rem]">{x.shown}</dd><dt className="order-1 text-xs text-muted">{x.label}</dt>{x.goalText && <dd className="order-2 text-[0.6875rem] text-muted">{x.goalText}</dd>}
                </div>
              ))}
            </dl>
          </div>
        </Card>
        <Card title={t("clinic.dash.types")}>
          {d.types.length > 0 ? (
            <ul className="px-4 py-2 text-sm">
              {d.types.slice(0, 8).map((x) => (
                <li key={x.type ?? ""} className="flex items-baseline justify-between gap-3 border-b border-rule py-2 last:border-b-0">
                  <span className="min-w-0">{x.type ?? t("clinic.dash.unknownSource")}<span className="block text-xs text-muted">{t("clinic.dash.ticketCount", { n: x.tickets })}</span></span><span className="tabular shrink-0">{formatMoney(x.net)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="m-4 border border-rule bg-[#f8f8f8] p-4"><p className="mb-2 text-base">{t("clinic.dash.noTickets")}</p><p className="text-xs leading-relaxed text-muted">{t("clinic.dash.noTicketsHint")}</p></div>
          )}
        </Card>
        <Card title={t("clinic.dash.benchmarks")}>
          <div className="flex flex-col gap-3.5 p-4">
            <Rod label={t("clinic.dash.goal.prebooked")} value={(b.prebooked ?? 0) * 100} shown={percent(b.prebooked)} goal={goal("prebooked")} goalText={goalText("prebooked", asPercent)} end={100} axis={asPercent} />
            {(["averageService", "retailPerTicket", "retailPerServiceTicket", "retailPerRetailTicket"] as const).map(rod)}
          </div>
        </Card>
        <div className="flex min-w-0 flex-col gap-3.5">
          <div className="grid grid-cols-3 gap-2 sm:gap-3.5">
            {count("appointments", d.live.appointments)}
            {count("clientsAdded", d.live.added, goalText("newClients", (n) => number.format(n)))}
            {count("online", d.live.online, d.live.waiting > 0 ? t("clinic.dash.waiting", { n: d.live.waiting }) : null, "/clinic/requests")}
          </div>
          <Card title={t("clinic.dash.retention")}>
            <div className="grid grid-cols-1 gap-4 p-4 text-center sm:grid-cols-2">
              {([["retention", d.retention.all, d.retention.clients], ["newRetention", d.retention.fresh, d.retention.newClients]] as const).map(([key, share, clients]) => (
                <div key={key}>
                  <Dial share={share} shown={percent(share)} goal={goal(key)} label={[`${t(`clinic.dash.goal.${key}`)}: ${percent(share)}`, goalText(key, asPercent)].filter(Boolean).join(". ")} />
                  <p className="mt-1 text-sm">{t(`clinic.dash.goal.${key}`)}</p>
                  <p className="text-xs text-muted">{[clients > 0 ? t(`clinic.dash.${key}Hint`, { n: clients, days: AWAY_DAYS }) : t("clinic.dash.noVisits"), goalText(key, asPercent)].filter(Boolean).join(" · ")}</p>
                </div>
              ))}
            </div>
          </Card>
          <div className="grid grid-cols-3 gap-2 sm:gap-3.5">
            {count("tickets", d.totals.tickets, goalText("tickets", (n) => number.format(n)))}{count("noShows", d.live.noShows)}{count("cancelled", d.live.cancelled)}
          </div>
        </div>
        {d.leaders && (
          <Card title={t("clinic.dash.leaderboard")}>
            <dl className="px-4 py-2">
              {(["productivity", "averageSale", "averageRetail", "averageService"] as const).map((key) => {
                const list = d.leaders![key];
                const value = (n: number) => (key === "productivity" ? percent(n) : cash(n));
                return (
                  <div key={key} className="flex flex-wrap items-center justify-between gap-x-3 py-2.5">
                    <dt className="text-[0.9375rem]">{t(`clinic.dash.leader.${key}`)}<span className="block text-xs text-muted">{list[0]?.name ?? t("clinic.dash.none")}</span></dt>
                    <dd className="tabular text-lg font-light text-[#757575]">{value(list[0]?.value ?? 0)}</dd>
                    {list.slice(1).map((p, i) => <dd key={p.name} className="flex w-full justify-between gap-3 text-xs text-muted"><span className="truncate">{i + 2}. {p.name}</span><span className="tabular">{value(p.value)}</span></dd>)}
                  </div>
                );
              })}
            </dl>
          </Card>
        )}
      </div>
      <p className="px-4 pt-3 text-xs text-muted">{t("clinic.report.note.sales")}</p>
    </div>
  );
}
