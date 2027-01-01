import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { can, type Permission } from "@/lib/auth/permissions";
import { moduleFlags } from "@/lib/catalogue/modules";
import { getItem, listCategories } from "@/lib/dal/catalogue";
import { productOrdering } from "@/lib/dal/clinic/orders";
import { witnessOptions } from "@/lib/dal/disposal";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { batchesForItem, movementsForItem, onHandElsewhere } from "@/lib/dal/stock";
import { daysUntilExpiry, formatDateTime, formatExpiry, today } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { Records } from "../../../_ui/lists";
import { Panel, RecordBar } from "../../../_ui/parts";
import { column, outline, plain } from "../../../_ui/styles";
import { Archive } from "./Archive";
import { Barcodes } from "./Barcodes";
import { Ordering } from "./Ordering";
import { Shelf } from "./Shelf";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.products") };
}

/** One product: what it is, what is on the shelf and until when, how it is ordered, and everything that ever moved it. */
export default async function ProductPage({ params }: PageProps<"/clinic/products/[id]">) {
  const session = await requirePermission("items.view");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [t, locale, item] = [await getTranslations(), (await getLocale()) as "id" | "en", await getItem(id)];
  if (!item) notFound();
  const may = (permission: Permission) => can(session.grant, permission);
  const [batches, stock, categories, movements, witnesses, settings, elsewhere] = await Promise.all([
    batchesForItem(id), productOrdering(id), listCategories(item), movementsForItem(id, 50), may("stock.dispose") ? witnessOptions() : null, getSettings(), onHandElsewhere(id),
  ]);
  const flags = moduleFlags(settings);
  const [manage, cost] = [may("clinic.manage"), may("reports.financial")];
  const left = batches.filter((b) => b.qtyRemaining > 0);
  const name = [item.genericName, item.strength].filter(Boolean).join(" ");
  const facts: Array<[string, React.ReactNode]> = [
    [t("items.code"), item.code], [t("items.brandName"), item.brandName], [t("items.category"), categories.find((c) => c.id === item.categoryId)?.name], [t("items.drugClass"), t(`drugClass.${item.drugClass}`)],
    [t("common.price"), item.defaultPrice == null ? t("items.noPrice") : formatMoney(item.defaultPrice)], [t("items.unit"), item.unit], [t("items.reorderPoint"), item.reorderPoint || null], [t("items.reorderQty"), item.reorderQty],
    [t("items.packSize"), item.packSize], [t("items.form"), t(`dosageForm.${item.form}`)], [t("items.nie"), item.nie], [t("items.minShelfLife"), item.minShelfLifeDays], [t("items.taxExempt"), item.isTaxExempt && t("common.yes")], [t("items.notes"), item.notes],
  ];
  return (
    <>
      <RecordBar over={t(item.status === "archived" ? "items.statusArchived" : "clinic.product.one")} title={name} close="/clinic/products">
        <div className="ml-auto flex flex-wrap items-center gap-x-2.5">
          {manage && <Link href={`/clinic/orders/labels?items=${id}:1`} className={plain}>{t("clinic.label.title")}</Link>}
          {may("items.archive") && <Archive id={id} archived={item.status === "archived"} />}
          {may("items.edit") && <Link href={`/clinic/products/${id}/edit`} className={outline}>{t("clinic.product.edit")}</Link>}
        </div>
      </RecordBar>
      <div className={column}>
        <Panel title={t("clinic.product.details")}>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 px-5 pt-1 pb-5 text-sm sm:grid-cols-2">
            {facts.filter(([, v]) => v).map(([label, value]) => <div key={label}><dt className="text-xs text-muted">{label}</dt><dd className="whitespace-pre-wrap">{value}</dd></div>)}
          </dl>
        </Panel>
        <Panel title={t("clinic.product.inStock")} actions={<span className="flex items-center gap-3"><span className="tabular text-lg">{stock.onHand} {item.unit}</span>{may("batches.receive") && item.status === "active" && <Link href={`/clinic/products/receive?item=${id}`} className={outline}>{t("clinic.stock.item.receive")}</Link>}</span>}>
          <div className="px-2 pb-2">
            <Shelf
              cost={cost} witnesses={witnesses?.filter((w) => w.id !== session.user.id) ?? null}
              rows={left.map((b) => ({
                id: b.id, name, lot: b.lotNumber ?? t("stock.legacyLot"), expiry: formatExpiry(b.expiryDate, locale), qty: b.qtyRemaining, unit: item.unit, expired: daysUntilExpiry(b.expiryDate) < 0,
                supplier: b.supplierName, status: t(`batchStatus.${b.status}`), faint: b.status !== "active", cost: cost ? formatMoney(b.unitCost) : null,
              }))}
            />
            {elsewhere.length > 0 && <p className="px-3 pt-2 pb-1 text-sm text-muted">{t("transfers.elsewhere", { list: elsewhere.map((e) => `${e.clinic} ${e.qty}`).join(" · ") })}</p>}
          </div>
        </Panel>
        {manage && item.status === "active" && (
          <Ordering
            itemId={id} today={today()} auto={stock.auto} holdUntil={stock.holdUntil}
            facts={[stock.supplierName && t("clinic.product.lastFrom", { name: stock.supplierName }), stock.onOrder > 0 && t("clinic.order.coming", { n: stock.onOrder })].filter(Boolean).join(" · ")}
            order={`/clinic/orders/new?items=${id}:${item.reorderQty ?? Math.max(1, item.reorderPoint * 2 - stock.onHand)}${stock.supplierId ? `&supplier=${stock.supplierId}` : ""}`}
          />
        )}
        {(flags.barcodes || item.barcodes.length > 0) && <Barcodes itemId={id} edit={may("items.edit")} codes={item.barcodes.map((b) => ({ id: b.id, barcode: b.barcode, packSize: b.packSize, note: b.note }))} />}
        <Panel title={t("stock.movements")} actions={may("reports.sales") && <Link href={`/clinic/products/reports/movements?item=${id}`} className={plain}>{t("clinic.stock.allMovements")}</Link>}>
          <div className="px-2 pb-2">
            <Records
              columns={[{ label: t("stock.when") }, { label: t("clinic.stock.what") }, { label: t("dispose.batch") }, { label: t("stock.who") }, { label: t("stock.change"), end: true }]}
              rows={movements.map((m) => ({
                key: m.id,
                cells: [
                  <span key="w" className="tabular">{formatDateTime(m.createdAt, locale)}</span>, <span key="t">{t(`movementType.${m.type}`)}{m.reason && <span className="text-muted"> · {m.reason}</span>}</span>, m.lotNumber ?? t("stock.legacyLot"), m.performedBy,
                  <span key="q" className={`tabular ${m.qtyDelta < 0 ? "text-critical" : ""}`}>{m.qtyDelta > 0 ? "+" : ""}{m.qtyDelta}</span>,
                ],
              }))}
              empty={t("stock.noMovements")}
            />
          </div>
        </Panel>
      </div>
    </>
  );
}
