"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../../../result";
import { cancelTransferAction, receiveTransferAction } from "../../../stock-actions";
import { ReasonField } from "../../../../_ui/fields";
import { Dialog, Refusal } from "../../../../_ui/parts";
import { PrintIcon } from "../../../../_ui/PrintIcon";
import { danger, neutral, plain, primary } from "../../../../_ui/styles";

export function TransferActions({ id, mayReceive, mayCancel }: { id: string; mayReceive: boolean; mayCancel: boolean }) {
  const t = useTranslations();
  const [asking, setAsking] = useState<"receive" | "cancel" | null>(null);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const run = () => start(async () => {
    const r = asking === "receive" ? await receiveTransferAction(id) : await cancelTransferAction(id, reason.trim());
    setFailure(r.ok ? null : r);
    if (r.ok) setAsking(null);
  });
  const ask = (what: "receive" | "cancel") => { setFailure(null); setAsking(what); };
  return (
    <>
      <PrintIcon />
      {mayCancel && <button type="button" className={`${plain} text-critical!`} onClick={() => ask("cancel")}>{t("transfers.cancel")}</button>}
      {mayReceive && <button type="button" className={primary} onClick={() => ask("receive")}>{t("transfers.receive")}</button>}
      {asking && (
        <Dialog
          title={t(asking === "receive" ? "transfers.receive" : "transfers.cancel")} onClose={() => setAsking(null)}
          footer={<><button type="button" className={neutral} onClick={() => setAsking(null)}>{t("common.back")}</button><button type="button" className={asking === "receive" ? primary : danger} disabled={busy || (asking === "cancel" && !reason.trim())} onClick={run}>{t(asking === "receive" ? "transfers.receive" : "transfers.cancel")}</button></>}
        >
          <div className="flex flex-col gap-4">
            <p className="text-sm">{t(asking === "receive" ? "transfers.receiveHint" : "transfers.cancelHint")}</p>
            {asking === "cancel" && <ReasonField value={reason} onChange={setReason} />}
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </>
  );
}
