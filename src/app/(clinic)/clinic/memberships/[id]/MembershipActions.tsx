"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { formatExpiry } from "@/lib/format/date";
import { commentMembershipAction, endMembershipAction, pauseMembershipAction, resumeMembershipAction } from "../../actions";
import type { Failure } from "../../result";
import { Radios, ReasonField } from "../../../_ui/fields";
import { Dialog, Panel, Refusal, SaveBar } from "../../../_ui/parts";
import { danger, neutral, outline, primary } from "../../../_ui/styles";

/** The comment, and what can be done with a membership, along the bottom of its page. */
export function MembershipActions({ id, state, comment, endsAtPeriod, paidUntil, refundTicket }: {
  id: string; state: string; comment: string; endsAtPeriod: boolean; paidUntil: string | null; refundTicket: string | null;
}) {
  const t = useTranslations();
  const [asking, setAsking] = useState<"pause" | "end" | null>(null);
  const [note, setNote] = useState(comment);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const run = (work: () => Promise<{ ok: true } | Failure>) => start(async () => { const r = await work(); setFailure(r.ok ? null : r); });
  return (
    <>
      <Panel title={t("clinic.membership.comments")}>
        <div className="px-5 pt-1 pb-5"><textarea rows={3} value={note} maxLength={500} aria-label={t("clinic.membership.comments")} onChange={(e) => setNote(e.target.value)} className={inputClass} /></div>
      </Panel>
      <Refusal failure={failure} />
      <SaveBar>
        {state !== "ended" && (
          <>
            {endsAtPeriod && <button type="button" className={outline} disabled={busy} onClick={() => run(() => endMembershipAction({ membershipId: id, when: "keep" }))}>{t("clinic.membership.keep")}</button>}
            <button type="button" className={danger} disabled={busy} onClick={() => setAsking("end")}>{t("clinic.membership.end")}</button>
            {state === "paused"
              ? <button type="button" className={outline} disabled={busy} onClick={() => run(() => resumeMembershipAction(id))}>{t("clinic.membership.resume")}</button>
              : <button type="button" className={outline} disabled={busy} onClick={() => setAsking("pause")}>{t("clinic.membership.pause")}</button>}
          </>
        )}
        <button type="button" className={primary} disabled={busy || note === comment} onClick={() => run(() => commentMembershipAction(id, note))}>{t("common.save")}</button>
      </SaveBar>
      {asking === "pause" && <PauseDialog id={id} onClose={() => setAsking(null)} />}
      {asking === "end" && <EndDialog id={id} paidUntil={paidUntil} refundTicket={refundTicket} onClose={() => setAsking(null)} />}
    </>
  );
}

function PauseDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations();
  const [until, setUntil] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <Dialog
      title={t("clinic.membership.pause")} onClose={onClose}
      footer={<><button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button><button type="button" className={primary} disabled={busy} onClick={() => start(async () => { const r = await pauseMembershipAction({ membershipId: id, resumesOn: until || null }); if (r.ok) onClose(); else setFailure(r); })}>{t("clinic.membership.proceed")}</button></>}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm">{t("clinic.membership.pauseHint")}</p>
        <Field label={t("clinic.membership.resumesOn")}><input type="date" value={until} onChange={(e) => setUntil(e.target.value)} className={inputClass} /></Field>
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}

/** Three ways to stop. Money back is a refund on the ticket that took it, so that way leads there. */
function EndDialog({ id, paidUntil, refundTicket, onClose }: { id: string; paidUntil: string | null; refundTicket: string | null; onClose: () => void }) {
  const t = useTranslations();
  const router = useRouter();
  const locale = useLocale() as "id" | "en";
  const [when, setWhen] = useState<"now" | "refund" | "period_end">("now");
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const ways = [
    { value: "now" as const, label: t("clinic.membership.endNow"), hint: t("clinic.membership.endNowHint") },
    ...(refundTicket ? [{ value: "refund" as const, label: t("clinic.membership.endRefund"), hint: t("clinic.membership.endRefundHint") }] : []),
    ...(paidUntil ? [{ value: "period_end" as const, label: t("clinic.membership.endLater", { date: formatExpiry(paidUntil, locale) }), hint: t("clinic.membership.endLaterHint") }] : []),
  ];
  return (
    <Dialog
      title={t("clinic.membership.endTitle")} onClose={onClose}
      footer={
        <>
          <button type="button" className={neutral} onClick={onClose}>{t("common.cancel")}</button>
          <button
            type="button" className={primary} disabled={busy || !reason.trim()}
            onClick={() => start(async () => {
              const r = await endMembershipAction({ membershipId: id, when: when === "refund" ? "now" : when, reason: reason.trim() });
              if (!r.ok) return setFailure(r);
              if (when === "refund") router.push(`/clinic/tickets/${refundTicket}#refund`); else onClose();
            })}
          >
            {t("clinic.membership.proceed")}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm">{t("clinic.membership.endWarning")}</p>
        <Radios label={t("clinic.membership.endTitle")} value={when} options={ways} onChange={setWhen} />
        <ReasonField value={reason} onChange={setReason} />
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
