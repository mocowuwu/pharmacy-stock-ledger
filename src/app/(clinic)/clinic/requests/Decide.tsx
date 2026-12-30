"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { decideAction, waitlistRequestAction } from "../actions";
import type { Failure, Result } from "../result";
import { ReasonField } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { Dialog, Refusal } from "../../_ui/parts";
import { danger, neutral, outline, primary } from "../../_ui/styles";

/** Approve, keep waiting, or reject. A deposit can be taken in the same breath as saying yes. */
export function Decide({ ticketId, name, deposit, mayTake }: { ticketId: string; name: string; deposit: boolean; mayTake: boolean }) {
  const t = useTranslations();
  const router = useRouter();
  const [refusing, setRefusing] = useState<{ x: number; y: number } | null>(null);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const run = (action: () => Promise<Result<unknown>>, then?: () => void) =>
    start(async () => {
      const result = await action();
      if (!result.ok) setFailure(result);
      else then?.();
    });
  const decide = (approve: boolean, then?: () => void) => run(() => decideAction({ ticketId, approve, reason: reason.trim() || null }), then);
  return (
    <div className="flex flex-col gap-2">
      {!refusing && <Refusal failure={failure} />}
      <div className="flex flex-wrap justify-end gap-2.5 max-sm:*:flex-1">
        <button type="button" className={danger} disabled={busy} onClick={(e) => { setFailure(null); setRefusing({ x: e.clientX, y: e.clientY }); }}>{t("clinic.request.reject")}</button>
        <button type="button" className={outline} disabled={busy} onClick={() => run(() => waitlistRequestAction(ticketId))}><Icon name="waitlist" size={18} /> {t("clinic.request.waitlist")}</button>
        {deposit && mayTake && <button type="button" className={outline} disabled={busy} onClick={() => decide(true, () => router.push(`/clinic/checkout/${ticketId}`))}>{t("clinic.request.withDeposit")}</button>}
        <button type="button" className={primary} disabled={busy} onClick={() => decide(true)}>{t("clinic.request.approve")}</button>
      </div>
      {refusing && (
        <Dialog
          title={t("clinic.request.rejectTitle", { name })} at={refusing} onClose={() => setRefusing(null)}
          footer={
            <>
              <button type="button" className={neutral} onClick={() => setRefusing(null)}>{t("common.cancel")}</button>
              <button type="button" className={danger} disabled={busy || !reason.trim()} onClick={() => decide(false)}>{t("clinic.request.reject")}</button>
            </>
          }
        >
          <div className="flex flex-col gap-3"><ReasonField value={reason} onChange={setReason} /><Refusal failure={failure} /></div>
        </Dialog>
      )}
    </div>
  );
}
