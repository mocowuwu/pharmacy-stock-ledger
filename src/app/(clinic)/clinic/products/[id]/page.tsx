import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { getItem, listCategories } from "@/lib/dal/catalogue";
import { productOrdering } from "@/lib/dal/clinic/orders";
import { requirePermission } from "@/lib/dal/session";
import { batchesForItem } from "@/lib/dal/stock";
import { daysUntilExpiry, formatExpiry, today } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { Records } from "../../../_ui/lists";
import { Panel, RecordBar } from "../../../_ui/parts";
import { column, outline, plain } from "../../../_ui/styles";
import { Ordering } from "./Ordering";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.products") };
}

/** One product, read here and changed in the pharmacy: only how the clinic orders it is set on this page. */
export default async function ProductPage({ params }: PageProps<"/clinic/products/[id]">) {
  const session = await requirePermission("items.view");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [t, locale, item] = [await getTranslations(), (await getLocale()) as "id" | "en", await getItem(id)];
  if (!item) notFound();
  const [batches, stock, categories] = await Promise.all([batchesForItem(id), productOrdering(id), listCategories()]);
  const [manage, cost] = [can(session.grant, "clinic.manage"), can(session.grant, "reports.financial")];
  const left = batches.filter((b) => b.qtyRemaining > 0);
  const name = [item.genericName, item.strength].filter(Boolean).join(" ");
  const facts: Array<[string, React.ReactNode]> = [
    [t("items.code"), item.code], [t("items.brandName"), item.brandName], [t("items.category"), categories.find((c) => c.id === item.categoryId)?.name], [t("items.drugClass"), t(`drugClass.${item.drugClass}`)],
    [t("common.price"), item.defaultPrice == null ? t("items.noPrice") : formatMoney(item.defaultPrice)], [t("items.unit"), item.unit], [t("items.reorderPoint"), item.reorderPoint || null], [t("items.reorderQty"), item.reorderQty],
    [t("items.barcodes"), item.barcodes.map((b) => b.barcode).join(", ")], [t("items.notes"), item.notes],
  ];
  return (
    <>
      <RecordBar over={t(item.status === "archived" ? "items.statusArchived" : "clinic.product.one")} title={name} close="/clinic/products">
        <div className="ml-auto flex flex-wrap items-center gap-x-2.5">
          {manage && <Link href={`/clinic/orders/labels?items=${id}:1`} className={plain}>{t("clinic.label.title")}</Link>}
          {can(session.grant, "items.edit") && <Link href={`/items/${id}`} className={outline}>{t("clinic.product.edit")}</Link>}
        </div>
      </RecordBar>
      <div className={column}>
        <Panel title={t("clinic.product.details")}>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 px-5 pt-1 pb-5 text-sm sm:grid-cols-2">
            {facts.filter(([, v]) => v).map(([label, value]) => <div key={label}><dt className="text-xs text-muted">{label}</dt><dd className="whitespace-pre-wrap">{value}</dd></div>)}
          </dl>
        </Panel>
        <Panel title={t("clinic.product.inStock")} actions={<span className="tabular text-lg">{stock.onHand} {item.unit}</span>}>
          <div className="px-2 pb-2">
            <Records
              columns={[{ label: t("receive.lot") }, { label: t("receive.expiry") }, { label: t("clinic.order.supplier") }, { label: t("common.status") }, { label: t("stock.remaining"), end: true }, ...(cost ? [{ label: t("clinic.order.unitCost"), end: true }] : [])]}
              rows={left.map((b) => ({
                key: b.id, faint: b.status !== "active",
                cells: [
                  b.lotNumber ?? "–", <span key="e" className={`tabular ${daysUntilExpiry(b.expiryDate) < 0 ? "text-critical" : ""}`}>{formatExpiry(b.expiryDate, locale)}</span>, b.supplierName, t(`batchStatus.${b.status}`),
                  <span key="q" className="tabular">{b.qtyRemaining}</span>, ...(cost ? [<span key="c" className="tabular">{formatMoney(b.unitCost)}</span>] : []),
                ],
              }))}
              empty={t("clinic.product.noStock")}
            />
          </div>
        </Panel>
        {manage && item.status === "active" && (
          <Ordering
            itemId={id} today={today()} auto={stock.auto} holdUntil={stock.holdUntil}
            facts={[stock.supplierName && t("clinic.product.lastFrom", { name: stock.supplierName }), stock.onOrder > 0 && t("clinic.order.coming", { n: stock.onOrder })].filter(Boolean).join(" · ")}
            order={`/clinic/orders/new?items=${id}:${item.reorderQty ?? Math.max(1, item.reorderPoint * 2 - stock.onHand)}${stock.supplierId ? `&supplier=${stock.supplierId}` : ""}`}
          />
        )}
      </div>
    </>
  );
}
