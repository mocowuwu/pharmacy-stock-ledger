"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { EmployeePayInput } from "@/lib/clinic/payroll";
import { savePayAction } from "../../../actions";
import { ExceptionFields, NO_RULE, RuleFields, type Exception } from "../../../payroll/RateFields";
import { Check, MoneyInput } from "../../../../_ui/fields";
import { PercentInput } from "../../../checkout/_parts/Discounts";
import { SaveLine } from "../../../../_ui/OptionForm";
import { Panel } from "../../../../_ui/parts";
import type { Named } from "../../../../_ui/pickers";

export function PayForm({ userId, pay, profiles, services, exceptions }: {
  userId: string; pay: Omit<EmployeePayInput, "userId" | "exceptions"> | null; profiles: Named[]; services: Named[]; exceptions: Exception[];
}) {
  const t = useTranslations();
  const [form, setForm] = useState({
    hourly: pay?.hourly ?? null, fixed: pay?.fixed ?? 0, higherOf: pay?.higherOf ?? false, profileId: pay?.profileId ?? null,
    service: pay?.service ?? NO_RULE, product: pay?.product ?? NO_RULE, packageSale: pay?.packageSale ?? NO_RULE, exceptions,
    cutServiceBps: pay?.cutServiceBps ?? 0, cutProductBps: pay?.cutProductBps ?? 0,
  });
  const [dirty, setDirty] = useState(false);
  const set = (change: Partial<typeof form>) => { setForm({ ...form, ...change }); setDirty(true); };
  return (
    <>
      <Panel title={t("clinic.payroll.wage")}>
        <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-2">
          <Field label={t("clinic.payroll.hourly")} hint={t("clinic.payroll.hourlyHint")}><MoneyInput value={form.hourly} label={t("clinic.payroll.hourly")} onChange={(hourly) => set({ hourly })} /></Field>
          <Field label={t("clinic.payroll.fixed")} hint={t("clinic.payroll.fixedHint")}><MoneyInput value={form.fixed} label={t("clinic.payroll.fixed")} onChange={(fixed) => set({ fixed: fixed ?? 0 })} /></Field>
          <div className="sm:col-span-2"><Check checked={form.higherOf} disabled={form.hourly == null} onChange={(higherOf) => set({ higherOf })}>{t("clinic.payroll.higherOf")}</Check></div>
        </div>
      </Panel>
      <Panel title={t("clinic.payroll.commission")}>
        <div className="flex flex-col gap-4 px-5 pt-1 pb-5">
          <Field label={t("clinic.payroll.profile")}>
            <select value={form.profileId ?? ""} onChange={(e) => set({ profileId: e.target.value || null })} className={inputClass}>
              <option value="">{t("clinic.payroll.ownRates")}</option>
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          {!form.profileId && <RuleFields value={form} onChange={set} />}
        </div>
      </Panel>
      <Panel title={t("clinic.payroll.cut")}>
        <div className="flex flex-col gap-3 px-5 pb-5">
          <p className="text-sm">{t("clinic.payroll.cutHint")}</p>
          <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2">
            {(["cutServiceBps", "cutProductBps"] as const).map((key) => (
              <Field key={key} label={t(`clinic.payroll.${key}`)}>
                <span className="flex items-center gap-1 text-sm"><PercentInput bps={form[key]} className="w-24!" label={t(`clinic.payroll.${key}`)} onChange={(bps) => set({ [key]: bps })} />%</span>
              </Field>
            ))}
          </div>
        </div>
      </Panel>
      <Panel title={t("clinic.payroll.exceptions")}>
        <div className="flex flex-col gap-3 px-5 pb-5">
          <p className="text-sm">{t("clinic.payroll.exceptionsHint")}</p>
          <ExceptionFields list={form.exceptions} services={services} onChange={(list) => set({ exceptions: list })} />
        </div>
      </Panel>
      <SaveLine
        dirty={dirty} onSaved={() => setDirty(false)}
        save={() => savePayAction({ userId, ...form, exceptions: form.exceptions.map(({ serviceId, itemId, percent, value }) => ({ serviceId, itemId, percent, value })) })}
      />
    </>
  );
}
