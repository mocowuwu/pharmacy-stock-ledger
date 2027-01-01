"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { code128 } from "@/lib/format/code128";
import { formatMoney } from "@/lib/format/money";
import { Check, CountInput } from "../../../../_ui/fields";
import { Icon } from "../../../../_ui/icons";
import { Panel } from "../../../../_ui/parts";
import { column, iconButton, primary } from "../../../../_ui/styles";
import { ItemSearch } from "../../../orders/ItemSearch";

type Row = { id: string; name: string; price: number; barcode: string; qty: number };

/** Millimetres. The first three are common rolls; the last is three across on A4. */
const SIZES = {
  small: { width: 54, height: 25, sheet: false },
  medium: { width: 57, height: 32, sheet: false },
  long: { width: 89, height: 28, sheet: false },
  sheet: { width: 63, height: 30, sheet: true },
} as const;
type Size = keyof typeof SIZES;

export function Labels({ initial, business }: { initial: Row[]; business: string }) {
  const t = useTranslations();
  const [rows, setRows] = useState(initial);
  const [size, setSize] = useState<Size>("medium");
  const [show, setShow] = useState({ business: true, price: true, barcode: true });
  const { width, height, sheet } = SIZES[size];
  const count = rows.reduce((sum, r) => sum + r.qty, 0);
  const page = sheet ? "@page { size: A4; margin: 10mm; }" : `@page { size: ${width}mm ${height}mm; margin: 0; }`;
  return (
    <div className={`${column} print:block print:max-w-none print:p-0`}>
      <style>{`@media print { ${page} }`}</style>
      <Panel className="print:hidden">
        <div className="flex flex-col gap-4 px-5 py-5">
          <ItemSearch onPick={(i) => setRows((all) => (all.some((r) => r.id === i.id) ? all : [...all, { id: i.id, name: i.name, price: i.price, barcode: i.barcode, qty: 1 }]))} />
          {rows.length > 0 && (
            <ul className="divide-y divide-rule">
              {rows.map((r) => (
                <li key={r.id} className="flex items-center gap-2 py-1.5 text-sm">
                  <span className="min-w-0 flex-1">{r.name}<span className="tabular block text-muted">{formatMoney(r.price)} · {r.barcode}</span></span>
                  <CountInput value={r.qty} min={1} max={200} className="w-20" label={`${t("common.quantity")}: ${r.name}`} onChange={(qty) => setRows(rows.map((x) => (x === r ? { ...x, qty } : x)))} />
                  <button type="button" className={iconButton} aria-label={t("clinic.checkout.remove", { name: r.name })} onClick={() => setRows(rows.filter((x) => x !== r))}><Icon name="trash" size={18} /></button>
                </li>
              ))}
            </ul>
          )}
          <Field label={t("clinic.label.size")} hint={t("clinic.label.sizeHint")}>
            <select value={size} onChange={(e) => setSize(e.target.value as Size)} className={inputClass}>
              {(Object.keys(SIZES) as Size[]).map((s) => <option key={s} value={s}>{t(s === "sheet" ? "clinic.label.onSheet" : "clinic.label.onRoll", { width: SIZES[s].width, height: SIZES[s].height })}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-3">
            <Check checked={show.business} onChange={(on) => setShow({ ...show, business: on })}>{t("clinic.label.business")}</Check>
            <Check checked={show.price} onChange={(on) => setShow({ ...show, price: on })}>{t("common.price")}</Check>
            <Check checked={show.barcode} onChange={(on) => setShow({ ...show, barcode: on })}>{t("clinic.label.barcode")}</Check>
          </div>
          <button type="button" className={`${primary} self-start`} disabled={count === 0} onClick={() => window.print()}>{t("clinic.label.print", { n: count })}</button>
        </div>
      </Panel>
      {count > 0 && (
        <div className="flex flex-wrap gap-2 print:gap-0">
          {rows.flatMap((r) => Array.from({ length: r.qty }, (_, i) => (
            <Label key={`${r.id}-${i}`} row={r} width={width} height={height} sheet={sheet} business={show.business ? business : null} price={show.price} barcode={show.barcode} hidden={i > 0} />
          )))}
        </div>
      )}
    </div>
  );
}

/** One label. On screen only the first of each is drawn; on paper all of them. */
function Label({ row, width, height, sheet, business, price, barcode, hidden }: {
  row: Row; width: number; height: number; sheet: boolean; business: string | null; price: boolean; barcode: boolean; hidden: boolean;
}) {
  const bars = barcode ? code128(row.barcode) : null;
  return (
    <div
      className={`flex flex-col overflow-hidden bg-white text-black break-inside-avoid ${hidden ? "hidden print:flex" : ""} rounded-sm border border-rule print:rounded-none ${sheet ? "print:border-dashed print:border-neutral-300" : "break-after-page print:border-0"}`}
      style={{ width: `${width}mm`, height: `${height}mm`, padding: "1.5mm 2mm", fontSize: "8pt", lineHeight: 1.15 }}
    >
      {business && <span className="truncate" style={{ fontSize: "6.5pt" }}>{business}</span>}
      <span className="line-clamp-2 font-semibold">{row.name}</span>
      {price && <span className="tabular font-bold" style={{ fontSize: height > 28 ? "13pt" : "11pt" }}>{formatMoney(row.price)}</span>}
      {bars && (
        <span className="mt-auto flex min-h-0 flex-1 flex-col justify-end">
          <svg viewBox={`0 0 ${bars.width} 30`} preserveAspectRatio="none" shapeRendering="crispEdges" className="min-h-0 w-full flex-1" style={{ maxHeight: "11mm" }} aria-hidden="true">
            {bars.bars.map((b) => <rect key={b.x} x={b.x} y={0} width={b.width} height={30} />)}
          </svg>
          <span className="tabular text-center" style={{ fontSize: "6.5pt" }}>{row.barcode}</span>
        </span>
      )}
    </div>
  );
}
