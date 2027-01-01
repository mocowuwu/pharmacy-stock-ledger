"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { DOSAGE_FORMS } from "@/lib/catalogue/enums";
import type { Failure } from "../../result";
import { saveProductAction } from "../../stock-actions";
import { Check, MoneyInput } from "../../../_ui/fields";
import { Alert, Field, inputClass } from "../../../_ui/form";
import { Panel, Refusal, SaveBar } from "../../../_ui/parts";
import { column, neutral, primary } from "../../../_ui/styles";

export type ProductValues = {
  genericName: string; brandName: string; strength: string; form: string; unit: string; drugClass: string; categoryId: string; packSize: string; nie: string;
  defaultPrice: number | null; reorderPoint: string; reorderQty: string; minShelfLifeDays: string; isTaxExempt: boolean; code: string; notes: string;
};

/** Adding a product and changing one: the same fields, checked by the same rules as the pharmacy's own form. */
export function ProductForm({ id, initial, categories, drugClasses, canPrice, tax }: {
  id: string | null; initial: ProductValues; categories: Array<{ id: string; name: string }>; drugClasses: string[]; canPrice: boolean; tax: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const first = useRef<HTMLInputElement>(null);
  const set = (change: Partial<ProductValues>) => setForm((f) => ({ ...f, ...change }));
  const wrong = (name: string) => { const code = failure?.fields?.[name]; return code ? t(`errors.${code}`) : undefined; };
  const text = (key: "genericName" | "brandName" | "strength" | "unit" | "nie" | "code", label: string, extra: { hint?: string; required?: boolean; max?: number } = {}) => (
    <Field label={label} hint={extra.hint} required={extra.required} error={wrong(key)}>
      <input ref={key === "genericName" ? first : undefined} value={form[key]} onChange={(e) => set({ [key]: e.target.value })} maxLength={extra.max ?? 200} autoComplete="off" className={inputClass} />
    </Field>
  );
  const whole = (key: "packSize" | "reorderPoint" | "reorderQty" | "minShelfLifeDays", label: string, hint?: string) => (
    <Field label={label} hint={hint} error={wrong(key)}>
      <input value={form[key]} onChange={(e) => set({ [key]: e.target.value.replace(/\D/gu, "").slice(0, 7) })} inputMode="numeric" className={`${inputClass} tabular`} />
    </Field>
  );
  const save = (another: boolean) => start(async () => {
    const { defaultPrice, isTaxExempt, ...rest } = form;
    const r = await saveProductAction(id, { ...rest, defaultPrice: defaultPrice ? String(defaultPrice) : "", isTaxExempt: isTaxExempt ? "true" : "" });
    if (!r.ok) { setAdded(null); return setFailure(r); }
    setFailure(null);
    if (!another) return router.push(`/clinic/products/${r.data.id}`);
    // A shelf of the same kind is typed in one after another: what those share stays.
    setAdded(r.data.name);
    setForm({ ...initial, categoryId: form.categoryId, form: form.form, drugClass: form.drugClass, unit: form.unit });
    window.scrollTo({ top: 0 });
    first.current?.focus();
  });
  return (
    <div className={column}>
      {added && <div role="status"><Alert tone="notice">{t("items.created", { name: added })}</Alert></div>}
      <Panel title={t("clinic.product.details")}>
        <div className="grid gap-4 px-5 pt-1 pb-5 sm:grid-cols-2">
          <div className="sm:col-span-2">{text("genericName", t("items.genericName"), { required: true })}</div>
          {text("brandName", t("items.brandName"))}
          {text("strength", t("items.strength"), { hint: t("items.strengthHint") })}
          <Field label={t("items.form")} required error={wrong("form")}><select value={form.form} onChange={(e) => set({ form: e.target.value })} className={inputClass}>{DOSAGE_FORMS.map((f) => <option key={f} value={f}>{t(`dosageForm.${f}`)}</option>)}</select></Field>
          {text("unit", t("items.unit"), { hint: t("items.unitHint"), required: true, max: 40 })}
          <Field label={t("items.drugClass")} required error={wrong("drugClass")}><select value={form.drugClass} onChange={(e) => set({ drugClass: e.target.value })} className={inputClass}>{drugClasses.map((c) => <option key={c} value={c}>{t(`drugClass.${c}`)}</option>)}</select></Field>
          <Field label={t("items.category")} error={wrong("categoryId")}><select value={form.categoryId} onChange={(e) => set({ categoryId: e.target.value })} className={inputClass}><option value="">–</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          {whole("packSize", t("items.packSize"), t("items.packSizeHint"))}
          {text("nie", t("items.nie"), { hint: t("items.nieHint") })}
        </div>
      </Panel>
      <Panel title={t("clinic.stock.priceAndStock")}>
        <div className="grid gap-4 px-5 pt-1 pb-5 sm:grid-cols-2">
          <Field label={t("items.defaultPrice")} hint={canPrice ? undefined : t("clinic.stock.noPriceRight")} error={wrong("defaultPrice")}><MoneyInput value={form.defaultPrice} onChange={(defaultPrice) => set({ defaultPrice })} disabled={!canPrice} label={t("items.defaultPrice")} /></Field>
          {whole("reorderPoint", t("items.reorderPoint"), t("items.reorderPointHint"))}
          {whole("reorderQty", t("items.reorderQty"))}
          {whole("minShelfLifeDays", t("items.minShelfLife"), t("items.minShelfLifeHint"))}
          {(tax || form.isTaxExempt) && <Check checked={form.isTaxExempt} onChange={(isTaxExempt) => set({ isTaxExempt })}>{t("items.taxExempt")}</Check>}
        </div>
      </Panel>
      <Panel>
        <div className="grid gap-4 px-5 pt-4 pb-5 sm:grid-cols-2">
          {text("code", t("items.code"), { hint: t("items.codeHint"), max: 32 })}
          <div className="sm:col-span-2"><Field label={t("items.notes")} error={wrong("notes")}><textarea value={form.notes} onChange={(e) => set({ notes: e.target.value })} rows={2} maxLength={2000} className={inputClass} /></Field></div>
        </div>
      </Panel>
      <Refusal failure={failure} />
      <SaveBar>
        {!id && <button type="button" className={neutral} disabled={busy} onClick={() => save(true)}>{t("items.saveAndNew")}</button>}
        <button type="button" className={primary} disabled={busy} onClick={() => save(false)}>{t("common.save")}</button>
      </SaveBar>
    </div>
  );
}
