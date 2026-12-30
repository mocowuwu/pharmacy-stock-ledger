"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { Alert, Field, inputBase, inputClass } from "@/components/ui";
import { RULE_LEVELS } from "@/lib/clinic/enums";
import type { ClinicSettingsInput } from "@/lib/clinic/catalogue";
import { saveSettingsAction } from "../actions";
import type { Failure } from "../result";
import { Check, TimeSelect } from "../../_ui/fields";
import { Panel, pill, plain, Refusal } from "../../_ui/parts";

const RULES = [
  ["ruleOverlap", "overlap"], ["ruleNotWorking", "notWorking"], ["rulePast", "past"],
  ["ruleOddHours", "oddHours"], ["ruleLimitation", "limitation"], ["ruleResource", "resource"],
] as const;

type Settings = Required<ClinicSettingsInput>;

export function SettingsForm({ initial }: { initial: Settings }) {
  const t = useTranslations();
  const [form, setForm] = useState<Settings>(initial);
  const [types, setTypes] = useState((initial.appointmentTypes as string[]).join("\n"));
  const [failure, setFailure] = useState<Failure | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, start] = useTransition();
  const top = useRef<HTMLDivElement>(null);
  const set = (change: Partial<Settings>) => { setForm({ ...form, ...change }); setSaved(false); };
  const number = (key: "onlineMinNoticeHours" | "onlineMaxDays", max: number) => (
    <input
      type="number" min={0} max={max} value={form[key]} className={`tabular ${inputClass}`}
      onChange={(e) => set({ [key]: Math.max(0, Math.min(max, Math.trunc(Number(e.target.value) || 0))) })}
    />
  );
  return (
    <div ref={top} className="flex scroll-mt-24 flex-col gap-4">
      {saved && <Alert tone="notice">{t("clinic.saved")}</Alert>}
      <Refusal failure={failure} />
      <Panel title={t("clinic.settings.hours")}>
        <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-3">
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
        <p className="px-4 pt-3 text-sm text-muted">{t("clinic.settings.rulesHint")}</p>
        <ul className="divide-y divide-rule">
          {RULES.map(([column, rule]) => (
            <li key={column} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
              <span className="min-w-0 flex-1 basis-60">{t(`clinic.settings.rule.${rule}`)}</span>
              <select
                value={form[column]} aria-label={t(`clinic.settings.rule.${rule}`)} className={inputBase}
                onChange={(e) => set({ [column]: e.target.value as Settings["ruleOverlap"] })}
              >
                {RULE_LEVELS.map((level) => <option key={level} value={level}>{t(`clinic.settings.level.${level}`)}</option>)}
              </select>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title={t("clinic.settings.types")}>
        <div className="p-4">
          <Field label={t("clinic.settings.typesHint")}>
            <textarea rows={5} value={types} onChange={(e) => { setTypes(e.target.value); setSaved(false); }} className={inputClass} />
          </Field>
        </div>
      </Panel>
      <Panel title={t("clinic.settings.online")} actions={form.onlineEnabled && initial.onlineEnabled ? <Link href="/book" target="_blank" className={plain}>{t("clinic.settings.openPage")}</Link> : undefined}>
        <div className="flex flex-col gap-3 p-4">
          <Check checked={form.onlineEnabled} onChange={(onlineEnabled) => set({ onlineEnabled })}>{t("clinic.settings.onlineEnabled")}</Check>
          <p className="text-sm text-muted">{t("clinic.settings.onlineHint")}</p>
          {form.onlineEnabled && (
            <>
              <Check checked={form.onlineApproval} onChange={(onlineApproval) => set({ onlineApproval })}>{t("clinic.settings.onlineApproval")}</Check>
              <Check checked={form.onlineShowPrices} onChange={(onlineShowPrices) => set({ onlineShowPrices })}>{t("clinic.settings.onlineShowPrices")}</Check>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label={t("clinic.settings.minNotice")}>{number("onlineMinNoticeHours", 720)}</Field>
                <Field label={t("clinic.settings.maxDays")}>{number("onlineMaxDays", 365)}</Field>
                <Field label={t("clinic.settings.interval")}>
                  <select value={form.onlineIntervalMinutes} onChange={(e) => set({ onlineIntervalMinutes: Number(e.target.value) })} className={inputClass}>
                    {[...new Set([10, 15, 20, 30, 60, form.onlineIntervalMinutes])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{t("clinic.minutes", { n: m })}</option>)}
                  </select>
                </Field>
              </div>
              <Field label={t("clinic.settings.policy")} hint={t("clinic.settings.policyHint")}>
                <textarea rows={4} maxLength={4000} value={form.onlinePolicy ?? ""} onChange={(e) => set({ onlinePolicy: e.target.value })} className={inputClass} />
              </Field>
            </>
          )}
        </div>
      </Panel>
      <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] flex justify-end border-t border-rule bg-background py-3 md:bottom-0">
        <button
          type="button" className={pill} disabled={busy}
          onClick={() => start(async () => {
            const result = await saveSettingsAction({ ...form, appointmentTypes: types.split("\n") });
            setFailure(result.ok ? null : result);
            setSaved(result.ok);
            top.current?.scrollIntoView({ block: "start" });
          })}
        >
          {t("common.save")}
        </button>
      </div>
    </div>
  );
}
