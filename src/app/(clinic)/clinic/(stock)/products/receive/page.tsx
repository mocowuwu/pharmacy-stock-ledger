import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { getItem, listSuppliers } from "@/lib/dal/catalogue";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { listTodaysReceipts } from "@/lib/dal/stock";
import { formatExpiry, today } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { Head } from "../../../../_ui/Head";
import { Records } from "../../../../_ui/lists";
import { Receive } from "./Receive";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.stock.item.receive") };
}

/** Booking in stock that came without a purchase order: a box in the hand, one line at a time. */
export default async function ReceivePage({ searchParams }: PageProps<"/clinic/products/receive">) {
  const session = await requirePermission("batches.receive");
  const [t, locale, query, settings] = [await getTranslations(), (await getLocale()) as "id" | "en", await searchParams, await getSettings()];
  const asked = typeof query.item === "string" && isUuid(query.item) ? query.item : null;
  const [suppliers, receipts, item] = await Promise.all([listSuppliers(), listTodaysReceipts(), asked ? getItem(asked) : null]);
  const open = (id: string) => (can(session.grant, "items.view") ? `/clinic/products/${id}` : undefined);
  return (
    <>
      <Head title={t("clinic.stock.item.receive")} hint={t("receive.subtitle")} />
      <Receive
        today={today()} scanning={settings.barcodesEnabled} suppliers={suppliers.map((s) => ({ id: s.id, name: s.name }))} canAddSupplier={can(session.grant, "suppliers.manage")}
        initial={item && item.status === "active" ? { id: item.id, name: [item.genericName, item.strength].filter(Boolean).join(" "), unit: item.unit, packSize: item.packSize } : null}
      />
      <section className="border-t border-rule sm:px-6">
        <h3 className="px-4 pt-4 pb-1 text-lg sm:px-0">{t("receive.todaysReceipts")}</h3>
        <Records
          columns={[{ label: t("receive.item") }, { label: t("receive.lot") }, { label: t("receive.expiry") }, { label: t("receive.supplier") }, { label: t("receive.quantity"), end: true }, { label: t("receive.unitCost"), end: true }]}
          rows={receipts.map((r) => ({
            key: r.batchId, href: open(r.itemId),
            cells: [
              [r.genericName, r.strength].filter(Boolean).join(" "), r.lotNumber ?? t("stock.legacyLot"), <span key="e" className="tabular">{formatExpiry(r.expiryDate, locale)}</span>, r.supplierName,
              <span key="q" className="tabular">{r.qtyReceived} {r.unit}</span>, <span key="c" className="tabular">{formatMoney(r.unitCost)}</span>,
            ],
          }))}
          empty={t("receive.noReceipts")}
        />
      </section>
    </>
  );
}
