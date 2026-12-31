"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../clinic/result";
import { disposeAction } from "../clinic/stock-actions";
import { CountInput } from "./fields";
import { Alert, Field, inputClass } from "./form";
import { Dialog, Refusal } from "./parts";
import { danger, neutral } from "./styles";

export type Batch = { id: string; name: string; lot: string; expiry: string; qty: number; unit: string; expired: boolean };

/** Takes stock off the shelf for good: expired, broken or recalled. Not a correction, which is what a count is for. */
export function WriteOff({ batch, witnesses, onClose, onDone }: { batch: Batch; witnesses: Array<{ id: string; fullName: string }>; onClose: () => void; onDone: (said: string) => void }) {
  const t = useTranslations();
  const [qty, setQty] = useState(batch.qty);
  const [form, setForm] = useState({ reason: batch.expired ? t("dispose.expired") : "", method: "", witnessedBy: "", notes: "" });
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const text = (key: "reason" | "method" | "notes", hint?: string) => (
    <input value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} maxLength={300} placeholder={hint} className={inputClass} />
  );
  const save = () => start(async () => {
    const r = await disposeAction({ batchId: batch.id, qty, reason: form.reason.trim(), method: form.method.trim() || null, witnessedBy: form.witnessedBy || null, notes: form.notes.trim() || null });
    if (!r.ok) return setFailure(r);
    onDone(t("dispose.saved", { number: r.data, count: qty, unit: batch.unit, item: batch.name }));
  });
  return (
    <Dialog
      title={t("dispose.disposeThis")} onClose={onClose}
      footer={<><button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button><button type="button" className={danger} disabled={busy || qty < 1 || !form.reason.trim()} onClick={save}>{t("dispose.submit")}</button></>}
    >
      <div className="flex flex-col gap-4">
        <div className="text-sm">
          <p className="font-medium">{batch.name}</p>
          <p className="tabular text-muted">{batch.lot} · {batch.expiry} · {batch.qty} {batch.unit}</p>
        </div>
        <Field label={t("dispose.qty")} required hint={t("dispose.qtyAll", { count: `${batch.qty} ${batch.unit}` })}><CountInput value={qty} onChange={setQty} min={0} max={batch.qty} label={t("dispose.qty")} /></Field>
        <Field label={t("dispose.reason")} required>{text("reason", t("dispose.reasonPlaceholder"))}</Field>
        <Field label={t("dispose.method")}>{text("method", t("dispose.methodPlaceholder"))}</Field>
        <Field label={t("dispose.witness")}>
          <select value={form.witnessedBy} onChange={(e) => setForm({ ...form, witnessedBy: e.target.value })} className={inputClass}>
            <option value="">{t("dispose.noWitness")}</option>
            {witnesses.map((w) => <option key={w.id} value={w.id}>{w.fullName}</option>)}
          </select>
        </Field>
        <Field label={t("dispose.notes")}>{text("notes")}</Field>
        <Alert tone="warning"><span className="font-medium">{t("dispose.confirmTitle")}.</span> {t("dispose.confirmBody")}</Alert>
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
