"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../../../result";
import { handleAlertAction, refreshAlertsAction, snoozeAlertAction } from "../../../stock-actions";
import { Field, inputBase, inputClass } from "../../../../_ui/form";
import { Records } from "../../../../_ui/lists";
import { Dialog, Refusal, Tag } from "../../../../_ui/parts";
import { neutral, outline, primary } from "../../../../_ui/styles";

type Row = {
  id: string; name: string; type: string; tone: "critical" | "warning" | "notice"; more: string[]; since: string; handled: string; done: boolean; snooze: boolean; links: Array<{ href: string; label: string }>;
};

/** Works the list out again now. It also runs by itself every night and whenever a rule changes. */
export function Refresh() {
  const t = useTranslations();
  const [busy, start] = useTransition();
  return <button type="button" className={neutral} disabled={busy} onClick={() => start(async () => { await refreshAlertsAction(); })}>{t("alerts.refresh")}</button>;
}

export function Alerts({ rows, manage }: { rows: Row[]; manage: boolean }) {
  const t = useTranslations();
  const [open, setOpen] = useState<{ row: Row; at: { x: number; y: number } } | null>(null);
  return (
    <div className="sm:px-6">
      <Records
        columns={[{ label: t("receive.item") }, { label: t("clinic.stock.alert") }, { label: t("clinic.product.details") }, { label: t("clinic.stock.since") }]}
        rows={rows.map((r) => ({
          key: r.id, faint: r.done, onOpen: (at) => setOpen({ row: r, at }),
          cells: [
            r.name, <Tag key="t" tone={r.tone}>{r.type}</Tag>, r.more.length > 0 && <span key="m" className="tabular">{r.more.join(" · ")}</span>,
            <span key="s">{r.since}{r.handled && <span className="block text-xs text-muted">{r.handled}</span>}</span>,
          ],
        }))}
        empty={t("alerts.none")}
      />
      {open && <One key={open.row.id} {...open} manage={manage} onClose={() => setOpen(null)} />}
    </div>
  );
}

function One({ row, at, manage, onClose }: { row: Row; at: { x: number; y: number }; manage: boolean; onClose: () => void }) {
  const t = useTranslations();
  const [note, setNote] = useState("");
  const [days, setDays] = useState(7);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const run = (what: () => ReturnType<typeof snoozeAlertAction>) => start(async () => { const r = await what(); if (r.ok) onClose(); else setFailure(r); });
  return (
    <Dialog title={row.name} at={at} onClose={onClose}>
      <div className="flex flex-col gap-4 text-sm">
        <div className="flex flex-col gap-1">
          <span><Tag tone={row.tone}>{row.type}</Tag></span>
          {row.more.map((m) => <span key={m} className="tabular">{m}</span>)}
          <span className="text-muted">{[row.since, row.handled].filter(Boolean).join(" · ")}</span>
        </div>
        <div className="flex flex-wrap gap-2">{row.links.map((l) => <Link prefetch={false} key={l.href} href={l.href} className={outline}>{l.label}</Link>)}</div>
        {manage && !row.done && (
          <div className="flex flex-col gap-2 border-t border-rule pt-3">
            <Field label={t("common.notes")}><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} className={inputClass} /></Field>
            <button type="button" className={primary} disabled={busy} onClick={() => run(() => handleAlertAction(row.id, note))}>{t("alerts.acknowledge")}</button>
          </div>
        )}
        {manage && (row.snooze ? (
          <div className="flex items-center gap-2 border-t border-rule pt-3">
            <select value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label={t("alerts.snooze")} className={`${inputBase} flex-1`}>{[1, 3, 7, 14, 30].map((d) => <option key={d} value={d}>{t("alerts.snoozeDays", { days: d })}</option>)}</select>
            <button type="button" className={neutral} disabled={busy} onClick={() => run(() => snoozeAlertAction(row.id, days))}>{t("alerts.snooze")}</button>
          </div>
        ) : <p className="text-xs text-muted">{t("alerts.cannotSnooze")}</p>)}
        <Refusal failure={failure} />
      </div>
    </Dialog>
  );
}
