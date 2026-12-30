"use client";

import { useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatClock } from "@/lib/attendance/schedule";
import type { WeekInput } from "@/lib/clinic/catalogue";
import { clearShiftDayAction, saveWeekAction } from "../../../actions";
import type { Failure } from "../../../result";
import { Check, HoursFields, type Hours } from "../../../../_ui/fields";
import { Icon } from "../../../../_ui/icons";
import { Records } from "../../../../_ui/lists";
import { SaveLine } from "../../../../_ui/OptionForm";
import { Panel, Refusal } from "../../../../_ui/parts";
import { iconButton, plain } from "../../../../_ui/styles";
import { offReason, shortDay, weekdayName } from "../../../../_ui/time";
import { ShiftDialog, USUAL_SHIFT } from "../../schedule/ShiftDialog";

export function WeekForm({ userId, initial }: { userId: string; initial: WeekInput }) {
  const t = useTranslations();
  const locale = useLocale();
  const [week, setWeek] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const put = (next: WeekInput) => { setWeek(next); setDirty(true); };
  return (
    <>
      <Panel title={t("clinic.employee.week")} className="order-first">
        <ul className="px-5 pb-3">
          {[1, 2, 3, 4, 5, 6, 7].map((weekday) => {
            const shift = week.find((d) => d.weekday === weekday);
            const name = weekdayName(weekday, locale, "long");
            const write = (h: Hours | null) =>
              put([...week.filter((d) => d.weekday !== weekday), ...(h ? [{ weekday, startMinute: h.start, endMinute: h.end, breakStart: h.breakStart, breakEnd: h.breakEnd }] : [])]);
            return (
              <li key={weekday} className="flex min-h-13 flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule py-1.5 last:border-b-0">
                <span className="w-32"><Check checked={shift != null} onChange={(on) => write(on ? USUAL_SHIFT : null)}>{name}</Check></span>
                {shift
                  ? <HoursFields label={name} value={{ start: shift.startMinute, end: shift.endMinute, breakStart: shift.breakStart ?? null, breakEnd: shift.breakEnd ?? null }} onChange={write} />
                  : <span className="text-sm text-faint">{t("clinic.employee.dayOff")}</span>}
              </li>
            );
          })}
        </ul>
      </Panel>
      <SaveLine dirty={dirty} save={() => saveWeekAction(userId, week)} onSaved={() => setDirty(false)} />
    </>
  );
}

type DayRow = { day: string; start: number | null; end: number | null; breakStart: number | null; breakEnd: number | null; reason: string | null };

/** Dates that differ from the usual week: leave, or other hours. */
export function ShiftDays({ userId, name, today, days }: { userId: string; name: string; today: string; days: DayRow[] }) {
  const t = useTranslations();
  const locale = useLocale();
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, start] = useTransition();
  return (
    <Panel title={t("clinic.employee.exceptions")} actions={<button type="button" className={plain} onClick={() => setAdding(true)}><Icon name="plus" size={18} /> {t("clinic.employee.addDay")}</button>}>
      {failure && <div className="px-5 pb-2"><Refusal failure={failure} /></div>}
      <Records
        columns={[{ label: t("common.date") }, { label: t("clinic.payroll.hours") }, { label: t("common.reason") }, { label: "", end: true }]}
        rows={days.map((d) => ({
          key: d.day,
          cells: [
            shortDay(d.day, locale),
            <span key="h" className="tabular">
              {d.start == null || d.end == null ? t("clinic.employee.dayOff") : `${formatClock(d.start)}–${formatClock(d.end)}`}
              {d.breakStart != null && d.breakEnd != null && <span className="text-muted"> · {t("clinic.employee.breakAt", { from: formatClock(d.breakStart), to: formatClock(d.breakEnd) })}</span>}
            </span>,
            d.reason ? offReason(t, d.reason) : "",
            <button key="x" type="button" className={iconButton} disabled={busy} aria-label={t("clinic.employee.clearDay", { day: shortDay(d.day, locale) })} onClick={() => start(async () => { const r = await clearShiftDayAction(userId, d.day); setFailure(r.ok ? null : r); })}><Icon name="trash" size={18} /></button>,
          ],
        }))}
        empty={t("clinic.employee.noExceptions")}
      />
      {adding && <ShiftDialog userId={userId} name={name} day={today} today={today} onClose={() => setAdding(false)} />}
    </Panel>
  );
}
