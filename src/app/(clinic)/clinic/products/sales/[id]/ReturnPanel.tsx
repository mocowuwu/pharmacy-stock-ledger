"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { PAYMENT_METHODS } from "@/lib/catalogue/enums";
import { formatMoney } from "@/lib/format/money";
import type { Failure } from "../../../result";
import { returnSaleAction } from "../../../stock-actions";
import { CountInput } from "../../../../_ui/fields";
import { Alert, Field, inputClass } from "../../../../_ui/form";
import { Panel, Refusal } from "../../../../_ui/parts";
import { outline, primary } from "../../../../_ui/styles";

type Method = (typeof PAYMENT_METHODS)[number];
type Line = { id: string; name: string; batch: string; unit: string; unitPrice: number; returnable: number };

/**
 * Taking medicine back. What is shown here is worked out again from the sale
 * when it is saved, and where the units go is not a choice: the rules decide.
 */
export function ReturnPanel({ saleId, lines, ratio, restock, paidBy }: { saleId: string; lines: Line[]; ratio: number; restock: boolean; paidBy: Method }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [form, setForm] = useState({ refundMethod: paidBy, reason: "", notes: "" });
  const [failure, setFailure] = useState<Failure | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const refund = (l: Line) => Math.round((qty[l.id] ?? 0) * l.unitPrice * ratio);
  const chosen = lines.filter((l) => (qty[l.id] ?? 0) > 0);
  const save = () => start(async () => {
    const r = await returnSaleAction({ saleId, lines: chosen.map((l) => ({ saleLineId: l.id, qty: qty[l.id] })), refundMethod: form.refundMethod, reason: form.reason.trim(), notes: form.notes.trim() || null });
    if (!r.ok) return setFailure(r);
    setFailure(null); setQty({}); setOpen(false); setForm({ refundMethod: paidBy, reason: "", notes: "" });
    setDone(t("returns.saved", { number: r.data.number, refund: formatMoney(r.data.refund) }));
  });
  return (
    <>
      {done && <div role="status"><Alert tone="notice">{done}</Alert></div>}
      <Panel title={t("returns.title")} actions={!open && <button type="button" className={outline} onClick={() => { setDone(null); setOpen(true); }}>{t("returns.start")}</button>}>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-5 text-sm">
          <p className="text-muted">{t(restock ? "returns.restockNotice" : "returns.quarantineNotice")}</p>
          {open && (
            <>
              <ul className="divide-y divide-rule border-y border-rule">
                {lines.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
                    <span className="min-w-0 flex-1 basis-48">{l.name}<span className="tabular block text-xs text-muted">{l.batch}</span></span>
                    <span className="flex items-center gap-2">
                      <CountInput value={qty[l.id] ?? 0} max={l.returnable} label={`${t("returns.returning")}: ${l.name}`} className="w-20" onChange={(n) => setQty({ ...qty, [l.id]: n })} />
                      <span className="tabular text-muted">/ {l.returnable} {l.unit}</span>
                    </span>
                    <span className="tabular w-28 text-right">{formatMoney(refund(l))}</span>
                  </li>
                ))}
              </ul>
              <p className="flex justify-between gap-3 text-base font-semibold"><span>{t("returns.refundTotal")}</span><span className="tabular">{formatMoney(chosen.reduce((sum, l) => sum + refund(l), 0))}</span></p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("returns.refundMethod")} required><select value={form.refundMethod} onChange={(e) => setForm({ ...form, refundMethod: e.target.value as Method })} className={inputClass}>{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{t(`paymentMethod.${m}`)}</option>)}</select></Field>
                <Field label={t("returns.reason")} required><input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} maxLength={300} placeholder={t("returns.reasonPlaceholder")} className={inputClass} /></Field>
              </div>
              <Field label={t("returns.notes")}><input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} maxLength={500} className={inputClass} /></Field>
              <Refusal failure={failure} />
              <button type="button" className={`${primary} self-start`} disabled={busy || chosen.length === 0 || !form.reason.trim()} onClick={save}>{t("returns.submit")}</button>
            </>
          )}
        </div>
      </Panel>
    </>
  );
}
