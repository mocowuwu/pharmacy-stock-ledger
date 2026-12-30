"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { formatMoney } from "@/lib/format/money";
import { editGiftCardAction, giftCardDisableAction, giftCardRegisterAction } from "../../actions";
import type { Failure } from "../../result";
import { Check, MoneyInput } from "../../../_ui/fields";
import { Panel, Refusal, SaveBar } from "../../../_ui/parts";
import { danger, outline, primary } from "../../../_ui/styles";

type Card = { id: string; balance: number; expiresOn: string | null; comment: string | null; off: boolean; state: string };

/** The balance is only ever moved by an entry with a reason: the history below is what adds up to it. */
export function GiftCardForm({ card, mayEdit, amounts, children }: { card: Card | null; mayEdit: boolean; amounts: number[]; children?: ReactNode }) {
  const t = useTranslations();
  const router = useRouter();
  const [form, setForm] = useState({ code: "", balance: card?.balance ?? (null as number | null), expiresOn: card?.expiresOn ?? "", comment: card?.comment ?? "", reason: "" });
  const [forever, setForever] = useState(card != null && !card.expiresOn);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const changed = card != null && form.balance !== card.balance;
  const run = (work: () => Promise<{ ok: true } | Failure>) => start(async () => { const r = await work(); if (r.ok) router.push("/clinic/gift-cards"); else setFailure(r); });
  const expiresOn = forever ? null : form.expiresOn || null;
  const ready = form.balance != null && (card ? !changed || form.reason.trim() : form.balance > 0 && form.code.trim() && form.comment.trim());
  return (
    <>
      <Panel title={t("clinic.giftCard.general")}>
        <div className="grid grid-cols-1 gap-x-6 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-[1fr_1.3fr_1.3fr]">
          {card
            ? <div className="text-sm"><p className="text-xs text-muted">{t("common.status")}</p><p className="mt-2">{t(`clinic.giftCard.state.${card.state}`)}</p></div>
            : <Field label={t("clinic.giftCard.code")} required><input value={form.code} maxLength={40} autoComplete="off" onChange={(e) => setForm({ ...form, code: e.target.value })} className={inputClass} /></Field>}
          <div>
            <Field label={t("clinic.giftCard.balance")} required={!card}><MoneyInput value={form.balance} label={t("clinic.giftCard.balance")} disabled={!mayEdit} onChange={(balance) => setForm({ ...form, balance })} /></Field>
            {mayEdit && (
              <p className="mt-2 flex flex-wrap gap-1.5">
                {amounts.map((a) => <button key={a} type="button" onClick={() => setForm({ ...form, balance: a })} className="tabular min-h-9 rounded-full bg-fill px-3 text-xs hover:brightness-95 pointer-fine:min-h-6">{formatMoney(a)}</button>)}
              </p>
            )}
          </div>
          <div>
            <Field label={t("clinic.giftCard.expiration")}><input type="date" value={forever ? "" : form.expiresOn} disabled={!mayEdit || forever} onChange={(e) => setForm({ ...form, expiresOn: e.target.value })} className={inputClass} /></Field>
            <Check checked={forever} disabled={!mayEdit} onChange={setForever}>{t("clinic.giftCard.noExpiry")}</Check>
          </div>
          {changed && <div className="sm:col-span-3"><Field label={t("clinic.giftCard.whyChanged")} required><input value={form.reason} maxLength={300} onChange={(e) => setForm({ ...form, reason: e.target.value })} className={inputClass} /></Field></div>}
          <div className="sm:col-span-3">
            <Field label={t("clinic.giftCard.comment")} required={!card} hint={card ? undefined : t("clinic.giftCard.registerHint")}><textarea rows={3} value={form.comment} maxLength={300} disabled={!mayEdit} onChange={(e) => setForm({ ...form, comment: e.target.value })} className={inputClass} /></Field>
          </div>
        </div>
      </Panel>
      {children}
      <Refusal failure={failure} />
      {mayEdit && (
        <SaveBar>
          {card && <button type="button" className={card.off ? outline : danger} disabled={busy} onClick={() => run(() => giftCardDisableAction(card.id, !card.off))}>{t(card.off ? "clinic.giftCard.enable" : "clinic.giftCard.disable")}</button>}
          <button
            type="button" className={primary} disabled={busy || !ready}
            onClick={() => run(() => card
              ? editGiftCardAction({ id: card.id, balance: form.balance ?? 0, expiresOn, comment: form.comment, reason: form.reason })
              : giftCardRegisterAction({ code: form.code, amount: form.balance ?? 0, expiresOn, comment: form.comment }))}
          >
            {t("common.save")}
          </button>
        </SaveBar>
      )}
    </>
  );
}
