"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { PaymentInput, TipInput } from "@/lib/clinic/checkout";
import type { Tender } from "@/lib/clinic/enums";
import type { ClinicOptions } from "@/lib/clinic/options";
import { formatMoney } from "@/lib/format/money";
import { closeAction, depositAction, giftCardLookupAction } from "../../actions";
import type { Failure } from "../../result";
import { Check, MoneyInput } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Dialog, Panel, Refusal } from "../../../_ui/parts";
import { iconButton, neutral, outline, primary, plain } from "../../../_ui/styles";
import { tenderLabel } from "../../../_ui/tender";
import { CheckoutBody } from "./Frame";
import { Sum } from "./Summary";

/** Step 2: how it is paid, who gets a tip, and closing. For one ticket or several. */
export function Payment({ ticketIds, clinicId, payerClientId, bill, total, paid, people, employees, options, tipOffer, servicesTotal, balance, hasClient, onBack, onPaid }: {
  ticketIds: string[];
  /** Where the ticket is: a gift card is looked up on that clinic's list. */
  clinicId: string;
  payerClientId: string | null;
  /** The order summary above the totals. */
  bill: ReactNode;
  total: number;
  paid: number;
  /** Who worked on it, first in the tip list. */
  people: string[];
  employees: Array<{ id: string; name: string }>;
  options: ClinicOptions["payments"];
  tipOffer: Pick<ClinicOptions["tickets"], "tipPercents" | "tipBase">;
  /** The services on it, for a tip worked out on those alone. */
  servicesTotal: number;
  balance: number | null;
  hasClient: boolean;
  onBack: () => void;
  /** A deposit was kept: the ticket now has this much more on it. */
  onPaid?: (amount: number) => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const types: Array<{ tender: Tender; name: string | null }> = [
    ...options.types,
    { tender: "gift_card", name: null },
    ...((balance ?? 0) > 0 ? [{ tender: "client_credit" as const, name: null }] : []),
    ...(hasClient ? [{ tender: "pay_later" as const, name: null }] : []),
  ];
  const start0 = options.blankFirst ? -1 : 0;
  const [payments, setPayments] = useState<PaymentInput[]>([]);
  const [tips, setTips] = useState<TipInput[]>([]);
  const [change, setChange] = useState(0);
  const [amount, setAmount] = useState<number | null>(null);
  const [type, setType] = useState(start0);
  const [comment, setComment] = useState("");
  const [code, setCode] = useState("");
  const [card, setCard] = useState<{ code: string; balance: number } | null>(null);
  const [toTip, setToTip] = useState(false);
  const [tipping, setTipping] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();

  const order = [...new Set([...people, ...employees.map((e) => e.id)])];
  const [tipFor, setTipFor] = useState(order[0] ?? "");
  const [tipAmount, setTipAmount] = useState<number | null>(null);
  const [tipKind, setTipKind] = useState<TipInput["kind"]>("withheld");
  const tipOn = tipOffer.tipBase === "services" ? servicesTotal : total;
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? "–";

  const tender = types[type]?.tender ?? null;
  const held = tips.filter((x) => x.kind === "withheld").reduce((s, x) => s + x.amount, 0);
  const due = total + held - paid;
  const offered = payments.reduce((s, p) => s + p.amount, 0);
  const owed = Math.max(0, due - offered);
  const entered = amount ?? owed;
  const over = Math.max(0, entered - owed);
  // Only cash gives change; anything else over the bill is a mistyped amount.
  const mayAdd = tender != null && entered > 0 && owed > 0 && (over === 0 || tender === "tunai" || toTip) && (tender !== "gift_card" || code.trim() !== "");

  const addPayment = () => {
    setFailure(null);
    const tipIt = toTip && over > 0 && tipFor !== "";
    if (tipIt) setTips([...tips, { employeeId: tipFor, amount: over, kind: "withheld" }]);
    else if (over > 0) setChange(change + over);
    setPayments([...payments, {
      tender: tender!, tenderName: types[type].name, amount: tipIt ? entered : entered - over,
      giftCardCode: tender === "gift_card" ? code.trim() : null, comment: comment.trim() || null,
    }]);
    setAmount(null); setComment(""); setCode(""); setCard(null); setToTip(false); setType(start0);
  };
  const close = (allowShortConsumables: boolean) =>
    start(async () => {
      const result = await closeAction({ ticketIds, payerClientId, payments, tips, allowShortConsumables });
      if (result.ok) router.push(`/clinic/tickets/${ticketIds[0]}?closed=1${change > 0 ? `&change=${change}` : ""}`);
      else setFailure(result);
    });
  const keepAsDeposit = () =>
    start(async () => {
      // One at a time, and each that lands leaves the list: a refusal halfway
      // must not take the first one twice.
      let left = payments;
      for (const payment of payments) {
        const result = await depositAction({ ticketId: ticketIds[0], payment });
        if (!result.ok) return setFailure(result);
        left = left.slice(1);
        setPayments(left);
        onPaid?.(payment.amount);
      }
      router.push("/clinic/checkout");
    });

  return (
    <CheckoutBody
      side={
        <>
          <dl className="flex flex-col gap-2.5 text-sm">
            {bill}
            <Sum label={t("clinic.checkout.tips")} value={held} />
            <Sum label={t("common.total")} value={total + held} strong />
            <div className="border-t border-line" />
            {paid > 0 && <Sum label={t("clinic.checkout.deposit")} value={paid} />}
            <Sum label={t("clinic.checkout.payments")} value={offered} />
            <Sum label={t("clinic.checkout.due")} value={owed} />
            {change > 0 && <Sum label={t("clinic.checkout.change")} value={change} strong />}
            {due < 0 && <p className="text-xs text-muted">{t("clinic.checkout.overpaid", { amount: formatMoney(-due) })}</p>}
            <div className="border-t border-line" />
          </dl>
          <Refusal failure={failure} />
          {order.length > 0 && <button type="button" className={`${outline} h-11 w-full`} onClick={() => setTipping(true)}>{t("clinic.checkout.addTips")}</button>}
          {failure?.code === "consumables_short" ? (
            <button type="button" className={`${primary} h-11 w-full`} disabled={busy} onClick={() => close(true)}>{t("clinic.checkout.closeShort")}</button>
          ) : (
            <button type="button" className={`${primary} h-11 w-full`} disabled={busy || offered !== Math.max(due, 0)} onClick={() => close(false)}>
              {busy ? t("common.loading") : ticketIds.length > 1 ? t("clinic.checkout.closeAll", { n: ticketIds.length }) : t("clinic.checkout.close")}
            </button>
          )}
          {ticketIds.length === 1 && (payments.length > 0 && owed > 0 && !payments.some((p) => p.tender === "pay_later")
            ? <button type="button" className={plain} disabled={busy} onClick={keepAsDeposit}>{t("clinic.checkout.keepDeposit")}</button>
            : payments.length === 0 && <Link href="/clinic/checkout" className={plain}>{t("clinic.checkout.saveOpen")}</Link>)}
        </>
      }
    >
      <Panel className="p-4 sm:p-6">
        <h2 className="mb-3 text-lg font-medium text-muted">{t("clinic.checkout.enterPayment")}</h2>
        <div className="grid gap-x-6 gap-y-3 sm:grid-cols-[1fr_auto_1fr] md:grid-cols-[1fr_auto_1fr_1.5fr]">
          <Field label={t("clinic.checkout.paidAmount")} required><MoneyInput value={amount ?? owed} label={t("clinic.checkout.paidAmount")} onChange={setAmount} /></Field>
          <div className="text-xs text-muted">{t("clinic.checkout.owed")}<p className="tabular mt-1 flex min-h-9 items-center text-sm text-foreground">{formatMoney(owed)}</p></div>
          <Field label={t("clinic.checkout.tender")}>
            <select value={type} onChange={(e) => { setType(Number(e.target.value)); setFailure(null); }} className={inputClass}>
              {options.blankFirst && <option value={-1}>{t("clinic.checkout.chooseTender")}</option>}
              {types.map((x, i) => <option key={`${x.tender}-${x.name}`} value={i}>{tenderLabel(t, x.tender, x.name)}{x.tender === "client_credit" ? ` (${formatMoney(balance ?? 0)})` : ""}</option>)}
            </select>
          </Field>
          <div className="sm:max-md:col-span-3"><Field label={t("clinic.checkout.comment")}><input value={comment} maxLength={200} onChange={(e) => setComment(e.target.value)} className={inputClass} /></Field></div>
        </div>
        {tender === "gift_card" && (
          <div className="mt-3 flex max-w-md items-end gap-2">
            <div className="flex-1"><Field label={t("clinic.giftCard.code")} required><input value={code} placeholder={t("clinic.giftCard.scan")} onChange={(e) => { setCode(e.target.value); setCard(null); }} className={`uppercase placeholder:normal-case ${inputClass}`} /></Field></div>
            <button
              type="button" className={outline} disabled={busy || !code.trim()}
              onClick={() => start(async () => {
                const result = await giftCardLookupAction(code, clinicId);
                if (!result.ok) return setFailure(result);
                setFailure(null); setCard(result.data); setAmount(Math.min(result.data.balance, owed));
              })}
            >
              {t("clinic.giftCard.check")}
            </button>
          </div>
        )}
        {card && <p className="mt-2 text-sm">{t("clinic.giftCard.has", { amount: formatMoney(card.balance) })}</p>}
        {tender === "pay_later" && <p className="mt-2 text-sm text-muted">{t("clinic.checkout.payLaterHint")}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
          {order.length > 0 && <Check checked={toTip} onChange={setToTip}>{t("clinic.checkout.toTip")}</Check>}
          {over > 0 && owed > 0 && <span className="tabular text-sm font-medium">{t(toTip ? "clinic.checkout.tipIs" : "clinic.checkout.changeIs", { amount: formatMoney(over) })}</span>}
          <div className="ml-auto flex gap-3">
            <button type="button" className={neutral} onClick={onBack} disabled={busy}>{t("common.back")}</button>
            <button type="button" className={primary} disabled={!mayAdd || busy} onClick={addPayment}>{t("clinic.checkout.addPayment")}</button>
          </div>
        </div>
      </Panel>
      {payments.length + tips.length > 0 && (
        <Panel>
          <ul className="divide-y divide-rule">
            {payments.map((p, i) => (
              <li key={`${p.tender}-${i}`} className="flex items-center justify-between gap-2 py-1 pr-2 pl-4 text-sm sm:pl-6">
                <span className="min-w-0">{tenderLabel(t, p.tender, p.tenderName)}{p.comment ? <span className="text-muted"> · {p.comment}</span> : null}</span>
                <span className="flex items-center"><span className="tabular">{formatMoney(p.amount)}</span>
                  <button type="button" className={iconButton} aria-label={t("clinic.checkout.removePayment")} onClick={() => { setPayments(payments.filter((_, x) => x !== i)); setChange(0); }}><Icon name="close" size={16} /></button>
                </span>
              </li>
            ))}
            {tips.map((x, i) => (
              <li key={`${x.employeeId}-${i}`} className="flex items-center justify-between gap-2 py-1 pr-2 pl-4 text-sm sm:pl-6">
                <span>{t("clinic.checkout.tipFor", { name: nameOf(x.employeeId) })} <span className="text-muted">· {t(x.kind === "direct" ? "clinic.checkout.tipDirect" : "clinic.checkout.tipWithheld")}</span></span>
                <span className="flex items-center"><span className="tabular">{formatMoney(x.amount)}</span>
                  <button type="button" className={iconButton} aria-label={t("clinic.checkout.removeTip")} onClick={() => setTips(tips.filter((_, y) => y !== i))}><Icon name="close" size={16} /></button>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {tipping && (
        <Dialog
          title={t("clinic.checkout.addTips")} onClose={() => setTipping(false)}
          footer={<button type="button" className={primary} disabled={!tipAmount} onClick={() => { setTips([...tips, { employeeId: tipFor, amount: tipAmount!, kind: tipKind }]); setTipAmount(null); setTipping(false); }}>{t("clinic.checkout.addTip")}</button>}
        >
          <div className="flex flex-col gap-3.5">
            {tipOffer.tipPercents.length > 0 && tipOn > 0 && (
              <div className="flex flex-wrap gap-2" role="group" aria-label={t("clinic.checkout.tipQuick")}>
                {tipOffer.tipPercents.map((p) => {
                  const worth = Math.round((tipOn * p) / 100);
                  return <button key={p} type="button" aria-pressed={tipAmount === worth} className={`${outline} tabular aria-pressed:bg-accent-soft`} onClick={() => setTipAmount(worth)}>{p}% · {formatMoney(worth)}</button>;
                })}
              </div>
            )}
            <Field label={t("clinic.checkout.amount")} required><MoneyInput value={tipAmount} label={t("clinic.checkout.amount")} onChange={setTipAmount} /></Field>
            <Field label={t("clinic.book.with")}>
              <select value={tipFor} onChange={(e) => setTipFor(e.target.value)} className={inputClass}>
                {order.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}
              </select>
            </Field>
            <Field label={t("clinic.checkout.tipHow")}>
              <select value={tipKind} onChange={(e) => setTipKind(e.target.value as TipInput["kind"])} className={inputClass}>
                <option value="withheld">{t("clinic.checkout.tipWithheld")}</option>
                <option value="direct">{t("clinic.checkout.tipDirect")}</option>
              </select>
            </Field>
          </div>
        </Dialog>
      )}
    </CheckoutBody>
  );
}
