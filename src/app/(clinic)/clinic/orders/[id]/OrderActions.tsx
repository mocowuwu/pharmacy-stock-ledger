"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { orderDetail } from "@/lib/dal/clinic/orders";
import { cancelOrderAction, emailOrderAction, orderPaidAction, receiveOrderAction } from "../../actions";
import type { Failure } from "../../result";
import { Check, CountInput, MoneyInput, ReasonField } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Dialog, Refusal } from "../../../_ui/parts";
import { danger, neutral, plain, primary } from "../../../_ui/styles";

type Order = Awaited<ReturnType<typeof orderDetail>>;

export function OrderActions({ order, today }: { order: Order; today: string }) {
  const t = useTranslations();
  const [open, setOpen] = useState<"receive" | "cancel" | "email" | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [sent, setSent] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, start] = useTransition();
  const live = !order.closedAt && !order.cancelledAt;
  const untouched = order.lines.every((l) => l.qtyReceived === 0);
  const act = (run: () => Promise<{ ok: true } | Failure>, done: () => void = () => setOpen(null)) =>
    start(async () => { const r = await run(); setFailure(r.ok ? null : r); if (r.ok) done(); });
  const show = (next: typeof open) => { setFailure(null); setOpen(next); };
  return (
    <>
      <details className="relative">
        <summary className={`${plain} cursor-pointer list-none`}>{t("clinic.ticket.moreActions")} <Icon name="down" size={16} /></summary>
        <div className="absolute right-0 z-20 mt-1 flex w-60 flex-col items-stretch rounded border border-rule bg-surface p-1.5 shadow-[var(--shadow-pop)] *:justify-start">
          <button type="button" className={plain} onClick={() => window.print()}>{t("clinic.book.print")}</button>
          <Link className={plain} href={`/clinic/orders/labels?items=${order.lines.map((l) => `${l.itemId}:${Math.min(200, l.qtyReceived || l.qtyOrdered)}`).join(",")}`}>{t("clinic.label.title")}</Link>
          {!order.cancelledAt && order.supplier?.email && <button type="button" className={plain} onClick={() => show("email")}>{t("clinic.order.email")}</button>}
          {!order.cancelledAt && <button type="button" className={plain} disabled={busy} onClick={() => act(() => orderPaidAction(order.id, !order.paid))}>{t(order.paid ? "clinic.order.markUnpaid" : "clinic.order.markPaid")}</button>}
          {live && untouched && <Link className={plain} href={`/clinic/orders/${order.id}/edit`}>{t("common.edit")}</Link>}
          {live && untouched && <button type="button" className={`${plain} text-critical`} onClick={() => show("cancel")}>{t("clinic.order.cancel")}</button>}
        </div>
      </details>
      {live && order.mayReceive && <button type="button" className={primary} onClick={() => show("receive")}>{t("clinic.order.receive")}</button>}
      {open === "receive" && <Receive order={order} today={today} onClose={() => setOpen(null)} />}
      {open === "cancel" && (
        <Dialog title={t("clinic.order.cancel")} onClose={() => setOpen(null)} footer={<><button type="button" className={neutral} onClick={() => setOpen(null)}>{t("common.back")}</button><button type="button" className={danger} disabled={busy || !reason.trim()} onClick={() => act(() => cancelOrderAction({ orderId: order.id, reason }))}>{t("clinic.order.cancel")}</button></>}>
          <ReasonField value={reason} onChange={setReason} /><Refusal failure={failure} />
        </Dialog>
      )}
      {open === "email" && (
        <Dialog title={t("clinic.order.email")} onClose={() => { setOpen(null); setSent(false); }} footer={sent ? undefined : <button type="button" className={primary} disabled={busy || !order.canMail} onClick={() => act(() => emailOrderAction(order.id), () => setSent(true))}>{t("clinic.order.emailSend")}</button>}>
          <p>{sent ? t("clinic.order.emailSent", { email: order.supplier!.email! }) : order.canMail ? t("clinic.order.emailHint", { email: order.supplier!.email! }) : t("clinic.errors.mail_off")}</p>
          <Refusal failure={failure} />
        </Dialog>
      )}
    </>
  );
}

type Arrived = { lineId: string; on: boolean; qty: number; lotNumber: string; expiryDate: string; unitCost: number };

/** Lot and expiry for each line, because that is what the shelf is kept by. */
function Receive({ order, today, onClose }: { order: Order; today: string; onClose: () => void }) {
  const t = useTranslations();
  const [rows, setRows] = useState<Arrived[]>(() => order.lines.filter((l) => l.qtyReceived < l.qtyOrdered).map((l) => ({ lineId: l.id, on: true, qty: l.qtyOrdered - l.qtyReceived, lotNumber: "", expiryDate: "", unitCost: l.unitCost })));
  const [shipping, setShipping] = useState(order.shipping);
  const [close, setClose] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const set = (id: string, change: Partial<Arrived>) => setRows(rows.map((r) => (r.lineId === id ? { ...r, ...change } : r)));
  const save = () =>
    start(async () => {
      const arrivals = rows.filter((r) => r.on).map(({ lineId, qty, lotNumber, expiryDate, unitCost }) => ({ lineId, qty, lotNumber: lotNumber || null, expiryDate, unitCost }));
      const result = await receiveOrderAction({ orderId: order.id, arrivals, shipping, close });
      if (result.ok) onClose();
      else setFailure(result);
    });
  return (
    <Dialog wide title={t("clinic.order.receive")} onClose={onClose} headerAction={<button type="button" className={primary} disabled={busy} onClick={save}>{t("clinic.order.receiveSave")}</button>}>
      <div className="flex flex-col gap-3 px-4 py-4 sm:px-5">
        <p className="text-sm text-muted">{t("clinic.order.receiveHint")}</p>
        {rows.map((r) => {
          const line = order.lines.find((l) => l.id === r.lineId)!;
          return (
            <div key={r.lineId} className="rounded border border-line px-4 pb-4">
              <Check checked={r.on} onChange={(on) => set(r.lineId, { on })}>{line.name}</Check>
              {r.on && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Field label={`${t("common.quantity")} (${line.unit})`} required><CountInput value={r.qty} min={1} max={99999} label={`${t("common.quantity")}: ${line.name}`} onChange={(qty) => set(r.lineId, { qty })} /></Field>
                  <Field label={t("clinic.order.expiry")} required><input type="date" min={today} value={r.expiryDate} onChange={(e) => set(r.lineId, { expiryDate: e.target.value })} className={inputClass} /></Field>
                  <Field label={t("clinic.order.lot")}><input value={r.lotNumber} maxLength={60} onChange={(e) => set(r.lineId, { lotNumber: e.target.value })} className={inputClass} /></Field>
                  <Field label={t("clinic.order.unitCost")}><MoneyInput value={r.unitCost || null} label={`${t("clinic.order.unitCost")}: ${line.name}`} onChange={(v) => set(r.lineId, { unitCost: v ?? 0 })} /></Field>
                </div>
              )}
            </div>
          );
        })}
        <Field label={t("clinic.order.shipping")}><MoneyInput value={shipping || null} label={t("clinic.order.shipping")} onChange={(v) => setShipping(v ?? 0)} /></Field>
        <Check checked={close} onChange={setClose}>{t("clinic.order.closeAnyway")}</Check>
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
