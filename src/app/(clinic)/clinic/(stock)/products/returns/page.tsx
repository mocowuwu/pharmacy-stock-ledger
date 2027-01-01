import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { listReturns } from "@/lib/dal/sales";
import { requirePermission } from "@/lib/dal/session";
import { formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Head } from "../../../../_ui/Head";
import { Records } from "../../../../_ui/lists";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.returns") };
}

/** What came back over the counter. A return starts from the sale it was sold on. */
export default async function ReturnsPage() {
  await requirePermission("sales.return");
  const [t, locale, rows] = [await getTranslations(), (await getLocale()) as "id" | "en", await listReturns(200)];
  return (
    <>
      <Head title={t("clinic.stock.item.returns")} hint={t("clinic.stock.returnsHint")} />
      <div className="sm:px-6">
        <Records
          columns={[{ label: t("dispose.number") }, { label: t("dispose.when") }, { label: t("returns.sale") }, { label: t("common.reason") }, { label: t("returns.processedBy") }, { label: t("returns.refundMethod") }, { label: t("returns.refund"), end: true }]}
          rows={rows.map((r) => ({
            key: r.id, href: `/clinic/products/sales/${r.saleId}`,
            cells: [
              <span key="n" className="tabular">{r.returnNumber}</span>, <span key="w" className="tabular">{formatDateTime(r.returnedAt, locale)}</span>, <span key="s" className="tabular">{r.saleNumber}</span>, r.reason, r.processedBy,
              t(`paymentMethod.${r.refundMethod}`), <span key="m" className="tabular">{formatMoney(r.refundTotal)}</span>,
            ],
          }))}
          empty={t("returns.noneYet")}
        />
      </div>
    </>
  );
}
