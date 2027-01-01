"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass } from "@/app/(clinic)/_ui/form";
import { closedDayAction } from "../../actions";
import type { Failure } from "../../result";
import { Check } from "../../../_ui/fields";
import { Icon } from "../../../_ui/icons";
import { Panel, Refusal } from "../../../_ui/parts";
import { iconButton, outline } from "../../../_ui/styles";
import { longDay } from "../../../_ui/time";

/** Dates the whole clinic is shut, whatever anybody's hours say. */
export function ClosedDays({ days, today, several }: { days: Array<{ day: string; reason: string | null; everywhere: boolean }>; today: string; /** Other clinics may be shut along with this one. */ several: boolean }) {
  const t = useTranslations();
  const locale = useLocale();
  const [day, setDay] = useState("");
  const [reason, setReason] = useState("");
  const [everywhere, setEverywhere] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  const write = (input: { day: string; closed: boolean; reason?: string; everywhere?: boolean }) =>
    start(async () => { const r = await closedDayAction(input); setFailure(r.ok ? null : r); if (r.ok) { setDay(""); setReason(""); } });
  return (
    <Panel title={t("clinic.employee.closedDays")} className="print:hidden">
      <div className="flex flex-col gap-3 px-5 pb-4">
        <p className="text-sm">{t("clinic.employee.closedHint")}</p>
        <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[12rem_1fr_auto]">
          <Field label={t("common.date")}><input type="date" min={today} value={day} onChange={(e) => setDay(e.target.value)} className={inputClass} /></Field>
          <Field label={t("common.reason")}><input value={reason} maxLength={200} placeholder={t("clinic.employee.closedExample")} onChange={(e) => setReason(e.target.value)} className={inputClass} /></Field>
          <button type="button" className={outline} disabled={busy || !day} onClick={() => write({ day, closed: true, reason, everywhere })}>{t("clinic.checkout.add")}</button>
        </div>
        {several && <Check checked={everywhere} onChange={setEverywhere}>{t("clinic.branch.closeAll")}</Check>}
        <Refusal failure={failure} />
      </div>
      <ul className="border-t border-rule">
        {days.map((d) => (
          <li key={d.day} className="flex min-h-12 items-center justify-between gap-2 border-b border-rule pr-3 pl-5 text-sm last:border-b-0">
            <span><span className="font-medium">{longDay(d.day, locale)}</span>{d.reason && <span className="text-muted"> · {d.reason}</span>}{d.everywhere && <span className="text-muted"> · {t("clinic.branch.any")}</span>}</span>
            <button type="button" className={iconButton} disabled={busy} aria-label={t("clinic.employee.openAgain", { day: longDay(d.day, locale) })} onClick={() => write({ day: d.day, closed: false })}><Icon name="trash" size={18} /></button>
          </li>
        ))}
        {days.length === 0 && <li className="p-5 text-center text-sm text-muted italic">{t("clinic.employee.neverClosed")}</li>}
      </ul>
    </Panel>
  );
}
