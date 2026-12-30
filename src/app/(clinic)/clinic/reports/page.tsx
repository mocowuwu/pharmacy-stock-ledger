import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { PrintLetterhead, RangePicker, ReportActions } from "@/app/(app)/reports/RangePicker";
import { clinicExportModel } from "@/lib/clinic/export";
import { clinicReport } from "@/lib/dal/clinic/reports";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { resolveRange } from "@/lib/reports/catalogue";
import { Panel, TitleBar } from "../../_ui/parts";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.reports") };
}

export default async function ClinicReportsPage({ searchParams }: PageProps<"/clinic/reports">) {
  const session = await requirePermission("clinic.reports");
  const settings = await getSettings();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const range = resolveRange({ preset: text("preset"), from: text("from"), to: text("to") });
  const model = clinicExportModel(t, await clinicReport(range));
  const number = new Intl.NumberFormat(locale);
  const show = (value: string | number | null | undefined, format?: string) =>
    value == null ? "" : typeof value === "string" ? value : format === "money" ? (value < 0 ? `−${formatMoney(-value)}` : formatMoney(value)) : number.format(value);
  const period = range.from === range.to ? formatDate(range.from, locale) : `${formatDate(range.from, locale)} – ${formatDate(range.to, locale)}`;
  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 14mm; } }"}</style>
      <TitleBar title={t("clinic.nav.reports")} actions={<ReportActions basePath="/clinic/reports" {...range} />} />
      <div className="mx-auto w-full max-w-6xl p-3 sm:p-5 print:max-w-none print:p-0">
        <PrintLetterhead business={settings.businessName || t("app.name")} address={settings.businessAddress} title={t("clinic.nav.reports")} period={period} printedBy={t("reports.printedBy", { name: session.user.fullName, when: formatDateTime(new Date(), locale) })} />
        <RangePicker basePath="/clinic/reports" {...range} />
        <dl className="mb-4 grid grid-cols-2 gap-3 @container sm:grid-cols-4">
          {model.summary.map((s) => (
            <Panel key={s.label} className="p-3.5"><dt className="text-sm text-muted">{s.label}</dt><dd className="mt-0.5 text-lg font-semibold sm:text-xl">{show(s.value, s.format)}</dd></Panel>
          ))}
        </dl>
        <div className="flex flex-col gap-4">
          {model.tables.map((table) => (
            <Panel key={table.title} title={table.title} className="break-inside-avoid-page">
              {table.rows.length === 0 ? <p className="p-5 text-center text-sm text-muted">{t("reports.noData")}</p> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead><tr className="border-b border-rule text-left text-xs text-muted">{table.columns.map((c) => <th key={c.label} scope="col" className={`px-4 py-2.5 font-medium whitespace-nowrap ${c.format ? "text-right" : ""}`}>{c.label}</th>)}</tr></thead>
                    <tbody className="divide-y divide-rule">
                      {table.rows.map((row, i) => <tr key={i}>{row.map((value, x) => <td key={x} className={`px-4 py-2.5 ${table.columns[x].format ? "tabular text-right whitespace-nowrap" : "min-w-28"}`}>{show(/^\d{4}-\d{2}-\d{2}$/u.test(String(value)) ? formatDate(String(value), locale) : value, table.columns[x].format)}</td>)}</tr>)}
                    </tbody>
                    {table.totals && <tfoot><tr className="border-t border-rule font-semibold">{table.totals.map((value, x) => <td key={x} className={`px-4 py-2.5 ${table.columns[x].format ? "tabular text-right whitespace-nowrap" : ""}`}>{show(value, table.columns[x].format)}</td>)}</tr></tfoot>}
                  </table>
                </div>
              )}
            </Panel>
          ))}
        </div>
        <ul className="mt-4 flex list-disc flex-col gap-1 pl-5 text-sm text-muted">{model.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      </div>
    </>
  );
}
