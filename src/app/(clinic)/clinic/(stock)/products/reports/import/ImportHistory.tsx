"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatExpiry } from "@/lib/format/date";
import { formatMoney } from "@/lib/format/money";
import type { Failure } from "../../../../result";
import { checkHistoryAction, importHistoryAction } from "../../../../stock-actions";
import { FilePick } from "../../../../../_ui/FilePick";
import { Alert } from "../../../../../_ui/form";
import { Records } from "../../../../../_ui/lists";
import { Panel, Refusal } from "../../../../../_ui/parts";
import { column, neutral, outline, primary } from "../../../../../_ui/styles";

type Checked = Extract<Awaited<ReturnType<typeof checkHistoryAction>>, { ok: true }>["data"];
type Done = Extract<Awaited<ReturnType<typeof importHistoryAction>>, { ok: true }>["data"];

/** Past sales move every figure in the reports, so what the file adds up to is shown before anything is written. */
export function ImportHistory({ rules }: { rules: Array<{ title: string; body: string }> }) {
  const t = useTranslations();
  const locale = useLocale() as "id" | "en";
  const [checked, setChecked] = useState<Checked | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const day = (value: string | null) => formatExpiry(value ?? "", locale);
  const days = (list: string[]) => `${list.slice(0, 12).map(day).join(", ")}${list.length > 12 ? ` ${t("historyImport.andMore", { count: list.length - 12 })}` : ""}`;
  const check = (file: File) => start(async () => {
    const body = new FormData();
    body.set("file", file);
    const r = await checkHistoryAction(body);
    setDone(null); setChecked(r.ok ? r.data : null); setFailure(r.ok ? null : r);
  });
  const run = () => start(async () => {
    const r = await importHistoryAction(checked!.csv, checked!.name);
    setFailure(r.ok ? null : r);
    if (r.ok) { setDone(r.data); setChecked(null); }
  });
  const p = checked?.preview;
  const s = p?.summary;
  const figures = s && s.lines > 0 ? [
    [t("historyImport.figure.period"), s.firstDay === s.lastDay ? day(s.firstDay) : `${day(s.firstDay)} – ${day(s.lastDay)}`, ""],
    [t("historyImport.figure.total"), formatMoney(s.total), ""], [t("historyImport.figure.units"), s.units.toLocaleString(locale), ""],
    [t("historyImport.figure.receipts"), s.receipts.toLocaleString(locale), s.withoutReceipt > 0 && t("historyImport.figure.withoutReceipt", { count: s.withoutReceipt })],
    [t("historyImport.figure.linked"), `${s.linked} / ${s.lines}`, s.unlinked > 0 && t("historyImport.figure.unlinked", { count: s.unlinked })],
    [t("historyImport.figure.costed"), `${s.costed} / ${s.lines}`, s.costed < s.lines && t("historyImport.figure.uncosted")],
  ] : [];
  return (
    <div className={`${column} md:mx-0 md:px-8`}>
      <Panel title={t("historyImport.templateTitle")}>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 basis-64 text-muted">{t("historyImport.templateHint")}</p>
            <a href="/reports/import/template" download className={outline}>{t("historyImport.downloadTemplate")}</a>
          </div>
          <dl className="grid gap-3 border-t border-rule pt-4 sm:grid-cols-3">{rules.map((r) => <div key={r.title}><dt className="font-medium">{r.title}</dt><dd className="text-muted">{r.body}</dd></div>)}</dl>
        </div>
      </Panel>
      {done && (
        <div role="status">
          <Alert tone="notice">
            {t("historyImport.done", { number: done.importNumber, lines: done.summary.lines, total: formatMoney(done.summary.total), from: day(done.summary.firstDay), to: day(done.summary.lastDay) })}{" "}
            <Link href={`/clinic/products/reports/sales?from=${done.summary.firstDay}&to=${done.summary.lastDay}`} className="font-medium text-accent hover:underline">{t("historyImport.seeReport")}</Link>
          </Alert>
        </div>
      )}
      <Refusal failure={failure} />
      <Panel title={checked?.name ?? t("clinic.stock.yourFile")}>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-5 text-sm">
          {p && s && (
            <>
              <p>{t("historyImport.previewSummary", { valid: s.lines, total: p.totalRows, errors: new Set(p.errors.map((e) => e.row)).size })}</p>
              {figures.length > 0 && <dl className="grid grid-cols-2 gap-x-5 gap-y-3 sm:grid-cols-3">{figures.map(([label, value, hint]) => <div key={String(label)}><dt className="text-xs text-muted">{label}</dt><dd className="tabular text-base">{value}</dd>{hint && <dd className="text-xs text-muted">{hint}</dd>}</div>)}</dl>}
              {p.duplicateOf && <Alert>{t("historyImport.duplicate", { number: p.duplicateOf.importNumber })}</Alert>}
              {p.overlap.tillDays.length > 0 && <Alert tone="warning">{t("historyImport.overlapTill", { count: p.overlap.tillDays.length })} <span className="block text-xs">{days(p.overlap.tillDays)}</span></Alert>}
              {p.overlap.importedDays.length > 0 && <Alert tone="warning">{t("historyImport.overlapImported", { count: p.overlap.importedDays.length })} <span className="block text-xs">{days(p.overlap.importedDays)}</span></Alert>}
              {p.errors.length > 0 && (
                <div>
                  <p className="font-medium text-critical">{t("historyImport.errorsTitle", { count: p.errors.length })}</p>
                  <div className="-mx-3 max-h-72 overflow-y-auto border-b border-rule">
                    <Records
                      columns={[{ label: t("historyImport.sheetRow") }, { label: t("itemsImport.field") }, { label: t("itemsImport.problem") }]} empty=""
                      rows={p.errors.slice(0, 200).map((e, i) => ({ key: String(i), cells: [<span key="r" className="tabular">{t("historyImport.sheetRow")} {e.row}</span>, <code key="f" className="text-xs">{e.field}</code>, t(`historyImport.error.${e.message}`)] }))}
                    />
                  </div>
                  {p.errors.length > 200 && <p className="pt-2 text-xs text-muted">{t("historyImport.errorsCapped", { shown: 200, total: p.errors.length })}</p>}
                </div>
              )}
              {p.sample.length > 0 && (
                <div>
                  <p className="font-medium">{t("historyImport.sampleTitle")}</p>
                  <div className="-mx-3">
                    <Records
                      columns={[{ label: t("historyImport.col.item") }, { label: t("historyImport.col.date") }, { label: t("historyImport.col.receipt") }, { label: t("historyImport.col.qty"), end: true }, { label: t("historyImport.col.total"), end: true }, { label: t("historyImport.col.cost"), end: true }]} empty=""
                      rows={p.sample.map((r) => ({
                        key: String(r.row),
                        cells: [
                          <span key="i">{r.itemName}{!r.itemId && <span className="text-muted"> {t("historyImport.notInCatalogue")}</span>}</span>, <span key="d" className="tabular">{day(r.soldOn)}</span>, r.receiptNumber, <span key="q" className="tabular">{r.qty}</span>,
                          <span key="t" className="tabular">{formatMoney(r.lineTotal)}</span>, r.unitCost === null ? null : <span key="c" className="tabular">{formatMoney(r.unitCost)}</span>,
                        ],
                      }))}
                    />
                  </div>
                </div>
              )}
            </>
          )}
          <div className="flex flex-wrap items-center gap-2.5">
            {p && s && s.lines > 0 && !p.duplicateOf && <button type="button" className={primary} disabled={busy} onClick={run}>{t(busy ? "historyImport.importing" : "historyImport.confirm", { count: s.lines })}</button>}
            {checked && <button type="button" className={neutral} disabled={busy} onClick={() => { setChecked(null); setFailure(null); }}>{t("common.cancel")}</button>}
            <FilePick label={t(checked ? "historyImport.startOver" : busy ? "historyImport.checking" : "clinic.stock.chooseFile")} busy={busy} onPick={check} />
            {!checked && <span className="text-muted">{t("historyImport.fileHint")}</span>}
          </div>
        </div>
      </Panel>
    </div>
  );
}
