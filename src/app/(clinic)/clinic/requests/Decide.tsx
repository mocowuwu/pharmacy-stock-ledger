"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { decideAction } from "../actions";
import type { Failure } from "../result";
import { ReasonField } from "../../_ui/fields";
import { danger, pill, plain, Refusal } from "../../_ui/parts";

export function Decide({ ticketId, day }: { ticketId: string; day: string }) {
  const t = useTranslations();
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const decide = (approve: boolean) =>
    start(async () => {
      const result = await decideAction({ ticketId, approve, reason: reason.trim() || null });
      if (!result.ok) setFailure(result);
    });
  return (
    <div className="flex w-full flex-col gap-2 sm:w-auto sm:min-w-64">
      {refusing && <ReasonField value={reason} onChange={setReason} />}
      <div className="flex flex-wrap justify-end gap-2">
        {refusing ? (
          <>
            <button type="button" className={plain} onClick={() => setRefusing(false)}>{t("common.back")}</button>
            <button type="button" className={danger} disabled={busy || !reason.trim()} onClick={() => decide(false)}>{t("clinic.request.reject")}</button>
          </>
        ) : (
          <>
            <Link href={`/clinic?day=${day}`} className={plain}>{t("clinic.request.seeDay")}</Link>
            <button type="button" className={danger} disabled={busy} onClick={() => setRefusing(true)}>{t("clinic.request.reject")}</button>
            <button type="button" className={pill} disabled={busy} onClick={() => decide(true)}>{t("clinic.request.approve")}</button>
          </>
        )}
      </div>
      <Refusal failure={failure} />
    </div>
  );
}
