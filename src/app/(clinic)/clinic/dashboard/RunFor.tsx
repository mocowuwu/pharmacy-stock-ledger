"use client";

import { useTranslations } from "next-intl";
import { addDay } from "@/lib/attendance/schedule";
import { PRESETS } from "@/lib/reports/catalogue";
import { useFilter } from "../../_ui/lists";
import { RangePick, type Days } from "../../_ui/RangePick";

/** "Run for: << a day >>": the days the dashboard shows, a step back and a step on. */
export function RunFor({ value, length }: { value: Days; /** How many days one step is. */ length: number }) {
  const t = useTranslations();
  const { set, busy } = useFilter();
  const show = (from: string, to: string) => set({ preset: null, from, to });
  const step = (days: number, sign: string, name: string) => (
    <button type="button" aria-label={t(name)} onClick={() => show(addDay(value.from, days), addDay(value.to, days))} className="inline-flex h-11 w-9 items-center justify-center rounded text-lg tracking-[-0.15em] text-muted hover:bg-black/5 hover:text-foreground pointer-fine:h-9">{sign}</button>
  );
  return (
    <div className={`flex items-center gap-1 text-sm ${busy ? "opacity-70" : ""}`}>
      <span className="text-muted">{t("clinic.dash.runFor")}</span>
      {step(-length, "«", "clinic.dash.earlier")}
      <RangePick
        label={t("clinic.report.days")} value={value} className="min-h-11 max-w-60 rounded-sm bg-surface px-3 pointer-fine:min-h-9"
        options={PRESETS.map((p) => ({ value: p, label: t(`reports.preset.${p}`) }))}
        onPick={(d) => ("from" in d ? show(d.from, d.to) : set({ preset: d.preset === "today" ? null : d.preset, from: null, to: null }))}
      />
      {step(length, "»", "clinic.dash.later")}
    </div>
  );
}
