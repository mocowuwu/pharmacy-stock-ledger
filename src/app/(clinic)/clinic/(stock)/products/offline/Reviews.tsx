"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../../../result";
import { offlineSaleAction } from "../../../stock-actions";
import { Alert, Field, inputClass } from "../../../../_ui/form";
import { Records } from "../../../../_ui/lists";
import { Dialog, Refusal, Tag } from "../../../../_ui/parts";
import { neutral, primary } from "../../../../_ui/styles";

type Row = { id: string; number: string; posted: boolean; kind: string; who: string; reasons: string[]; total: string; lines: string; sale: { id: string; number: string } | null; resolved: string | null };

export function Reviews({ rows, empty }: { rows: Row[]; empty: string }) {
  const t = useTranslations();
  const [open, setOpen] = useState<Row | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  return (
    <div className="sm:px-6">
      {said && <div role="status" className="px-4 pt-4 sm:px-0"><Alert tone="notice">{said}</Alert></div>}
      <Records
        columns={[{ label: t("sales.number") }, { label: t("sales.status") }, { label: t("clinic.product.details") }, { label: t("clinic.stock.why") }, { label: t("sales.total"), end: true }]}
        rows={rows.map((r) => ({
          key: r.id, onOpen: () => { setSaid(null); setOpen(r); },
          cells: [
            <span key="n" className="tabular">{r.number}</span>, <Tag key="k" tone={r.posted ? "warning" : "critical"}>{r.kind}</Tag>, r.who,
            <span key="r">{r.resolved ?? r.reasons.join(" ")}</span>, <span key="t" className="tabular">{r.total}</span>,
          ],
        }))}
        empty={empty}
      />
      {open && <Decide key={open.id} row={open} onClose={() => setOpen(null)} onDone={(text) => { setOpen(null); setSaid(text); }} />}
    </div>
  );
}

function Decide({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: (said: string) => void }) {
  const t = useTranslations();
  const [note, setNote] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const run = (book: boolean) => start(async () => {
    const r = await offlineSaleAction(row.id, note, book);
    if (!r.ok) return setFailure(r);
    onDone(r.data ? t("offlineReview.posted", { number: r.data }) : t("offlineReview.closed"));
  });
  const decided = row.resolved != null;
  return (
    <Dialog
      title={row.number} onClose={onClose}
      footer={decided ? undefined : (
        <>
          <button type="button" className={row.posted ? primary : neutral} disabled={busy || !note.trim()} onClick={() => run(false)}>{t(row.posted ? "offlineReview.accept" : "offlineReview.closeWithoutPosting")}</button>
          {!row.posted && <button type="button" className={primary} disabled={busy || !note.trim()} onClick={() => run(true)}>{t("offlineReview.post")}</button>}
        </>
      )}
    >
      <div className="flex flex-col gap-3 text-sm">
        <p className="flex flex-wrap items-center justify-between gap-2"><Tag tone={row.posted ? "warning" : "critical"}>{row.kind}</Tag><span className="tabular text-lg">{row.total}</span></p>
        <p className="text-muted">{row.who} · {row.lines}</p>
        <ul className="list-disc pl-5">{row.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        {row.sale && <p><Link href={`/clinic/products/sales/${row.sale.id}`} className="tabular text-accent hover:underline">{row.sale.number}</Link></p>}
        {decided ? <p className="border-t border-rule pt-3">{row.resolved}</p> : (
          <>
            {!row.posted && <p className="text-muted">{t("offlineReview.notPostedHint")}</p>}
            <Field label={t("offlineReview.note")} required><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder={t("offlineReview.notePlaceholder")} className={inputClass} /></Field>
          </>
        )}
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
