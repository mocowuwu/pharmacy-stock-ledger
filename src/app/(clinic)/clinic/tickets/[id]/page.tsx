import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Alert } from "@/app/(clinic)/_ui/form";
import { can } from "@/lib/auth/permissions";
import { bookingChoices, ClinicError, readTicket } from "@/lib/dal/clinic/book";
import { readRefunds } from "@/lib/dal/clinic/checkout";
import { sendingState } from "@/lib/dal/clinic/messages";
import { readClinicOptions } from "@/lib/dal/clinic/offers";
import { clinicLook } from "@/lib/dal/clinic/site";
import { paperOf } from "@/lib/dal/branches";
import { requirePermission } from "@/lib/dal/session";
import { getSettings } from "@/lib/dal/settings";
import { formatDateTime } from "@/lib/format/date";
import { isUuid } from "@/lib/format/ids";
import { formatMoney } from "@/lib/format/money";
import { lineName } from "../../../_ui/line-name";
import { Panel, RecordBar, StatusTag } from "../../../_ui/parts";
import { PrintIcon } from "../../../_ui/PrintIcon";
import { plain } from "../../../_ui/styles";
import { SendBy } from "../../../_ui/SendBy";
import { tenderLabel } from "../../../_ui/tender";
import { BillLines } from "../../checkout/_parts/Summary";
import { TicketHistory } from "../../_book/TicketParts";
import { CorrectTicket } from "./Correct";
import { RefundPanel } from "./Refunds";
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
  await getSettings();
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
  const mayRefund = !voided && can(session.grant, "clinic.checkout");
  const mayCorrect = !voided && can(session.grant, "clinic.edit_closed");
  const sending = await sendingState();
  const [refunds, options, choices, look, paper] = await Promise.all([
    mayRefund ? readRefunds(id) : null,
    readClinicOptions(ticket.branchId),
    mayCorrect ? bookingChoices(ticket.branchId) : null,
    clinicLook(ticket.branchId),
    paperOf(ticket.branchId),
  ]);
  const line = "flex justify-between gap-3";

  return (
    <>
      <RecordBar over={t("clinic.receipt.title")} title={[ticket.number, ticket.client?.name].filter(Boolean).join(" · ")} close="/clinic/tickets">
        <div className="ml-auto flex flex-wrap items-center gap-2.5">
          <StatusTag status={ticket.status} />
          {!voided && mayVoid && !refunds?.done.length && <VoidTicket ticketId={id} paid={totals.paid} hasClient={ticket.client != null} usedSupplies={ticket.usedSupplies} />}
          {mayCorrect && choices && <CorrectTicket ticket={ticket} choices={choices} types={options.payments.types} />}
          <PrintIcon label={t("clinic.book.print")} />
        </div>
      </RecordBar>
      <div className="mx-auto grid w-full max-w-5xl grid-cols-1 items-start gap-5 p-3 sm:px-5 sm:py-6 lg:grid-cols-[24rem_minmax(0,1fr)] print:block print:p-0">
        <Panel className="p-5 print:border-0 print:p-0 print:shadow-none">
          <div className="text-center">
            {options.receipt.logo && look.logo && (
              // eslint-disable-next-line @next/next/no-img-element -- the clinic's own upload, at the size it was made
              <img src={look.logo} alt="" className="mx-auto mb-2 max-h-20 max-w-[70%] object-contain" />
            )}
            <p className="font-semibold">{paper.business || t("app.name")}</p>
            {paper.address && <p className="text-xs whitespace-pre-line text-muted">{paper.address}</p>}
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
                    {[l.qty > 1 || l.manualDiscount > 0 ? `${l.qty} × ${formatMoney(l.unitPrice)}` : null, l.manualDiscount > 0 ? `−${formatMoney(l.manualDiscount)}` : null, l.employee].filter(Boolean).join(" · ")}
                  </span>
                </span>
                {/* Only what was typed on the line comes off here: every other discount has its own row below. */}
                <span className="tabular shrink-0">{l.covered ? t("clinic.ticket.prepaid") : formatMoney(l.qty * l.unitPrice - l.manualDiscount)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-4 flex flex-col gap-1 border-t border-rule pt-3 text-sm">
            <BillLines named lines={[]} parts={ticket.discounts} totals={totals} />
            {ticket.tips.filter((x) => x.kind === "withheld").map((x) => (
              <div key={x.id} className={line}><dt className="text-muted">{t("clinic.receipt.tipFor", { name: x.employee })}</dt><dd className="tabular">{formatMoney(x.amount)}</dd></div>
            ))}
            <div className={`${line} text-base font-semibold`}><dt>{t("common.total")}</dt><dd className="tabular">{formatMoney(totals.total + ticket.tips.filter((x) => x.kind === "withheld").reduce((s, x) => s + x.amount, 0))}</dd></div>
            {ticket.payments.map((p) => (
              <div key={p.id} className={line}>
                <dt className="text-muted">{tenderLabel(t, p.tender, p.tenderName)}{p.kind !== "payment" ? ` (${t(`clinic.paymentKind.${p.kind}`)})` : ""}</dt>
                <dd className="tabular">{p.amount < 0 ? `−${formatMoney(-p.amount)}` : formatMoney(p.amount)}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-center text-xs whitespace-pre-line text-muted">{options.receipt.note ?? t("clinic.receipt.thanks")}</p>
        </Panel>
        <div className="flex flex-col gap-5 print:hidden">
          {query.closed && !voided && <Alert tone="notice">{change > 0 ? t("clinic.receipt.closedChange", { amount: formatMoney(change) }) : t("clinic.receipt.closed")}</Alert>}
          {voided && <Alert tone="warning">{t("clinic.receipt.voided", { reason: ticket.endReason ?? "" })}</Alert>}
          <Panel title={t("clinic.receipt.next")}>
            <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 pb-3">
              {!voided && can(session.grant, "clinic.checkout") && <SendBy what={{ kind: "receipt", ticketId: id }} label={t("clinic.receipt.send")} phone={ticket.client?.phone ?? null} email={ticket.client?.email ?? null} mail={sending.mail} className={plain} />}
              {!voided && ticket.client && sending.links && can(session.grant, "clinic.marketing") && <SendBy what={{ kind: "review", ticketId: id }} label={t("clinic.review.askNow")} phone={ticket.client.phone} email={ticket.client.email} mail={sending.mail} className={plain} />}
              {ticket.client && can(session.grant, "clinic.book") && <Link className={plain} href={`/clinic?book=${ticket.client.id}`}>{t("clinic.receipt.rebook")}</Link>}
              {ticket.client && can(session.grant, "clinic.clients") && <Link className={plain} href={`/clinic/clients/${ticket.client.id}`}>{t("clinic.client.viewProfile")}</Link>}
              {ticket.saleId && can(session.grant, "sales.create") && <Link className={plain} href={`/clinic/products/sales/${ticket.saleId}`}>{t("clinic.receipt.pharmacySale")}</Link>}
              {can(session.grant, "clinic.checkout") && <Link className={plain} href="/clinic/checkout">{t("clinic.receipt.toCheckout")}</Link>}
            </div>
          </Panel>
          {refunds && refunds.done.length > 0 && (
            <Panel title={t("clinic.refund.given")}>
              <ul className="divide-y divide-rule px-5 pb-3 text-sm">
                {refunds.done.map((r) => (
                  <li key={r.id} className="flex flex-wrap justify-between gap-2 py-2.5">
                    <span className="min-w-0"><span className="block">{lineName(t, r)}</span><span className="tabular block text-xs text-muted">{r.number} · {formatDateTime(r.createdAt, locale)} · {r.by} · {r.reason}</span></span>
                    <span className="tabular text-right">−{formatMoney(r.amount)}<span className="block text-xs text-muted">{tenderLabel(t, r.tender, r.tenderName)}</span></span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {refunds && refunds.lines.length > 0 && (
            <div id="refund" className="scroll-mt-20"><RefundPanel ticketId={id} lines={refunds.lines} types={options.payments.types} hasClient={ticket.client != null} giftCard={ticket.payments.some((p) => p.tender === "gift_card")} /></div>
          )}
          <Panel title={t("clinic.ticket.history")}><div className="px-5 pt-1 pb-5"><TicketHistory log={ticket.log} /></div></Panel>
        </div>
      </div>
    </>
  );
}
