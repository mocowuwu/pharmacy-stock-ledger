import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { listForms } from "@/lib/dal/clinic/catalogue";
import { listFormResponses } from "@/lib/dal/clinic/clients";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { PRESETS, resolveRange } from "@/lib/reports/catalogue";
import { FilterSelect, RangeFilter, Records, SearchBox } from "../../../_ui/lists";
import { TitleBar } from "../../../_ui/parts";
import { formTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.form.responses") };
}

export default async function FormResponsesPage({ searchParams }: PageProps<"/clinic/forms/responses">) {
  await requirePermission("clinic.records");
  await getSettings();
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const query = await searchParams;
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string).slice(0, 80) : "");
  const [q, form] = [text("q"), text("form")];
  const range = resolveRange({ preset: text("preset") || "90d", from: text("from"), to: text("to") });
  const [forms, rows] = await Promise.all([listForms(), listFormResponses({ query: q || undefined, formId: isUuid(form) ? form : undefined, from: range.from, to: range.to })]);
  return (
    <>
      <TitleBar title={t("clinic.nav.forms")} tabs={formTabs(t, true)}>
        <SearchBox placeholder={t("clinic.client.search")} />
        <FilterSelect name="form" label={t("clinic.nav.forms")} options={[{ value: "", label: t("clinic.form.all") }, ...forms.map((f) => ({ value: f.id, label: f.name }))]} />
        <RangeFilter {...range} options={PRESETS.map((p) => ({ value: p, label: t(`reports.preset.${p}`) }))} />
      </TitleBar>
      <div className="sm:px-6">
        <Records find={false}
          columns={[{ label: t("clinic.nav.clients") }, { label: t("clinic.form.one") }, { label: t("clinic.form.downloadFiles") }, { label: t("common.date") }, { label: t("clinic.form.by") }]}
          rows={rows.map((r) => ({
            key: r.id, href: `/clinic/forms/responses/${r.id}`,
            cells: [r.client, r.form, r.files > 0 ? t("clinic.form.fileCount", { n: r.files }) : "", <span key="d" className="tabular">{formatDateTime(r.createdAt, locale)}</span>, r.by ?? t("clinic.ticket.byClient")],
          }))}
          empty={t("clinic.form.noResponses")}
        />
      </div>
    </>
  );
}
