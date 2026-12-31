import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { listHistoryImports } from "@/lib/dal/history";
import { requirePermission } from "@/lib/dal/session";
import { formatDateTime, formatExpiry } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Head } from "../../../../../_ui/Head";
import { ImportHistory } from "./ImportHistory";
import { Past } from "./Past";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.history") };
}

/** Sales from before the till, for the reports only. No stock moves. */
export default async function HistoryPage() {
  await requirePermission("sales.import_history");
  const [t, locale, rows] = [await getTranslations(), (await getLocale()) as "id" | "en", await listHistoryImports()];
  return (
    <>
      <Head title={t("clinic.stock.item.history")} hint={t("historyImport.subtitle")} />
      <ImportHistory rules={(["counts", "stock", "today"] as const).map((key) => ({ title: t(`historyImport.rules.${key}.title`), body: t(`historyImport.rules.${key}.body`) }))} />
      <section className="border-t border-rule sm:px-6">
        <h3 className="px-4 pt-4 pb-1 text-lg sm:px-0">{t("historyImport.pastTitle")}</h3>
        <Past
          rows={rows.map((r) => ({
            id: r.id, number: r.importNumber, file: r.fileName ?? "", period: `${formatExpiry(r.firstDay, locale)} – ${formatExpiry(r.lastDay, locale)}`, lines: r.lineCount.toLocaleString(locale), total: formatMoney(r.total),
            by: `${r.importedBy} · ${formatDateTime(r.importedAt, locale)}`, active: r.status === "active",
            gone: r.status === "active" ? "" : [r.withdrawnBy, r.withdrawnAt && formatDateTime(r.withdrawnAt, locale), r.withdrawReason].filter(Boolean).join(" · "),
          }))}
        />
      </section>
    </>
  );
}
