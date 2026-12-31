"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Field, inputBase, inputClass } from "@/app/(clinic)/_ui/form";
import { presetsOf, type ReportPeriod } from "@/lib/clinic/reporting/catalogue";
import { useFilter } from "../../../_ui/lists";
import { Dialog, Panel } from "../../../_ui/parts";
import { RangePick, type Days } from "../../../_ui/RangePick";
import { outline, primary } from "../../../_ui/styles";
import { Star } from "./Star";

type Option = { id: string; name: string };
/** The value that means every one: nothing for people and categories, but for clinics nothing is the one that is open. */
const every = (name: Pick["name"]) => (name === "clinic" ? "all" : "");
type Pick = { name: "employee" | "category" | "clinic"; options: Option[]; value: string | null };

/**
 * What a report covers, and what to do with it. Choices wait for "Run Report",
 * which puts them in the address: a report can be bookmarked, sent, and
 * downloaded exactly as it is on screen.
 */
export function General({ report, name, starred, period, days, picks }: { report: string; name: string; starred: boolean; period: ReportPeriod; days: Days; picks: Pick[] }) {
  const t = useTranslations();
  const { set, busy } = useFilter();
  const shown = picks.filter((p) => p.options.length > 0);
  const [cover, setCover] = useState<Days | { preset: string }>(days);
  const [chosen, setChosen] = useState<Record<string, string>>(Object.fromEntries(shown.map((p) => [p.name, p.value ?? ""])));
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const run = () => set({ ...("from" in cover ? { preset: cover.preset === "custom" ? null : cover.preset, from: cover.preset === "custom" ? cover.from : null, to: cover.preset === "custom" ? cover.to : null } : { preset: cover.preset, from: null, to: null }), ...chosen });
  const file = (format?: "xlsx") => {
    const query = new URLSearchParams({ from: days.from, to: days.to, ...Object.fromEntries(shown.flatMap((p) => (p.value ? [[p.name, p.value]] : []))), ...(format && { format }) });
    return `/clinic/reports/${report}/export?${query}`;
  };
  const options = presetsOf(period).map((p) => ({ value: p, label: period === "ahead" ? t("clinic.report.nextDays", { n: Number.parseInt(p, 10) }) : t(`reports.preset.${p}`) }));
  return (
    <Panel title={<span className="flex flex-wrap items-center gap-x-3">{t("clinic.report.general")}<Star words report={report} name={name} on={starred} /></span>} className="print:hidden">
      <div className="flex flex-col gap-3 px-5 pt-1 pb-4">
        <p className="text-sm">{t(`clinic.report.names.${report}.hint`)}</p>
        {period !== "now" && (
          <div className="flex w-full flex-col gap-1 sm:w-72">
            <span className="text-xs text-muted">{t("clinic.report.days")}</span>
            {/* A named stretch keeps its name in the box; what it comes to is under the heading of each table. */}
            <RangePick icon label={t("clinic.report.days")} value={{ ...days, ...cover }} options={options} onPick={setCover} className={`w-full ${inputBase}`} />
          </div>
        )}
        {shown.map((p) => (
          <div key={p.name} className="w-full sm:w-72">
            <Field label={t(`clinic.report.pick.${p.name}`)}>
              <select value={chosen[p.name]} onChange={(e) => setChosen({ ...chosen, [p.name]: e.target.value })} className={inputClass}>
                <option value={every(p.name)}>{t(`clinic.report.pick.all_${p.name}`)}</option>
                {p.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </Field>
          </div>
        ))}
        <div className="flex flex-wrap justify-end gap-2.5">
          <button type="button" className={outline} onClick={(e) => setAt({ x: e.clientX, y: e.clientY })}>{t("clinic.report.export")}</button>
          <button type="button" className={outline} onClick={() => window.print()}>{t("reports.print")}</button>
          <button type="button" className={primary} disabled={busy} onClick={run}>{t("clinic.report.run")}</button>
        </div>
      </div>
      {at && (
        <Dialog title={t("clinic.report.export")} at={at} onClose={() => setAt(null)}>
          <p className="mb-3 text-sm">{t("clinic.report.exportHint")}</p>
          <div className="flex gap-2.5"><a href={file("xlsx")} className={`${primary} flex-1`} onClick={() => setAt(null)}>Excel</a><a href={file()} className={`${outline} flex-1`} onClick={() => setAt(null)}>CSV</a></div>
        </Dialog>
      )}
    </Panel>
  );
}
