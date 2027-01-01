"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { GiftShop } from "@/lib/dal/clinic/shop";
import { formatMoney } from "@/lib/format/money";
import type { Failure } from "@/app/(clinic)/clinic/result";
import { Check, MoneyInput } from "@/app/(clinic)/_ui/fields";
import { Icon } from "@/app/(clinic)/_ui/icons";
import { Refusal } from "@/app/(clinic)/_ui/parts";
import { bar, iconButton, primary } from "../_ui/look";
import { orderGiftAction } from "../actions";
import { GiftCardFace } from "../_ui/GiftCardFace";

/** Design and amount, who it is from and for, then the order. Nothing is charged here. */
export function GiftFlow({ shop, brand, at }: {
  shop: GiftShop; brand: string;
  /** The one clinic the card is good at, when each keeps its own. */
  at: { id: string; name: string } | null;
}) {
  const t = useTranslations();
  const [step, setStep] = useState(0);
  const [design, setDesign] = useState(shop.designs[0]);
  const [amount, setAmount] = useState<number | null>(shop.amounts[0] ?? shop.min);
  const [own, setOwn] = useState(shop.amounts.length === 0);
  const [forMe, setForMe] = useState(false);
  const [from, setFrom] = useState({ name: "", phone: "", email: "" });
  const [to, setTo] = useState({ name: "", phone: "", email: "" });
  const [message, setMessage] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [sent, setSent] = useState<{ number: string; amount: number } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const top = useRef<HTMLHeadingElement>(null);
  const [turns, setTurns] = useState(0);
  const go = (next: number) => { setStep(next); setFailure(null); setTurns((n) => n + 1); };
  // Each step starts at its heading, for eyes and for screen readers; not on the way in.
  useEffect(() => { if (turns) { top.current?.focus(); window.scrollTo({ top: 0 }); } }, [turns]);
  const fits = amount != null && Number.isInteger(amount) && amount > 0 && (!own || (amount >= shop.min && amount <= shop.max));
  const ready = from.name.trim() !== "" && from.phone.trim() !== "" && (forMe || (to.name.trim() !== "" && (to.phone.trim() !== "" || to.email.trim() !== ""))) && (!shop.policy || agreed);

  if (sent) {
    return (
      <div className="pb-24">
        <h1 ref={top} tabIndex={-1} className="text-2xl font-semibold outline-none" role="status">{t("clinic.gift.ordered", { name: from.name })}</h1>
        <p className="mt-2 text-muted">{t(forMe ? "clinic.gift.orderedHint" : "clinic.gift.orderedHintOther", { name: to.name })}</p>
        <div className="my-5 max-w-80"><GiftCardFace design={design} brand={brand} amount={formatMoney(sent.amount)} to={forMe ? null : to.name} /></div>
        <div className="rounded-xl border border-rule bg-surface p-4 text-sm">
          <p className="font-semibold">{t("clinic.gift.pay", { amount: formatMoney(sent.amount) })}</p>
          <p className="mt-1 whitespace-pre-line">{shop.payWords ?? t("clinic.public.payAsk")}</p>
          <p className="tabular mt-1 text-muted">{t("clinic.public.payNumber", { number: sent.number })}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-1 flex-col">
      <div className="mb-4 flex items-center gap-1">
        {step > 0 && <button type="button" className={`${iconButton} -ml-2.5`} aria-label={t("common.back")} onClick={() => go(0)}><Icon name="left" size={26} /></button>}
        <h1 ref={top} tabIndex={-1} className="text-xl text-balance outline-none">{step === 0 ? (shop.headline ?? t("clinic.gift.title", { name: brand })) : t("clinic.gift.who")}</h1>
      </div>
      {step === 0 ? (
        <div className="flex flex-col gap-6">
          {at && <p className="text-muted">{t("clinic.gift.goodAt", { clinic: at.name })}</p>}
          <fieldset>
            <legend className="mb-2 font-semibold">{t("clinic.gift.design")}</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {shop.designs.map((d, i) => (
                <button key={d} type="button" aria-pressed={design === d} aria-label={t("clinic.gift.designNumber", { n: i + 1 })} onClick={() => setDesign(d)} className={`rounded-xl p-1 ${design === d ? "ring-2 ring-accent" : ""}`}>
                  <GiftCardFace design={d} brand={brand} />
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 font-semibold">{t("clinic.gift.amount")}</legend>
            <div className="flex flex-wrap gap-2">
              {shop.amounts.map((a) => (
                <button key={a} type="button" aria-pressed={!own && amount === a} onClick={() => { setOwn(false); setAmount(a); }} className={`tabular min-h-12 rounded-lg border px-4 font-medium ${!own && amount === a ? "border-accent bg-(--button) text-(--button-ink)" : "border-line bg-surface hover:border-accent"}`}>{formatMoney(a)}</button>
              ))}
              {shop.custom && shop.amounts.length > 0 && <button type="button" aria-pressed={own} onClick={() => setOwn(true)} className={`min-h-12 rounded-lg border px-4 font-medium ${own ? "border-accent bg-(--button) text-(--button-ink)" : "border-line bg-surface hover:border-accent"}`}>{t("clinic.gift.other")}</button>}
            </div>
            {own && (
              <div className="mt-3 max-w-xs">
                <Field label={t("clinic.gift.own")} hint={t("clinic.gift.range", { min: formatMoney(shop.min), max: formatMoney(shop.max) })}><MoneyInput label={t("clinic.gift.own")} value={amount} onChange={setAmount} /></Field>
              </div>
            )}
          </fieldset>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex items-center gap-4 rounded-xl border border-rule bg-surface p-3">
            <span className="w-28 shrink-0"><GiftCardFace design={design} brand={brand} /></span>
            <span className="tabular text-xl font-semibold">{formatMoney(amount ?? 0)}</span>
          </div>
          <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <legend className="mb-2 font-semibold">{t("clinic.gift.from")}</legend>
            <Field label={t("clinic.gift.yourName")} required><input value={from.name} maxLength={120} autoComplete="name" onChange={(e) => setFrom({ ...from, name: e.target.value })} className={inputClass} /></Field>
            <Field label={t("clinic.client.phone")} required><input type="tel" value={from.phone} maxLength={40} autoComplete="tel" onChange={(e) => setFrom({ ...from, phone: e.target.value })} className={inputClass} /></Field>
            <Field label={t("clinic.client.email")}><input type="email" value={from.email} maxLength={200} autoComplete="email" onChange={(e) => setFrom({ ...from, email: e.target.value })} className={inputClass} /></Field>
          </fieldset>
          <fieldset>
            <legend className="mb-2 font-semibold">{t("clinic.gift.for")}</legend>
            <div className="grid grid-cols-2 gap-2">
              {[false, true].map((me) => <button key={String(me)} type="button" aria-pressed={forMe === me} onClick={() => setForMe(me)} className={`min-h-12 rounded-lg border px-3 font-medium ${forMe === me ? "border-accent bg-accent-soft" : "border-line bg-surface"}`}>{t(me ? "clinic.gift.forMe" : "clinic.gift.forOther")}</button>)}
            </div>
            {!forMe && (
              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label={t("clinic.gift.theirName")} required><input value={to.name} maxLength={120} onChange={(e) => setTo({ ...to, name: e.target.value })} className={inputClass} /></Field>
                <Field label={t("clinic.gift.theirPhone")} hint={t("clinic.gift.theirHint")}><input type="tel" value={to.phone} maxLength={40} onChange={(e) => setTo({ ...to, phone: e.target.value })} className={inputClass} /></Field>
                <Field label={t("clinic.gift.theirEmail")}><input type="email" value={to.email} maxLength={200} onChange={(e) => setTo({ ...to, email: e.target.value })} className={inputClass} /></Field>
                <div className="sm:col-span-2"><Field label={t("clinic.gift.message")}><textarea rows={3} value={message} maxLength={500} onChange={(e) => setMessage(e.target.value)} className={inputClass} /></Field></div>
              </div>
            )}
          </fieldset>
          {shop.expiryDays > 0 && <p className="text-sm text-muted">{t("clinic.gift.expires", { n: shop.expiryDays })}</p>}
          {shop.policy && (
            <div className="rounded-xl border border-rule bg-surface p-4">
              <p className="mb-2 max-h-40 overflow-y-auto text-sm whitespace-pre-wrap text-muted">{shop.policy}</p>
              <Check checked={agreed} onChange={setAgreed}>{t("clinic.public.agree")}</Check>
            </div>
          )}
          <Refusal failure={failure} />
        </div>
      )}
      <div className={bar}>
        <button
          type="button" className={`${primary} min-h-12 w-full`} disabled={busy || !(step === 0 ? fits : ready)}
          onClick={() => step === 0 ? go(1) : start(async () => {
            const result = await orderGiftAction({
              clinic: at?.id,
              amount: amount ?? 0, design, agreed, senderName: from.name, senderPhone: from.phone, senderEmail: from.email || null, message: forMe ? null : message || null,
              recipientName: forMe ? null : to.name, recipientEmail: forMe ? null : to.email || null, recipientPhone: forMe ? null : to.phone || null,
            });
            if (result.ok) { setSent(result.data); setTurns((n) => n + 1); } else setFailure(result);
          })}
        >
          {step === 0 ? t("clinic.public.next") : t("clinic.gift.order", { amount: formatMoney(amount ?? 0) })}
        </button>
      </div>
    </div>
  );
}
