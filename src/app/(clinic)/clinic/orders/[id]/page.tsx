import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PrintLetterhead } from "@/app/(app)/reports/RangePicker";
import { ClinicError } from "@/lib/dal/clinic/book";
import { orderDetail } from "@/lib/dal/clinic/orders";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDate, formatDateTime, today } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { Records } from "../../../_ui/lists";
import { Panel, RecordBar } from "../../../_ui/parts";
import { column } from "../../../_ui/styles";
import { OrderActions } from "./OrderActions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.nav.orders") };
}

export default async function OrderPage({ params }: PageProps<"/clinic/orders/[id]">) {
  const session = await requirePermission("clinic.manage");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [t, locale, settings] = [await getTranslations(), (await getLocale()) as "id" | "en", await getSettings()];
  const o = await orderDetail(id).catch((error) => { if (error instanceof ClinicError) return null; throw error; });
  if (!o) notFound();
  const goods = o.lines.reduce((sum, l) => sum + l.qtyOrdered * l.unitCost, 0);
  const state = o.cancelledAt ? t("clinic.order.cancelled") : o.closedAt ? t("clinic.order.complete") : o.lines.some((l) => l.qtyReceived > 0) ? t("clinic.order.partly") : t("clinic.order.waiting");
  const facts: Array<[string, string | null | undefined, string?]> = [
    [t("clinic.order.supplier"), o.supplierName, [o.supplier?.phone, o.supplier?.email].filter(Boolean).join(" · ")], [t("clinic.order.payment"), t(o.paid ? "clinic.order.paid" : "clinic.order.unpaid")],
    [t("common.date"), formatDate(o.createdAt, locale)], [t("clinic.order.dueOn"), o.dueOn && formatDate(o.dueOn, locale)], [t("clinic.order.comment"), o.comment], [t("clinic.order.whyCancelled"), o.cancelReason],
  ];
  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 14mm; } }"}</style>
      <RecordBar over={t("clinic.order.one")} title={`${o.supplierName} · ${o.orderNumber}`} close="/clinic/orders?show=open"><div className="ml-auto flex items-center gap-2.5"><OrderActions order={o} today={today()} /></div></RecordBar>
      <div className={`${column} print:block print:max-w-none print:p-0`}>
        <PrintLetterhead business={settings.businessName || t("app.name")} address={settings.businessAddress} title={`${t("clinic.order.one")} ${o.orderNumber}`} period={formatDate(o.createdAt, locale)} printedBy={t("reports.printedBy", { name: session.user.fullName, when: formatDateTime(new Date(), locale) })} />
        <Panel title={state} className="print:mb-4">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 px-5 pt-1 pb-5 text-sm sm:grid-cols-2">
            {facts.filter(([, value]) => value).map(([label, value, more]) => <div key={label}><dt className="text-xs text-muted">{label}</dt><dd>{value}</dd>{more && <dd className="text-muted">{more}</dd>}</div>)}
          </dl>
        </Panel>
        <Panel title={t("clinic.order.items")}>
          <div className="px-2 pb-2">
            <Records
              columns={[{ label: t("common.name") }, { label: t("common.quantity"), end: true }, { label: t("clinic.order.unitCost"), end: true }, { label: t("clinic.order.came"), end: true }, { label: t("common.total"), end: true }]}
              rows={o.lines.map((l) => ({
                key: l.id,
                cells: [
                  l.name, <span key="q" className="tabular">{l.qtyOrdered} {l.unit}</span>, <span key="c" className="tabular">{formatMoney(l.unitCost)}</span>,
                  <span key="a" className={`tabular ${l.qtyReceived < l.qtyOrdered ? "text-muted" : ""}`}>{l.qtyReceived}</span>, <span key="t" className="tabular">{formatMoney(l.qtyOrdered * l.unitCost)}</span>,
                ],
              }))}
              empty="" foot={[t("common.total"), "", "", o.shipping > 0 ? <span key="s" className="tabular">{t("clinic.order.shippingOf", { amount: formatMoney(o.shipping) })}</span> : "", <span key="t" className="tabular">{formatMoney(goods + o.shipping)}</span>]}
            />
          </div>
        </Panel>
      </div>
    </>
  );
}
