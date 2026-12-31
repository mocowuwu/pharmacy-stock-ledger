import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { disposableBatches, listDisposals, recentDisposalLoss, witnessOptions } from "@/lib/dal/disposal";
import { requirePermission } from "@/lib/dal/session";
import { formatDate, formatExpiry } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { Head } from "../../../../_ui/Head";
import { Records } from "../../../../_ui/lists";
import { Queue } from "./Queue";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.dispose") };
}

/** What has to leave the shelf, and the record of what already did. */
export default async function DisposePage() {
  const session = await requirePermission("stock.dispose");
  const [t, locale] = [await getTranslations(), (await getLocale()) as "id" | "en"];
  const [queue, record, loss, witnesses] = await Promise.all([disposableBatches(), listDisposals(100), recentDisposalLoss(30), witnessOptions()]);
  const name = (r: { genericName: string; strength: string | null }) => [r.genericName, r.strength].filter(Boolean).join(" ");
  return (
    <>
      <Head title={t("clinic.stock.item.dispose")} hint={`${t("dispose.totalLoss")}: ${formatMoney(loss.value)}`} />
      <Queue
        witnesses={witnesses.filter((w) => w.id !== session.user.id)}
        rows={queue.map((b) => ({
          id: b.id, name: name(b), code: b.code, lot: b.lotNumber ?? t("stock.legacyLot"), expiry: formatExpiry(b.expiryDate, locale), qty: b.qtyRemaining, unit: b.unit, supplier: b.supplierName,
          expired: b.status !== "quarantined", value: formatMoney(b.qtyRemaining * b.unitCost),
        }))}
      />
      <section className="border-t border-rule sm:px-6">
        <h3 className="px-4 pt-4 pb-1 text-lg sm:px-0">{t("dispose.history")}</h3>
        <Records
          columns={[{ label: t("receive.item") }, { label: t("dispose.number") }, { label: t("dispose.batch") }, { label: t("dispose.when") }, { label: t("dispose.reason") }, { label: t("common.quantity"), end: true }, { label: t("dispose.costValue"), end: true }]}
          rows={record.map((d) => ({
            key: d.id, href: can(session.grant, "items.view") ? `/clinic/products/${d.itemId}` : undefined,
            cells: [
              name(d), <span key="n" className="tabular">{d.disposalNumber}</span>, `${d.lotNumber ?? t("stock.legacyLot")} · ${formatExpiry(d.expiryDate, locale)}`, `${formatDate(d.disposedAt, locale)} · ${d.disposedBy}`,
              [d.reason, d.method].filter(Boolean).join(" · "), <span key="q" className="tabular">{d.qty} {d.unit}</span>, <span key="c" className="tabular">{formatMoney(d.costValue)}</span>,
            ],
          }))}
          empty={t("dispose.historyEmpty")}
        />
      </section>
    </>
  );
}
