import type { Metadata } from "next";
import { paperOf } from "@/lib/dal/branches";
import { getLocale, getTranslations } from "next-intl/server";
import { PrintLetterhead } from "@/app/(app)/reports/RangePicker";
import { listExpenses } from "@/lib/dal/clinic/money";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { PRESETS, resolveRange } from "@/lib/reports/catalogue";
import { FilterSelect, RangeFilter } from "../../_ui/lists";
import { Panel, TitleBar } from "../../_ui/parts";
import { PrintIcon } from "../../_ui/PrintIcon";
import { plain } from "../../_ui/styles";
import { ExpenseButton, ExpenseRows } from "./ExpenseForms";
import { groupBy } from "@/lib/format/group";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.expenses") };
}

export default async function ExpensesPage({ searchParams }: PageProps<"/clinic/expenses">) {
  const session = await requirePermission("clinic.expenses");
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  await getSettings();
  const paper = await paperOf();
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" && query[key] ? (query[key] as string) : undefined);
  const range = resolveRange({ preset: text("preset"), from: text("from"), to: text("to") });
  const { rows: all, categories, vendors } = await listExpenses(range);
  const kinds = [...new Set(all.map((r) => r.category))].sort((a, b) => a.localeCompare(b));
  const category = kinds.find((c) => c === text("category"));
  const rows = category ? all.filter((r) => r.category === category) : all;
  const standing = rows.filter((r) => !r.voidedAt);
  const sums = [...groupBy(standing, (r) => r.category)].map(([name, list]) => ({ name, amount: list.reduce((s, r) => s + r.amount, 0) })).sort((a, b) => b.amount - a.amount);
  const file = (format: string) => `/clinic/reports/expenses/export?${new URLSearchParams({ from: range.from, to: range.to, ...(format && { format }) })}`;
  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 14mm; } }"}</style>
      <TitleBar title={t("clinic.nav.expenses")} actions={<><a href={file("xlsx")} className={plain}>Excel</a><a href={file("")} className={plain}>CSV</a><PrintIcon /></>}>
        <ExpenseButton categories={categories} vendors={vendors} />
        <RangeFilter {...range} options={PRESETS.map((p) => ({ value: p, label: t(`reports.preset.${p}`) }))} />
        {(kinds.length > 1 || text("category")) && <FilterSelect name="category" label={t("clinic.drawer.category")} options={[{ value: "", label: t("clinic.service.everyCategory") }, ...kinds.map((c) => ({ value: c, label: c }))]} />}
      </TitleBar>
      <PrintLetterhead business={paper.business || t("app.name")} address={paper.address} title={t("clinic.nav.expenses")} period={`${formatDate(range.from, locale)} – ${formatDate(range.to, locale)}`} printedBy={t("reports.printedBy", { name: session.user.fullName, when: formatDateTime(new Date(), locale) })} />
      <div className="sm:px-6"><ExpenseRows rows={rows} total={standing.reduce((s, r) => s + r.amount, 0)} /></div>
      {sums.length > 1 && (
        <div className="p-3 sm:px-6 sm:pt-5 sm:pb-8">
          <Panel title={t("clinic.expense.byCategory")} className="max-w-md break-inside-avoid">
            <dl className="px-5 pt-1 pb-4 text-sm">{sums.map((s) => <div key={s.name} className="flex justify-between gap-3 border-b border-rule py-2 last:border-0"><dt>{s.name}</dt><dd className="tabular">{formatMoney(s.amount)}</dd></div>)}</dl>
          </Panel>
        </div>
      )}
    </>
  );
}
