"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/components/ui";
import { giftCardDisableAction, giftCardRegisterAction } from "../actions";
import type { Failure } from "../result";
import { MoneyInput } from "../../_ui/fields";
import { Dialog, outline, pill, plain, Refusal } from "../../_ui/parts";

/** Cards sold before this system, brought in with what is left on them. */
export function RegisterCard() {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ code: "", expiresOn: "", comment: "" });
  const [amount, setAmount] = useState<number | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = () =>
    start(async () => {
      const result = await giftCardRegisterAction({ ...form, amount: amount ?? 0 });
      if (!result.ok) return setFailure(result);
      setOpen(false); setForm({ code: "", expiresOn: "", comment: "" }); setAmount(null); setFailure(null);
    });
  return (
    <>
      <button type="button" className={outline} onClick={() => setOpen(true)}>{t("clinic.giftCard.register")}</button>
      {open && (
        <Dialog title={t("clinic.giftCard.register")} onClose={() => setOpen(false)} footer={<button type="button" className={pill} disabled={busy || !amount || !form.code.trim() || !form.comment.trim()} onClick={save}>{t("common.save")}</button>}>
          <div className="flex flex-col gap-4">
            <p className="text-sm text-muted">{t("clinic.giftCard.registerHint")}</p>
            <Field label={t("clinic.giftCard.code")} required><input value={form.code} maxLength={40} onChange={(e) => setForm({ ...form, code: e.target.value })} className={`font-mono ${inputClass}`} /></Field>
            <Field label={t("clinic.giftCard.left")} required><MoneyInput value={amount} label={t("clinic.giftCard.left")} onChange={setAmount} /></Field>
            <Field label={t("clinic.giftCard.expires")}><input type="date" value={form.expiresOn} onChange={(e) => setForm({ ...form, expiresOn: e.target.value })} className={inputClass} /></Field>
            <Field label={t("common.reason")} required><input value={form.comment} maxLength={300} onChange={(e) => setForm({ ...form, comment: e.target.value })} className={inputClass} /></Field>
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </>
  );
}

export function CardSwitch({ id, disabled }: { id: string; disabled: boolean }) {
  const t = useTranslations();
  const [busy, start] = useTransition();
  return <button type="button" className={plain} disabled={busy} onClick={() => start(async () => void (await giftCardDisableAction(id, !disabled)))}>{t(disabled ? "clinic.giftCard.enable" : "clinic.giftCard.disable")}</button>;
}
