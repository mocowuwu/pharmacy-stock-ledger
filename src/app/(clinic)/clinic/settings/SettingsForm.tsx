"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import { RULE_LEVELS } from "@/lib/clinic/enums";
import type { ClinicSettingsInput } from "@/lib/clinic/catalogue";
import { saveSettingsAction } from "../actions";
import { TimeSelect } from "../../_ui/fields";
import { SaveLine } from "../../_ui/OptionForm";
import { Panel } from "../../_ui/parts";

const RULES = [
  ["ruleOverlap", "overlap"], ["ruleNotWorking", "notWorking"], ["rulePast", "past"],
  ["ruleOddHours", "oddHours"], ["ruleLimitation", "limitation"], ["ruleResource", "resource"],
] as const;

type Settings = Required<ClinicSettingsInput>;

export function SettingsForm({ initial }: { initial: Settings }) {
  const t = useTranslations();
  const [form, setForm] = useState<Settings>(initial);
  const [dirty, setDirty] = useState(false);
  const set = (change: Partial<Settings>) => { setForm({ ...form, ...change }); setDirty(true); };
  return (
    <>
      <Panel title={t("clinic.settings.hours")}>
        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5 px-5 pt-1 pb-5 sm:grid-cols-3">
          <Field label={t("clinic.settings.dayStart")}><TimeSelect value={form.dayStart} step={30} label={t("clinic.settings.dayStart")} onChange={(dayStart) => set({ dayStart })} /></Field>
          <Field label={t("clinic.settings.dayEnd")}><TimeSelect value={form.dayEnd} step={30} label={t("clinic.settings.dayEnd")} onChange={(dayEnd) => set({ dayEnd })} /></Field>
          <Field label={t("clinic.settings.slot")}>
            <select value={form.slotMinutes} onChange={(e) => set({ slotMinutes: Number(e.target.value) })} className={inputClass}>
              {[...new Set([5, 10, 15, 20, 30, 60, form.slotMinutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{t("clinic.minutes", { n: m })}</option>)}
            </select>
          </Field>
        </div>
      </Panel>
      <Panel title={t("clinic.settings.rules")}>
        <div className="px-5 pb-4">
          <p className="mb-2 text-sm">{t("clinic.settings.rulesHint")}</p>
          <ul>
            {RULES.map(([column, rule]) => (
              <li key={column} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                <span className="min-w-0 flex-1 basis-60">{t(`clinic.settings.rule.${rule}`)}</span>
                <select value={form[column]} aria-label={t(`clinic.settings.rule.${rule}`)} className={inputBase} onChange={(e) => set({ [column]: e.target.value as Settings["ruleOverlap"] })}>
                  {RULE_LEVELS.map((level) => <option key={level} value={level}>{t(`clinic.settings.level.${level}`)}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </div>
      </Panel>
      <SaveLine dirty={dirty} save={() => saveSettingsAction(form)} onSaved={() => setDirty(false)} />
    </>
  );
}
