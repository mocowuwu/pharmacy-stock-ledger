"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatClock } from "@/lib/attendance/schedule";
import { CONFIRMATIONS, type Confirmation } from "@/lib/clinic/enums";
import { whatsappLink } from "@/lib/clinic/phone";
import { formatMoney } from "@/lib/format/money";
import { inputBase } from "@/app/(clinic)/_ui/form";
import { arrivedAction, cancelAction, confirmAction, decideAction, loadTicket } from "../actions";
import type { Failure } from "../result";
import { ReasonField } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Dialog, Refusal, StatusTag } from "../../_ui/parts";
import { danger, outline, primary, plain } from "../../_ui/styles";
import { longDay } from "../../_ui/time";
import type { BookRights, Spot, TicketDetail } from "./shared";
import { TicketForms, TicketHistory } from "./TicketParts";

/** One appointment at a glance, beside its tile: who, what, and what can happen to it next. */
export function TicketDialog({ ticketId, at, rights, brand, onClose, onEdit, onMove, onChanged }: {
  ticketId: string;
  at: Spot;
  rights: BookRights & { requests: boolean };
  brand: string;
  onClose: () => void;
  onEdit: (ticket: TicketDetail) => void;
  onMove: (ticket: TicketDetail) => void;
  onChanged: () => void;
}) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [ending, setEnding] = useState<"cancelled" | "no_show" | "reject" | null>(null);
  const [menu, setMenu] = useState(false);
  const [busy, start] = useTransition();

  const load = async () => {
    const result = await loadTicket(ticketId);
    if (result.ok) setTicket(result.data);
    else setFailure(result);
  };
  useEffect(() => {
    let live = true;
    void loadTicket(ticketId).then((result) => {
      if (!live) return;
      if (result.ok) setTicket(result.data);
      else setFailure(result);
    });
    return () => { live = false; };
  }, [ticketId]);

  const act = (run: () => Promise<{ ok: true } | Failure>, then: "stay" | "close" = "stay") =>
    start(async () => {
      const result = await run();
      if (!result.ok) return setFailure(result);
      setFailure(null);
      onChanged();
      if (then === "close") onClose();
      else await load();
    });

  if (!ticket) {
    return (
      <Dialog title={t("clinic.ticket.title")} onClose={onClose} at={at ?? { x: 340, y: 170 }}>
        {failure ? <Refusal failure={failure} /> : <p className="py-8 text-center text-muted">{t("common.loading")}</p>}
      </Dialog>
    );
  }
  const open = ticket.status === "scheduled" || ticket.status === "checked_in";
  const requested = ticket.status === "requested";
  const when = ticket.day && ticket.start != null ? `${longDay(ticket.day, locale)}, ${formatClock(ticket.start)}` : null;
  const reminder = ticket.client?.phone && when
    ? whatsappLink(ticket.client.phone, t("clinic.ticket.reminderText", { name: ticket.client.name, clinic: brand, when }))
    : null;

  const popups = ticket.client?.notes.filter((n) => n.popup) ?? [];
  return (
    <Dialog title={ticket.client?.name ?? t("clinic.book.walkIn")} onClose={onClose} at={at ?? { x: 340, y: 170 }}>
      <div className="flex flex-col gap-3 text-sm">
        <div className="-mt-1">
          <p className="tabular text-muted">{[ticket.client?.phone, ticket.client?.email].filter(Boolean).join(" · ") || t("clinic.client.noContact")}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
            {ticket.client && rights.addClient && <Link className="inline-flex min-h-11 items-center gap-1 text-accent hover:underline pointer-fine:min-h-0" href={`/clinic/clients/${ticket.client.id}`}>{t("clinic.client.viewProfile")}</Link>}
            {ticket.client && ticket.client.balance !== 0 && (
              <span className={ticket.client.balance < 0 ? "text-critical" : "text-muted"}>
                {t(ticket.client.balance < 0 ? "clinic.client.owes" : "clinic.client.credit", { amount: formatMoney(Math.abs(ticket.client.balance)) })}
              </span>
            )}
          </p>
        </div>
        {popups.map((n) => <p key={n.id} className="flex gap-2 rounded-sm bg-warning-soft px-3 py-2 whitespace-pre-wrap text-warning-ink"><Icon name="note" size={18} className="shrink-0" /> {n.body}</p>)}
        <Refusal failure={failure} />
        {ending ? (
          <EndForm
            as={ending} paid={ticket.totals.paid} hasClient={ticket.client != null} busy={busy} onBack={() => setEnding(null)}
            onConfirm={(reason, refund) =>
              ending === "reject"
                ? act(() => decideAction({ ticketId, approve: false, reason }), "close")
                : act(() => cancelAction({ ticketId, as: ending, reason, refund }), "close")
            }
          />
        ) : (
          <>
            <div className="border-t border-rule pt-3">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <Icon name="time" size={18} /> <span className="font-medium">{when}</span> <StatusTag status={ticket.status} />
              </p>
              <p className="tabular mt-0.5 pl-6.5 text-muted">
                {[ticket.number, ticket.appointmentType, ticket.source === "online" ? t("clinic.ticket.online") : null, ticket.recurring ? t("clinic.ticket.recurring") : null].filter(Boolean).join(" · ")}
              </p>
            </div>
            <ul className="divide-y divide-rule border-y border-rule">
              {ticket.lines.map((l) => (
                <li key={l.id} className="flex items-start justify-between gap-3 py-2">
                  <span className="min-w-0">
                    {l.name}
                    <span className="tabular block text-muted">
                      {[l.start != null ? `${formatClock(l.start)}–${formatClock(l.start + (l.minutes ?? 0))}` : null, l.employee, l.resource, l.qty > 1 ? `× ${l.qty}` : null].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="tabular shrink-0">{l.redeemsItemId ? t("clinic.ticket.prepaid") : formatMoney(l.qty * l.unitPrice - l.discount)}</span>
                </li>
              ))}
              <li className="tabular flex justify-between gap-3 py-2">
                <span className="text-muted">
                  {ticket.totals.paid > 0
                    ? t("clinic.ticket.paidSoFar", { amount: formatMoney(ticket.totals.paid) })
                    : ticket.depositRequired > 0 && open ? t("clinic.ticket.depositDue", { amount: formatMoney(ticket.depositRequired) }) : t("common.total")}
                </span>
                <span className="font-medium">{formatMoney(ticket.totals.total)}</span>
              </li>
            </ul>
            {(ticket.address || ticket.meetingUrl || ticket.referredBy) && (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                {ticket.address && <><dt className="text-muted">{t("clinic.book.addressShort")}</dt><dd><a className="text-accent hover:underline" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ticket.address)}`}>{ticket.address}</a></dd></>}
                {ticket.meetingUrl && <><dt className="text-muted">{t("clinic.book.meeting")}</dt><dd className="min-w-0"><a className="inline-flex max-w-full items-center gap-1 truncate text-accent hover:underline" target="_blank" rel="noreferrer" href={ticket.meetingUrl}><Icon name="video" size={18} /> {t("clinic.ticket.startCall")}</a></dd></>}
                {ticket.referredBy && <><dt className="text-muted">{t("clinic.book.referredBy")}</dt><dd>{ticket.referredBy.name}</dd></>}
              </dl>
            )}
            {ticket.notes && <p className="whitespace-pre-wrap"><Icon name="note" size={16} className="mr-1.5 inline align-[-3px]" />{ticket.notes}</p>}
            {ticket.endReason && <p className="text-muted">{t("common.reason")}: {ticket.endReason}</p>}
            <TicketForms ticket={ticket} />
            {ticket.status === "scheduled" && rights.book && (
              <label className="flex flex-wrap items-center gap-2">
                {t("clinic.ticket.confirmed")}
                <select value={ticket.confirmation} disabled={busy} className={inputBase} onChange={(e) => act(() => confirmAction(ticketId, e.target.value as Confirmation))}>
                  {CONFIRMATIONS.map((c) => <option key={c} value={c}>{t(`clinic.confirmation.${c}`)}</option>)}
                </select>
              </label>
            )}
            {!open && !requested && (
              <details>
                <summary className="min-h-11 cursor-pointer content-center text-accent pointer-fine:min-h-8">{t("clinic.ticket.history")}</summary>
                <TicketHistory log={ticket.log} />
              </details>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {requested && rights.requests && (
                <>
                  <button type="button" className={danger} disabled={busy} onClick={() => setEnding("reject")}>{t("clinic.request.reject")}</button>
                  <button type="button" className={primary} disabled={busy} onClick={() => act(() => decideAction({ ticketId, approve: true }))}>{t("clinic.request.approve")}</button>
                </>
              )}
              {open && rights.book && (
                <>
                  <div className="relative mr-auto">
                    <button type="button" aria-expanded={menu} className={`${plain} -ml-2`} onClick={() => setMenu(!menu)}>{t("clinic.ticket.actions")} <Icon name="down" size={16} /></button>
                    {menu && (
                      <div className="absolute bottom-full left-0 z-10 mb-1 w-56 rounded-sm border border-rule bg-surface py-1 shadow-[var(--shadow-pop)]">
                        <MenuButton onClick={() => { setMenu(false); act(() => arrivedAction(ticketId, ticket.status === "scheduled")); }}>{t(ticket.status === "scheduled" ? "clinic.ticket.checkIn" : "clinic.ticket.undoCheckIn")}</MenuButton>
                        <MenuButton onClick={() => onMove(ticket)}>{t("clinic.ticket.move")}</MenuButton>
                        {reminder && <a href={reminder} target="_blank" rel="noreferrer" className={menuItem}>{t("clinic.ticket.whatsapp")}</a>}
                        <MenuButton onClick={() => { setMenu(false); setEnding("no_show"); }}>{t("clinic.ticket.noShow")}</MenuButton>
                        <MenuButton critical onClick={() => { setMenu(false); setEnding("cancelled"); }}>{t("clinic.ticket.cancel")}</MenuButton>
                      </div>
                    )}
                  </div>
                  <button type="button" className={outline} onClick={() => onEdit(ticket)}>{t("clinic.book.details")}</button>
                </>
              )}
              {open && rights.checkout && <Link href={`/clinic/checkout/${ticketId}`} className={primary}>{t("clinic.ticket.checkout")}</Link>}
              {ticket.closedAt && rights.checkout && <Link href={`/clinic/tickets/${ticketId}`} className={outline}>{t("clinic.ticket.receipt")}</Link>}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

const menuItem = "flex min-h-11 w-full items-center px-4 text-left text-sm hover:bg-surface-2 pointer-fine:min-h-9";
function MenuButton({ onClick, children, critical }: { onClick: () => void; children: React.ReactNode; critical?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`${menuItem} ${critical ? "text-critical" : ""}`}>
      {children}
    </button>
  );
}

function EndForm({ as, paid, hasClient, busy, onBack, onConfirm }: {
  as: "cancelled" | "no_show" | "reject"; paid: number; hasClient: boolean; busy: boolean;
  onBack: () => void; onConfirm: (reason: string, refund: "original" | "credit" | "keep") => void;
}) {
  const t = useTranslations();
  const [reason, setReason] = useState("");
  const [refund, setRefund] = useState<"original" | "credit" | "keep">(as === "no_show" ? "keep" : "original");
  return (
    <div className="flex flex-col gap-3 rounded-sm border border-critical p-3.5">
      <p className="font-medium">{t(`clinic.ticket.end.${as}`)}</p>
      <ReasonField value={reason} onChange={setReason} />
      {paid > 0 && as !== "reject" && (
        <fieldset className="text-sm">
          <legend className="mb-1 font-medium">{t("clinic.ticket.refundQuestion", { amount: formatMoney(paid) })}</legend>
          {(["original", ...(hasClient ? (["credit"] as const) : []), "keep"] as const).map((mode) => (
            <label key={mode} className="flex min-h-11 items-center gap-2.5">
              <input type="radio" name="refund" checked={refund === mode} onChange={() => setRefund(mode)} className="h-5 w-5 accent-[var(--accent)]" />
              {t(`clinic.ticket.refund.${mode}`)}
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className={plain} onClick={onBack}>{t("common.back")}</button>
        <button type="button" className={danger} disabled={busy || !reason.trim()} onClick={() => onConfirm(reason.trim(), refund)}>{t(`clinic.ticket.endConfirm.${as}`)}</button>
      </div>
    </div>
  );
}
