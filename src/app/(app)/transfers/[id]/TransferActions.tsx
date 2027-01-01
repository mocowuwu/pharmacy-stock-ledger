"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert, Card, Field, buttonPrimary, buttonSecondary, inputClass } from "@/components/ui";
import { cancelTransferAction, receiveTransferAction } from "../actions";

/** Taking the box in, or calling it back. Both are said once more before they happen. */
export function TransferActions({ id, mayReceive, mayCancel }: { id: string; mayReceive: boolean; mayCancel: boolean }) {
  const t = useTranslations();
  const [asking, setAsking] = useState<"receive" | "cancel" | null>(null);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<{ error: string; detail?: Record<string, string | number> } | null>(null);
  const [busy, start] = useTransition();
  if (!mayReceive && !mayCancel) return null;
  const ask = (what: "receive" | "cancel" | null) => { setFailure(null); setAsking(what); };
  const run = () => start(async () => {
    const r = asking === "receive" ? await receiveTransferAction(id) : await cancelTransferAction(id, reason.trim());
    setFailure(r.ok ? null : r);
    if (r.ok) setAsking(null);
  });
  if (!asking) {
    return (
      <div className="flex flex-wrap gap-2 print:hidden">
        {mayReceive && <button type="button" className={`${buttonPrimary} min-h-11`} onClick={() => ask("receive")}>{t("transfers.receive")}</button>}
        {mayCancel && <button type="button" className={`${buttonSecondary} min-h-11`} onClick={() => ask("cancel")}>{t("transfers.cancel")}</button>}
      </div>
    );
  }
  return (
    <Card className="flex flex-col gap-4 p-5 print:hidden">
      <p className="text-sm">{t(asking === "receive" ? "transfers.receiveHint" : "transfers.cancelHint")}</p>
      {asking === "cancel" && <Field label={t("common.reason")} required><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} autoFocus className={inputClass} /></Field>}
      {failure && <Alert>{t(failure.error, failure.detail)}</Alert>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={`${buttonPrimary} min-h-11`} disabled={busy || (asking === "cancel" && !reason.trim())} onClick={run}>{t(asking === "receive" ? "transfers.receive" : "transfers.cancel")}</button>
        <button type="button" className={`${buttonSecondary} min-h-11`} onClick={() => ask(null)}>{t("common.back")}</button>
      </div>
    </Card>
  );
}
