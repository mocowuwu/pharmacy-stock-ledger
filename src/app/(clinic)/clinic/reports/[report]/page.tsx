import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PrintLetterhead } from "@/app/(app)/reports/RangePicker";
import { DETAILS, isClinicReport } from "@/lib/clinic/reporting/catalogue";
import { reportModel } from "@/lib/clinic/reporting/run";
import { openReport, reportChoices, reportLibrary } from "@/lib/dal/clinic/reports";
import { PermissionError, requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { Bars } from "../_ui/Bars";
import { General } from "../_ui/General";
import { ReportTable } from "../_ui/ReportTable";

export async function generateMetadata({ params }: PageProps<"/clinic/reports/[report]">): Promise<Metadata> {
  const t = await getTranslations();
  const { report } = await params;
  return { title: isClinicReport(report) ? t(`clinic.report.names.${report}.title`) : t("clinic.nav.reports") };
}

export default async function ReportPage({ params, searchParams }: PageProps<"/clinic/reports/[report]">) {
  const session = await requirePermission("clinic.view");
  const { report } = await params;
  if (!isClinicReport(report)) notFound();
  const settings = await getSettings();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const query = await searchParams;
  const opened = await openReport(report, (key) => (typeof query[key] === "string" ? (query[key] as string) : undefined))
    // Which reports somebody may open differs by person, so it is known only here.
    .catch((error: unknown) => { if (error instanceof PermissionError) redirect("/clinic/reports"); throw error; });
  if (!opened) notFound();
  const { entry, params: p, preset, result, clinic, clinicName, card: at } = opened;
  const choices = await reportChoices(report, clinic);
  const model = reportModel(t, locale, report, result);
  const title = t(`clinic.report.names.${report}.title`);
  const picks = [
    { name: "employee" as const, options: choices.employees, value: p.employeeId ?? null },
    { name: "category" as const, options: choices.categories, value: p.categoryId ?? null },
    { name: "clinic" as const, options: choices.clinics, value: clinic },
  ];
  const chosen = picks.flatMap((x) => x.options.filter((o) => o.id === x.value).map((o) => o.name));
  // Two clinics' paper must not look like one's: which it is about is always written on it.
  if (choices.clinics.length > 0 && !clinicName) chosen.push(t("clinic.branch.all"));
  const days = entry.period === "now" ? t("clinic.report.asOf", { day: formatDate(p.to, locale) }) : p.from === p.to ? formatDate(p.from, locale) : `${formatDate(p.from, locale)} – ${formatDate(p.to, locale)}`;
  const drawn = result.tables.findIndex((x) => x.key.startsWith("by_"));
  // The lines of the sales totals lead to the report that takes each one apart, over the same days.
  const lead = report === "sales_totals" ? new Set((await reportLibrary()).map((r) => r.key)) : null;
  const detail = (index: number) => (result.tables[index].key === "summary" && lead ? result.tables[index].rows.map(([first]) => {
    const to = first && typeof first === "object" && "t" in first ? DETAILS[first.t.split(".").at(-1)!] : undefined;
    return to && lead.has(to) ? `/clinic/reports/${to}?${new URLSearchParams({ from: p.from, to: p.to, ...(p.employeeId && { employee: p.employeeId }), ...(clinic && { clinic }) })}` : null;
  }) : undefined);
  const roomy = (index: number) => model.tables[index].columns.length > 5;
  const card = (i: number) => <ReportTable key={result.tables[i].key} table={model.tables[i]} details={detail(i)} />;
  const every = model.tables.map((_, i) => i);
  const figures = { title: t(result.tables.some((x) => x.key === "summary") ? "clinic.report.totals" : "clinic.report.table.summary"), columns: [{ label: t("clinic.report.col.item") }, { label: t("clinic.report.col.amount"), format: "int" as const }], rows: model.summary.map((s) => [s.label, s.value]), formats: model.summary.map((s) => s.format) };
  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 14mm; } }"}</style>
      <RecordBar over={t("clinic.report.run")} title={title} close={`/clinic/reports?show=${entry.category}`} />
      <div className={`${column} print:max-w-none! print:p-0`}>
        <PrintLetterhead business={(at ? at.name : settings.businessName) || t("app.name")} address={at ? at.address : settings.businessAddress} title={title} period={[days, ...chosen].join(" · ")} printedBy={t("reports.printedBy", { name: session.user.fullName, when: formatDateTime(new Date(), locale) })} />
        <General key={`${p.from}${p.to}${preset}${clinic}`} report={report} name={title} starred={choices.starred} period={entry.period} days={{ preset, from: p.from, to: p.to }} picks={picks} />
        <p className="-my-1 text-sm text-muted print:hidden">{[days, ...chosen].join(" · ")}</p>
        {drawn >= 0 && <Bars table={model.tables[drawn]} title={t("clinic.report.col.net")} at={result.tables[drawn].columns.findIndex((c) => c.key === "net")} />}
        <div className="grid grid-cols-1 items-start gap-5 sm:grid-cols-2 print:block">
          {figures.rows.length > 0 && <ReportTable table={figures} formats={figures.formats} />}
          {every.filter((i) => !roomy(i)).map(card)}
        </div>
      </div>
      {every.some(roomy) && <div className="mx-auto -mt-1 flex w-full max-w-[76rem] flex-col gap-5 px-3 pb-6 sm:px-5 print:max-w-none print:p-0">{every.filter(roomy).map(card)}</div>}
      {model.notes.length > 0 && <ul className={`${column} list-disc gap-1! py-0! pb-6! pl-9! text-sm text-muted`}>{model.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </>
  );
}
