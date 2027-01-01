"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputBase } from "@/app/(clinic)/_ui/form";
import type { ClientProfile } from "@/lib/dal/clinic/clients";
import type { readSessionHistory } from "@/lib/dal/clinic/offers";
import { formatDate, formatDateTime } from "@/lib/format/date";
import { fixSessionsAction, sessionHistoryAction } from "../../actions";
import type { Failure } from "../../result";
import { ReasonField } from "../../../_ui/fields";
import { Dialog, Refusal } from "../../../_ui/parts";
import { primary, plain } from "../../../_ui/styles";

type History = Awaited<ReturnType<typeof readSessionHistory>>;

/** What is left of one thing a client bought ahead, its history, and a way to put the count right. */
export function SessionRow({ session: s, mayCorrect }: { session: ClientProfile["sessions"][number]; mayCorrect: boolean }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [history, setHistory] = useState<History | null>(null);
  const [fixing, setFixing] = useState(false);
  const [left, setLeft] = useState(s.left);
  const [comment, setComment] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 px-4 py-2 text-sm">
      <span className="min-w-0 flex-1 basis-40"><span className="font-medium">{s.serviceName}</span><span className="block text-muted">{s.packageName} · {formatDate(s.boughtAt, locale)}</span></span>
      <span className={`tabular shrink-0 font-semibold ${s.left === 0 ? "text-faint" : ""}`}>{t("clinic.profile.left", { left: s.left, qty: s.qty })}</span>
      <span className="-mr-3 flex">
        <button type="button" className={plain} disabled={busy} onClick={() => start(async () => { const r = await sessionHistoryAction(s.itemId); if (r.ok) setHistory(r.data); })}>{t("clinic.profile.history")}</button>
        {mayCorrect && <button type="button" className={plain} onClick={() => { setLeft(s.left); setFixing(true); }}>{t("clinic.record.correct")}</button>}
      </span>
      {history && (
        <Dialog title={history.name} onClose={() => setHistory(null)}>
          <p className="text-sm text-muted">{t("clinic.prepaid.bought", { qty: history.qty, date: formatDate(history.boughtAt, locale) })} · {history.ticketId ? <Link className="text-accent hover:underline" href={`/clinic/tickets/${history.ticketId}`}>{history.ticket}</Link> : t("clinic.prepaid.broughtOver")}</p>
          <ul className="mt-2 divide-y divide-rule text-sm">
            {history.uses.map((u) => (
              <li key={u.id} className="flex justify-between gap-3 py-2.5">
                <span>{u.ticketId ? <Link className="text-accent hover:underline" href={`/clinic/tickets/${u.ticketId}`}>{u.ticket}</Link> : u.comment}<span className="tabular block text-xs text-muted">{formatDateTime(u.createdAt, locale)} · {u.by}</span></span>
                <span className="tabular font-medium">{u.qty > 0 ? "−" : "+"}{Math.abs(u.qty)}</span>
              </li>
            ))}
            {history.uses.length === 0 && <li className="py-4 text-center text-muted">{t("clinic.prepaid.unused")}</li>}
          </ul>
        </Dialog>
      )}
      {fixing && (
        <Dialog
          title={t("clinic.prepaid.fix")} onClose={() => setFixing(false)}
          footer={<button type="button" className={primary} disabled={busy || !comment.trim() || left === s.left} onClick={() => start(async () => { const r = await fixSessionsAction({ itemId: s.itemId, left, comment }); if (r.ok) { setFixing(false); setComment(""); setFailure(null); } else setFailure(r); })}>{t("common.save")}</button>}
        >
          <div className="flex flex-col gap-4">
            <Field label={t("clinic.prepaid.leftNow")}><input type="number" min={0} max={999} inputMode="numeric" value={left} onChange={(e) => setLeft(Math.max(0, Math.min(999, Math.trunc(Number(e.target.value) || 0))))} className={`tabular w-28 ${inputBase}`} /></Field>
            <ReasonField value={comment} onChange={setComment} />
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </li>
  );
}
