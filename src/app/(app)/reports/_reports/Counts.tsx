import { getTranslations } from "next-intl/server";
import { countDifferencesReport, type DateRange } from "@/lib/dal/reports";
import { formatMoney } from "@/lib/format/money";
import { formatDate, formatExpiry } from "@/lib/format/date";
import type { Locale } from "@/i18n/config";
import { KpiTile, TableHeading } from "../_ui/Figures";
import { DataTable } from "../_ui/DataTable";
import { productName, tableLabels } from "../_ui/labels";

/** What the stock counts found short or over, in rupiah. */
export async function CountsReport({ range, locale, clinic }: { range: DateRange; locale: Locale; clinic?: string | null }) {
  const t = await getTranslations();
  const data = await countDifferencesReport(range, clinic);
  const { total } = data;

  return (
    <>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <KpiTile
          label={t("reports.counts.shortValue")}
          value={formatMoney(total.shortValue)}
          tone={total.shortValue > 0 ? "warning" : "quiet"}
          hint={t("reports.counts.note")}
          locale={locale}
        />
        <KpiTile
          label={t("reports.counts.overValue")}
          value={formatMoney(total.overValue)}
          tone={total.overValue > 0 ? "default" : "quiet"}
          locale={locale}
        />
        <KpiTile
          label={t("reports.counts.net")}
          value={formatMoney(total.net)}
          tone={total.net === 0 ? "quiet" : "default"}
          locale={locale}
        />
      </div>

      <section className="mb-8">
        <TableHeading title={t("reports.counts.byCount")} />
        <DataTable
          locale={locale}
          minWidth={640}
          labels={tableLabels(t, data.byCount.length)}
          columns={[
            { key: "name", label: t("reports.counts.count"), kind: "text" },
            { key: "date", label: t("reports.counts.date"), kind: "text", sortKey: "key" },
            { key: "shortUnits", label: t("reports.counts.shortUnits"), kind: "number", muted: true },
            { key: "shortValue", label: t("reports.counts.shortValue"), kind: "money" },
            { key: "overValue", label: t("reports.counts.overValue"), kind: "money" },
            { key: "net", label: t("reports.counts.net"), kind: "money", signed: true },
          ]}
          rows={data.byCount.map((row) => ({
            id: row.countId,
            sub: row.countNumber,
            cells: {
              name: row.countName,
              date: formatDate(row.date, locale),
              key: row.date,
              shortUnits: row.shortUnits,
              shortValue: row.shortValue,
              overValue: row.overValue,
              net: row.net,
            },
          }))}
          totals={{ shortUnits: total.shortUnits, shortValue: total.shortValue, overValue: total.overValue, net: total.net }}
        />
      </section>

      {/* Reasons are typed at the shelf and shown exactly as entered. */}
      <section>
        <TableHeading title={t("reports.counts.lines")} />
        <DataTable
          locale={locale}
          searchable
          minWidth={880}
          labels={tableLabels(t, data.lines.length)}
          columns={[
            { key: "name", label: t("sell.item"), kind: "text" },
            { key: "lot", label: t("receive.lot"), kind: "text" },
            { key: "difference", label: t("counts.variance"), kind: "number" },
            { key: "value", label: t("reports.counts.value"), kind: "money", signed: true },
            { key: "reason", label: t("counts.reason"), kind: "text" },
            { key: "by", label: t("reports.counts.by"), kind: "text" },
          ]}
          rows={data.lines.map((row) => ({
            id: row.id,
            href: `/items/${row.itemId}`,
            sub: `${row.countNumber} · ${formatDate(row.date, locale)}`,
            cells: {
              name: productName(row),
              lot: `${row.lot ?? "—"} · ${formatExpiry(row.expiryDate, locale)}`,
              difference: row.difference,
              value: row.value,
              reason: row.reason,
              by: row.by,
            },
          }))}
          totals={{ difference: total.overUnits - total.shortUnits, value: total.net }}
        />
      </section>
    </>
  );
}
