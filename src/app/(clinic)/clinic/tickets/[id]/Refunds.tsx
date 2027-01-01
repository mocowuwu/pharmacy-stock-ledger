"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { Tender } from "@/lib/clinic/enums";
import type { ClinicOptions } from "@/lib/clinic/options";
import type { RefundableLine } from "@/lib/clinic/refunds";
import { formatMoney } from "@/lib/format/money";
import { refundAction } from "../../actions";
import type { Failure } from "../../result";
import { CountInput, MoneyInput, ReasonField } from "../../../_ui/fields";
import { lineName } from "../../../_ui/line-name";
import { Dialog, Panel, Refusal } from "../../../_ui/parts";
import { neutral, outline, primary } from "../../../_ui/styles";
import { tenderLabel } from "../../../_ui/tender";

/** What can still be given back, one item at a time. */
export function RefundPanel({ ticketId, lines, types, hasClient, giftCard }: {
  ticketId: string; lines: RefundableLine[]; types: ClinicOptions["payments"]["types"];
  hasClient: boolean;
  /** Something was paid with a gift card, so a refund may go back on it. */
  giftCard: boolean;
}) {
  const t = useTranslations();
  const [line, setLine] = useState<RefundableLine | null>(null);
  return (
    <Panel title={t("clinic.refund.title")}>
      <ul className="divide-y divide-rule px-5 pb-3">
        {lines.map((l) => (
          <li key={l.lineId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span className="min-w-0"><span className="block">{lineName(t, l)}{l.qty > 1 ? ` × ${l.qty}` : ""}</span><span className="tabular text-muted">{t("clinic.refund.upTo", { amount: formatMoney(l.amount) })}</span></span>
            <button type="button" className={outline} onClick={() => setLine(l)}>{t("clinic.refund.do")}</button>
          </li>
        ))}
      </ul>
      {line && (
        <RefundDialog
          key={line.lineId} ticketId={ticketId} line={line} onClose={() => setLine(null)}
          types={[...types, ...(hasClient && line.kind !== "credit" ? [{ tender: "client_credit" as Tender, name: null }] : []), ...(giftCard ? [{ tender: "gift_card" as Tender, name: null }] : [])]}
        />
      )}
    </Panel>
  );
}

function RefundDialog({ ticketId, line, types, onClose }: {
  ticketId: string; line: RefundableLine; types: Array<{ tender: Tender; name: string | null }>; onClose: () => void;
}) {
  const t = useTranslations();
  const [qty, setQty] = useState(line.qty);
  const [amount, setAmount] = useState<number | null>(line.suggested);
  const [type, setType] = useState(0);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = () =>
    start(async () => {
      const result = await refundAction({ ticketId, lineId: line.lineId, qty, amount: amount ?? 0, tender: types[type].tender, tenderName: types[type].name, reason: reason.trim() });
      if (result.ok) onClose();
      else setFailure(result);
    });
  return (
    <Dialog
      title={t("clinic.refund.of", { name: lineName(t, line) })} onClose={onClose}
      footer={<><button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button><button type="button" className={primary} disabled={busy || !amount || !reason.trim()} onClick={save}>{t("clinic.refund.give", { amount: formatMoney(amount ?? 0) })}</button></>}
    >
      <div className="flex flex-col gap-4">
        {line.kind === "product" && <p className="text-sm text-muted">{t("clinic.refund.productHint")}</p>}
        {line.kind === "package" && <p className="text-sm text-muted">{t("clinic.refund.packageHint")}</p>}
        {line.kind === "membership" && <p className="text-sm text-muted">{t("clinic.refund.membershipHint")}</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("common.quantity")}>
            <CountInput value={qty} min={1} max={line.qty} disabled={line.qty === 1} label={t("common.quantity")} onChange={(n) => { setQty(n); setAmount(Math.floor((line.suggested * n) / line.qty)); }} />
          </Field>
          <Field label={t("clinic.checkout.amount")} required><MoneyInput value={amount} label={t("clinic.checkout.amount")} onChange={setAmount} /></Field>
        </div>
        <Field label={t("clinic.refund.how")}>
          <select value={type} onChange={(e) => setType(Number(e.target.value))} className={inputClass}>
            {types.map((x, i) => <option key={`${x.tender}-${x.name}`} value={i}>{tenderLabel(t, x.tender, x.name)}</option>)}
          </select>
        </Field>
        <ReasonField value={reason} onChange={setReason} />
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
