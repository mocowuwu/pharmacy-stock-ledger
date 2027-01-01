import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PrintLetterhead } from "@/app/(app)/reports/RangePicker";
import { buildExportModel, type ExportTable } from "@/app/(app)/reports/[report]/export/model";
import { reportPlace } from "@/lib/dal/branches";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { isReportSlug, PRESETS, REPORT_PERMISSION, resolveRange } from "@/lib/reports/catalogue";
import { Bars } from "../../../../reports/_ui/Bars";
import { ReportTable } from "../../../../reports/_ui/ReportTable";
import { Downloads } from "../../../../../_ui/Downloads";
import { Head } from "../../../../../_ui/Head";
import { FilterSelect, RangeFilter } from "../../../../../_ui/lists";
import { plain } from "../../../../../_ui/styles";

export async function generateMetadata({ params }: PageProps<"/clinic/products/reports/[report]">): Promise<Metadata> {
  const t = await getTranslations();
  const { report } = await params;
  return { title: isReportSlug(report) ? t(`clinic.stock.item.report${report[0].toUpperCase()}${report.slice(1)}`) : t("clinic.nav.reports") };
}

/**
 * The pharmacy's six reports, drawn from the description their downloads are
 * written from: the screen, the paper and the spreadsheet cannot say different
 * things, and the figures are the ones the pharmacy's own pages show.
 */
export default async function StockReportPage({ params, searchParams }: PageProps<"/clinic/products/reports/[report]">) {
  const { report } = await params;
  if (!isReportSlug(report)) notFound();
  const session = await requirePermission(REPORT_PERMISSION[report]);
  // Read first: it sets the timezone the dates below are worked out in.
  await getSettings();
  const [t, locale, query] = [await getTranslations(), (await getLocale()) as "id" | "en", await searchParams];
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const range = resolveRange({ preset: text("preset"), from: text("from"), to: text("to") });
  const item = report === "movements" && isUuid(query.item) ? query.item : undefined;
  const place = await reportPlace(text("clinic"));
  const model = await buildExportModel(t, report, range, item, place.clinic);
  // The shelf as it stands now has no period.
  const dated = report !== "valuation";
  const day = (from: string, to: string) => (from === to ? formatDate(from, locale) : `${formatDate(from, locale)} – ${formatDate(to, locale)}`);
  const period = dated ? day(range.from, range.to) : t("reports.valuation.asOf", { date: formatDate(new Date(), locale) });
  const title = t(`clinic.stock.item.report${report[0].toUpperCase()}${report.slice(1)}`);

  // A download keeps the exact moment so that it sorts; a person reads the clock.
  const tables: ExportTable[] = report === "movements"
    ? [model.tables[1], { ...model.tables[0], rows: model.tables[0].rows.map(([at, ...rest]) => [formatDateTime(new Date(String(at)), locale), ...rest]) }]
    : model.tables;
  const drawn = tables.find((x) => x.title === (report === "sales" ? t("reports.sales.dailyTable") : t("reports.expiry.byMonth")));
  const drawnAt = drawn ? drawn.columns.findIndex((c) => c.format === "money") : -1;
  const compared = model.compares && model.previousRange;
  const figures: ExportTable = {
    title: t("clinic.report.totals"),
    columns: [{ label: t("clinic.report.col.item") }, { label: compared ? day(range.from, range.to) : t("clinic.report.col.amount"), format: "money" }, ...(compared ? [{ label: day(compared.from, compared.to), format: "money" as const }] : [])],
    rows: model.summary.map((s) => [s.label, s.value, ...(compared ? [s.previous ?? null] : [])]),
  };
  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 14mm; } }"}</style>
      <Head
        title={title} hint={t(`reports.blurb.${report}`)}
        end={<Downloads href={`/reports/${report}/export?${new URLSearchParams({ from: range.from, to: range.to, ...(item && { item }), ...(place.clinic && { clinic: place.clinic }) })}`} />}
      >
        {dated ? <RangeFilter preset={range.preset} from={range.from} to={range.to} options={PRESETS.map((p) => ({ value: p, label: t(`reports.preset.${p}`) }))} /> : <span className="text-sm">{period}</span>}
        {place.clinics.length > 0 && <FilterSelect name="clinic" label={t("clinic.branch.one")} usual={place.clinics.some((c) => c.id === session.branch.id) ? session.branch.id : ""} options={[...place.clinics.map((c) => ({ value: c.id, label: c.name })), { value: "all", label: t("clinic.branch.all") }]} />}
      </Head>
      <div className="flex flex-col gap-5 p-3 sm:p-6 print:block print:p-0">
        <PrintLetterhead business={place.business || t("app.name")} address={place.address} title={[title, place.all && t("clinic.branch.all")].filter(Boolean).join(" · ")} period={period} printedBy={t("reports.printedBy", { name: session.user.fullName, when: formatDateTime(new Date(), locale) })} />
        {item && (
          <p className="flex flex-wrap items-center gap-2 text-sm">
            {t("clinic.stock.onlyProduct", { name: String(model.tables[1].rows[0]?.[1] ?? "") })}
            <Link href={`/clinic/products/reports/movements?from=${range.from}&to=${range.to}${place.clinic ? `&clinic=${place.clinic}` : ""}`} className={plain}>{t("clinic.stock.allProducts")}</Link>
          </p>
        )}
        {drawn && drawnAt > 0 && <Bars table={drawn} title={drawn.columns[drawnAt].label} at={drawnAt} />}
        <div className="grid grid-cols-1 items-start gap-5 sm:grid-cols-2 print:block">
          <ReportTable table={figures} formats={model.summary.map((s) => s.format)} />
          {tables.map((table) => <ReportTable key={table.title} table={table} />)}
        </div>
        {model.notes.length > 0 && <ul className="list-disc pl-5 text-sm text-muted">{model.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      </div>
    </>
  );
}
