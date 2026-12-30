"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { formatMoney } from "@/lib/format/money";
import { voidAction } from "../../actions";
import type { Failure } from "../../result";
import { Check, ReasonField } from "../../../_ui/fields";
import { danger, Panel, plain, Refusal } from "../../../_ui/parts";

/** A closed ticket is never edited: it is voided, and a new one made. */
export function VoidTicket({ ticketId, paid, hasClient, usedSupplies }: { ticketId: string; paid: number; hasClient: boolean; usedSupplies: boolean }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [refund, setRefund] = useState<"original" | "credit">("original");
  const [supplies, setSupplies] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  if (!open) return <button type="button" className={`${danger} self-start`} onClick={() => setOpen(true)}>{t("clinic.receipt.void")}</button>;
  return (
    <Panel title={t("clinic.receipt.void")}>
      <div className="flex flex-col gap-3 p-4">
        <p className="text-sm text-muted">{t("clinic.receipt.voidHint")}</p>
        <ReasonField value={reason} onChange={setReason} />
        {paid > 0 && (
          <fieldset className="text-sm">
            <legend className="mb-1 font-medium">{t("clinic.ticket.refundQuestion", { amount: formatMoney(paid) })}</legend>
            {(hasClient ? (["original", "credit"] as const) : (["original"] as const)).map((mode) => (
              <label key={mode} className="flex min-h-11 items-center gap-2.5">
                <input type="radio" name="refund" checked={refund === mode} onChange={() => setRefund(mode)} className="h-5 w-5 accent-[var(--accent)]" />
                {t(`clinic.ticket.refund.${mode}`)}
              </label>
            ))}
          </fieldset>
        )}
        {usedSupplies && <Check checked={supplies} onChange={setSupplies}>{t("clinic.receipt.returnSupplies")}</Check>}
        <Refusal failure={failure} />
        <div className="flex justify-end gap-2">
          <button type="button" className={plain} onClick={() => setOpen(false)}>{t("common.cancel")}</button>
          <button
            type="button" className={danger} disabled={busy || !reason.trim()}
            onClick={() => start(async () => {
              const result = await voidAction({ ticketId, reason: reason.trim(), refund, returnSupplies: supplies });
              if (!result.ok) setFailure(result);
            })}
          >
            {t("clinic.receipt.void")}
          </button>
        </div>
      </div>
    </Panel>
  );
}
