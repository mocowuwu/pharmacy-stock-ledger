"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { ScanButton } from "@/components/BarcodeScanner";
import type { Failure } from "../../result";
import { addBarcodeAction, removeBarcodeAction } from "../../stock-actions";
import { inputBase } from "../../../_ui/form";
import { Icon } from "../../../_ui/icons";
import { Panel, Refusal } from "../../../_ui/parts";
import { iconButton, outline, scanButton } from "../../../_ui/styles";

/** Every code this product is known by. A box and the strip inside it can each have their own. */
export function Barcodes({ itemId, codes, edit }: { itemId: string; codes: Array<{ id: string; barcode: string; packSize: number | null; note: string | null }>; edit: boolean }) {
  const t = useTranslations();
  const [code, setCode] = useState("");
  const [pack, setPack] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const add = (barcode: string) => start(async () => {
    const r = await addBarcodeAction(itemId, { barcode: barcode.trim(), packSize: pack, note: "" });
    setFailure(r.ok ? null : { ...r, error: r.fields ? `errors.${Object.values(r.fields)[0]}` : r.error });
    if (r.ok) { setCode(""); setPack(""); }
  });
  return (
    <Panel title={t("items.barcodes")}>
      <div className="flex flex-col gap-3 px-5 pt-1 pb-5 text-sm">
        {codes.length === 0 ? <p className="text-muted">{t("items.noBarcodes")}</p> : (
          <ul className="divide-y divide-rule">
            {codes.map((c) => (
              <li key={c.id} className="flex min-h-11 items-center justify-between gap-3 pointer-fine:min-h-9">
                <span><span className="tabular">{c.barcode}</span> <span className="text-muted">{[c.packSize && t("items.packOf", { count: c.packSize }), c.note].filter(Boolean).join(" · ")}</span></span>
                {edit && <button type="button" className={iconButton} disabled={busy} aria-label={`${t("items.remove")}: ${c.barcode}`} title={t("items.remove")} onClick={() => start(async () => { const r = await removeBarcodeAction(c.id); setFailure(r.ok ? null : r); })}><Icon name="close" size={16} /></button>}
              </li>
            ))}
          </ul>
        )}
        {edit && (
          <div className="flex flex-wrap gap-2">
            <input value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && code.trim()) { e.preventDefault(); add(code); } }} maxLength={64} autoComplete="off" placeholder={t("items.barcodeValue")} aria-label={t("items.barcodeValue")} className={`${inputBase} min-w-0 flex-1 basis-48`} />
            <input value={pack} onChange={(e) => setPack(e.target.value.replace(/\D/gu, "").slice(0, 5))} inputMode="numeric" placeholder={t("items.packSize")} aria-label={t("items.packSize")} className={`${inputBase} tabular w-36`} />
            <ScanButton onScan={setCode} className={scanButton} />
            <button type="button" className={outline} disabled={busy || code.trim().length < 4} onClick={() => add(code)}>{t("items.addBarcode")}</button>
          </div>
        )}
        <Refusal failure={failure} />
      </div>
    </Panel>
  );
}
