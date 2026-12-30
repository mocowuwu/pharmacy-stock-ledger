import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Alert } from "@/components/ui";
import { PrintButton } from "@/components/PrintButton";
import { can } from "@/lib/auth/permissions";
import { ClinicError, readTicket } from "@/lib/dal/clinic/book";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { lineName } from "../../../_ui/line-name";
import { Panel, plain, StatusTag, TitleBar } from "../../../_ui/parts";
import { TicketHistory } from "../../_book/TicketDialog";
import { VoidTicket } from "./VoidTicket";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations();
  return { title: t("clinic.receipt.title") };
}

export default async function TicketPage({ params, searchParams }: PageProps<"/clinic/tickets/[id]">) {
  const session = await requirePermission("clinic.view");
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const query = await searchParams;
  const settings = await getSettings();
  const ticket = await readTicket(id).catch((error) => {
    if (error instanceof ClinicError) return null;
    throw error;
  });
  if (!ticket) notFound();
  // Not paid yet: the book is where it is worked on.
  if (!ticket.closedAt) redirect(ticket.day ? `/clinic?day=${ticket.day}` : `/clinic/checkout/${id}`);
  const t = await getTranslations();
  const locale = (await getLocale()) as "id" | "en";
  const voided = ticket.status === "voided";
  const { totals } = ticket;
  const change = /^\d{1,12}$/u.test(String(query.change ?? "")) ? Number(query.change) : 0;
  const mayVoid = can(session.grant, "clinic.void") && (!ticket.saleId || can(session.grant, "sales.void"));
  const line = "flex justify-between gap-3";

  return (
    <>
      <TitleBar title={`${t("clinic.receipt.title")} ${ticket.number}`} actions={<PrintButton label={t("clinic.book.print")} />} />
      <div className="mx-auto grid w-full max-w-5xl items-start gap-4 p-3 sm:p-5 lg:grid-cols-[24rem_1fr] print:block print:p-0">
        <Panel className="p-5 print:border-0 print:p-0 print:shadow-none">
          <div className="text-center">
            <p className="font-semibold">{settings.businessName || t("app.name")}</p>
            <p className="tabular mt-1 text-xs text-muted">{ticket.number}</p>
            <p className="tabular text-xs text-muted">{formatDateTime(ticket.closedAt, locale)}</p>
            {ticket.client && <p className="mt-1 text-sm">{ticket.client.name}</p>}
            {voided && <p className="mt-2 border-y border-current py-1 font-bold uppercase">{t("clinic.status.voided")}</p>}
          </div>
          <ul className="mt-4 flex flex-col gap-2 text-sm">
            {ticket.lines.map((l) => (
              <li key={l.id} className={line}>
                <span className="min-w-0">
                  {lineName(t, l)}
                  <span className="tabular block text-xs text-muted">
                    {[l.qty > 1 || l.discount > 0 ? `${l.qty} × ${formatMoney(l.unitPrice)}` : null, l.discount > 0 ? `−${formatMoney(l.discount)}` : null, l.employee].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="tabular shrink-0">{l.redeemsItemId ? t("clinic.ticket.prepaid") : formatMoney(l.qty * l.unitPrice - l.discount)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-4 flex flex-col gap-1 border-t border-rule pt-3 text-sm">
            {totals.tax > 0 && <div className={line}><dt className="text-muted">{t("clinic.checkout.tax")}</dt><dd className="tabular">{formatMoney(totals.tax)}</dd></div>}
            {ticket.tips.filter((x) => x.kind === "withheld").map((x) => (
              <div key={x.id} className={line}><dt className="text-muted">{t("clinic.receipt.tipFor", { name: x.employee })}</dt><dd className="tabular">{formatMoney(x.amount)}</dd></div>
            ))}
            <div className={`${line} text-base font-semibold`}><dt>{t("common.total")}</dt><dd className="tabular">{formatMoney(totals.total + ticket.tips.filter((x) => x.kind === "withheld").reduce((s, x) => s + x.amount, 0))}</dd></div>
            {ticket.payments.map((p) => (
              <div key={p.id} className={line}>
                <dt className="text-muted">{t(`clinic.tender.${p.tender}`)}{p.kind !== "payment" ? ` (${t(`clinic.paymentKind.${p.kind}`)})` : ""}</dt>
                <dd className="tabular">{p.amount < 0 ? `−${formatMoney(-p.amount)}` : formatMoney(p.amount)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-center text-xs text-muted">{t("clinic.receipt.thanks")}</p>
        </Panel>
        <div className="flex flex-col gap-4 print:hidden">
          {query.closed && !voided && <Alert tone="notice">{change > 0 ? t("clinic.receipt.closedChange", { amount: formatMoney(change) }) : t("clinic.receipt.closed")}</Alert>}
          {voided && <Alert tone="warning">{t("clinic.receipt.voided", { reason: ticket.endReason ?? "" })}</Alert>}
          <Panel title={t("clinic.receipt.next")} actions={<StatusTag status={ticket.status} />}>
            <div className="flex flex-wrap gap-1 p-3">
              {ticket.client && can(session.grant, "clinic.book") && <Link className={plain} href={`/clinic?book=${ticket.client.id}`}>{t("clinic.receipt.rebook")}</Link>}
              {ticket.client && can(session.grant, "clinic.clients") && <Link className={plain} href={`/clinic/clients/${ticket.client.id}`}>{t("clinic.client.viewProfile")}</Link>}
              {ticket.saleId && can(session.grant, "sales.create") && <Link className={plain} href={`/sales/${ticket.saleId}`}>{t("clinic.receipt.pharmacySale")}</Link>}
              {can(session.grant, "clinic.checkout") && <Link className={plain} href="/clinic/checkout">{t("clinic.receipt.toCheckout")}</Link>}
            </div>
          </Panel>
          {!voided && mayVoid && <VoidTicket ticketId={id} paid={totals.paid} hasClient={ticket.client != null} usedSupplies={ticket.usedSupplies} />}
          <Panel title={t("clinic.ticket.history")}><div className="p-4"><TicketHistory log={ticket.log} /></div></Panel>
        </div>
      </div>
    </>
  );
}
