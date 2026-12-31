import type { Metadata } from "next";
import { paperOf } from "@/lib/dal/branches";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PrintLetterhead } from "@/app/(app)/reports/RangePicker";
import { requirePermission } from "@/lib/dal/session";
import { getTransfer } from "@/lib/dal/transfers";
import { formatDate, formatDateTime, formatExpiry } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { Records } from "../../../../_ui/lists";
import { Panel, RecordBar } from "../../../../_ui/parts";
import { column } from "../../../../_ui/styles";
import { TransferActions } from "./TransferActions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("transfers.one") };
}

/** One transfer: what goes in the box, who sent it, and the paper that travels with it. */
export default async function TransferPage({ params }: PageProps<"/clinic/products/transfers/[id]">) {
  const session = await requirePermission("stock.transfer");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [t, locale, transfer] = [await getTranslations(), (await getLocale()) as "id" | "en", await getTransfer(id)];
  if (!transfer) notFound();
  const worth = transfer.lines.some((l) => l.value != null);
  const end = (card: { address: string | null; phone: string | null }) => [card.address, card.phone].filter(Boolean).join(" · ");
  const facts: Array<[string, string | null, string?]> = [
    [t("transfers.from"), transfer.from, end(transfer.addresses.from)], [t("transfers.to"), transfer.to, end(transfer.addresses.to)],
    [t("transfers.sent"), formatDateTime(transfer.sentAt, locale), transfer.sentBy],
    [t("transfers.received"), transfer.receivedAt && formatDateTime(transfer.receivedAt, locale), transfer.receivedBy ?? undefined],
    [t("transfers.cancelled"), transfer.cancelledAt && formatDateTime(transfer.cancelledAt, locale), [transfer.cancelledBy, transfer.cancelReason].filter(Boolean).join(" · ")],
    [t("dispose.notes"), transfer.notes],
  ];
  return (
    <>
      <style>{"@media print { @page { size: A4; margin: 14mm; } }"}</style>
      <RecordBar over={t("transfers.one")} title={transfer.number} close="/clinic/products/transfers">
        <div className="ml-auto flex items-center gap-2.5"><TransferActions id={id} mayReceive={transfer.mayReceive} mayCancel={transfer.mayCancel} /></div>
      </RecordBar>
      <div className={`${column} print:block print:max-w-none print:p-0`}>
        <PrintLetterhead
          business={(await paperOf(transfer.fromId)).business || t("app.name")} address={transfer.addresses.from.address} title={`${t("transfers.one")} ${transfer.number}`} period={formatDate(transfer.sentAt, locale)}
          printedBy={t("reports.printedBy", { name: session.user.fullName, when: formatDateTime(new Date(), locale) })}
        />
        <Panel title={t(`transfers.state.${transfer.cancelledAt ? "cancelled" : transfer.receivedAt ? "received" : transfer.incoming ? "toReceive" : "sent"}`)} className="print:mb-4">
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 px-5 pt-1 pb-5 text-sm sm:grid-cols-2">
            {facts.filter(([, value]) => value).map(([label, value, more]) => <div key={label}><dt className="text-xs text-muted">{label}</dt><dd>{value}</dd>{more && <dd className="text-muted">{more}</dd>}</div>)}
          </dl>
        </Panel>
        <Panel title={t("transfers.what")}>
          <div className="px-2 pb-2">
            <Records
              columns={[{ label: t("receive.item") }, { label: t("receive.lot") }, { label: t("receive.expiry") }, { label: t("common.quantity"), end: true }, ...(worth ? [{ label: t("clinic.report.col.worth"), end: true }] : [])]}
              rows={transfer.lines.map((l) => ({
                key: l.id,
                cells: [
                  <span key="n">{l.name} <span className="text-xs text-muted">{l.code}</span></span>, l.lotNumber ?? t("stock.legacyLot"), <span key="e" className="tabular">{formatExpiry(l.expiryDate, locale)}</span>,
                  <span key="q" className="tabular">{l.qty} {l.unit}</span>, ...(worth ? [<span key="v" className="tabular">{formatMoney(l.value ?? 0)}</span>] : []),
                ],
              }))}
              empty=""
            />
          </div>
        </Panel>
        <div className="hidden justify-between gap-10 pt-16 text-sm print:flex">
          {[t("transfers.handedBy"), t("transfers.takenBy")].map((who) => <p key={who} className="w-56 border-t border-black pt-1 text-center">{who}</p>)}
        </div>
      </div>
    </>
  );
}
