"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../../../../result";
import { withdrawHistoryAction } from "../../../../stock-actions";
import { Field, inputClass } from "../../../../../_ui/form";
import { Records } from "../../../../../_ui/lists";
import { Dialog, Refusal, Tag } from "../../../../../_ui/parts";
import { danger, plain } from "../../../../../_ui/styles";

type Row = { id: string; number: string; file: string; period: string; lines: string; total: string; by: string; active: boolean; gone: string };

/** What was brought in before. A wrong one is withdrawn from every report, with a reason, and stays listed. */
export function Past({ rows }: { rows: Row[] }) {
  const t = useTranslations();
  const [open, setOpen] = useState<Row | null>(null);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const save = () => start(async () => { const r = await withdrawHistoryAction(open!.id, reason.trim()); if (r.ok) setOpen(null); else setFailure(r); });
  return (
    <>
      <Records
        columns={[{ label: t("historyImport.col.number") }, { label: t("historyImport.col.period") }, { label: t("historyImport.col.importedBy") }, { label: t("historyImport.col.status") }, { label: t("historyImport.col.lines"), end: true }, { label: t("historyImport.col.total"), end: true }, { label: "", end: true, wide: true }]}
        rows={rows.map((r) => ({
          key: r.id, faint: !r.active,
          cells: [
            <span key="n"><span className="tabular">{r.number}</span>{r.file && <span className="block text-xs break-all text-muted">{r.file}</span>}</span>, <span key="p" className="tabular">{r.period}</span>, r.by,
            <span key="s"><Tag tone={r.active ? "accent" : "neutral"}>{t(`historyImport.status.${r.active ? "active" : "withdrawn"}`)}</Tag>{r.gone && <span className="block text-xs text-muted">{r.gone}</span>}</span>,
            <span key="l" className="tabular">{r.lines}</span>, <span key="t" className="tabular">{r.total}</span>,
            r.active ? <button key="w" type="button" className={plain} onClick={() => { setReason(""); setFailure(null); setOpen(r); }}>{t("historyImport.withdraw")}</button> : null,
          ],
        }))}
        empty={t("historyImport.pastEmptyHint")}
      />
      {open && (
        <Dialog title={open.number} onClose={() => setOpen(null)} footer={<button type="button" className={danger} disabled={busy || !reason.trim()} onClick={save}>{t("historyImport.withdrawConfirm")}</button>}>
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted">{t("historyImport.withdrawHint", { number: open.number })}</p>
            <Field label={t("common.reason")} required><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder={t("historyImport.withdrawReason")} className={inputClass} /></Field>
            <Refusal failure={failure} />
          </div>
        </Dialog>
      )}
    </>
  );
}
