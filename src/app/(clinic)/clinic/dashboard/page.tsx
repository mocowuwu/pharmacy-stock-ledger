import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { RangePicker } from "@/app/(app)/reports/RangePicker";
import { clinicDashboard } from "@/lib/dal/clinic/reports";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatMoney } from "@/lib/format/money";
import { resolveRange } from "@/lib/reports/catalogue";
import { Panel, TitleBar } from "../../_ui/parts";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.dashboard") };
}

/** A share as half a dial: one hue on its own track, the number in words below. */
function Gauge({ share, label }: { share: number | null; label: string }) {
  const at = Math.max(0, Math.min(1, share ?? 0));
  const length = Math.PI * 80;
  return (
    <svg viewBox="0 0 200 112" role="img" aria-label={label} className="mx-auto block w-full max-w-56">
      <path d="M20 100a80 80 0 0 1 160 0" fill="none" stroke="var(--accent-soft)" strokeWidth="14" strokeLinecap="round" />
      {at > 0 && <path d="M20 100a80 80 0 0 1 160 0" fill="none" stroke="var(--accent)" strokeWidth="14" strokeLinecap="round" strokeDasharray={`${length * at} ${length}`} />}
      <text x="100" y="96" textAnchor="middle" fontSize="32" fontWeight="600" fill="var(--ink)">{share == null ? "–" : `${Math.round(share * 100)}%`}</text>
    </svg>
  );
}

/** Amounts side by side on one scale; every bar carries its own figure. */
function Bars({ rows }: { rows: Array<{ key: string; label: string; value: number; shown: string }> }) {
  const most = Math.max(1, ...rows.map((r) => r.value));
  return (
    <dl className="flex flex-col gap-3">
      {rows.map((r) => (
        <div key={r.key}>
          <div className="mb-1 flex justify-between gap-3 text-sm"><dt className="min-w-0 truncate">{r.label}</dt><dd className="tabular shrink-0 font-semibold">{r.shown}</dd></div>
          <div className="h-3 rounded-r bg-surface-2"><div className="h-full rounded-r bg-accent" style={{ width: `${(Math.max(0, r.value) / most) * 100}%` }} /></div>
        </div>
      ))}
    </dl>
  );
}

export default async function ClinicDashboardPage({ searchParams }: PageProps<"/clinic/dashboard">) {
  await requirePermission("clinic.reports");
  await getSettings();
  const t = await getTranslations();
  const locale = await getLocale();
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const range = resolveRange({ preset: text("preset") ?? "today", from: text("from"), to: text("to") });
  const d = await clinicDashboard(range);
  const number = new Intl.NumberFormat(locale);
  const hours = (minutes: number) => number.format(Math.round(minutes / 6) / 10);
  const total = d.figures.services + d.figures.products;
  const before = d.last.services + d.last.products;
  const seen = d.seen.fresh + d.seen.returning;
  const change = before > 0 ? (total - before) / before : null;
  const sources = d.sources.filter((s) => s.count > 0);
  const best = d.people.slice(0, 5);
  const each = d.figures.tickets > 0 ? Math.round(total / d.figures.tickets) : null;
  const count = (key: string, value: number) => (
    <Panel className="flex flex-col items-center justify-center px-3 py-5 text-center">
      <span className="text-4xl font-semibold">{number.format(value)}</span>
      <span className="mt-1 text-sm text-muted">{t(`clinic.dash.${key}`)}</span>
    </Panel>
  );
  return (
    <>
      <TitleBar title={t("clinic.nav.dashboard")} />
      <div className="mx-auto w-full max-w-7xl p-3 sm:p-5">
        <RangePicker basePath="/clinic/dashboard" {...range} />
        <div className="grid items-stretch gap-4 lg:grid-cols-4">
          <Panel title={t("clinic.dash.productivity")}>
            <div className="p-4 text-center">
              <Gauge share={d.productivity} label={`${t("clinic.dash.productivity")}: ${d.productivity == null ? "–" : `${Math.round(d.productivity * 100)}%`}`} />
              <p className="mt-2 text-sm text-muted">{d.productivity == null ? t("clinic.dash.noHours") : t("clinic.dash.productivityHint", { booked: hours(d.booked), rostered: hours(d.rostered) })}</p>
            </div>
          </Panel>
          <Panel title={t("clinic.dash.sales")} className="lg:col-span-2">
            <div className="p-4">
              <p className="text-3xl font-semibold">{formatMoney(total)}</p>
              <p className="mt-1 mb-5 text-sm text-muted">{change == null ? t("clinic.dash.noBefore") : t(change >= 0 ? "clinic.dash.up" : "clinic.dash.down", { percent: `${number.format(Math.abs(Math.round(change * 1000) / 10))}%`, before: formatMoney(before) })}</p>
              <Bars rows={[
                { key: "services", label: t("clinic.report.services"), value: d.figures.services, shown: formatMoney(d.figures.services) },
                { key: "products", label: t("clinic.report.products"), value: d.figures.products, shown: formatMoney(d.figures.products) },
              ]} />
              <dl className="mt-5 grid grid-cols-3 gap-2 border-t border-rule pt-4 text-sm">
                {([["tickets", number.format(d.figures.tickets)], ["average", each == null ? "–" : formatMoney(each)], ["tips", formatMoney(d.figures.tips)]] as const).map(([key, value]) => <div key={key}><dt className="text-muted">{t(`clinic.dash.${key}`)}</dt><dd className="font-semibold">{value}</dd></div>)}
              </dl>
            </div>
          </Panel>
          <Panel title={t("clinic.dash.sources")}>
            <div className="p-4">
              {sources.length > 0 ? <Bars rows={sources.slice(0, 6).map((s) => ({ key: s.source ?? (s.online ? "@online" : ""), label: s.source ?? t(s.online ? "clinic.dash.onlineSource" : "clinic.dash.unknownSource"), value: s.count, shown: number.format(s.count) }))} /> : <p className="py-6 text-center text-sm text-muted">{t("clinic.dash.noNewClients")}</p>}
            </div>
          </Panel>
          <div className="grid grid-cols-2 gap-4 lg:col-span-2 lg:grid-cols-3">
            {count("appointments", d.appointments)}{count("clientsAdded", d.added)}{count("online", d.online)}{count("noShows", d.noShows)}{count("cancelled", d.cancelled)}{count("clientsSeen", seen)}
          </div>
          <Panel title={t("clinic.dash.retention")}>
            <div className="p-4 text-center">
              <Gauge share={seen > 0 ? d.seen.returning / seen : null} label={t("clinic.dash.retention")} />
              <p className="mt-2 text-sm text-muted">{seen > 0 ? t("clinic.dash.retentionHint", { returning: d.seen.returning, fresh: d.seen.fresh }) : t("clinic.dash.noVisits")}</p>
            </div>
          </Panel>
          <Panel title={t("clinic.dash.leaderboard")}>
            {best.length === 0 ? <p className="p-6 text-center text-sm text-muted">{t("clinic.dash.noVisits")}</p> : (
              <ol className="divide-y divide-rule">
                {best.map((p, i) => <li key={p.id} className="flex items-center gap-3 px-4 py-2.5 text-sm"><span className="tabular w-4 text-muted">{i + 1}</span><span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.name}</span><span className="block text-muted">{t("clinic.dash.sessions", { n: p.services })}</span></span><span className="tabular font-semibold">{formatMoney(p.sales)}</span></li>)}
              </ol>
            )}
          </Panel>
        </div>
        <p className="mt-4 text-sm text-muted">{t("clinic.report.noteSales")}</p>
      </div>
    </>
  );
}
