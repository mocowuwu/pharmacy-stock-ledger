"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Alert, Field, inputClass } from "@/app/(clinic)/_ui/form";
import type { SettingsInput } from "@/lib/dal/settings";
import { changeSettingsAction } from "../../setup-actions";
import { Switch } from "../../../_ui/fields";
import { SaveLine } from "../../../_ui/OptionForm";
import { Panel } from "../../../_ui/parts";

type Form = Partial<SettingsInput>;
type Flag = { [K in keyof SettingsInput]: SettingsInput[K] extends boolean ? K : never }[keyof SettingsInput];

export function PharmacyForm({ switches, initial, taxOn }: { switches: Array<{ key: string; column: Flag }>; initial: Form; taxOn: boolean }) {
  const t = useTranslations();
  const [form, setForm] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const set = (change: Form) => { setForm((f) => ({ ...f, ...change })); setDirty(true); };
  const flag = (column: Flag, label: string, hint: string) => (
    <Switch key={column} on={form[column] === true} onChange={(on) => set({ [column]: on })}><span className="font-medium">{label}</span><span className="block text-muted">{hint}</span></Switch>
  );
  return (
    <>
      <Panel title={t("settings.modules")}>
        <div className="flex flex-col gap-3 px-5 pb-5">
          <p className="text-sm">{t("settings.modulesHint")}</p>
          {switches.map(({ key, column }) => flag(column, t(`settings.module.${key}`), t(`settings.module.${key}Hint`)))}
        </div>
      </Panel>
      <Panel title={t("settings.receipt")}>
        <div className="grid grid-cols-1 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-2">
          <Field label={t("settings.receiptLocale")} hint={t("settings.receiptLocaleHint")}>
            <select value={form.receiptLocale} onChange={(e) => set({ receiptLocale: e.target.value === "en" ? "en" : "id" })} className={inputClass}>
              <option value="id">Bahasa Indonesia</option>
              <option value="en">English</option>
            </select>
          </Field>
          <Field label={t("settings.receiptFooter")}><input value={form.receiptFooter ?? ""} maxLength={300} onChange={(e) => set({ receiptFooter: e.target.value })} className={inputClass} /></Field>
        </div>
      </Panel>
      <Panel title={t("settings.returns")}><div className="px-5 pb-5">{flag("allowReturnRestock", t("settings.allowRestock"), t("settings.allowRestockHint"))}</div></Panel>
      <Panel title={t("settings.stockSection")}><div className="px-5 pb-5">{flag("allowNegativeStock", t("settings.allowNegative"), t("settings.allowNegativeHint"))}</div></Panel>
      <Panel title={t("settings.panelSection")}>
        <div className="flex flex-col gap-3 px-5 pb-5">
          {flag("panelTaxDefault", t("settings.panelTaxDefault"), t("settings.panelTaxDefaultHint"))}
          {form.panelTaxDefault && !taxOn && <Alert tone="warning">{t("settings.panelTaxNeedsTax")}</Alert>}
          {flag("panelApprovalRequired", t("settings.panelApproval"), t("settings.panelApprovalHint"))}
        </div>
      </Panel>
      <SaveLine dirty={dirty} save={() => changeSettingsAction(form)} onSaved={() => setDirty(false)} />
    </>
  );
}
