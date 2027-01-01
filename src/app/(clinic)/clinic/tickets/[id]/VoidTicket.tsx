"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { formatMoney } from "@/lib/format/money";
import { voidAction } from "../../actions";
import type { Failure } from "../../result";
import { Check, Radios, ReasonField } from "../../../_ui/fields";
import { Dialog, Refusal } from "../../../_ui/parts";
import { danger, neutral } from "../../../_ui/styles";

/** A closed ticket is never edited: it is voided, and a new one made. */
export function VoidTicket({ ticketId, paid, hasClient, usedSupplies }: { ticketId: string; paid: number; hasClient: boolean; usedSupplies: boolean }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [refund, setRefund] = useState<"original" | "credit">("original");
  const [supplies, setSupplies] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = () =>
    start(async () => {
      const result = await voidAction({ ticketId, reason: reason.trim(), refund, returnSupplies: supplies });
      if (result.ok) setOpen(false);
      else setFailure(result);
    });
  return (
    <>
      <button type="button" className={danger} onClick={() => { setFailure(null); setOpen(true); }}>{t("clinic.receipt.void")}</button>
      {open && (
        <Dialog
          title={t("clinic.receipt.void")} onClose={() => setOpen(false)}
          footer={<><button type="button" className={neutral} onClick={() => setOpen(false)}>{t("common.cancel")}</button><button type="button" className={danger} disabled={busy || !reason.trim()} onClick={save}>{t("clinic.receipt.void")}</button></>}
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted">{t("clinic.receipt.voidHint")}</p>
            <ReasonField value={reason} onChange={setReason} />
            {paid > 0 && (
              <div>
                <p className="mb-1 text-sm">{t("clinic.ticket.refundQuestion", { amount: formatMoney(paid) })}</p>
                <Radios
                  label={t("clinic.ticket.refundQuestion", { amount: formatMoney(paid) })} value={refund} onChange={setRefund}
                  options={(hasClient ? (["original", "credit"] as const) : (["original"] as const)).map((mode) => ({ value: mode, label: t(`clinic.ticket.refund.${mode}`) }))}
                />
              </div>
            )}
            {usedSupplies && <Check checked={supplies} onChange={setSupplies}>{t("clinic.receipt.returnSupplies")}</Check>}
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </>
  );
}
