"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../../../result";
import { decidePanelEntryAction, voidPanelEntryAction } from "../../../stock-actions";
import { Alert, Field, inputClass } from "../../../../_ui/form";
import { Records } from "../../../../_ui/lists";
import { Dialog, Refusal, Tag } from "../../../../_ui/parts";
import { danger, outline, primary } from "../../../../_ui/styles";

type Entry = {
  id: string; number: string; date: string; order: string; code: string; name: string; qty: string; price: string; total: string; tax: string | null; forWhom: string; partner: string; notes: string; by: string;
  cost: string | null; margin: string | null; state: "approved" | "pending" | "rejected" | "voided"; stateNote: string; mayDecide: boolean; mayVoid: boolean;
};
type Done = { said: string } | null;

function State({ state }: { state: Entry["state"] }) {
  const t = useTranslations();
  if (state === "approved") return null;
  return <Tag tone={state === "pending" ? "warning" : "critical"}>{t(`panel.${{ pending: "statusPending", rejected: "statusRejected", voided: "voidedBadge" }[state]}`)}</Tag>;
}

export function Entries({ rows, cost, empty }: { rows: Entry[]; cost: boolean; empty: string }) {
  const t = useTranslations();
  const [open, setOpen] = useState<Entry | null>(null);
  const [done, setDone] = useState<Done>(null);
  return (
    <div className="sm:px-6 print:px-0">
      {done && <div role="status" className="px-4 pt-4 sm:px-0 print:hidden"><Alert tone="notice">{done.said}</Alert></div>}
      <Records
        columns={[
          { label: t("panel.item") }, { label: t("panel.number") }, { label: t("panel.parties") }, { label: t("panel.qty"), end: true }, { label: t("panel.unitPrice"), end: true },
          ...(cost ? [{ label: t("panel.totalCost"), end: true }, { label: t("panel.margin"), end: true }] : []), { label: t("panel.totalRevenue"), end: true }, { label: t("sales.status") },
        ]}
        rows={rows.map((r) => ({
          key: r.id, faint: r.state !== "approved", onOpen: () => { setDone(null); setOpen(r); },
          cells: [
            <span key="i">{r.name}<span className="block text-xs text-muted">{[r.code, r.order].filter(Boolean).join(" · ")}</span></span>, <span key="n" className="tabular">{r.number}<span className="block text-xs text-muted">{r.date}</span></span>,
            <span key="p">{r.forWhom}{r.partner && <span className="block text-xs text-muted">{r.partner}</span>}</span>, <span key="q" className="tabular">{r.qty}</span>, <span key="u" className="tabular">{r.price}</span>,
            ...(cost ? [<span key="c" className="tabular">{r.cost}</span>, <span key="m" className="tabular">{r.margin}</span>] : []), <span key="t" className="tabular">{r.total}{r.tax && <span className="block text-xs text-muted">{r.tax}</span>}</span>,
            r.state === "approved" ? null : <State key="s" state={r.state} />,
          ],
        }))}
        empty={empty}
      />
      {open && <One key={open.id} entry={open} onClose={() => setOpen(null)} onDone={(said) => { setOpen(null); setDone({ said }); }} />}
    </div>
  );
}

/** Everything about one order, with approving, rejecting and voiding where the person may. */
function One({ entry: e, onClose, onDone }: { entry: Entry; onClose: () => void; onDone: (said: string) => void }) {
  const t = useTranslations();
  const [asking, setAsking] = useState<"reject" | "void" | null>(null);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const run = (what: "approve" | "reject" | "void") => start(async () => {
    const r = what === "void" ? await voidPanelEntryAction(e.id, reason.trim()) : await decidePanelEntryAction(e.id, what, reason.trim());
    if (!r.ok) return setFailure(r);
    onDone(t(`panel.${{ approve: "approvedDone", reject: "rejectedDone", void: "voidedDone" }[what]}`, { number: e.number }));
  });
  const facts = [
    [t("panel.orderRef"), e.order], [t("panel.date"), e.date], [t("panel.destination"), e.forWhom], [t("panel.partnerName"), e.partner], [t("panel.itemCode"), e.code], [t("panel.qty"), e.qty], [t("panel.unitPrice"), e.price], [t("panel.totalTax"), e.tax],
    [t("panel.totalRevenue"), e.total], [t("panel.totalCost"), e.cost], [t("panel.margin"), e.margin], [t("panel.recordedBy"), e.by], [t("panel.notes"), e.notes],
  ].filter(([, value]) => value);
  return (
    <Dialog
      title={e.number} onClose={onClose}
      footer={e.mayDecide || e.mayVoid ? (asking ? (
        <button type="button" className={danger} disabled={busy || !reason.trim()} onClick={() => run(asking)}>{t(asking === "void" ? "panel.voidConfirm" : "panel.rejectConfirm")}</button>
      ) : (
        <>
          {e.mayVoid && <button type="button" className={danger} disabled={busy} onClick={() => setAsking("void")}>{t("panel.void")}</button>}
          {e.mayDecide && <button type="button" className={outline} disabled={busy} onClick={() => setAsking("reject")}>{t("panel.reject")}</button>}
          {e.mayDecide && <button type="button" className={primary} disabled={busy} onClick={() => run("approve")}>{t("panel.approve")}</button>}
        </>
      )) : undefined}
    >
      <div className="flex flex-col gap-3 text-sm">
        <p className="flex flex-wrap items-center gap-2 text-base">{e.name} <State state={e.state} /></p>
        {e.stateNote && <p className="text-muted">{e.stateNote}</p>}
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5">{facts.map(([label, value]) => <div key={label} className="contents"><dt className="text-muted">{label}</dt><dd className="break-words">{value}</dd></div>)}</dl>
        {asking && (
          <div className="flex flex-col gap-1.5 border-t border-rule pt-3">
            <Field label={t(asking === "void" ? "panel.voidReason" : "panel.rejectReason")} required><input value={reason} onChange={(x) => setReason(x.target.value)} maxLength={500} autoFocus className={inputClass} /></Field>
            {asking === "void" && <p className="text-xs text-muted">{t("panel.voidNote")}</p>}
          </div>
        )}
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
