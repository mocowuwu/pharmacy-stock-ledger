"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import type { Failure } from "../../../result";
import { checkCatalogueAction, importCatalogueAction } from "../../../stock-actions";
import { FilePick } from "../../../../_ui/FilePick";
import { Alert } from "../../../../_ui/form";
import { Records } from "../../../../_ui/lists";
import { Panel, Refusal } from "../../../../_ui/parts";
import { column, neutral, outline, primary } from "../../../../_ui/styles";

type Checked = Extract<Awaited<ReturnType<typeof checkCatalogueAction>>, { ok: true }>["data"];

/** Choose the file, look at what is wrong with it, then bring in the rows that are right. */
export function ImportCatalogue() {
  const t = useTranslations();
  const [checked, setChecked] = useState<Checked | null>(null);
  const [done, setDone] = useState<{ itemsCreated: number; batchesCreated: number } | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const check = (file: File) => start(async () => {
    const body = new FormData();
    body.set("file", file);
    const r = await checkCatalogueAction(body);
    setDone(null); setChecked(r.ok ? r.data : null); setFailure(r.ok ? null : r);
  });
  const run = () => start(async () => {
    const r = await importCatalogueAction(checked!.csv);
    setFailure(r.ok ? null : r);
    if (r.ok) { setDone(r.data); setChecked(null); }
  });
  return (
    <div className={`${column} md:mx-0 md:px-8`}>
      <Panel title={t("itemsImport.templateTitle")}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-1 pb-5">
          <p className="min-w-0 flex-1 basis-64 text-sm text-muted">{t("itemsImport.templateHint")}</p>
          <a href="/items/import/template" download className={outline}>{t("itemsImport.downloadTemplate")}</a>
        </div>
      </Panel>
      {done && <div role="status"><Alert tone="notice">{t("itemsImport.done", { items: done.itemsCreated, batches: done.batchesCreated })} <Link href="/clinic/products" className="font-medium text-accent hover:underline">{t("clinic.stock.item.list")}</Link></Alert></div>}
      <Refusal failure={failure} />
      <Panel title={t("clinic.stock.yourFile")}>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
          {checked && (
            <>
              <p className="text-sm">{t("itemsImport.previewSummary", { valid: checked.valid, total: checked.total, errors: new Set(checked.errors.map((e) => e.row)).size })}</p>
              {checked.errors.length > 0 && (
                <div className="-mx-3 max-h-80 overflow-y-auto border-y border-rule">
                  <Records
                    columns={[{ label: t("itemsImport.row") }, { label: t("itemsImport.field") }, { label: t("itemsImport.problem") }]}
                    rows={checked.errors.map((e, i) => ({ key: String(i), cells: [<span key="r" className="tabular">{t("itemsImport.row")} {e.row}</span>, <code key="f" className="text-xs">{e.field}</code>, t(`itemsImport.error.${e.message}`)] }))} empty=""
                  />
                </div>
              )}
            </>
          )}
          <div className="flex flex-wrap gap-2.5">
            {checked && checked.valid > 0 && <button type="button" className={primary} disabled={busy} onClick={run}>{t(busy ? "itemsImport.importing" : "itemsImport.confirm", { count: checked.valid })}</button>}
            {checked && <button type="button" className={neutral} disabled={busy} onClick={() => { setChecked(null); setFailure(null); }}>{t("common.cancel")}</button>}
            <FilePick label={t(checked ? "itemsImport.startOver" : busy ? "itemsImport.checking" : "clinic.stock.chooseFile")} busy={busy} onPick={check} />
          </div>
        </div>
      </Panel>
    </div>
  );
}
