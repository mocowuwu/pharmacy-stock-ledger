import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { listTips } from "@/lib/dal/clinic/money";
import { requirePermission } from "@/lib/dal/session";
import { isUuid } from "@/lib/format/ids";
import { PRESETS, resolveRange } from "@/lib/reports/catalogue";
import { FilterSelect, RangeFilter } from "../../_ui/lists";
import { Tips } from "./Tips";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.tips") };
}
const SHOWS = ["unpaid", "paid", "direct", "all"] as const;

export default async function TipsPage({ searchParams }: PageProps<"/clinic/tips">) {
  await requirePermission("clinic.payroll");
  const t = await getTranslations();
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const range = resolveRange({ preset: text("preset"), from: text("from"), to: text("to") });
  const employee = text("employee");
  const show = SHOWS.find((s) => s === text("show")) ?? "unpaid";
  const { rows, people } = await listTips({
    from: range.from, to: range.to, employeeId: employee && isUuid(employee) ? employee : undefined,
    kind: show === "direct" ? "direct" : show === "paid" || show === "unpaid" ? "withheld" : undefined,
    settled: show === "paid" ? true : show === "unpaid" ? false : undefined,
  });
  return (
    <Tips key={`${range.from}-${range.to}-${employee}-${show}`} rows={rows}>
      <RangeFilter {...range} options={PRESETS.map((p) => ({ value: p, label: t(`reports.preset.${p}`) }))} />
      <FilterSelect name="show" usual="unpaid" label={t("clinic.tips.which")} options={SHOWS.map((s) => ({ value: s, label: t(`clinic.tips.show.${s}`) }))} />
      <FilterSelect name="employee" label={t("clinic.report.col.employee")} options={[{ value: "", label: t("clinic.tips.everybody") }, ...people.map((p) => ({ value: p.id, label: p.name }))]} />
    </Tips>
  );
}
