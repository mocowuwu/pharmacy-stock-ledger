import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PrintButton } from "@/components/PrintButton";
import { Card, Chip, PageHeader, SectionHeading } from "@/components/ui";
import { paperOf } from "@/lib/dal/branches";
import { requirePermission } from "@/lib/dal/session";
import { getTransfer } from "@/lib/dal/transfers";
import { formatDate, formatDateTime, formatExpiry } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { PrintLetterhead } from "../../reports/RangePicker";
import { TransferActions } from "./TransferActions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("transfers.one") };
}

/** One transfer: what goes in the box, who sent it, and the paper that travels with it. */
export default async function TransferPage({ params }: PageProps<"/transfers/[id]">) {
  const session = await requirePermission("stock.transfer");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const [t, transfer] = [await getTranslations(), await getTransfer(id)];
  if (!transfer) notFound();
  const { locale } = session.user;
  const paper = await paperOf(transfer.fromId);
  const worth = transfer.lines.some((l) => l.value != null);
  const state = transfer.cancelledAt ? "cancelled" : transfer.receivedAt ? "received" : transfer.incoming ? "toReceive" : "sent";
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
      <PrintLetterhead
        business={paper.business || t("app.name")} address={paper.address} title={`${t("transfers.one")} ${transfer.number}`} period={formatDate(transfer.sentAt, locale)}
        printedBy={t("reports.printedBy", { name: session.user.fullName, when: formatDateTime(new Date(), locale) })}
      />
      <div className="print:hidden">
        <p className="mb-2 text-sm"><Link href="/transfers" className="text-muted hover:text-accent">← {t("nav.transfers")}</Link></p>
        <PageHeader title={transfer.number} subtitle={`${transfer.from} → ${transfer.to}`} actions={<PrintButton label={t("reports.print")} />} />
      </div>
      <div className="flex max-w-3xl flex-col gap-5">
        <TransferActions id={id} mayReceive={transfer.mayReceive} mayCancel={transfer.mayCancel} />
        <Card className="p-5">
          <div className="mb-4 print:hidden"><Chip tone={state === "toReceive" ? "warning" : state === "sent" ? "accent" : "neutral"}>{t(`transfers.state.${state}`)}</Chip></div>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 print:grid-cols-2">
            {facts.filter(([, value]) => value).map(([label, value, more]) => <div key={label}><dt className="text-xs text-muted">{label}</dt><dd>{value}</dd>{more && <dd className="text-muted">{more}</dd>}</div>)}
          </dl>
        </Card>
        <div>
          <SectionHeading>{t("transfers.what")}</SectionHeading>
          <Card>
            <ul className="divide-y divide-rule">
              {transfer.lines.map((l) => (
                <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
                  <span className="min-w-0 flex-1 basis-52">
                    <span className="font-medium">{l.name}</span> <span className="font-mono text-xs text-muted">{l.code}</span>
                    <span className="block text-xs text-muted">{l.lotNumber ?? t("stock.legacyLot")} · {formatExpiry(l.expiryDate, locale)}</span>
                  </span>
                  <span className="tabular font-medium">{l.qty} {l.unit}</span>
                  {worth && <span className="tabular w-28 text-right text-muted">{formatMoney(l.value ?? 0)}</span>}
                </li>
              ))}
            </ul>
          </Card>
        </div>
        <div className="hidden justify-between gap-10 pt-16 text-sm print:flex">
          {[t("transfers.handedBy"), t("transfers.takenBy")].map((who) => <p key={who} className="w-56 border-t border-black pt-1 text-center">{who}</p>)}
        </div>
      </div>
    </>
  );
}
