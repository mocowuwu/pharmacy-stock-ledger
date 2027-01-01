"use client";

import { useRef, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatMoney } from "@/lib/format/money";
import { saleTotals } from "@/lib/stock/totals";
import type { Failure } from "../../../result";
import { addPanelEntryAction, findPanelItemsAction } from "../../../stock-actions";
import { Combo } from "../../../../_ui/Combo";
import { Check, MoneyInput } from "../../../../_ui/fields";
import { Alert, Field, inputClass } from "../../../../_ui/form";
import { Panel, Refusal, SaveBar } from "../../../../_ui/parts";
import { column, primary } from "../../../../_ui/styles";

const NOTHING = { itemCode: "", itemName: "", unit: "", qty: "", notes: "" };
type Tax = { enabled: boolean; mode: "inclusive" | "exclusive"; defaultOn: boolean; rates: Array<{ rateBps: number; effectiveFrom: string; effectiveTo: string | null }> };

/**
 * One item of an order placed for a doctor. A surat pesanan lists several, so
 * the order, the day and who it is for stay after a save and the item goes.
 */
export function OrderForm({ today, pharmacists, self, tax, held }: { today: string; pharmacists: Array<{ id: string; fullName: string }>; self: string; tax: Tax; held: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const [form, setForm] = useState({ entryDate: today, orderRef: "", destination: "", partnerName: "", pharmacistId: self, ...NOTHING });
  const [cost, setCost] = useState<number | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  const [taxed, setTaxed] = useState(tax.enabled && tax.defaultOn);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [done, setDone] = useState<{ number: string; pending: boolean } | null>(null);
  const [busy, start] = useTransition();
  const top = useRef<HTMLDivElement>(null);
  const set = (change: Partial<typeof form>) => { setDone(null); setForm((f) => ({ ...f, ...change })); };
  const text = (key: Exclude<keyof typeof form, "pharmacistId" | "entryDate">, max: number, required = false, hint?: string, placeholder?: string) => (
    <Field label={t(`panel.${key}`)} required={required} hint={hint}><input value={form[key]} onChange={(e) => set({ [key]: e.target.value })} maxLength={max} autoComplete="off" placeholder={placeholder} className={inputClass} /></Field>
  );
  // The rate that counts is the one in force on the order's own day; the server picks it the same way.
  const rate = tax.enabled ? tax.rates.find((r) => r.effectiveFrom <= form.entryDate && (r.effectiveTo === null || r.effectiveTo >= form.entryDate)) : undefined;
  const qty = Number(form.qty) || 0;
  const totals = qty > 0 && price ? saleTotals([{ qty, unitPrice: price, taxExempt: false }], 0, taxed && rate ? { mode: tax.mode, rateBps: rate.rateBps } : null) : null;
  const complete = [form.entryDate, form.orderRef, form.destination, form.itemCode, form.itemName, form.unit].every((v) => v.trim()) && qty > 0 && cost != null && price != null;
  const save = () => start(async () => {
    const r = await addPanelEntryAction({ ...form, unitCost: String(cost ?? ""), unitPrice: String(price ?? ""), taxed: taxed ? "on" : "" });
    if (!r.ok) { setDone(null); return setFailure(r); }
    setFailure(null); setForm((f) => ({ ...f, ...NOTHING })); setCost(null); setPrice(null); setDone(r.data);
    top.current?.scrollIntoView({ block: "start" });
  });
  return (
    <div ref={top} className={`${column} scroll-mt-32`}>
      {done && <div role="status"><Alert tone={done.pending ? "warning" : "notice"}>{t(done.pending ? "panel.savedPending" : "panel.saved", { number: done.number })}</Alert></div>}
      <p className="text-sm text-muted">{t("panel.newEntryHint")}{held && ` ${t("panel.needsApprovalHint")}`}</p>
      <Panel title={t("panel.sectionOrder")}>
        <div className="grid gap-4 px-5 pt-1 pb-5 sm:grid-cols-2">
          {text("orderRef", 60, true, t("panel.orderRefHint"), t("panel.orderRefPlaceholder"))}
          <Field label={t("panel.entryDate")} required><input type="date" max={today} value={form.entryDate} onChange={(e) => set({ entryDate: e.target.value })} className={inputClass} /></Field>
          {text("destination", 120, true, undefined, t("panel.destinationPlaceholder"))}
          {text("partnerName", 120, false, undefined, t("panel.partnerNamePlaceholder"))}
        </div>
      </Panel>
      <Panel title={t("panel.sectionItem")}>
        <div className="grid gap-4 px-5 pt-1 pb-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label={t("panel.itemSearch")} hint={t("panel.itemSearchHint")}>
              <Combo
                label={t("panel.itemSearch")} placeholder={t("clinic.product.search")}
                find={async (q) => { const r = await findPanelItemsAction(q); return r.ok ? r.data.map((i) => ({ id: JSON.stringify([i.code, i.name, i.unit]), name: i.name, note: i.code })) : []; }}
                onPick={(c) => { const [itemCode, itemName, unit] = JSON.parse(c.id) as [string, string, string]; set({ itemCode, itemName, unit }); }}
              />
            </Field>
          </div>
          <div className="sm:col-span-2">{text("itemName", 200, true)}</div>
          {text("itemCode", 40, true)}
          {text("unit", 20, true, undefined, t("panel.unitPlaceholder"))}
        </div>
      </Panel>
      <Panel title={t("panel.sectionPrice")}>
        <div className="grid gap-4 px-5 pt-1 pb-5 sm:grid-cols-3">
          <Field label={t("panel.qty")} required><input value={form.qty} onChange={(e) => set({ qty: e.target.value.replace(/\D/gu, "").slice(0, 7) })} inputMode="numeric" className={`${inputClass} tabular`} /></Field>
          <Field label={t("panel.unitCost")} required><MoneyInput value={cost} onChange={setCost} label={t("panel.unitCost")} /></Field>
          <Field label={t("panel.unitPrice")} required><MoneyInput value={price} onChange={setPrice} label={t("panel.unitPrice")} /></Field>
          {tax.enabled && (
            <div className="sm:col-span-3">
              <Check checked={taxed} onChange={setTaxed}>{rate ? t("panel.taxCheckbox", { rate: `${(rate.rateBps / 100).toLocaleString(locale)}%` }) : t("panel.taxCheckboxPlain")}</Check>
              <p className={`text-xs ${taxed && !rate ? "text-critical" : "text-muted"}`}>{t(taxed && !rate ? "panel.taxNoRate" : tax.mode === "exclusive" ? "panel.taxOnTopNote" : "panel.taxInsideNote")}</p>
            </div>
          )}
          {totals && (
            <p className="flex flex-wrap justify-between gap-2 border-t border-rule pt-3 sm:col-span-3">
              <span>{t("panel.lineTotal")}{taxed && rate && <span className="block text-xs text-muted">{tax.mode === "exclusive" ? t("panel.taxPreviewTop", { tax: formatMoney(totals.taxAmount), total: formatMoney(totals.total) }) : t("panel.taxPreviewInside", { tax: formatMoney(totals.taxAmount) })}</span>}</span>
              <span className="tabular text-lg">{formatMoney(qty * price!)}</span>
            </p>
          )}
        </div>
      </Panel>
      <Panel>
        <div className="grid gap-4 px-5 pt-4 pb-5 sm:grid-cols-2">
          <Field label={t("panel.pharmacist")}><select value={form.pharmacistId} onChange={(e) => set({ pharmacistId: e.target.value })} className={inputClass}><option value="">{t("panel.pharmacistNone")}</option>{pharmacists.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select></Field>
          {text("notes", 500)}
        </div>
      </Panel>
      <Refusal failure={failure} />
      <SaveBar><button type="button" className={primary} disabled={busy || !complete} onClick={save}>{t("common.save")}</button></SaveBar>
    </div>
  );
}
