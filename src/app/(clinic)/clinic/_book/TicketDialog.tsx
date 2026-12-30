"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatClock } from "@/lib/attendance/schedule";
import { CONFIRMATIONS, type Confirmation } from "@/lib/clinic/enums";
import { whatsappLink } from "@/lib/clinic/phone";
import { formatDateTime } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import { inputClass } from "@/components/ui";
import { arrivedAction, cancelAction, confirmAction, decideAction, loadTicket } from "../actions";
import type { Failure } from "../result";
import { ReasonField } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Avatar, danger, Dialog, outline, pill, plain, Refusal, StatusTag } from "../../_ui/parts";
import { longDay } from "../../_ui/time";
import type { BookRights, TicketDetail } from "./shared";

/** One appointment: who, what, and everything that can happen to it next. */
export function TicketDialog({ ticketId, rights, brand, onClose, onEdit, onMove, onChanged }: {
  ticketId: string;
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
      <Dialog title={t("clinic.ticket.title")} onClose={onClose}>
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

  return (
    <Dialog
      title={`${t("clinic.ticket.title")} ${ticket.number}`} onClose={onClose} wide
      footer={
        ending ? undefined : (
          <>
            {requested && rights.requests && (
              <>
                <button type="button" className={danger} disabled={busy} onClick={() => setEnding("reject")}>{t("clinic.request.reject")}</button>
                <button type="button" className={pill} disabled={busy} onClick={() => act(() => decideAction({ ticketId, approve: true }))}>{t("clinic.request.approve")}</button>
              </>
            )}
            {open && rights.book && (
              <>
                <details className="relative mr-auto">
                  <summary className={`${plain} cursor-pointer list-none`}>{t("clinic.ticket.moreActions")} <Icon name="down" size={16} /></summary>
                  <div className="absolute bottom-full left-0 z-10 mb-1 w-60 rounded-lg border border-rule bg-surface p-1.5 shadow-[var(--shadow-pop)]">
                    {ticket.status === "checked_in" && (
                      <MenuButton onClick={() => act(() => arrivedAction(ticketId, false))}>{t("clinic.ticket.undoCheckIn")}</MenuButton>
                    )}
                    <MenuButton onClick={() => onMove(ticket)}>{t("clinic.ticket.move")}</MenuButton>
                    <MenuButton onClick={() => setEnding("no_show")}>{t("clinic.ticket.noShow")}</MenuButton>
                    <MenuButton critical onClick={() => setEnding("cancelled")}>{t("clinic.ticket.cancel")}</MenuButton>
                  </div>
                </details>
                <button type="button" className={outline} onClick={() => onEdit(ticket)}>{t("common.edit")}</button>
                {ticket.status === "scheduled" && (
                  <button type="button" className={rights.checkout ? outline : pill} disabled={busy} onClick={() => act(() => arrivedAction(ticketId, true))}>{t("clinic.ticket.checkIn")}</button>
                )}
              </>
            )}
            {open && rights.checkout && <Link href={`/clinic/checkout/${ticketId}`} className={pill}>{t("clinic.ticket.checkout")}</Link>}
            {ticket.closedAt && rights.checkout && <Link href={`/clinic/tickets/${ticketId}`} className={outline}>{t("clinic.ticket.receipt")}</Link>}
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <Avatar name={ticket.client?.name ?? "?"} size="lg" />
          <div className="min-w-0 flex-1">
            <p className="text-lg leading-tight font-semibold">{ticket.client?.name ?? t("clinic.book.walkIn")}</p>
            <p className="tabular text-sm text-muted">{[ticket.client?.phone, ticket.client?.email].filter(Boolean).join(" · ") || t("clinic.client.noContact")}</p>
            {ticket.client && (
              <p className="mt-1 flex flex-wrap items-center gap-x-4 text-sm">
                {rights.addClient && <Link className="font-medium text-accent hover:underline" href={`/clinic/clients/${ticket.client.id}`}>{t("clinic.client.viewProfile")}</Link>}
                {ticket.client.balance !== 0 && (
                  <span className={ticket.client.balance < 0 ? "font-medium text-critical" : "text-muted"}>
                    {t(ticket.client.balance < 0 ? "clinic.client.owes" : "clinic.client.credit", { amount: formatMoney(Math.abs(ticket.client.balance)) })}
                  </span>
                )}
              </p>
            )}
          </div>
          <StatusTag status={ticket.status} />
        </div>

        {ticket.client?.notes.filter((n) => n.popup).map((n) => (
          <p key={n.id} className="flex gap-2 rounded-md border border-warning/40 bg-warning-soft px-3 py-2 text-sm whitespace-pre-wrap text-warning-ink">
            <Icon name="note" size={18} /> {n.body}
          </p>
        ))}
        <Refusal failure={failure} />
        {ending && (
          <EndForm
            as={ending} paid={ticket.totals.paid} hasClient={ticket.client != null} busy={busy} onBack={() => setEnding(null)}
            onConfirm={(reason, refund) =>
              ending === "reject"
                ? act(() => decideAction({ ticketId, approve: false, reason }), "close")
                : act(() => cancelAction({ ticketId, as: ending, reason, refund }), "close")
            }
          />
        )}

        <div>
          <p className="font-medium">
            {when}
            {ticket.recurring && <span className="ml-2 inline-flex items-center gap-1 text-sm font-normal text-muted"><Icon name="repeat" size={14} />{t("clinic.ticket.recurring")}</span>}
          </p>
          <p className="text-sm text-muted">
            {[ticket.appointmentType, ticket.source === "online" ? t("clinic.ticket.online") : null].filter(Boolean).join(" · ")}
          </p>
          <ul className="mt-2 divide-y divide-rule rounded-md border border-rule">
            {ticket.lines.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-medium">{l.name}</span>
                  <span className="tabular block text-muted">
                    {[l.start != null ? `${formatClock(l.start)}–${formatClock(l.start + (l.minutes ?? 0))}` : null, l.employee, l.resource, l.qty > 1 ? `× ${l.qty}` : null].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="tabular shrink-0">{l.redeemsItemId ? t("clinic.ticket.prepaid") : formatMoney(l.qty * l.unitPrice - l.discount)}</span>
              </li>
            ))}
          </ul>
          <p className="tabular mt-1.5 flex justify-between px-3 text-sm">
            <span className="text-muted">
              {ticket.totals.paid > 0
                ? t("clinic.ticket.paidSoFar", { amount: formatMoney(ticket.totals.paid) })
                : ticket.depositRequired > 0 && open ? t("clinic.ticket.depositDue", { amount: formatMoney(ticket.depositRequired) }) : ""}
            </span>
            <span className="font-semibold">{formatMoney(ticket.totals.total)}</span>
          </p>
        </div>

        {ticket.notes && <p className="rounded-md bg-surface-2 px-3 py-2 text-sm whitespace-pre-wrap">{ticket.notes}</p>}
        {ticket.endReason && <p className="text-sm text-muted">{t("common.reason")}: {ticket.endReason}</p>}

        {ticket.forms.length > 0 && ticket.client && (
          <ul className="flex flex-col gap-1.5">
            {ticket.forms.map((f) => (
              <li key={f.formId} className="flex items-center justify-between gap-2 rounded-md border border-rule px-3 text-sm">
                <span className="flex items-center gap-2 py-2.5">
                  <Icon name="forms" size={18} className={f.done ? "text-muted" : "text-critical"} />
                  {f.name}<span className="text-muted">{t(f.done ? "clinic.form.done" : "clinic.form.missing")}</span>
                </span>
                {!f.done && open && <Link className={plain} href={`/clinic/forms/${f.formId}/fill?client=${ticket.client!.id}&ticket=${ticketId}`}>{t("clinic.form.fill")}</Link>}
              </li>
            ))}
          </ul>
        )}

        {ticket.status === "scheduled" && rights.book && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-2 whitespace-nowrap">
              {t("clinic.ticket.confirmed")}
              <select
                value={ticket.confirmation} disabled={busy} className={`${inputClass} w-auto`}
                onChange={(e) => act(() => confirmAction(ticketId, e.target.value as Confirmation))}
              >
                {CONFIRMATIONS.map((c) => <option key={c} value={c}>{t(`clinic.confirmation.${c}`)}</option>)}
              </select>
            </label>
            {reminder && (
              <a href={reminder} target="_blank" rel="noreferrer" className={plain}><Icon name="chat" size={18} /> {t("clinic.ticket.whatsapp")}</a>
            )}
          </div>
        )}

        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer content-center font-medium text-accent">{t("clinic.ticket.history")}</summary>
          <TicketHistory log={ticket.log} />
        </details>
      </div>
    </Dialog>
  );
}

export function TicketHistory({ log }: { log: TicketDetail["log"] }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  return (
    <ol className="flex flex-col gap-1.5 text-sm">
      {log.map((entry) => (
        <li key={entry.id} className="flex flex-wrap justify-between gap-x-4 border-b border-rule pb-1.5 last:border-0">
          <span>{t(`clinic.log.${entry.action}`)}</span>
          <span className="tabular text-muted">{entry.by ?? t("clinic.ticket.byClient")} · {formatDateTime(entry.at, locale)}</span>
        </li>
      ))}
    </ol>
  );
}

function MenuButton({ onClick, children, critical }: { onClick: () => void; children: React.ReactNode; critical?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`flex min-h-11 w-full items-center rounded-md px-3 text-left text-sm hover:bg-surface-2 ${critical ? "text-critical" : ""}`}>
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
    <div className="flex flex-col gap-3 rounded-md border border-critical/40 bg-critical-soft/40 p-3.5">
      <p className="font-semibold">{t(`clinic.ticket.end.${as}`)}</p>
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
