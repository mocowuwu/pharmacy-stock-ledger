import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { can } from "@/lib/auth/permissions";
import { getSale, returnableLines, returnsForSale } from "@/lib/dal/sales";
import { paperOf } from "@/lib/dal/branches";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime, formatExpiry } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { Alert } from "../../../../_ui/form";
import { Panel, RecordBar } from "../../../../_ui/parts";
import { PrintIcon } from "../../../../_ui/PrintIcon";
import { ReturnPanel } from "./ReturnPanel";
import { VoidSale } from "./VoidSale";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("sales.receipt") };
}

/** One pharmacy sale, as its receipt reads, and what can still be done about it. */
export default async function SalePage({ params }: PageProps<"/clinic/products/sales/[id]">) {
  const session = await requirePermission("sales.create");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [t, locale, settings, sale] = [await getTranslations(), (await getLocale()) as "id" | "en", await getSettings(), await getSale(id)];
  if (!sale) notFound();
  const open = sale.status === "completed" && !sale.ticketId;
  const [refunds, paper, back] = await Promise.all([
    returnsForSale(id), paperOf(sale.branchId), open && settings.returnsEnabled && can(session.grant, "sales.return") ? returnableLines(id) : null,
  ]);
  const left = back?.lines.filter((l) => l.returnable > 0) ?? [];
  const line = "flex justify-between gap-3";
  const sum = (label: string, amount: string) => <div className={line}><dt className="text-muted">{label}</dt><dd className="tabular">{amount}</dd></div>;
  const name = (l: { itemName: string; strength: string | null }) => [l.itemName, l.strength].filter(Boolean).join(" ");
  return (
    <>
      <RecordBar over={t("sales.receipt")} title={sale.saleNumber} close="/clinic/products/sales">
        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          {/* A void is for a sale that should never have been rung up. Once something came back, the return is the record. */}
          {open && refunds.length === 0 && can(session.grant, "sales.void") && <VoidSale id={id} />}
          <PrintIcon label={t("sales.print")} />
        </div>
      </RecordBar>
      <div className="mx-auto grid w-full max-w-5xl grid-cols-1 items-start gap-5 p-3 sm:px-5 sm:py-6 lg:grid-cols-[24rem_minmax(0,1fr)] print:block print:p-0">
        <Panel className="p-5 print:border-0 print:p-0 print:shadow-none">
          <div className="text-center">
            <p className="font-semibold">{paper.business || t("app.name")}</p>
            {paper.address && <p className="text-xs whitespace-pre-line text-muted">{paper.address}</p>}
            <p className="tabular mt-1 text-xs text-muted">{[sale.saleNumber, sale.offlineNumber].filter(Boolean).join(" · ")}</p>
            <p className="tabular text-xs text-muted">{formatDateTime(sale.soldAt, locale)}</p>
            {sale.status === "voided" && <p className="mt-2 border-y border-current py-1 font-bold uppercase">{t("sales.voided")}</p>}
          </div>
          <ul className="mt-4 flex flex-col gap-2 text-sm">
            {sale.lines.map((l) => (
              <li key={l.id} className={line}>
                <span className="min-w-0">
                  {name(l)}
                  <span className="tabular block text-xs text-muted">{l.qty} {l.unit} × {formatMoney(l.unitPrice)}</span>
                  <span className="tabular block text-xs text-muted">{l.unbooked ? t("sell.noBatch") : `${l.lotNumber ?? t("stock.legacyLot")} · ${formatExpiry(l.expiryDate, locale)}`}</span>
                  {l.overrideReason && <span className="block text-xs text-muted print:hidden">{t("clinic.stock.otherBatch", { reason: l.overrideReason })}</span>}
                </span>
                <span className="tabular shrink-0">{formatMoney(l.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-4 flex flex-col gap-1 border-t border-rule pt-3 text-sm">
            {sum(t("sell.subtotal"), formatMoney(sale.subtotal))}
            {sale.discount > 0 && sum(t("sell.discount"), `−${formatMoney(sale.discount)}`)}
            {sale.taxAmount > 0 && sum(`${t("sell.tax")}${sale.taxRateBps ? ` ${(sale.taxRateBps / 100).toLocaleString(locale)}%` : ""}`, formatMoney(sale.taxAmount))}
            <div className={`${line} text-base font-semibold`}><dt>{t("sell.total")}</dt><dd className="tabular">{formatMoney(sale.total)}</dd></div>
            {sum(t("sell.paymentMethod"), t(`paymentMethod.${sale.paymentMethod}`))}
            {sale.tendered != null && sum(t("sell.tendered"), formatMoney(sale.tendered))}
            {sale.tendered != null && sum(t("sell.change"), formatMoney(sale.changeGiven ?? 0))}
          </dl>
          <p className="mt-4 text-center text-xs text-muted">{t("sales.soldBy")} {sale.cashier}</p>
        </Panel>
        <div className="flex flex-col gap-5 print:hidden">
          {sale.status === "voided" && <Alert tone="warning">{t("sales.voidedNotice", { reason: sale.voidReason ?? "" })}</Alert>}
          {sale.offlineNumber && <Alert tone="notice">{t("sales.offlineNotice", { number: sale.offlineNumber })}</Alert>}
          {sale.ticketId && (
            <Alert tone="notice">
              {t("clinic.stock.onTicket")}{" "}
              {can(session.grant, "clinic.checkout") || can(session.grant, "clinic.view_all") ? <Link href={`/clinic/tickets/${sale.ticketId}`} className="tabular font-medium text-accent hover:underline">{sale.ticketNumber}</Link> : <span className="tabular font-medium">{sale.ticketNumber}</span>}
            </Alert>
          )}
          {refunds.length > 0 && (
            <Panel title={t("returns.onSale")}>
              <ul className="divide-y divide-rule px-5 pb-3 text-sm">
                {refunds.map((r) => (
                  <li key={r.id} className="flex flex-wrap justify-between gap-2 py-2.5">
                    <span className="min-w-0"><span className="block">{r.reason}</span><span className="tabular block text-xs text-muted">{r.returnNumber} · {formatDateTime(r.returnedAt, locale)} · {r.processedBy}</span></span>
                    <span className="tabular text-right">−{formatMoney(r.refundTotal)}<span className="block text-xs text-muted">{t(`paymentMethod.${r.refundMethod}`)}</span></span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {back && (left.length === 0 ? <p className="text-sm text-muted">{t("returns.nothingReturnable")}</p> : (
            <ReturnPanel
              // What was paid per rupiah of list price: a discounted sale is refunded at its discount.
              saleId={id} ratio={sale.subtotal > 0 ? sale.total / sale.subtotal : 1} restock={settings.allowReturnRestock} paidBy={sale.paymentMethod}
              lines={left.map((l) => ({ id: l.id, name: name(l), batch: l.unbooked ? t("sell.noBatch") : `${l.lotNumber ?? t("stock.legacyLot")} · ${formatExpiry(l.expiryDate, locale)}`, unit: l.unit, unitPrice: l.unitPrice, returnable: l.returnable }))}
            />
          ))}
        </div>
      </div>
    </>
  );
}
