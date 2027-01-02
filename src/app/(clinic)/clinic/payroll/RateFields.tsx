"use client";

import { useTranslations } from "next-intl";
import { inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import { COMMISSION_MODES, type CommissionRule } from "@/lib/clinic/enums";
import type { ExceptionInput, PayRules } from "@/lib/clinic/payroll";
import { MoneyInput } from "../../_ui/fields";
import { Icon } from "../../_ui/icons";
import { iconButton, plain } from "../../_ui/styles";
import { AddFrom, ProductSearch, type Named } from "../../_ui/pickers";
import { PercentInput } from "../checkout/_parts/Discounts";

export const NO_RULE: CommissionRule = { mode: "none", bps: 0, tiers: [] };
export type Exception = ExceptionInput & { name: string };

/** Nothing, one rate, rupiah each, or a scale that grows with what somebody sold. */
export function RuleField({ label, value, onChange }: { label: string; value: CommissionRule; onChange: (rule: CommissionRule) => void }) {
  const t = useTranslations();
  const scale = value.mode === "sliding" || value.mode === "stepped";
  const tier = (i: number, change: Partial<CommissionRule["tiers"][number]>) => onChange({ ...value, tiers: value.tiers.map((x, j) => (j === i ? { ...x, ...change } : x)) });
  return (
    <fieldset className="flex flex-col gap-2 border-b border-rule pb-4 last:border-0 last:pb-0">
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={value.mode} aria-label={label} className={`${inputClass} sm:w-72`}
          onChange={(e) => {
            const mode = e.target.value as CommissionRule["mode"];
            onChange({ ...value, mode, tiers: value.tiers.length ? value.tiers : [{ from: 0, bps: value.bps }] });
          }}
        >
          {COMMISSION_MODES.map((m) => <option key={m} value={m}>{t(`clinic.payroll.mode.${m}`)}</option>)}
        </select>
        {value.mode === "fixed" && <span className="inline-flex items-center gap-1 text-sm"><PercentInput bps={value.bps} className="w-24!" label={label} onChange={(bps) => onChange({ ...value, bps })} />%</span>}
        {value.mode === "amount" && (
          <span className="inline-flex items-center gap-2 text-sm">
            Rp <MoneyInput value={value.amount ?? 0} label={label} className="w-40" onChange={(amount) => onChange({ ...value, amount: amount ?? 0 })} />
            <span className="text-muted">{t("clinic.payroll.each")}</span>
          </span>
        )}
      </div>
      {scale && (
        <>
          <p className="text-sm text-muted">{t(`clinic.payroll.modeHint.${value.mode}`)}</p>
          <ul className="flex flex-col gap-2">
            {value.tiers.map((x, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="w-24 text-muted">{t("clinic.payroll.salesFrom")}</span>
                <MoneyInput value={x.from} disabled={i === 0} label={t("clinic.payroll.salesFrom")} className="w-40" onChange={(from) => tier(i, { from: from ?? 0 })} />
                <span className="inline-flex items-center gap-1 text-sm"><PercentInput bps={x.bps} className="w-24!" label={t("clinic.payroll.rate")} onChange={(bps) => tier(i, { bps })} />%</span>
                {i > 0 && <button type="button" className={iconButton} aria-label={t("clinic.payroll.removeStep")} onClick={() => onChange({ ...value, tiers: value.tiers.filter((_, j) => j !== i) })}><Icon name="trash" size={18} /></button>}
              </li>
            ))}
          </ul>
          {value.tiers.length < 12 && <button type="button" className={`${plain} -ml-3 self-start`} onClick={() => { const last = value.tiers.at(-1); onChange({ ...value, tiers: [...value.tiers, { from: (last?.from ?? 0) + 5_000_000, bps: last?.bps ?? 0 }] }); }}><Icon name="plus" size={18} /> {t("clinic.payroll.addStep")}</button>}
        </>
      )}
    </fieldset>
  );
}

export function RuleFields({ value, onChange }: { value: PayRules; onChange: (change: Partial<PayRules>) => void }) {
  const t = useTranslations();
  return (
    <div className="flex flex-col gap-4">
      <RuleField label={t("clinic.payroll.onServices")} value={value.service} onChange={(service) => onChange({ service })} />
      <RuleField label={t("clinic.payroll.onProducts")} value={value.product} onChange={(product) => onChange({ product })} />
      <RuleField label={t("clinic.payroll.onPackages")} value={value.packageSale} onChange={(packageSale) => onChange({ packageSale })} />
    </div>
  );
}

/** Single services and products paid at their own rate, percent or rupiah each. */
export function ExceptionFields({ list, services, onChange }: { list: Exception[]; services: Named[]; onChange: (list: Exception[]) => void }) {
  const t = useTranslations();
  const change = (i: number, next: Partial<Exception>) => onChange(list.map((x, j) => (j === i ? { ...x, ...next } : x)));
  const known = new Set(list.map((x) => x.serviceId ?? x.itemId));
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {list.map((x, i) => (
          <li key={x.serviceId ?? x.itemId} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 basis-48">{x.name}</span>
            <select value={x.percent ? "percent" : "amount"} aria-label={t("clinic.payroll.rateKind", { name: x.name })} className={inputBase} onChange={(e) => change(i, { percent: e.target.value === "percent", value: 0 })}>
              <option value="percent">{t("clinic.payroll.asPercent")}</option>
              <option value="amount">{t("clinic.payroll.asAmount")}</option>
            </select>
            {x.percent
              ? <span className="inline-flex items-center gap-1 text-sm"><PercentInput bps={x.value} className="w-24!" label={x.name} onChange={(value) => change(i, { value })} />%</span>
              : <MoneyInput value={x.value} label={x.name} className="w-36" onChange={(value) => change(i, { value: value ?? 0 })} />}
            <button type="button" className={iconButton} aria-label={t("clinic.checkout.remove", { name: x.name })} onClick={() => onChange(list.filter((_, j) => j !== i))}><Icon name="trash" size={18} /></button>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <AddFrom label={t("clinic.payroll.addService")} options={services.filter((s) => !known.has(s.id))} onPick={(s) => onChange([...list, { serviceId: s.id, itemId: null, name: s.name, percent: true, value: 0 }])} />
        <ProductSearch placeholder={t("clinic.payroll.addProduct")} onPick={(p) => { if (!known.has(p.id)) onChange([...list, { serviceId: null, itemId: p.id, name: p.name, percent: true, value: 0 }]); }} />
      </div>
    </div>
  );
}
