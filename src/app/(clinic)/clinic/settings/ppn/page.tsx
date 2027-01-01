import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { requirePermission } from "@/lib/dal/session";
import { effectiveTaxRate, getSettings, listTaxRates } from "@/lib/dal/settings";
import { formatDate, today } from "@/lib/format/date";
import { formatRateBps } from "@/lib/format/money";
import { Alert } from "../../../_ui/form";
import { Records } from "../../../_ui/lists";
import { Panel, Tag } from "../../../_ui/parts";
import { AddRate } from "./AddRate";
import { TaxForm } from "./TaxForm";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.settings.item.ppn") };
}

export default async function PpnPage() {
  await requirePermission("settings.manage");
  const [t, locale] = [await getTranslations(), (await getLocale()) as "id" | "en"];
  const [settings, rates, current] = [await getSettings(), await listTaxRates(), await effectiveTaxRate()];
  return (
    <>
      {/* Switched on with no rate for today books every sale with no PPN, and nothing looks wrong. */}
      {settings.taxEnabled && !current && <Alert tone="warning">{t("settings.noEffectiveRate")}</Alert>}
      <TaxForm initial={{ taxEnabled: settings.taxEnabled, taxMode: settings.taxMode === "inclusive" ? "inclusive" : "exclusive" }} />
      <Panel title={t("settings.taxRates")} actions={<AddRate today={today()} />}>
        <p className="px-5 pb-2 text-sm">{t("settings.taxRateHistoryHint")}</p>
        <Records
          columns={[{ label: t("settings.taxRateName") }, { label: t("settings.taxRatePercent"), end: true }, { label: t("settings.taxRateFrom") }, { label: t("settings.taxRateTo") }, { label: "" }]}
          rows={rates.map((r) => ({
            key: r.id, faint: r.effectiveTo != null && r.effectiveTo < today(),
            cells: [
              r.name, <span key="r" className="tabular">{formatRateBps(r.rateBps)}</span>, formatDate(r.effectiveFrom, locale), r.effectiveTo ? formatDate(r.effectiveTo, locale) : "–",
              current?.id === r.id ? <Tag key="c" tone="accent">{t("settings.taxRateCurrent")}</Tag> : "",
            ],
          }))}
          empty={t("settings.noTaxRates")}
        />
      </Panel>
    </>
  );
}
